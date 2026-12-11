import Icon from '../../components/Icon.jsx';
import { ui } from '../../i18n/locale.js';
import { useUiLocale } from '../../i18n/useUiLocale.js';
import './management-terminal.css';

export default function ManagementTerminalLauncher({
  open,
  bridgeConnected,
  vmConnected,
  disabled,
  onClick,
}) {
  useUiLocale();
  const statusLabel = bridgeConnected
    ? ui('MCP 브리지 연결됨')
    : vmConnected
      ? ui('VM 관리 셸 연결됨')
      : ui('MCP · 캔버스 관리');

  return (
    <button
      type="button"
      className={`canvas-terminal-launcher${bridgeConnected || vmConnected ? ' is-connected' : ''}${open ? ' is-open' : ''}`}
      disabled={disabled}
      onClick={onClick}
      aria-label={ui('관리 터미널')}
      aria-expanded={open}
      aria-controls="canvas-management-terminal"
      title={`${ui('관리 터미널')} (Ctrl+\`)`}
    >
      <span className="canvas-terminal-launcher-mark" aria-hidden="true">
        <Icon name="terminal" size={18} />
      </span>
      <span>
        <strong>{ui('관리 터미널')}</strong>
        <small>{statusLabel}</small>
      </span>
      <span className="canvas-terminal-launcher-dot" aria-hidden="true" />
    </button>
  );
}
