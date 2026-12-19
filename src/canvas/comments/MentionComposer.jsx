import { useId, useLayoutEffect, useRef, useState } from 'react';
import { ui } from '../../i18n/locale.js';
import { useUiLocale } from '../../i18n/useUiLocale.js';
import { mentionSuggestions, mentionToken } from './mentions.js';

export default function MentionComposer({
  value,
  onChange,
  onSubmit,
  participants,
  disabled,
  placeholder,
  label,
  canSubmit,
  onPaste,
  leadingAction = null,
  topSlot = null,
}) {
  useUiLocale();
  const fieldId = useId();
  const input = useRef(null);
  const pendingPosition = useRef(null);
  const composing = useRef(false);
  const [cursor, setCursor] = useState(0);
  const [dismissed, setDismissed] = useState(false);
  const [selected, setSelected] = useState(0);
  const suggestions = !dismissed && mentionSuggestions(value, cursor, participants);
  const submittable = typeof canSubmit === 'boolean' ? canSubmit : Boolean(value.trim());

  useLayoutEffect(() => {
    if (pendingPosition.current == null) return;
    const position = pendingPosition.current;
    pendingPosition.current = null;
    input.current?.focus();
    input.current?.setSelectionRange(position, position);
  }, [value]);

  const choose = person => {
    const token = `${mentionToken(person)} `;
    const position = suggestions.start + token.length;
    const el = input.current;
    // Use execCommand('insertText') when supported so native textarea Ctrl+Z undo history survives mention insertion.
    if (el && typeof document.execCommand === 'function') {
      try {
        el.focus();
        el.setSelectionRange(suggestions.start, suggestions.end);
        if (document.execCommand('insertText', false, token)) {
          pendingPosition.current = position;
          setCursor(position);
          setDismissed(true);
          setSelected(0);
          return;
        }
      } catch { /* fall back to controlled update */ }
    }
    const next = value.slice(0, suggestions.start) + token + value.slice(suggestions.end);
    pendingPosition.current = position;
    onChange(next); setCursor(position); setDismissed(true); setSelected(0);
  };

  return <form className="mention-composer" onSubmit={event => { event.preventDefault(); if (!disabled && !composing.current && submittable) onSubmit(event); }}>
    {topSlot}
    <div className="mention-composer-row">
      {leadingAction}
      <div className="mention-input-wrap"><textarea ref={input} id={`${fieldId}-message`} name="mention-message" rows="2" aria-label={ui(label)} placeholder={ui(placeholder)} value={value} disabled={disabled}
        onCompositionStart={() => { composing.current = true; }}
        onCompositionEnd={() => { composing.current = false; }}
        onChange={event => { onChange(event.target.value); setCursor(event.target.selectionStart); setDismissed(false); setSelected(0); }}
        onSelect={event => setCursor(event.target.selectionStart)}
        onPaste={onPaste}
        onKeyDown={event => {
          // IME Enter confirms a syllable/candidate; it must not send or choose a mention.
          if (composing.current || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 || event.keyCode === 229) return;
          if (event.repeat && event.key === 'Enter') { event.preventDefault(); return; }
          if (suggestions && event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setDismissed(true); }
          else if (suggestions && ['ArrowDown', 'ArrowUp'].includes(event.key)) { event.preventDefault(); setSelected(current => (current + (event.key === 'ArrowDown' ? 1 : -1) + suggestions.matches.length) % suggestions.matches.length); }
          else if (suggestions && (event.key === 'Enter' || event.key === 'Tab')) { event.preventDefault(); choose(suggestions.matches[selected % suggestions.matches.length]); }
          else if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); event.currentTarget.form.requestSubmit(); }
        }} />
        {suggestions && <div className="mention-suggestions" role="listbox" aria-label={ui('멘션할 사용자')}>
          {suggestions.matches.map((person, index) => <button type="button" role="option" aria-selected={index === selected} key={mentionToken(person)} onMouseDown={event => event.preventDefault()} onClick={() => choose(person)}>{mentionToken(person)}</button>)}
        </div>}
      </div><div className="mention-compose-actions"><span>{ui('@로 멘션 · Enter 전송 · Shift + Enter 줄바꿈')}</span><button type="submit" disabled={disabled || !submittable}>{ui('전송')}</button></div>
    </div>
  </form>;
}
