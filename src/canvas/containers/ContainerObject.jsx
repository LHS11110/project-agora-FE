import { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react';
import Icon from '../../components/Icon.jsx';
import { ui } from '../../i18n/locale.js';
import { useUiLocale } from '../../i18n/useUiLocale.js';
import { CANCELLABLE_JOBS, CONTAINER_PHASE_LABELS, containerPhase, errorText, imageLabel, isBusy, parseEnv, stripAnsi } from './containerModel.js';
import { ContainerNetworks } from './NetworkObject.jsx';
import './containers.css';

const stop = event => event.stopPropagation();
const never = () => () => {}, nothing = () => '';

/** A container in this canvas's VM. Connect an image object to give it an environment. */
export default function ContainerObject({ id, item, store, links = [], networkView = null, selected = false, readOnly = false, canExecute = false, onChange }) {
  useUiLocale();
  const fieldId = useId();
  const controller = store?.containers;
  const state = item.containerState || null;
  const image = links.length === 1 ? links[0].item : null;
  const phase = containerPhase(state, links.length > 0);
  const [busy, setBusy] = useState(''), [message, setMessage] = useState('');
  const [draft, setDraft] = useState(null), [panel, setPanel] = useState(null);
  const [logs, setLogs] = useState(''), [command, setCommand] = useState(''), [result, setResult] = useState(null);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => { if (!selected) { setDraft(null); setPanel(null); } }, [selected]);

  const act = async (label, action, instead = false) => {
    if (busy && !instead || !controller) return null;
    setBusy(label); setMessage('');
    try { return await action(); }
    catch (error) { if (mounted.current) setMessage(error.message); return null; }
    finally { if (mounted.current) setBusy(''); }
  };
  const showLogs = () => act('logs', async () => {
    const reply = await controller.logs(id, 200);
    if (mounted.current) { setLogs(stripAnsi(reply?.output || '')); setPanel('logs'); }
  });
  const runCommand = event => {
    event.preventDefault();
    return act('exec', async () => {
      const reply = await controller.exec(id, command);
      if (mounted.current) setResult(reply);
    });
  };
  const save = event => {
    event.preventDefault();
    try { parseEnv(draft.containerEnv); } catch (error) { setMessage(error.message); return; }
    if (onChange?.(id, { containerName: draft.containerName.trim().slice(0, 80), containerCommand: draft.containerCommand.slice(0, 4096), containerEnv: draft.containerEnv.slice(0, 40000) }) !== false) setDraft(null);
  };

  const working = isBusy(state) || Boolean(busy);
  const runningNow = state?.status === 'running';
  const cancellable = CANCELLABLE_JOBS.has(state?.job);
  // Why the state on the object may be out of date.
  const unread = useSyncExternalStore(selected && controller ? controller.subscribe : never, selected && controller ? () => controller.error || '' : nothing, nothing);
  const imageText = !links.length ? ui('연결된 이미지 없음') : links.length > 1 ? ui('이미지가 여러 개 연결됨') : imageLabel(image) || ui('이름 없는 이미지');
  const error = message || (state?.job === 'error' ? state.error : '') || (state ? unread : '');
  return <section className="canvas-container-object" data-container-phase={phase} aria-busy={working}>
    <header>
      <span className="container-mark" aria-hidden="true"><Icon name="container" size={16} /></span>
      <strong>{item.containerName || ui('컨테이너')}</strong>
      <span className="container-status" data-phase={phase} role="status">{ui(CONTAINER_PHASE_LABELS[phase] || phase)}</span>
    </header>
    <div className="container-body" data-object-action="container" onPointerDown={event => { if (selected || event.target.closest('button,input,textarea,form')) stop(event); }} onKeyDown={stop} onDoubleClick={stop} onWheel={event => { if (selected) stop(event); }}>
      {draft ? <form className="container-settings" onSubmit={save}>
        <label>{ui('이름')}<input id={`${fieldId}-name`} name="container-name" maxLength={80} value={draft.containerName} placeholder={ui('컨테이너')} onChange={event => setDraft({ ...draft, containerName: event.target.value })} /></label>
        <label>{ui('시작 명령 · 비우면 이미지 기본 명령')}<input id={`${fieldId}-command`} name="container-command" maxLength={4096} value={draft.containerCommand} placeholder="python -m http.server 8000" onChange={event => setDraft({ ...draft, containerCommand: event.target.value })} /></label>
        <label>{ui('환경 변수 · 한 줄에 KEY=VALUE')}<textarea id={`${fieldId}-env`} name="container-env" rows={3} value={draft.containerEnv} placeholder="MODE=dev" onChange={event => setDraft({ ...draft, containerEnv: event.target.value })} /></label>
        <p className="container-hint">{ui('설정이나 연결된 이미지가 바뀌면 다음 시작 때 컨테이너를 새로 만듭니다.')}</p>
        <div className="container-actions"><button type="submit" data-object-action="container">{ui('저장')}</button><button type="button" className="is-quiet" data-object-action="container" onClick={() => setDraft(null)}>{ui('취소')}</button></div>
      </form> : <>
        <dl className="container-facts">
          <div><dt>{ui('이미지')}</dt><dd data-empty={links.length === 0 ? 'true' : undefined}>{imageText}</dd></div>
          {runningNow && state?.image && <div><dt>{ui('실행 환경')}</dt><dd><code>{state.image}</code></dd></div>}
          <div><dt>{ui('명령')}</dt><dd>{item.containerCommand ? <code>{item.containerCommand}</code> : ui('이미지 기본 명령')}</dd></div>
          <ContainerNetworks item={item} view={networkView} />
          {state?.status === 'exited' && Number.isInteger(state.exitCode) && <div><dt>{ui('종료 코드')}</dt><dd>{state.exitCode}</dd></div>}
        </dl>
        {!links.length && <p className="container-hint">{ui('이미지 객체나 코드 객체, 코드를 빌드하는 프레임을 이 컨테이너에 연결하면 시작할 때 그 이미지로 환경을 구축합니다.')}</p>}
        {state?.status === 'vm-stopped' && <p className="container-hint">{ui('캔버스 VM이 유휴 상태로 종료되어 컨테이너도 멈췄습니다. 다시 시작할 수 있습니다.')}</p>}
        <div className="container-actions">
          <button type="button" data-object-action="container" disabled={!canExecute || !store?.openKubernetes} onClick={() => store.openKubernetes(id)}>Kubernetes</button>
          {cancellable
            ? <button type="button" data-object-action="container" disabled={!canExecute || busy === 'stop'} onClick={() => act('stop', () => controller.stop(id), true)}><Icon name="close" size={13} /><span>{ui(busy === 'stop' ? '취소 중…' : '취소')}</span></button>
            : runningNow
            ? <button type="button" data-object-action="container" disabled={!canExecute || working} onClick={() => act('stop', () => controller.stop(id))}><Icon name="pause" size={13} /><span>{ui(busy === 'stop' || state?.job === 'stopping' ? '중지 중…' : '중지')}</span></button>
            : <button type="button" className="is-primary" data-object-action="container" disabled={!canExecute || working || links.length !== 1} onClick={() => act('start', () => controller.start(id))}><Icon name="play" size={13} /><span>{ui(working ? '준비 중…' : '시작')}</span></button>}
          <button type="button" className="is-quiet" data-object-action="container" disabled={!canExecute || Boolean(busy) || !state} onClick={showLogs}>{ui('로그')}</button>
          <button type="button" className="is-quiet" data-object-action="container" disabled={!canExecute || !runningNow} aria-pressed={panel === 'exec'} onClick={() => setPanel(panel === 'exec' ? null : 'exec')}>{ui('명령 실행')}</button>
          {!readOnly && <button type="button" className="is-quiet" data-object-action="container" disabled={Boolean(busy)} onClick={() => setDraft({ containerName: item.containerName || '', containerCommand: item.containerCommand || '', containerEnv: item.containerEnv || '' })}>{ui('설정')}</button>}
          {!readOnly && <button type="button" className="is-danger" data-object-action="container" disabled={!canExecute || working || !state} onClick={() => { if (globalThis.confirm?.(ui('컨테이너와 그 안의 변경 사항을 삭제할까요? 이미지는 유지됩니다.')) !== false) void act('remove', () => controller.remove(id)); }}>{ui('삭제')}</button>}
        </div>
        {panel === 'exec' && <form className="container-exec" onSubmit={runCommand}>
          <input id={`${fieldId}-exec`} name="container-exec" aria-label={ui('컨테이너에서 실행할 명령')} maxLength={4096} value={command} placeholder="ls -la /" onChange={event => setCommand(event.target.value)} />
          <button type="submit" data-object-action="container" disabled={!canExecute || !command.trim() || Boolean(busy)}>{ui(busy === 'exec' ? '실행 중…' : '실행')}</button>
        </form>}
        {panel === 'exec' && result && <pre className="container-output" aria-label={ui('명령 출력')}>{stripAnsi(result.output) || ui('출력 없음')}{result.timedOut ? '\n' + ui('시간 제한(15초)으로 중단되었습니다.') : result.exitCode ? '\n' + ui('종료 코드') + ': ' + result.exitCode : ''}</pre>}
        {panel === 'logs' && <pre className="container-output" aria-label={ui('컨테이너 로그')}>{logs || ui('로그 없음')}</pre>}
      </>}
      {error && <p className="container-error" role="alert">{errorText(error)}</p>}
    </div>
    <footer>{ui('캔버스 VM 안의 격리된 컨테이너 · Docker 호환')}</footer>
  </section>;
}
