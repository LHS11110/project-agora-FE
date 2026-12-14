import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SERIES_COLUMNS, createVmMonitor, emptySeries, formatBytes, formatDuration, formatRate, hostRates, mergeSeries, vmPhase,
} from '../src/canvas/diagnostics/vmMetrics.js';

const points = (times, cpu = times.map(() => 10)) => ({ ...Object.fromEntries(SERIES_COLUMNS.map(column => [column, times.map(() => 0)])), t: times, cpu });

test('history appends only new points, stays bounded and restarts with a restarted guest', () => {
  let series = mergeSeries(emptySeries(), points([1000, 3000, 5000], [1, 2, 3]), 4);
  assert.deepEqual(series.t, [1000, 3000, 5000]);
  series = mergeSeries(series, points([3000, 5000, 7000, 9000], [2, 3, 4, 5]), 4);
  assert.deepEqual(series.t, [3000, 5000, 7000, 9000], 'overlap is skipped and the oldest point dropped');
  assert.deepEqual(series.cpu, [2, 3, 4, 5]);
  assert.equal(mergeSeries(series, points([5000, 9000]), 4), series, 'nothing new keeps the same history');
  const restarted = mergeSeries(series, points([100, 2100], [7, 8]), 4);
  assert.deepEqual(restarted.t, [100, 2100]);
  assert.deepEqual(restarted.cpu, [7, 8]);
  for (const column of SERIES_COLUMNS) assert.equal(restarted[column].length, 2, column);
});

test('host rates come from cumulative cgroup and device counters', () => {
  const host = (at, usage, throttled, periods, throttledPeriods, read, rx) => ({
    sampledAt: at, template: { vcpus: 2 },
    cgroup: { usage_usec: usage, throttled_usec: throttled, nr_periods: periods, nr_throttled: throttledPeriods },
    devices: { _disk0: { read_bytes: read, write_bytes: 0 }, _net1: { rx_bytes: rx, tx_bytes: 0 }, _net2: { rx_bytes: rx, tx_bytes: 0 } },
  });
  const rates = hostRates(host(0, 0, 0, 0, 0, 0, 0), host(2000, 2_000_000, 400_000, 20, 5, 4096, 1000));
  assert.equal(rates.vmmCpu, 50, '2 s of CPU in 2 s on 2 vCPUs');
  assert.equal(rates.throttled, 10);
  assert.equal(rates.throttledShare, 25);
  assert.equal(rates.hostRead, 2048);
  assert.equal(rates.hostRx, 1000, 'all network devices are summed');
  assert.equal(hostRates(host(2000, 0, 0, 0, 0, 0, 0), host(2000, 1, 0, 0, 0, 0, 0)), null, 'no elapsed time, no rate');
  assert.equal(hostRates(host(0, 5, 0, 0, 0, 0, 0), host(2000, 1, 0, 0, 0, 0, 0)).vmmCpu, null, 'a restarted VM resets its counters');
});

test('the phase tells stopped, outdated and unreachable guests apart', () => {
  assert.equal(vmPhase({}), 'loading');
  assert.equal(vmPhase({ error: 'x' }), 'error');
  assert.equal(vmPhase({ vm: 'stopped' }), 'stopped');
  assert.equal(vmPhase({ vm: 'running', guestError: 'METRICS_AGENT_UPGRADE_REQUIRED' }), 'upgrade');
  assert.equal(vmPhase({ vm: 'running', guestError: 'METRICS_GUEST_UNAVAILABLE' }), 'starting');
  assert.equal(vmPhase({ vm: 'running' }), 'running');
});

test('formatting', () => {
  assert.equal(formatBytes(512), '512 B');
  assert.equal(formatBytes(1536), '1.5 KiB');
  assert.equal(formatBytes(2 * 1024 ** 3), '2.0 GiB');
  assert.equal(formatBytes(null), '—');
  assert.equal(formatRate(1024), '1.0 KiB/s');
  assert.equal(formatDuration(3725), '1h 2m');
  assert.equal(formatDuration(90061), '1d 1h');
});

test('the monitor polls incrementally, asks for detail only while watched with it and stops', async () => {
  const sent = [], timers = [];
  let clock = 0;
  const replies = [
    { vm: 'running', host: { sampledAt: 0, template: { vcpus: 1 }, cgroup: { usage_usec: 0 } }, guest: { capacity: 450, series: points([1000, 3000]) } },
    { vm: 'running', host: { sampledAt: 2000, template: { vcpus: 1 }, cgroup: { usage_usec: 1_000_000 } }, guest: { capacity: 450, series: points([5000]), detail: { uptime: 9 } } },
    { vm: 'stopped', host: { sampledAt: 4000, template: { vcpus: 1 } } },
  ];
  const monitor = createVmMonitor({
    request: async body => { sent.push(body); return replies[sent.length - 1]; },
    visible: () => true, now: () => clock,
    schedule: (callback, delay) => { timers.push({ callback, delay }); return timers.length; }, cancel: () => {},
  });
  const seen = [];
  monitor.subscribe(state => seen.push(state));
  const stop = monitor.watch();
  await timers.at(-1).callback();
  assert.deepEqual(sent[0], { detail: false });
  assert.deepEqual(monitor.state.series.t, [1000, 3000]);
  assert.equal(timers.at(-1).delay, 2000);
  const stopDetail = monitor.watch({ detail: true });
  await timers.at(-1).callback();
  assert.deepEqual(sent[1], { since: 3000, detail: true });
  assert.deepEqual(monitor.state.series.t, [1000, 3000, 5000]);
  assert.equal(monitor.state.detail.uptime, 9);
  assert.equal(monitor.state.rates.vmmCpu, 50);
  assert.equal(monitor.state.hostSeries.t.length, 1);
  stopDetail();
  await timers.at(-1).callback();
  assert.equal(sent[2].detail, false);
  assert.equal(monitor.state.vm, 'stopped');
  assert.deepEqual(monitor.state.series.t, [1000, 3000, 5000], 'a stopped VM keeps the history it had');
  assert.equal(monitor.state.rates, null);
  assert.equal(timers.at(-1).delay, 8000, 'a stopped VM is polled slowly');
  const scheduled = timers.length;
  stop();
  await timers.at(-1).callback();
  assert.equal(timers.length, scheduled, 'nothing is scheduled once nobody watches');
  assert.ok(seen.length >= 3);
});

test('a failed poll keeps the last state and reports the error', async () => {
  const timers = [];
  const monitor = createVmMonitor({
    request: async () => { throw new Error('실행 권한이 없습니다.'); },
    visible: () => false, schedule: (callback, delay) => { timers.push({ callback, delay }); return 1; }, cancel: () => {},
  });
  monitor.watch();
  await timers.at(-1).callback();
  assert.equal(monitor.state.error, '실행 권한이 없습니다.');
  assert.equal(vmPhase(monitor.state), 'error');
  assert.equal(timers.at(-1).delay, 10000, 'a hidden page polls slowly');
});
