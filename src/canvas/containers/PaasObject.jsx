import { useEffect, useRef, useState } from 'react';
import { ui } from '../../i18n/locale.js';
import { useUiLocale } from '../../i18n/useUiLocale.js';
import './paas.css';

const fields = [
  ['paasPort', '앱 포트', 1, 65535], ['paasRoute', 'VM 포트', 1024, 65535],
  ['paasMemory', 'MiB / 개', 32, 2048], ['paasInstances', '인스턴스', 1, 12],
];
const stop = event => event.stopPropagation();

export default function PaasObject({ request, id, item, links, selected, readOnly, canExecute, onChange }) {
  useUiLocale();
  const [live, setLive] = useState(undefined);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [logs, setLogs] = useState(null);
  const source = links.length === 1 && links[0].item;
  const image = source?.runtimeRole === 'container-image' && source.imageSource === 'registry' && source.imageName?.trim();
  const spec = { image, port: item.paasPort, route: item.paasRoute, memory: item.paasMemory,
    instances: item.paasInstances, env: item.paasEnv };
  const changed = live && Object.keys(spec).some(k => spec[k] !== live[k]);
  const nodes = live?.processes || [];
  const running = nodes.filter(p => p.State === 'running' && p.Health !== 'unhealthy').length;
  const router = live?.routed;
  const ready = router && running > 0 && running === live.instances;
  const [vmStopped, setVmStopped] = useState(false);
  const generation = useRef(0);
  const label = busy ? ui('작업 중…') : vmStopped ? ui('VM 중지됨') : live === undefined ? ui('미조회') : !live ? ui('미배포') :
    !live.instances ? ui('중지됨') : !router ? ui('재시작 필요') : ui('실행 {v0} / {v1}', { v0: running, v1: live.instances });
  const blocked = busy || readOnly || !canExecute;
  const run = async (action, app = {}) => {
    if (busy || !canExecute || (readOnly && !['status','logs','get'].includes(action))) return;
    if (action === 'deploy' && (!image || !confirm(ui('이 캔버스의 VM에서 실행할 설정을 확인하세요.\n{v0}\n127.0.0.1:{v1} → :{v2}\n{v3}개 × {v4} MiB\n{v5}',
      { v0: image, v1: spec.route, v2: spec.port, v3: spec.instances, v4: spec.memory, v5: spec.env || '' })))) return;
    if (action === 'delete' && !confirm(ui('VM 앱과 볼륨을 삭제할까요? 캔버스 객체는 유지됩니다.'))) return;
    const ticket = ++generation.current;
    const call = (op, data) => request({ operation: 'paas_' + op, objectId: String(id), app: data, retry: true });
    setBusy(true); setError(''); setLogs(null);
    try {
      if (action === 'logs' || action === 'get') {
        const result = await call(action);
        if (ticket === generation.current) setLogs(result.output || ui('출력이 없습니다.'));
        return;
      }
      if (action !== 'status') await call(action, app);
      while (ticket === generation.current) {
        const status = await call('status');
        if (ticket !== generation.current) return;
        if (!status.busy) {
          setLive(status.app || null);
          setVmStopped(status.vm === 'stopped');
          setError(status.failure || '');
          break;
        }
        await new Promise(resolve => setTimeout(resolve, 1200));
      }
    } catch (e) { if (ticket === generation.current) setError(e.message); }
    finally { if (ticket === generation.current) setBusy(false); }
  };
  useEffect(() => {
    if (!canExecute) { setLive(undefined); setLogs(null); setError(''); setBusy(false); }
    return () => { generation.current++; };
  }, [id, canExecute]);
  useEffect(() => {
    if (selected && canExecute && !busy && live === undefined && !error) run('status');
  }, [selected, canExecute, busy, live, error]);
  // A collaborator can change the same VM. Refresh selected apps without waking a stopped VM.
  useEffect(() => {
    if (!selected || busy || !canExecute || editing) return;
    let cancelled = false;
    const timer = setInterval(async () => {
      if (document.hidden) return;
      const ticket = generation.current;
      try {
        const status = await request({ operation: 'paas_status', objectId: String(id) });
        if (cancelled || ticket !== generation.current || status.busy) return;
        setLive(status.app || null);
        setVmStopped(status.vm === 'stopped');
      } catch { /* Manual refresh reports errors. */ }
    }, 15000);
    return () => { cancelled = true; clearInterval(timer); };
  }, [selected, busy, canExecute, editing, id, request]);
  const save = event => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const patch = Object.fromEntries(fields.map(([key]) => [key, Number(data.get(key))]));
    patch.paasEnv = data.get('paasEnv');
    if (onChange(id, patch) !== false) setEditing(false);
  };
  return <section className="canvas-container-object">
    <header><span className="container-mark">◆</span><strong>{ui('Docker PaaS · 캔버스 VM')}</strong>
      <span className="container-status" data-phase={ready ? 'running' : ''}>{label}</span></header>
    <div className="container-body" data-object-action="container" onKeyDown={stop} onDoubleClick={stop}
      onPointerDown={event => { if (selected || event.target.closest('button,input,textarea,a')) stop(event); }}
      onWheel={event => { if (selected) stop(event); }}>
      {editing && !readOnly ? <form className="container-settings" onSubmit={save}>
        <div className="paas-fields">{fields.map(([key, label, min, max]) =>
          <label key={key}>{ui(label)}<input name={key} type="number" required min={min} max={max} defaultValue={item[key]}/></label>)}</div>
        <label>{ui('환경 변수 · 캔버스에 공유됨 (비밀 값 제외)')}
          <textarea name="paasEnv" maxLength={8192} placeholder="MODE=demo" defaultValue={spec.env}/></label>
        <div className="container-actions"><button type="submit">{ui('저장')}</button>
          <button type="button" onClick={() => setEditing(false)}>{ui('취소')}</button></div>
      </form> : <>
        <div className="paas-map">
          <strong>{image || ui('레지스트리 이미지 객체 하나를 연결하세요')}</strong>
          <span>{ui('↓　:{v0} · {v1} MiB / 개', { v0: spec.port, v1: spec.memory })}</span>
          <div>{Array.from({ length: Math.min(12, live?.instances ?? spec.instances) }, (_, i) =>
            <span key={i} data-state={nodes[i]?.State} title={nodes[i]?.Name || ui('예정')}>#{i + 1}</span>)}</div>
          <span>VM · 127.0.0.1:{live?.route ?? spec.route}</span>
          {ready && canExecute && <button disabled={busy} onClick={() => run('get')}>{ui('GET / 응답 보기')}</button>}
        </div>
        {changed && <p className="container-hint">{ui('배포 설정과 다릅니다. 현재 {v0} · {v1}개 / 배포 시 {v2}개', { v0: live.image, v1: live.instances, v2: spec.instances })}</p>}
        <div className="container-actions">
          <button disabled={blocked || !image} className="is-primary" onClick={() => run('deploy', spec)}>{ui('배포')}</button>
          <button disabled={busy || !canExecute} onClick={() => run('status')}>{ui('상태 조회')}</button>
          {!readOnly && <button disabled={busy} onClick={() => setEditing(true)}>{ui('설정')}</button>}
        </div>
        {live && canExecute && <div className="container-actions">
          <button disabled={blocked || live.instances <= 1} onClick={() => run('scale', { instances: live.instances - 1 })}>−</button>
          <button disabled={blocked || live.instances >= 12} onClick={() => run('scale', { instances: live.instances + 1 })}>+</button>
          <button disabled={blocked} onClick={() => run('scale', { instances: live.instances ? 0 : spec.instances })}>{live.instances ? ui('중지') : ui('시작')}</button>
          <button disabled={blocked || !live.instances} onClick={() => run('restart')}>{ui('재시작')}</button>
          <button disabled={busy} onClick={() => run('logs')}>{ui('로그')}</button>
          <button className="is-danger" disabled={blocked} onClick={() => run('delete')}>{ui('배포 삭제')}</button>
        </div>}
        {logs && canExecute && <pre className="container-output">{logs}</pre>}
      </>}
      {error && <p className="container-error" role="alert">{error}</p>}
    </div>
    <footer>{ui('VM 내부 주소 · 객체를 삭제하면 배포도 정리됩니다.')}</footer>
  </section>;
}
