import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import Icon from '../../components/Icon.jsx';
import { ui } from '../../i18n/locale.js';
import { useUiLocale } from '../../i18n/useUiLocale.js';
import MetricChart from './MetricChart.jsx';
import {
  VM_PHASE_LABELS, createVmMonitor, formatBytes, formatCount, formatDuration, formatPercent, formatRate, latest, lifetimeText, vmPhase,
} from './vmMetrics.js';
import './vm-monitor.css';

const COLORS = {
  cpu: '#e0782a', user: '#e0782a', system: '#c2410c', iowait: '#7c6fe0', steal: '#d9466b',
  mem: '#2c8fd6', cache: '#87c3ef', swap: '#d9466b', read: '#1f9d74', write: '#d08a17', rx: '#3a7be0', tx: '#b45fd6',
  psiCpu: '#e0782a', psiMemory: '#2c8fd6', psiIo: '#7c6fe0', vmm: '#6b7d90', throttled: '#d9466b',
};
const WORKLOAD_LABELS = { code: '코드 실행', terminal: '터미널', containers: '컨테이너' };
const TABS = [['overview', '개요'], ['cpu', 'CPU'], ['memory', '메모리'], ['storage', '스토리지'], ['network', '네트워크'], ['work', '프로세스·작업']];
const pct = value => formatPercent(value);

function useMonitor(monitor) {
  return useSyncExternalStore(monitor.subscribe, () => monitor.state, () => monitor.state);
}

function Usage({ value, total, warn = 80 }) {
  const share = total > 0 ? Math.min(100, (100 * value) / total) : 0;
  return <span className="vm-usage" data-level={share >= 95 ? 'critical' : share >= warn ? 'warn' : 'ok'}><i style={{ width: `${share}%` }} /></span>;
}

function Facts({ rows }) {
  return <dl className="vm-facts">{rows.filter(Boolean).map(([label, value, hint]) => <div key={label}><dt>{ui(label)}</dt><dd title={hint ? ui(hint) : undefined}>{value}</dd></div>)}</dl>;
}

function Table({ head, rows, empty = '없음' }) {
  if (!rows.length) return <p className="vm-empty">{ui(empty)}</p>;
  return <div className="vm-table-wrap"><table className="vm-table"><thead><tr>{head.map(cell => <th key={cell} scope="col">{ui(cell)}</th>)}</tr></thead>
    <tbody>{rows.map(row => <tr key={row.key}>{row.cells.map((cell, index) => <td key={index}>{cell}</td>)}</tr>)}</tbody></table></div>;
}

function templateText(host) {
  const template = host?.template;
  if (!template) return '';
  return `${ui(template.label)} · ${template.vcpus} vCPU · ${formatBytes(template.memoryMiB * 1048576, 0)} · ${ui('디스크')} ${host.diskGiB} GiB`;
}

function Header({ state, onClose, title }) {
  const phase = vmPhase(state);
  const uptime = state.detail?.uptime ?? state.host?.runningSeconds;
  return <header className="vm-head">
    <div className="vm-title"><span className="vm-dot" data-phase={phase} aria-hidden="true" /><strong>{title}</strong>
      <span className="vm-phase" data-phase={phase} role="status">{ui(VM_PHASE_LABELS[phase])}</span></div>
    <span className="vm-template">{templateText(state.host)}{uptime != null && phase === 'running' ? ` · ${ui('가동')} ${formatDuration(uptime)}` : ''}</span>
    {onClose && <button type="button" className="vm-icon-button" onClick={onClose} aria-label={ui('닫기')} title={ui('닫기')}><Icon name="close" size={14} /></button>}
  </header>;
}

function Notice({ state }) {
  const phase = vmPhase(state);
  if (phase === 'stopped') return <p className="vm-notice">{ui('VM이 실행 중이 아닙니다. 코드·터미널·컨테이너를 실행하면 VM이 켜지고 측정이 시작됩니다. 모니터링은 VM을 켜거나 유지하지 않습니다.')}</p>;
  if (phase === 'upgrade') return <p className="vm-notice">{ui('이 VM의 게스트 에이전트가 이전 버전이라 VM 내부 지표를 읽을 수 없습니다. VM이 유휴 종료된 뒤 다시 켜지면 새 에이전트로 측정됩니다. 호스트에서 본 지표만 표시합니다.')}</p>;
  if (phase === 'starting') return <p className="vm-notice">{ui('VM이 시작되는 중이거나 응답하지 않습니다. 호스트에서 본 지표만 표시합니다.')}</p>;
  if (state.error) return <p className="vm-notice is-error" role="alert">{ui(state.error)}</p>;
  return null;
}

