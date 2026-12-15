import { ui } from '../../i18n/locale.js';

// Resource monitor of this canvas's VM. The guest samples every 2 s and keeps 15
// minutes of points (sent as columns, only those after `since`); the host adds the
// VM's limits, its cgroup (CPU throttling against the template's quota) and the
// VMM's device counters, from which rates are derived here between polls.
export const SERIES_COLUMNS = ['t', 'cpu', 'user', 'system', 'iowait', 'steal', 'memUsed', 'memCache', 'memAvailable', 'swapUsed',
  'diskRead', 'diskWrite', 'diskReadOps', 'diskWriteOps', 'netRx', 'netTx', 'load1', 'psiCpu', 'psiMemory', 'psiIo'];
export const HOST_COLUMNS = ['t', 'vmmCpu', 'throttled', 'hostRead', 'hostWrite', 'hostRx', 'hostTx'];
export const DEFAULT_CAPACITY = 450;
const POLL_MS = 2000, HIDDEN_POLL_MS = 10000, STOPPED_POLL_MS = 8000;

export const emptySeries = (columns = SERIES_COLUMNS) => Object.fromEntries(columns.map(column => [column, []]));

/** Appends the guest's new points; a guest that restarted (time went back) starts a new history. */
export function mergeSeries(current, incoming, capacity = DEFAULT_CAPACITY) {
  if (!incoming || !Array.isArray(incoming.t) || !incoming.t.length) return current;
  const last = current.t.at(-1);
  const restarted = last != null && incoming.t[0] <= last && incoming.t.at(-1) < last;
  const base = restarted ? emptySeries(Object.keys(current)) : current;
  const start = base.t.length ? incoming.t.findIndex(t => t > base.t.at(-1)) : 0;
  if (start < 0) return current;
  const next = {};
  for (const column of Object.keys(base)) {
    const values = Array.isArray(incoming[column]) ? incoming[column].slice(start) : incoming.t.slice(start).map(() => 0);
    const joined = base[column].concat(values);
    next[column] = joined.length > capacity ? joined.slice(joined.length - capacity) : joined;
  }
  return next;
}

function sumDevices(devices, prefix, key) {
  let total = 0, found = false;
  for (const [name, entry] of Object.entries(devices || {})) {
    if (!name.replace(/^_/, '').startsWith(prefix) || typeof entry?.[key] !== 'number') continue;
    total += entry[key]; found = true;
  }
  return found ? total : null;
}

/** Rates between two host samples: VMM CPU (% of the VM's vCPUs), quota throttling and device I/O. */
export function hostRates(previous, current) {
  if (!previous || !current || !(current.sampledAt > previous.sampledAt)) return null;
  const seconds = (current.sampledAt - previous.sampledAt) / 1000;
  const rate = (now, before) => (now == null || before == null || now < before ? null : (now - before) / seconds);
  const cpus = Math.max(1, current.template?.vcpus || 1);
  const usage = rate(current.cgroup?.usage_usec, previous.cgroup?.usage_usec);
  const throttled = rate(current.cgroup?.throttled_usec, previous.cgroup?.throttled_usec);
  const periods = (current.cgroup?.nr_periods ?? 0) - (previous.cgroup?.nr_periods ?? 0);
  const throttledPeriods = (current.cgroup?.nr_throttled ?? 0) - (previous.cgroup?.nr_throttled ?? 0);
  const pick = (prefix, key) => rate(sumDevices(current.devices, prefix, key), sumDevices(previous.devices, prefix, key));
  return {
    t: current.sampledAt,
    vmmCpu: usage == null ? null : Math.min(100, usage / 1e4 / cpus),
    throttled: throttled == null ? null : Math.min(100, throttled / 1e4 / cpus),
    throttledShare: periods > 0 ? Math.min(100, (100 * throttledPeriods) / periods) : 0,
    hostRead: pick('disk', 'read_bytes'), hostWrite: pick('disk', 'write_bytes'),
    hostReadOps: pick('disk', 'read_ops'), hostWriteOps: pick('disk', 'write_ops'),
    hostRx: pick('net', 'rx_bytes'), hostTx: pick('net', 'tx_bytes'),
  };
}

/** The latest value of a column, or null. */
export const latest = (series, column) => (series?.[column]?.length ? series[column].at(-1) : null);

export function vmPhase(state) {
  if (state.error && !state.vm) return 'error';
  if (!state.vm) return 'loading';
  if (state.vm === 'stopped') return 'stopped';
  if (state.guestError === 'METRICS_AGENT_UPGRADE_REQUIRED') return 'upgrade';
  if (state.guestError) return 'starting';
  return 'running';
}

export const VM_PHASE_LABELS = { loading: '확인 중', stopped: 'VM 중지됨', upgrade: '에이전트 업데이트 필요', starting: 'VM 준비 중', running: '실행 중', error: '오류' };

