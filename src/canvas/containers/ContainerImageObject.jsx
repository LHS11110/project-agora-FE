import { useEffect, useId, useRef, useState } from 'react';
import Icon from '../../components/Icon.jsx';
import { ui } from '../../i18n/locale.js';
import { useUiLocale } from '../../i18n/useUiLocale.js';
import { CANCELLABLE_JOBS, IMAGE_PHASE_LABELS, errorText, formatBytes, imageLabel, imagePhase, isBusy, validateImage } from './containerModel.js';
import './containers.css';

const stop = event => event.stopPropagation();

/** An image a container can start from: a registry name or a Dockerfile built in the VM. */
export default function ContainerImageObject({ id, item, store, selected = false, readOnly = false, canExecute = false, onChange }) {
  useUiLocale();
  const fieldId = useId();
  const controller = store?.containers;
  const state = item.imageState || null;
  const phase = imagePhase(state);
  const dockerfile = item.imageSource === 'dockerfile';
  const [busy, setBusy] = useState(''), [message, setMessage] = useState(''), [draft, setDraft] = useState(null);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => { if (!selected) setDraft(null); }, [selected]);

  const act = async (label, action, instead = false) => {
    if (busy && !instead || !controller) return;
    setBusy(label); setMessage('');
    try { await action(); } catch (error) { if (mounted.current) setMessage(error.message); }
    finally { if (mounted.current) setBusy(''); }
  };
  const save = event => {
    event.preventDefault();
    const next = { imageSource: draft.imageSource, imageName: draft.imageName.trim().slice(0, 255), dockerfile: draft.dockerfile.slice(0, 65536) };
    const invalid = validateImage(next);
    if (invalid) { setMessage(invalid); return; }
    // A different image is not prepared yet, wherever the previous one was.
    if (onChange?.(id, { ...next, imageState: null }) !== false) { setDraft(null); setMessage(''); }
  };

  const working = isBusy(state) || Boolean(busy);
  const invalid = validateImage(item);
  const error = message || (state?.job === 'error' ? state.error : '');
  return <section className="canvas-container-object canvas-container-image-object" data-image-phase={phase} aria-busy={working}>
    <header>
      <span className="container-mark is-image" aria-hidden="true"><Icon name="layers" size={16} /></span>
      <strong>{ui('이미지')}</strong>
      <span className="container-status" data-phase={phase} role="status">{ui(IMAGE_PHASE_LABELS[phase] || phase)}</span>
    </header>
    <div className="container-body" data-object-action="container-image" onPointerDown={event => { if (selected || event.target.closest('button,input,textarea,form,select')) stop(event); }} onKeyDown={stop} onDoubleClick={stop} onWheel={event => { if (selected) stop(event); }}>
      {draft ? <form className="container-settings" onSubmit={save}>
        <fieldset className="container-source">
          <legend>{ui('이미지 방식')}</legend>
          <label><input type="radio" id={`${fieldId}-registry`} name={`${fieldId}-source`} checked={draft.imageSource !== 'dockerfile'} onChange={() => setDraft({ ...draft, imageSource: 'registry' })} />{ui('레지스트리')}</label>
          <label><input type="radio" id={`${fieldId}-dockerfile`} name={`${fieldId}-source`} checked={draft.imageSource === 'dockerfile'} onChange={() => setDraft({ ...draft, imageSource: 'dockerfile' })} />Dockerfile</label>
        </fieldset>
        {draft.imageSource === 'dockerfile'
          ? <label>Dockerfile<textarea id={`${fieldId}-file`} name="image-dockerfile" className="container-code" rows={7} spellCheck={false} value={draft.dockerfile} onChange={event => setDraft({ ...draft, dockerfile: event.target.value })} /></label>
          : <label>{ui('이미지 이름 · 예: python:3.12-slim, ghcr.io/owner/app:1')}<input id={`${fieldId}-name`} name="image-name" maxLength={255} spellCheck={false} value={draft.imageName} placeholder="python:3.12-slim" onChange={event => setDraft({ ...draft, imageName: event.target.value })} /></label>}
        <p className="container-hint">{ui('이 Dockerfile의 COPY·ADD에는 로컬 파일이 없습니다. 코드를 함께 넣으려면 프레임의 코드 빌드 기능을 쓰세요.')}</p>
        <div className="container-actions"><button type="submit" data-object-action="container-image">{ui('저장')}</button><button type="button" className="is-quiet" data-object-action="container-image" onClick={() => setDraft(null)}>{ui('취소')}</button></div>
      </form> : <>
        <dl className="container-facts">
          <div><dt>{ui('방식')}</dt><dd>{dockerfile ? 'Dockerfile' : ui('레지스트리')}</dd></div>
          <div><dt>{ui('이미지')}</dt><dd><code>{imageLabel(item) || ui('이름 없는 이미지')}</code></dd></div>
          {phase === 'ready' && state?.size > 0 && <div><dt>{ui('크기')}</dt><dd>{formatBytes(state.size)}</dd></div>}
        </dl>
        {dockerfile && <pre className="container-output container-dockerfile" aria-label="Dockerfile">{String(item.dockerfile || '').split('\n').slice(0, 12).join('\n')}</pre>}
        <div className="container-actions">
          {CANCELLABLE_JOBS.has(state?.job) && !readOnly ? <button type="button" data-object-action="container-image" disabled={!canExecute || busy === 'remove'} onClick={() => act('remove', () => controller.removeImage(id), true)}><Icon name="close" size={13} /><span>{ui('취소')}</span></button>
          : <button type="button" className="is-primary" data-object-action="container-image" disabled={!canExecute || working || Boolean(invalid) || phase === 'ready'} onClick={() => act('prepare', () => controller.prepareImage(id))}><Icon name={dockerfile ? 'settings' : 'download'} size={13} /><span>{ui(busy === 'remove' || state?.job === 'removing' ? '삭제 중…' : working ? (dockerfile ? '빌드 중…' : '내려받는 중…') : dockerfile ? '빌드' : '내려받기')}</span></button>}
          {!readOnly && <button type="button" className="is-quiet" data-object-action="container-image" disabled={Boolean(busy)} onClick={() => setDraft({ imageSource: item.imageSource === 'dockerfile' ? 'dockerfile' : 'registry', imageName: item.imageName || '', dockerfile: item.dockerfile || '' })}>{ui('설정')}</button>}
          {!readOnly && <button type="button" className="is-danger" data-object-action="container-image" disabled={!canExecute || working || phase !== 'ready'} onClick={() => act('remove', () => controller.removeImage(id))}>{ui('VM에서 삭제')}</button>}
        </div>
        {invalid && !readOnly && <p className="container-hint">{ui(invalid)}</p>}
      </>}
      {error && <p className="container-error" role="alert">{errorText(error)}</p>}
    </div>
    <footer>{ui('컨테이너 객체에 연결하면 그 컨테이너가 이 이미지로 시작합니다.')}</footer>
  </section>;
}