/** How long the VM will stay on. */
function Lifetime({ state }) {
  const text = state.vm === 'running' ? lifetimeText(state.lifecycle) : null;
  return text && <p className="vm-notice" data-vm-lifetime><Icon name="clock" size={12} /> {text}</p>;
}

/** Compact view in the monitoring panel: four sparklines and the VM's state. */
export function VmMonitorSection({ request, canExecute }) {
  useUiLocale();
  const monitor = useMemo(() => createVmMonitor({ request: body => request.current(body) }), [request]);
  const state = useMonitor(monitor);
  const [open, setOpen] = useState(false);
  useEffect(() => (canExecute ? monitor.watch() : undefined), [monitor, canExecute]);
  if (!canExecute) return <section className="vm-section"><Header state={{ ...state, vm: null }} title={ui('가상 머신')} /><p className="vm-notice">{ui('VM 리소스는 실행 권한이 있는 멤버만 볼 수 있습니다.')}</p></section>;
  const { series, host } = state;
  const memoryTotal = (host?.template?.memoryMiB || 0) * 1048576 || null;
  const cards = [
    ['CPU', [{ label: 'CPU', color: COLORS.cpu, values: series.cpu }], pct(latest(series, 'cpu')), 100, pct],
    ['메모리', [{ label: ui('사용'), color: COLORS.mem, values: series.memUsed }], `${formatBytes(latest(series, 'memUsed'))}${memoryTotal ? ` / ${formatBytes(memoryTotal, 0)}` : ''}`, memoryTotal, formatBytes],
    ['디스크 I/O', [{ label: ui('읽기'), color: COLORS.read, values: series.diskRead }, { label: ui('쓰기'), color: COLORS.write, values: series.diskWrite }], formatRate((latest(series, 'diskRead') ?? 0) + (latest(series, 'diskWrite') ?? 0)), null, formatRate],
    ['네트워크', [{ label: ui('수신'), color: COLORS.rx, values: series.netRx }, { label: ui('송신'), color: COLORS.tx, values: series.netTx }], formatRate((latest(series, 'netRx') ?? 0) + (latest(series, 'netTx') ?? 0)), null, formatRate],
  ];
  return <section className="vm-section" aria-label={ui('가상 머신 리소스')}>
    <Header state={state} title={ui('가상 머신')} />
    <Notice state={state} />
    <Lifetime state={state} />
    <div className="vm-cards">
      {cards.map(([title, lines, value, max, format]) => <div className="vm-card" key={title}>
        <span className="vm-card-label">{ui(title)}</span><strong>{state.vm === 'running' && series.t.length ? value : '—'}</strong>
        <MetricChart compact t={series.t} lines={lines} max={max} format={format} height={34} label={ui(title)} />
      </div>)}
    </div>
    {state.rates?.throttled > 1 && <p className="vm-notice is-warn">{ui('CPU 할당량에 걸려 {v0} 동안 대기했습니다. 더 큰 리소스 템플릿을 고려하세요.', { v0: pct(state.rates.throttled) })}</p>}
    <button type="button" className="vm-open" onClick={() => setOpen(true)}><Icon name="chart" size={13} /><span>{ui('자세히 보기')}</span></button>
    {open && <VmMonitorWindow monitor={monitor} onClose={() => setOpen(false)} />}
  </section>;
}