const UNITS = ['B', 'KiB', 'MiB', 'GiB', 'TiB'];
export function formatBytes(value, digits = 1) {
  const number = value == null || value === '' ? NaN : Number(value);
  if (!Number.isFinite(number) || number < 0) return '—';
  let index = 0, size = number;
  while (size >= 1024 && index < UNITS.length - 1) { size /= 1024; index++; }
  return `${index === 0 ? Math.round(size) : size.toFixed(size >= 100 ? 0 : digits)} ${UNITS[index]}`;
}
export const formatRate = value => (value == null ? '—' : `${formatBytes(value)}/s`);
export const formatPercent = (value, digits = 1) => (value == null || !Number.isFinite(Number(value)) ? '—' : `${Number(value).toFixed(digits)}%`);
export const formatCount = (value, digits = 0) => (value == null || !Number.isFinite(Number(value)) ? '—' : Number(value).toLocaleString(undefined, { maximumFractionDigits: digits }));
export function formatDuration(seconds) {
  const value = Math.max(0, Math.floor(Number(seconds) || 0));
  const days = Math.floor(value / 86400), hours = Math.floor((value % 86400) / 3600), minutes = Math.floor((value % 3600) / 60);
  if (days) return `${days}d ${hours}h`;
  if (hours) return `${hours}h ${minutes}m`;
  return `${minutes}m ${value % 60}s`;
}

/** A length of time in whole minutes, in words. */
export function formatMinutes(minutes) {
  const value = Math.max(0, Math.round(Number(minutes) || 0));
  const days = Math.floor(value / 1440), hours = Math.floor((value % 1440) / 60), rest = value % 60;
  return [days && ui('{v0}일', { v0: days }), hours && ui('{v0}시간', { v0: hours }), (rest || !value) && ui('{v0}분', { v0: rest })].filter(Boolean).join(' ');
}

/** When a running VM will stop, and what is keeping it. `null`: the host does not say. */
export function lifetimeText(lifecycle) {
  if (!lifecycle?.policy) return null;
  if (lifecycle.remainingSeconds == null) return ui('계속 켜 두도록 설정되어 있습니다.');
  const users = [lifecycle.containers > 0 && ui('컨테이너 {v0}개', { v0: lifecycle.containers }), lifecycle.ideOpen && ui('열린 IDE')].filter(Boolean);
  const left = { v0: formatMinutes(Math.ceil(lifecycle.remainingSeconds / 60)) };
  return users.length ? ui('{v1} 사용 중이라 계속 켜져 있습니다. 모두 끝나면 약 {v0} 뒤에 종료됩니다.', { ...left, v1: users.join(' · ') }) : ui('사용하지 않으면 약 {v0} 뒤에 종료됩니다.', left);
}

/**
 * Polls the VM's metrics while something watches them. `detail` is asked only
 * while the detailed view is open; the compact view needs only the history.
 * Polls slow down while the page is hidden or the VM is stopped. Reading
 * metrics never boots the VM and never keeps it from stopping when idle.
 */
export function createVmMonitor({ request, visible = () => globalThis.document?.visibilityState !== 'hidden', now = () => Date.now(), schedule = setTimeout, cancel = clearTimeout }) {
  const listeners = new Set();
  let state = { vm: null, host: null, lifecycle: null, guest: null, guestError: null, error: '', series: emptySeries(), hostSeries: emptySeries(HOST_COLUMNS), rates: null, detail: null, capacity: DEFAULT_CAPACITY, updatedAt: 0 };
  let timer = null, watchers = 0, detailWatchers = 0, running = null, previousHost = null;
  const emit = () => { for (const listener of listeners) listener(state); };

  async function poll() {
    if (running) return running;
    const detail = detailWatchers > 0;
    running = (async () => {
      try {
        const since = state.series.t.at(-1);
        const reply = await request({ ...(since != null ? { since } : {}), detail });
        const guest = reply?.guest || null;
        const live = reply?.vm === 'running';
        const rates = live ? hostRates(previousHost, reply?.host) : null;
        previousHost = live ? reply?.host || null : null;
        let hostSeries = state.hostSeries;
        if (rates) hostSeries = mergeSeries(hostSeries, Object.fromEntries(HOST_COLUMNS.map(column => [column, [rates[column] ?? 0]])), state.capacity);
        state = {
          ...state, vm: reply?.vm || null, host: reply?.host || null, lifecycle: reply?.lifecycle || null, guestError: reply?.guestError || null, error: '',
          capacity: guest?.capacity || state.capacity,
          series: reply?.vm === 'running' && guest ? mergeSeries(state.series, guest.series, guest.capacity || state.capacity) : state.series,
          hostSeries, rates: rates || (reply?.vm === 'running' ? state.rates : null),
          detail: guest?.detail || (detail && reply?.vm !== 'running' ? null : state.detail), updatedAt: now(),
        };
      } catch (error) {
        state = { ...state, error: error?.message || String(error), updatedAt: now() };
      } finally {
        running = null;
        emit();
      }
    })();
    return running;
  }

  function next(delay) {
    cancel(timer); timer = null;
    if (!watchers) return;
    timer = schedule(async () => { timer = null; await poll(); next(nextDelay()); }, delay);
  }
  const nextDelay = () => (!visible() ? HIDDEN_POLL_MS : state.vm === 'stopped' ? STOPPED_POLL_MS : POLL_MS);

  return {
    get state() { return state; },
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    /** Start watching; the returned function stops. With detail, per-resource tables are fetched too. */
    watch({ detail = false } = {}) {
      watchers++; if (detail) detailWatchers++;
      next(0);
      let stopped = false;
      return () => {
        if (stopped) return; stopped = true;
        watchers--; if (detail) detailWatchers--;
        if (!watchers) { cancel(timer); timer = null; }
      };
    },
    poll,
  };
}
