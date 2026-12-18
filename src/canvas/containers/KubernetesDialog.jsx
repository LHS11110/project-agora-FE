import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ui } from '../../i18n/locale.js';
import { useUiLocale } from '../../i18n/useUiLocale.js';
import { kubernetesRequest } from './containerApi.js';
import { deploymentRequest } from './kubernetes.js';
import { isContainerImage, validateImage } from './containerModel.js';
import { replicaRenderer } from './replicaGpu.js';
import './kubernetes.css';

const phases = { missing:'미배포', progressing:'배포 중', failed:'배포 실패', ready:'준비 완료', stopped:'중지됨', deleting:'삭제 중' };

function ReplicaView({ state }) {
  const canvas = useRef(null), renderer = useRef(null), latest = useRef(state);
  const [mode, setMode] = useState(0);
  useEffect(() => {
    if (mode === 2) return;
    let active = true;
    function unavailable(reason) {
      if (!active || !canvas.current) return;
      console.warn('WebGPU deployment renderer', reason?.message);
      renderer.current?.dispose();
      renderer.current = null;
      delete canvas.current.dataset.renderer;
      setMode(mode === 0 && navigator.gpu ? 1 : 2);
    }
    async function start() {
      if (!active) return;
      try {
        const view = await replicaRenderer(canvas.current, unavailable, mode === 1);
        if (!active) { view.dispose(); return; }
        renderer.current = view;
        view.draw(latest.current);
      } catch (error) { unavailable(error); }
    }
    queueMicrotask(start);
    return () => {
      active = false;
      renderer.current?.dispose();
      renderer.current = null;
    };
  }, [mode]);
  useEffect(() => { latest.current = state; renderer.current?.draw(state); }, [state]);
  return mode === 2 ? <p role="status">{ui('복제본 시각화에는 WebGPU가 필요합니다.')}</p>
    : <canvas key={mode} ref={canvas} width="1152" height="192" aria-hidden="true" />;
}

export default function KubernetesDialog({ canvasId, token, user, objectId, item, links, writable, onClose }) {
  useUiLocale();
  const ref = useRef(null), lock = useRef(false), field = useId();
  const [state, setState] = useState(), [count, setCount] = useState(null);
  const [busy, setBusy] = useState(''), [error, setError] = useState('');
  const [pollError, setPollError] = useState('');
  const image = links?.length === 1 ? links[0].item : null;
  const deployable = isContainerImage(image) && image.imageSource !== 'dockerfile' && !validateImage(image);
  const replicas = count ?? (state?.phase === 'missing' ? 1 : state?.desired ?? 1);
  const exists = state && state.phase !== 'missing';
  const blocked = !writable || busy !== '' || !state || state.phase === 'deleting';
  const send = useCallback(body => kubernetesRequest(canvasId, token, user, body), [canvasId, token, user]);

  useEffect(() => {
    const dialog = ref.current;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  useEffect(() => {
    let active = true;
    async function refresh() {
      if (lock.current || document.hidden || !active) return;
      lock.current = true;
      setBusy('poll');
      try {
        const next = await send({ operation:'status', objectId });
        if (active) { setState(next); setPollError(''); }
      } catch (e) { if (active) setPollError(e.message); }
      finally { lock.current = false; setBusy(''); }
    }
    queueMicrotask(refresh);
    const timer = setInterval(refresh, 8000);
    return () => { active = false; clearInterval(timer); };
  }, [send, objectId]);

  async function run(operation, target = replicas) {
    if (lock.current) return;
    if (operation === 'delete' && !window.confirm(ui('Kubernetes 배포와 복제본을 삭제할까요?'))) return;
    lock.current = true;
    setBusy(operation); setError(''); setPollError('');
    try {
      const next = await send(deploymentRequest(objectId, operation, state, target, item, image));
      setState(next);
      if (operation !== 'status') setCount(null);
    } catch (e) { setError(e.message); }
    finally { lock.current = false; setBusy(''); }
  }
  return createPortal(<dialog ref={ref} className="kube-dialog" aria-labelledby={field}
    onCancel={onClose} onKeyDown={event => event.stopPropagation()} onPointerDown={event => event.stopPropagation()}>
    <header><div><small>KUBERNETES · agora-canvas-{canvasId}</small>
      <h2 id={field}>{item.containerName || ui('컨테이너')}</h2></div>
      <button type="button" aria-label={ui('닫기')} onClick={onClose}>×</button></header>
    <div className="kube-summary" aria-live="polite">
      <strong>{state ? ui(phases[state.phase]) : '—'}</strong>
      <span>{ui('준비 완료')} <b>{state?.ready ?? 0} / {state?.desired ?? 0}</b></span>
      <span>{ui('업데이트됨')} <b>{state?.updated ?? 0}</b></span>
      <button type="button" disabled={!!busy} onClick={() => run('status')}>{ui('새로 고침')}</button>
    </div>
    <ReplicaView state={state}/>
    <div className="kube-key"><span>● {ui('준비 완료')}</span><span>● {ui('대기 중')}</span><span>━ {ui('업데이트됨')}</span></div>
    <dl>
      <dt>Deployment</dt><dd>{state?.name || '—'}</dd>
      <dt>{ui('배포된 이미지')}</dt><dd>{state?.image || '—'}</dd>
      <dt>{ui('연결된 이미지')}</dt><dd>{deployable ? image.imageName : ui('레지스트리 이미지 하나를 연결하세요.')}</dd>
    </dl>
    <div className="kube-actions">
      <label>{ui('복제본 수')} <select name="replicas" disabled={blocked} value={replicas} onChange={e => setCount(Number(e.target.value))}>
        {Array.from({ length:13 }, (_, i) => <option key={i}>{i}</option>)}
      </select></label>
      <button type="button" className="primary" disabled={blocked || !deployable} onClick={() => run('apply', replicas)}>{ui('배포 적용')}</button>
      <button type="button" disabled={blocked || !exists || replicas === state?.desired} onClick={() => run('scale')}>{ui('수량 변경')}</button>
      <button type="button" disabled={blocked || !state?.desired} onClick={() => run('restart')}>{ui('롤링 재시작')}</button>
      <button type="button" disabled={blocked || !state?.desired} onClick={() => run('scale', 0)}>{ui('중지')}</button>
      <button type="button" className="danger" disabled={blocked || !exists} onClick={() => run('delete')}>{ui('배포 삭제')}</button>
    </div>
    <p>{ui('배포 적용 시 연결된 이미지와 컨테이너의 명령·환경 변수가 클러스터로 전송됩니다. 객체를 지우기 전에 배포를 삭제하세요.')}</p>
    {(error || pollError) && <p role="alert">{error || pollError}</p>}
  </dialog>, document.querySelector('.canvas-app-page') || document.body);
}