function Overview({ state }) {
  const { series, detail, host } = state;
  const memoryTotal = detail?.memory?.total || (host?.template?.memoryMiB || 0) * 1048576 || null;
  return <>
    <div className="vm-charts">
      <MetricChart label={ui('CPU 사용률')} t={series.t} stacked max={100} format={pct} lines={[
        { label: ui('사용자'), color: COLORS.user, values: series.user }, { label: ui('시스템'), color: COLORS.system, values: series.system },
        { label: ui('I/O 대기'), color: COLORS.iowait, values: series.iowait }, { label: 'steal', color: COLORS.steal, values: series.steal }]} />
      <MetricChart label={ui('메모리')} t={series.t} stacked max={memoryTotal} format={value => formatBytes(value)} lines={[
        { label: ui('사용'), color: COLORS.mem, values: series.memUsed }, { label: ui('캐시'), color: COLORS.cache, values: series.memCache }]} />
      <MetricChart label={ui('디스크 I/O')} t={series.t} format={formatRate} lines={[
        { label: ui('읽기'), color: COLORS.read, values: series.diskRead }, { label: ui('쓰기'), color: COLORS.write, values: series.diskWrite }]} />
      <MetricChart label={ui('네트워크')} t={series.t} format={formatRate} lines={[
        { label: ui('수신'), color: COLORS.rx, values: series.netRx }, { label: ui('송신'), color: COLORS.tx, values: series.netTx }]} />
    </div>
    <MetricChart label={ui('리소스 압력 (PSI, 대기한 시간 비율)')} t={series.t} format={pct} height={90} lines={[
      { label: 'CPU', color: COLORS.psiCpu, values: series.psiCpu }, { label: ui('메모리'), color: COLORS.psiMemory, values: series.psiMemory },
      { label: 'I/O', color: COLORS.psiIo, values: series.psiIo }]} />
    <Workloads detail={detail} />
  </>;
}

function Workloads({ detail }) {
  return <section><h3>{ui('작업별 사용량')}</h3>
    <Table head={['작업', 'CPU', 'CPU 한도', '메모리', '메모리 한도', '프로세스', '디스크 읽기', '디스크 쓰기']} empty="아직 실행한 작업이 없습니다."
      rows={(detail?.workloads || []).map(entry => ({ key: entry.key, cells: [
        <>{ui(WORKLOAD_LABELS[entry.key] || entry.key)}{entry.members != null ? <small> · {ui('{v0}개', { v0: entry.members })}</small> : null}</>,
        pct(entry.cpu), entry.cpuMax != null ? `${entry.cpuMax} vCPU` : '—',
        <>{formatBytes(entry.memory)}{entry.memoryMax ? <Usage value={entry.memory} total={entry.memoryMax} /> : null}</>,
        entry.memoryMax ? formatBytes(entry.memoryMax, 0) : '—', `${entry.pids}${entry.pidsMax ? ` / ${entry.pidsMax}` : ''}`,
        formatRate(entry.read), formatRate(entry.write)] }))} />
  </section>;
}

function CpuTab({ state }) {
  const { series, detail, rates, hostSeries } = state;
  const cpu = detail?.cpu;
  return <>
    <MetricChart label={ui('CPU 사용률')} t={series.t} stacked max={100} format={pct} lines={[
      { label: ui('사용자'), color: COLORS.user, values: series.user }, { label: ui('시스템'), color: COLORS.system, values: series.system },
      { label: ui('I/O 대기'), color: COLORS.iowait, values: series.iowait }, { label: 'steal', color: COLORS.steal, values: series.steal }]} />
    <div className="vm-split">
      <section><h3>{ui('코어별 사용률')}</h3>
        <ul className="vm-cores">{(cpu?.cores || []).map((value, index) => <li key={index}><span>vCPU {index}</span><Usage value={value} total={100} /><b>{pct(value)}</b></li>)}</ul>
      </section>
      <section><h3>{ui('스케줄러')}</h3>
        <Facts rows={[
          ['부하 평균 (1·5·15분)', cpu ? cpu.load.map(value => value.toFixed(2)).join(' · ') : '—', '실행 대기 중인 작업 수의 평균입니다. vCPU 수보다 크면 CPU가 부족합니다.'],
          ['실행 중 · 대기 중 작업', cpu ? `${cpu.running} · ${cpu.blocked}` : '—'],
          ['문맥 전환', cpu ? `${formatCount(cpu.contextSwitches)}/s` : '—'],
          ['인터럽트', cpu ? `${formatCount(cpu.interrupts)}/s` : '—'],
          ['새 프로세스', cpu ? `${formatCount(cpu.forks, 1)}/s` : '—'],
          ['CPU 압력 (10초)', pct(detail?.pressure?.['cpu.some']?.avg10)],
        ]} />
      </section>
    </div>
    <section><h3>{ui('호스트에서 본 VM')}</h3>
      <Facts rows={[
        ['VMM CPU (할당 대비)', pct(rates?.vmmCpu), 'Cloud Hypervisor 프로세스가 쓴 CPU를 VM의 vCPU 수로 나눈 값입니다.'],
        ['할당량 제한으로 대기', pct(rates?.throttled), 'VM이 리소스 템플릿의 CPU 할당량을 모두 써서 멈춰 있던 시간 비율입니다.'],
        ['제한된 주기 비율', pct(rates?.throttledShare)],
      ]} />
      <MetricChart label={ui('VMM CPU와 할당량 제한')} t={hostSeries.t} max={100} format={pct} height={90} lines={[
        { label: 'VMM CPU', color: COLORS.vmm, values: hostSeries.vmmCpu }, { label: ui('제한 대기'), color: COLORS.throttled, values: hostSeries.throttled }]} />
    </section>
  </>;
}

