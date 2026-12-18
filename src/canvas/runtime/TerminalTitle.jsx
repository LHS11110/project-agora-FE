import { useId, useState } from 'react';
import Icon from '../../components/Icon.jsx';
import CanvasManagementDialog from '../../components/canvas/CanvasManagementDialog.jsx';
import { ui } from '../../i18n/locale.js';

// Keep the prefix in the plain title so copies and Canvas as Code retain it.
const icons = ['💻', '🚀', '🐳', '🐧', '🐍', '📦', '🗄️', '🌐', '⚙️', '🔧', '🧪', '📋'];

function TitleEditor({ title, fallback, theme, onChange, onClose }) {
  const id = useId();
  const prefix = icons.find(icon => title === icon || title.startsWith(icon + ' ')) || '';
  const [icon, setIcon] = useState(prefix);
  const [name, setName] = useState(title.slice(prefix.length).trim());
  const [error, setError] = useState(false);
  const save = event => {
    event.preventDefault();
    const next = [icon, name.trim()].filter(Boolean).join(' ');
    if (next !== title && onChange({ title: next }) === false) {
      setError(true);
      return;
    }
    onClose();
  };
  return (
    <CanvasManagementDialog titleId={id} theme={theme} onClose={onClose}>
      <form data-object-action="terminal-title-editor" className="terminal-title-form" onSubmit={save}
        onPointerDown={e => e.stopPropagation()} onClick={e => e.stopPropagation()}
        onDoubleClick={e => e.stopPropagation()}>
        <h2 id={id}>{ui('터미널 이름 변경')}</h2>
        <label>
          {ui('터미널 이름')}
          <span className="terminal-title-field">
            {icon && <span aria-hidden="true">{icon}</span>}
            <input name="terminal-title" value={name} maxLength={80} placeholder={fallback}
              onChange={e => setName(e.target.value)} onFocus={e => e.target.select()} />
          </span>
        </label>
        <div role="group" aria-label={ui('터미널 아이콘')} className="terminal-title-icons">
          {['', ...icons].map(value => (
            <button key={value} type="button" aria-pressed={value === icon}
              onClick={() => setIcon(value)}>{value || ui('없음')}</button>
          ))}
        </div>
        {error && <span role="alert">{ui('터미널 이름을 저장하지 못했습니다.')}</span>}
        <div className="terminal-title-actions">
          <button type="button" onClick={onClose}>{ui('취소')}</button>
          <button type="submit">{ui('저장')}</button>
        </div>
      </form>
    </CanvasManagementDialog>
  );
}

export default function TerminalTitle({ title = '', fallback, onChange }) {
  const [theme, setTheme] = useState(null);
  const open = event => {
    event.stopPropagation();
    setTheme(event.currentTarget.closest('[data-theme]')?.dataset.theme || 'light');
  };
  const label = title || fallback;
  return (
    <>
      <strong title={label} onDoubleClick={onChange ? open : undefined}>{label}</strong>
      {onChange && <button type="button" data-object-action="terminal-title"
        title={ui('터미널 이름 변경')} aria-label={ui('터미널 이름 변경')}
        onPointerDown={event => event.stopPropagation()} onClick={open}>
        <Icon name="pen" size={13} />
      </button>}
      {theme && onChange && <TitleEditor title={title} fallback={fallback} theme={theme}
        onChange={onChange} onClose={() => setTheme(null)} />}
    </>
  );
}
