import { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react';
import Icon from '../../components/Icon.jsx';
import { ui } from '../../i18n/locale.js';
import { useUiLocale } from '../../i18n/useUiLocale.js';
import { imageLabel, stripAnsi } from './containerModel.js';
import {
  DEPLOYMENT_ROLE, KUBE_LABELS, KUBE_PHASE_LABELS, MAX_REPLICAS, POD_PHASE_LABELS, POD_ROLE, SERVICE_ROLE,
  currentTemplate, isDeployed, isKubeChanged, kubePhase, kubePlan, podTrouble, shortPodName, validateKube,
} from './kubeModel.js';
import './containers.css';
import './kubeObjects.css';

const stop = event => event.stopPropagation();
const never = () => () => {}, nothing = () => '';
const ICONS = { [DEPLOYMENT_ROLE]: 'kubeDeployment', [SERVICE_ROLE]: 'kubeService', [POD_ROLE]: 'kubePod' };
const HINTS = {
  [DEPLOYMENT_ROLE]: '이미지 객체를 연결하고 배포하면 Pod 여러 개로 실행합니다. Pod가 멈추면 클러스터가 다시 만듭니다.',
  [SERVICE_ROLE]: 'Deployment나 Pod 객체를 연결하면 준비된 Pod로 요청을 나눠 보냅니다.',
  [POD_ROLE]: '이미지 객체를 연결하고 실행합니다. 지워져도 다시 만들지 않으니 계속 켜 둘 것은 Deployment를 쓰세요.',
};
// Presses in a row count as one change.
const SCALE_SETTLE_MS = 350;

function draftOf(item) {
  const draft = { kubeName: item.kubeName || '', kubePort: item.kubePort ? String(item.kubePort) : '' };
  return item.runtimeRole === SERVICE_ROLE ? { ...draft, kubeTargetPort: item.kubeTargetPort ? String(item.kubeTargetPort) : '' }
    : { ...draft, kubeCommand: item.kubeCommand || '', kubeEnv: item.kubeEnv || '' };
}
const portOf = value => { const text = String(value || '').trim(); return !text ? 0 : /^\d{1,5}$/.test(text) ? Number(text) : -1; };

function Pods({ state, count, selected, chosen, onChoose }) {
  const pods = state?.pods || [], newest = currentTemplate(pods);
  const empty = Math.max(0, count - pods.filter(pod => pod.phase !== 'terminating').length);
  return <div className="kube-pods" role="group" aria-label="Pod">
    {pods.map(pod => {
      const old = Boolean(pod.template && newest && pod.template !== newest);
      const label = `${shortPodName(pod.name)} · ${ui(POD_PHASE_LABELS[pod.phase])}${old ? ` · ${ui('이전 버전')}` : ''}`;
      return <button type="button" key={pod.name} className="kube-pod-tile" data-object-action="kube" data-pod={pod.name} data-phase={podTrouble(pod) ? 'trouble' : pod.phase} data-old={old || undefined}
        aria-pressed={selected && chosen === pod.name} title={label} aria-label={label} onClick={() => onChoose(chosen === pod.name ? '' : pod.name)}>
        <span className="kube-pod-shape" aria-hidden="true" /><code>{shortPodName(pod.name)}</code>{pod.restarts > 0 && <small>↻{pod.restarts}</small>}
      </button>;
    })}
    {Array.from({ length: Math.min(empty, MAX_REPLICAS) }, (_, index) => <span key={index} className="kube-pod-tile is-empty" aria-hidden="true"><span className="kube-pod-shape" /><code>···</code></span>)}
  </div>;
}

function PodDetails({ pod, logs, busy, canRead, canChange, deployment, onLogs, onDelete }) {
  return <section className="kube-pod-details" aria-label={pod.name}>
    <dl className="container-facts">
      <div><dt>Pod</dt><dd><code>{pod.name}</code></dd></div>
      <div><dt>{ui('상태')}</dt><dd>{ui(POD_PHASE_LABELS[pod.phase])}{pod.reason ? ` · ${pod.reason}` : ''}{Number.isInteger(pod.exitCode) ? ` · ${ui('종료 코드')} ${pod.exitCode}` : ''}</dd></div>
      {pod.message && <div><dt>{ui('원인')}</dt><dd>{pod.message}</dd></div>}
      {pod.ip && <div><dt>IP</dt><dd><code>{pod.ip}</code>{pod.node ? ` · ${pod.node}` : ''}</dd></div>}
      <div><dt>{ui('이미지')}</dt><dd><code>{pod.image}</code></dd></div>
    </dl>
    {podTrouble(pod) && <p className="container-hint">{ui('Kubernetes에서는 이미지를 root가 아닌 사용자(UID 10001)로 실행합니다. 권한 오류가 보이면 nginxinc/nginx-unprivileged처럼 root 없이 도는 이미지를 쓰세요.')}</p>}
    <div className="container-actions">
      <button type="button" className="is-quiet" data-object-action="kube" disabled={!canRead || Boolean(busy)} onClick={onLogs}>{ui(busy === 'logs' ? '읽는 중…' : '로그')}</button>
      {deployment && <button type="button" className="is-danger" data-object-action="kube" disabled={!canChange || Boolean(busy) || pod.phase === 'terminating'} onClick={onDelete}>{ui('Pod 삭제')}</button>}
    </div>
    {logs && <pre className="container-output" aria-label={ui('Pod 로그')}>{logs.output ? stripAnsi(logs.output) : ui(logs.available ? '로그 없음' : '컨테이너가 아직 시작되지 않아 로그가 없습니다.')}</pre>}
  </section>;
}

/** A Kubernetes Deployment, Service or Pod. Images and targets are connected with connector objects. */
export default function KubeObject({ id, item, store, links = [], view = null, selected = false, readOnly = false, canExecute = false, onChange }) {
  useUiLocale();
  const fieldId = useId();
  const role = item.runtimeRole, controller = store?.kube, state = item.kubeState || null;
  const service = role === SERVICE_ROLE, deployment = role === DEPLOYMENT_ROLE;
  const phase = kubePhase(item), deployed = isDeployed(state), plan = kubePlan(item, links, view), changed = isKubeChanged(state, plan);
  const [draft, setDraft] = useState(null), [busy, setBusy] = useState(''), [message, setMessage] = useState('');
  const [chosen, setChosen] = useState(''), [logs, setLogs] = useState(null);
  const [path, setPath] = useState('/'), [reply, setReply] = useState(null);
  const [count, setCount] = useState(null);
  const mounted = useRef(true), scaling = useRef(null), latest = useRef(null);
  latest.current = { controller, id };
  const flushScale = () => {
    const pending = scaling.current;
    if (!pending) return;
    clearTimeout(pending.timer); scaling.current = null;
    pending.run();
  };
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; flushScale(); }; }, []);
  useEffect(() => { if (!selected) { setDraft(null); setChosen(''); setLogs(null); setReply(null); } }, [selected]);
  // Why the state on the object may be out of date.
  const subscribe = selected && controller?.subscribe ? controller.subscribe : never;
  const unread = useSyncExternalStore(subscribe, selected && controller ? () => controller.configured ? controller.error : 'unconfigured' : nothing, nothing);
  const canChange = canExecute && !readOnly && Boolean(controller) && unread !== 'unconfigured';

  const act = async (label, action) => {
    if (busy || !controller) return null;
    setBusy(label); setMessage('');
    try { return await action(); }
    catch (error) { if (mounted.current) setMessage(error.message); return null; }
    finally { if (mounted.current) setBusy(''); }
  };
  const save = event => {
    event.preventDefault();
    const patch = { ...draft, kubeName: draft.kubeName.trim(), kubePort: portOf(draft.kubePort), ...(service ? { kubeTargetPort: portOf(draft.kubeTargetPort) } : {}) };
    const problem = patch.kubePort < 0 ? '포트는 1~65535로 입력하세요.' : validateKube({ ...item, ...patch });
    if (problem) { setMessage(problem); return; }
    setMessage('');
    if (onChange?.(id, patch) !== false) setDraft(null);
  };
  const scaleTo = next => {
    const target = Math.max(0, Math.min(MAX_REPLICAS, next));
    setCount(target); setMessage('');
    clearTimeout(scaling.current?.timer);
    const run = async () => {
      try {
        onChange?.(id, { kubeReplicas: target });
        if (deployed) await latest.current.controller.scale(latest.current.id, target);
      } catch (error) { if (mounted.current) setMessage(error.message); }
      finally { if (mounted.current && !scaling.current) setCount(null); }
    };
    scaling.current = { run, timer: setTimeout(flushScale, SCALE_SETTLE_MS) };
  };
  const showLogs = pod => act('logs', async () => { const result = await controller.logs(id, pod); if (mounted.current) setLogs({ ...result, pod }); });
  const sendRequest = event => {
    event.preventDefault();
    return act('request', async () => { const result = await controller.send(id, path.startsWith('/') ? path : `/${path}`); if (mounted.current) setReply(result); });
  };
  const choose = pod => { setChosen(pod); setLogs(null); };

  const replicas = count ?? (deployed ? state.desired : item.kubeReplicas) ?? 0;
  const pods = state?.pods || [];
  // A standalone pod has one thing to show; of a Deployment, the pod that was picked.
  const open = deployment ? pods.find(pod => pod.name === chosen) : role === POD_ROLE ? pods.findLast(pod => pod.phase !== 'terminating') || pods.at(-1) : null;
  const image = links.length === 1 ? imageLabel(links[0].item) : '';
  const text = (name, label, props = {}) => <label>{ui(label)}<input id={`${fieldId}-${name}`} name={name} value={draft[name]} onChange={event => setDraft({ ...draft, [name]: event.target.value })} {...props} /></label>;
  const trouble = pods.find(podTrouble);
  const address = service && (state?.service || item.kubeName);

  return <section className="canvas-container-object canvas-kube-object" data-kube-phase={phase} aria-busy={Boolean(busy)}>
    <header>
      <span className="container-mark" aria-hidden="true"><Icon name={ICONS[role]} size={16} /></span>
      <strong>{item.kubeName || KUBE_LABELS[role]}</strong>
      {item.kubeName && <small className="kube-kind">{KUBE_LABELS[role]}</small>}
      <span className="container-status" data-phase={{ ready: 'ready', progressing: 'pending', failing: 'error', failed: 'error', deleting: 'pending', 'no-endpoints': 'pending' }[phase] || phase} role="status">{ui(KUBE_PHASE_LABELS[phase] || phase)}</span>
    </header>
    <div className="container-body" data-object-action="kube" onPointerDown={event => { if (selected || event.target.closest('button,input,textarea,form')) stop(event); }} onKeyDown={stop} onDoubleClick={stop} onWheel={event => { if (selected) stop(event); }}>
      {draft ? <form className="container-settings" onSubmit={save}>
        {text('kubeName', service ? '서비스 이름 · 다른 Pod가 이 이름으로 접속합니다' : '이름', { maxLength: service ? 63 : 80, placeholder: KUBE_LABELS[role] })}
        {!service && text('kubeCommand', '시작 명령 · 비우면 이미지 기본 명령', { maxLength: 4096, placeholder: 'python -m http.server 8080' })}
        {!service && <label>{ui('환경 변수 · 한 줄에 KEY=VALUE')}<textarea id={`${fieldId}-env`} name="kubeEnv" rows={3} value={draft.kubeEnv} placeholder="MODE=dev" onChange={event => setDraft({ ...draft, kubeEnv: event.target.value })} /></label>}
        {text('kubePort', service ? '받는 포트' : '앱 포트 · 넣으면 이 포트가 열릴 때까지 기다립니다', { inputMode: 'numeric', maxLength: 5, placeholder: service ? '80' : '8080' })}
        {service && text('kubeTargetPort', 'Pod의 앱 포트', { inputMode: 'numeric', maxLength: 5, placeholder: '8080' })}
        <div className="container-actions"><button type="submit" data-object-action="kube">{ui('저장')}</button><button type="button" className="is-quiet" data-object-action="kube" onClick={() => { setDraft(null); setMessage(''); }}>{ui('취소')}</button></div>
      </form> : <>
        {deployment && <div className="kube-scale">
          <button type="button" data-object-action="kube" aria-label={ui('복제본 줄이기')} disabled={!canChange || replicas <= 0} onClick={() => scaleTo(replicas - 1)}>−</button>
          <span aria-live="polite"><b>{deployed ? `${state.ready ?? 0} / ${replicas}` : replicas}</b> {ui(deployed ? '준비된 Pod' : '복제본')}</span>
          <button type="button" data-object-action="kube" aria-label={ui('복제본 늘리기')} disabled={!canChange || replicas >= MAX_REPLICAS} onClick={() => scaleTo(replicas + 1)}>+</button>
        </div>}
        {deployment && <Pods state={state} count={replicas} selected={selected} chosen={chosen} onChoose={choose} />}
        <dl className="container-facts">
          {!service && <div><dt>{ui('이미지')}</dt><dd data-empty={image ? undefined : 'true'}>{image || ui(links.length ? '이미지가 여러 개 연결됨' : '연결된 이미지 없음')}</dd></div>}
          {deployment && deployed && changed && state.image && <div><dt>{ui('실행 중')}</dt><dd><code>{state.image}</code></dd></div>}
          {!service && item.kubePort > 0 && <div><dt>{ui('앱 포트')}</dt><dd><code>{item.kubePort}</code></dd></div>}
          {!service && view?.services?.length > 0 && <div><dt>Service</dt><dd>{view.services.map(peer => <span key={peer.id} className="network-chip"><code>{peer.name}:{peer.port}</code></span>)}</dd></div>}
          {service && <div><dt>{ui('주소')}</dt><dd><code>http://{address}{item.kubePort === 80 ? '' : `:${state?.port || item.kubePort}`}</code>{state?.clusterIP && <> · <code>{state.clusterIP}</code></>}</dd></div>}
          {service && <div><dt>{ui('대상')}</dt><dd data-empty={view?.targets?.length ? undefined : 'true'}>{view?.targets?.length ? view.targets.map(peer => <span key={peer.id} className="network-chip"><b>{peer.name || KUBE_LABELS[peer.role] || ui('컨테이너')}</b><code>:{item.kubeTargetPort}</code></span>) : ui('없음')}</dd></div>}
          {service && deployed && <div><dt>{ui('받는 Pod')}</dt><dd data-empty={state.endpoints?.length ? undefined : 'true'}>{state.endpoints?.length ? <ul className="network-list">{state.endpoints.map(end => <li key={end.ip}><span className="network-health" data-health={end.ready ? 'up' : 'down'} title={ui(end.ready ? '준비 완료' : '준비 중')} /><code>{shortPodName(end.pod)}</code><code>{end.ip}</code></li>)}</ul> : ui('없음')}</dd></div>}
        </dl>
        {(state?.message || (deployment && trouble && !open)) && <p className="kube-trouble" role="alert">{state?.message || `${shortPodName(trouble.name)}: ${trouble.reason || ui(POD_PHASE_LABELS[trouble.phase])}`}</p>}
        {plan.issue && (links.length > 0 || deployed || view?.targets?.length > 0) && <p className="network-issue">{ui(plan.issue)}</p>}
        {changed && <p className="network-issue">{ui('캔버스의 설정이나 연결이 실행 중인 것과 다릅니다. 적용하면 반영됩니다.')}</p>}
        {open && <PodDetails pod={open} logs={logs?.pod === open.name ? logs : null} busy={busy} canRead={canExecute && Boolean(controller)} canChange={canChange} deployment={deployment} onLogs={() => showLogs(open.name)} onDelete={() => act('pod', () => controller.deletePod(id, open.name))} />}
        <div className="container-actions">
          <button type="button" className={!deployed || changed ? 'is-primary' : 'is-quiet'} data-object-action="kube" disabled={!canChange || Boolean(busy) || Boolean(plan.issue) || phase === 'deleting'} onClick={() => act('apply', () => controller.apply(id))}>{!deployed && <Icon name="play" size={13} />}<span>{ui(busy === 'apply' ? '적용 중…' : deployed ? '적용' : service ? '서비스 만들기' : deployment ? '배포' : '실행')}</span></button>
          {deployment && deployed && <button type="button" className="is-quiet" data-object-action="kube" disabled={!canChange || Boolean(busy)} onClick={() => act('restart', () => controller.restart(id))}>{ui('순차 재시작')}</button>}
          {!readOnly && <button type="button" className="is-quiet" data-object-action="kube" disabled={Boolean(busy)} onClick={() => setDraft(draftOf(item))}>{ui('설정')}</button>}
          {deployed && !readOnly && <button type="button" className="is-danger" data-object-action="kube" disabled={!canChange || Boolean(busy)} onClick={() => { if (globalThis.confirm?.(ui(service ? '이 서비스를 클러스터에서 삭제할까요? 캔버스 객체는 남습니다.' : '실행 중인 Pod를 모두 클러스터에서 삭제할까요? 캔버스 객체는 남습니다.')) !== false) void act('delete', () => controller.remove(id)); }}>{ui('삭제')}</button>}
        </div>
        {!deployed && <p className="container-hint">{ui(HINTS[role])}</p>}
        {service && deployed && <form className="container-exec" onSubmit={sendRequest}>
          <input id={`${fieldId}-path`} name="kube-path" aria-label={ui('요청 경로')} maxLength={1024} value={path} onChange={event => setPath(event.target.value)} />
          <button type="submit" data-object-action="kube" disabled={!canExecute || Boolean(busy)}>{ui(busy === 'request' ? '보내는 중…' : 'GET 요청')}</button>
        </form>}
        {reply && <pre className="container-output" aria-label={ui('응답')}>{`HTTP ${reply.status}${reply.type ? ` · ${reply.type}` : ''}\n${reply.body || ''}${reply.truncated ? '\n…' : ''}`}</pre>}
      </>}
      {message && <p className="container-error" role="alert">{ui(message)}</p>}
      {unread && <p className="container-error" role="status">{ui(unread === 'unconfigured' ? '이 서버에는 Kubernetes 클러스터가 연결되어 있지 않습니다. 운영자가 클러스터를 설정해야 사용할 수 있습니다.' : unread)}</p>}
    </div>
    <footer>{ui('Kubernetes 클러스터의 이 캔버스 전용 공간 · 연결 객체로 잇기')}</footer>
  </section>;
}
