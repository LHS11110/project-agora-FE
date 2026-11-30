import { useEffect, useId, useRef, useState } from 'react';
import { ui } from '../../i18n/locale.js';
import { useUiLocale } from '../../i18n/useUiLocale.js';
import { inspectShareUrl } from '../../components/shareMedia.js';
import '../content/unified-content.css';

export default function LinkUrlControls({ item, disabled = false, onSubmit }) {
  useUiLocale();
  const fieldId = useId();
  const input = useRef(null);
  const [draft, setDraft] = useState(item.url || '');
  const [error, setError] = useState('');
  // Follow remote edits unless the user is typing in the field.
  useEffect(() => { if (document.activeElement !== input.current) { setDraft(item.url || ''); setError(''); } }, [item.url]);
  const submit = event => {
    event.preventDefault();
    if (disabled) return;
    if (!inspectShareUrl(draft)) { setError(ui('https://로 시작하는 올바른 주소를 입력해주세요.')); return; }
    setError('');
    if (onSubmit(draft) === false) setError(ui('링크를 바꾸지 못했어요. 연결 상태와 편집 권한을 확인해주세요.'));
    else input.current?.blur();
  };
  const unchanged = (inspectShareUrl(draft)?.url || draft.trim()) === item.url;
  return <form className="inspector-section connector-label-controls link-url-controls" onSubmit={submit}>
    <strong className="inspector-label">{ui('링크 주소')}</strong>
    <label>{ui('주소')}<input ref={input} id={`${fieldId}-url`} name="link-url" type="url" inputMode="url" autoComplete="url" spellCheck={false} value={draft} disabled={disabled} aria-invalid={Boolean(error)} aria-describedby={`${fieldId}-hint`} placeholder="https://" onChange={event => { setDraft(event.target.value); setError(''); }} onKeyDown={event => { if (event.key === 'Escape') { setDraft(item.url || ''); setError(''); event.currentTarget.blur(); } event.stopPropagation(); }} /></label>
    {error && <small className="form-error" role="alert">{error}</small>}
    <div className="link-url-actions"><button type="submit" className="inspector-secondary-action" disabled={disabled || unchanged || !draft.trim()}>{ui('링크 적용')}</button></div>
    <small id={`${fieldId}-hint`} className="inspector-hint">{ui('YouTube·동영상 주소를 넣으면 플레이어로, 그 밖의 주소는 웹 링크로 표시됩니다.')}</small>
  </form>;
}