function MemoryTab({ state }) {
  const { series, detail, host } = state;
  const memory = detail?.memory;
  const parts = memory ? [
    ['애플리케이션', memory.anon, COLORS.mem], ['페이지 캐시', Math.max(0, memory.cached - memory.shared), COLORS.cache], ['버퍼', memory.buffers, '#5fb0a8'],
    ['공유 메모리', memory.shared, '#a07ad6'], ['커널 슬랩', memory.slab, '#c79a3a'], ['여유', memory.free, '#d5dde5'],
  ] : [];
  return <>
    <MetricChart label={ui('메모리')} t={series.t} stacked max={memory?.total || null} format={value => formatBytes(value)} lines={[
      { label: ui('사용'), color: COLORS.mem, values: series.memUsed }, { label: ui('캐시'), color: COLORS.cache, values: series.memCache },
      { label: ui('스왑'), color: COLORS.swap, values: series.swapUsed }]} />
    {memory && <section><h3>{ui('구성')}</h3>
      <div className="vm-stack" role="img" aria-label={ui('메모리 구성')}>{parts.map(([label, value, color]) => <i key={label} title={`${ui(label)} ${formatBytes(value)}`} style={{ flexGrow: Math.max(0, value), background: color }} />)}</div>
      <ul className="vm-legend">{parts.map(([label, value, color]) => <li key={label}><i style={{ background: color }} />{ui(label)} <b>{formatBytes(value)}</b></li>)}</ul>
    </section>}
    <div className="vm-split">
      <section><h3>{ui('VM 내부')}</h3><Facts rows={memory ? [
        ['전체', formatBytes(memory.total)], ['사용 가능', formatBytes(memory.available), '캐시를 비우면 새 작업이 쓸 수 있는 메모리입니다.'],
        ['더티 · 쓰기 중', `${formatBytes(memory.dirty)} · ${formatBytes(memory.writeback)}`], ['페이지 테이블', formatBytes(memory.pageTables)],
        ['약정 / 한도', `${formatBytes(memory.committed)} / ${formatBytes(memory.commitLimit)}`],
        ['스왑', memory.swapTotal ? `${formatBytes(memory.swapTotal - memory.swapFree)} / ${formatBytes(memory.swapTotal)}` : ui('없음')],
        ['메모리 압력 (10초)', pct(detail?.pressure?.['memory.some']?.avg10)],
      ] : []} /></section>
      <section><h3>{ui('호스트에서 본 VM')}</h3><Facts rows={[
        ['템플릿 메모리', host?.template ? formatBytes(host.template.memoryMiB * 1048576, 0) : '—'],
        ['VMM 메모리 (게스트 포함)', host?.cgroup ? formatBytes(host.cgroup['memory.current']) : '—', 'VM의 메모리 중 호스트에 실제로 올라온 양과 VMM 자체 메모리입니다.'],
        ['최대 사용', host?.cgroup?.['memory.peak'] ? formatBytes(host.cgroup['memory.peak']) : '—'],
        ['호스트 한도', host?.cgroup?.['memory.max'] ? formatBytes(host.cgroup['memory.max'], 0) : '—'],
      ]} /></section>
    </div>
  </>;
}

function StorageTab({ state }) {
  const { series, detail, host, rates } = state;
  return <>
    <MetricChart label={ui('디스크 처리량')} t={series.t} format={formatRate} lines={[
      { label: ui('읽기'), color: COLORS.read, values: series.diskRead }, { label: ui('쓰기'), color: COLORS.write, values: series.diskWrite }]} />
    <MetricChart label={ui('디스크 IOPS')} t={series.t} height={90} format={value => `${formatCount(value, 1)}/s`} lines={[
      { label: ui('읽기'), color: COLORS.read, values: series.diskReadOps }, { label: ui('쓰기'), color: COLORS.write, values: series.diskWriteOps }]} />
    <section><h3>{ui('파일 시스템')}</h3>
      <Table head={['마운트', '장치', '사용', '전체', '사용률', 'inode']} rows={(detail?.filesystems || []).map(fs => ({ key: fs.mount, cells: [
        <code>{fs.mount}</code>, <code>{fs.device}</code>, formatBytes(fs.used), formatBytes(fs.total),
        <><Usage value={fs.used} total={fs.total} />{pct(fs.total ? (100 * fs.used) / fs.total : 0)}</>,
        fs.inodes ? `${pct((100 * fs.inodesUsed) / fs.inodes, 0)}` : '—'] }))} />
    </section>
    <section><h3>{ui('디스크 장치')}</h3>
      <Table head={['장치', '읽기', '쓰기', '읽기 IOPS', '쓰기 IOPS', '사용률', '평균 대기', '처리 중']} rows={(detail?.disks || []).map(disk => ({ key: disk.name, cells: [
        <code>{disk.name}</code>, formatRate(disk.readBytes), formatRate(disk.writeBytes), formatCount(disk.readOps, 1), formatCount(disk.writeOps, 1),
        <><Usage value={disk.util} total={100} />{pct(disk.util, 0)}</>, `${formatCount(disk.await, 1)} ms`, disk.inFlight] }))} />
    </section>
    <section><h3>{ui('호스트에서 본 디스크')}</h3><Facts rows={[
      ['설정 크기', host?.diskGiB ? `${host.diskGiB} GiB` : '—'],
      ['디스크 이미지 · 실제 할당', host?.image ? `${formatBytes(host.image.size, 0)} · ${formatBytes(host.image.allocated)}` : '—', '희소 파일이라 실제로 쓴 블록만 호스트 공간을 차지합니다.'],
      ['virtio 블록 읽기 · 쓰기', rates ? `${formatRate(rates.hostRead)} · ${formatRate(rates.hostWrite)}` : '—'],
      ['virtio 블록 IOPS', rates ? `${formatCount(rates.hostReadOps, 1)} · ${formatCount(rates.hostWriteOps, 1)}` : '—'],
      ['I/O 압력 (10초)', pct(detail?.pressure?.['io.some']?.avg10)],
    ]} /></section>
  </>;
}

function NetworkTab({ state }) {
  const { series, detail, rates } = state;
  const tcp = detail?.tcp;
  return <>
    <MetricChart label={ui('네트워크 처리량 (loopback 제외)')} t={series.t} format={formatRate} lines={[
      { label: ui('수신'), color: COLORS.rx, values: series.netRx }, { label: ui('송신'), color: COLORS.tx, values: series.netTx }]} />
    <section><h3>{ui('인터페이스')}</h3>
      <Table head={['이름', '상태', '주소', '수신', '송신', '누적 수신 · 송신', '오류 · 드롭']} rows={(detail?.interfaces || []).map(face => ({ key: face.name, cells: [
        <code title={face.mac}>{face.name}</code>, face.state, face.addresses.length ? face.addresses.map(address => <code key={address}>{address}</code>) : '—',
        formatRate(face.rx), formatRate(face.tx), `${formatBytes(face.rxTotal)} · ${formatBytes(face.txTotal)}`, `${face.errors} · ${face.dropped}`] }))} />
    </section>
    <div className="vm-split">
      <section><h3>TCP</h3><Facts rows={tcp ? [
        ['연결됨', formatCount(tcp.established)], ['연결 시작 · 수락 (누적)', `${formatCount(tcp.activeOpens)} · ${formatCount(tcp.passiveOpens)}`],
        ['재전송 (누적)', formatCount(tcp.retransmits)], ['수신 오류', formatCount(tcp.inErrors)],
        ['사용 중 소켓 TCP · UDP', `${tcp.sockets?.tcp ?? 0} · ${tcp.sockets?.udp ?? 0}`],
      ] : []} /></section>
      <section><h3>{ui('호스트에서 본 virtio-net')}</h3><Facts rows={[
        ['수신 · 송신', rates ? `${formatRate(rates.hostRx)} · ${formatRate(rates.hostTx)}` : '—', 'VM 밖으로 나가고 들어온 트래픽입니다. VM 안의 가상 네트워크끼리 주고받은 트래픽은 포함되지 않습니다.'],
      ]} /></section>
    </div>
    <section><h3>{ui('컨테이너 네트워크 (누적)')}</h3>
      <Table head={['컨테이너', '수신', '송신']} empty="격리된 네트워크에 연결된 실행 중인 컨테이너가 없습니다." rows={(detail?.containers || []).filter(box => box.network).map(box => ({ key: box.object, cells: [
        box.name.replace(/^agora-/, ''), formatBytes(box.network.rxTotal), formatBytes(box.network.txTotal)] }))} />
    </section>
  </>;
}

function WorkTab({ state }) {
  const { detail } = state;
  const [order, setOrder] = useState('byCpu');
  const processes = detail?.processes;
  return <>
    <Workloads detail={detail} />
    <section><h3>{ui('컨테이너')}</h3>
      <Table head={['컨테이너', 'CPU', '메모리', '프로세스', '디스크 읽기 · 쓰기 (누적)']} empty="실행 중인 컨테이너가 없습니다." rows={(detail?.containers || []).map(box => ({ key: box.object, cells: [
        box.name.replace(/^agora-/, ''), box.cpu == null ? '…' : pct(box.cpu),
        <>{formatBytes(box.memory)}{box.memoryMax ? <Usage value={box.memory} total={box.memoryMax} /> : null}</>, box.pids,
        `${formatBytes(box.readBytes)} · ${formatBytes(box.writeBytes)}`] }))} />
    </section>
    {detail?.terminals?.length > 0 && <section><h3>{ui('터미널 세션')}</h3>
      <Table head={['세션', 'CPU', '메모리', '프로세스']} rows={detail.terminals.map((entry, index) => ({ key: index, cells: [`#${index + 1}`, pct(entry.cpu), formatBytes(entry.memory), entry.pids] }))} />
    </section>}
    <section>
      <div className="vm-section-head"><h3>{ui('프로세스')}</h3>
        {processes && <span className="vm-muted">{ui('전체 {v0}개 · 스레드 {v1}개', { v0: processes.count, v1: processes.threads })}</span>}
        <div className="vm-segmented" role="group" aria-label={ui('정렬')}>
          {[['byCpu', 'CPU 순'], ['byMemory', '메모리 순']].map(([key, label]) => <button key={key} type="button" aria-pressed={order === key} onClick={() => setOrder(key)}>{ui(label)}</button>)}
        </div>
      </div>
      <Table head={['PID', '이름', '사용자', '상태', 'CPU', '메모리', '스레드']} rows={(processes?.[order] || []).map(row => ({ key: row.pid, cells: [
        row.pid, <code>{row.name}</code>, row.user === 'container' ? ui('컨테이너') : row.user, row.state, pct(row.cpu), formatBytes(row.memory), row.threads] }))} />
      <p className="vm-muted">{ui('보안을 위해 명령 인자는 표시하지 않습니다.')}</p>
    </section>
  </>;
}

/** The detailed view: a window over the canvas that keeps the canvas usable. */
function VmMonitorWindow({ monitor, onClose }) {
  useUiLocale();
  const state = useMonitor(monitor);
  const [tab, setTab] = useState('overview');
  const panel = useRef(null);
  useEffect(() => monitor.watch({ detail: true }), [monitor]);
  useEffect(() => {
    panel.current?.focus();
    const key = event => { if (event.key === 'Escape') { event.stopPropagation(); onClose(); } };
    const node = panel.current;
    node?.addEventListener('keydown', key);
    return () => node?.removeEventListener('keydown', key);
  }, [onClose]);
  const Body = { overview: Overview, cpu: CpuTab, memory: MemoryTab, storage: StorageTab, network: NetworkTab, work: WorkTab }[tab];
  return createPortal(<div className="vm-window" role="dialog" aria-modal="false" aria-label={ui('가상 머신 리소스 모니터')} tabIndex={-1} ref={panel}>
    <Header state={state} title={ui('가상 머신 리소스 모니터')} onClose={onClose} />
    <nav className="vm-tabs" role="tablist">{TABS.map(([key, label]) => <button key={key} type="button" role="tab" aria-selected={tab === key} onClick={() => setTab(key)}>{ui(label)}</button>)}</nav>
    <div className="vm-body" role="tabpanel">
      <Notice state={state} />
      <Lifetime state={state} />
      {state.vm === 'running' && !state.series.t.length && !state.guestError && <p className="vm-notice">{ui('첫 측정값을 기다리는 중…')}</p>}
      <Body state={state} />
    </div>
    <footer className="vm-foot">{ui('2초마다 측정 · 최근 {v0}분 보관 · 커널 {v1}', { v0: Math.round(state.capacity * 2 / 60), v1: state.detail?.kernel || '—' })}</footer>
  </div>, document.querySelector('.canvas-app-page') || document.body);
}

export default VmMonitorSection;
