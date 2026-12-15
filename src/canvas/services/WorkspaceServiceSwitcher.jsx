import { ui } from '../../i18n/locale.js';
import { useUiLocale } from '../../i18n/useUiLocale.js';
import Icon from '../../components/Icon.jsx';
import { WORKSPACE_SERVICES } from './workspaceServices.js';
import './workspace-services.css';

export default function WorkspaceServiceSwitcher({
  activeService = 'canvas',
  onSelect,
  badges = {},
  compact = false,
}) {
  useUiLocale();
  return (
    <nav
      className={`workspace-service-switcher${compact ? ' is-compact' : ''}`}
      aria-label={ui('워크스페이스 서비스 전환')}
      role="tablist"
    >
      {WORKSPACE_SERVICES.map(service => {
        const active = activeService === service.id;
        const badge = badges[service.id];
        return (
          <button
            key={service.id}
            type="button"
            role="tab"
            data-service={service.id}
            aria-label={ui(service.label)}
            aria-selected={active}
            className={`workspace-service-tab${active ? ' is-active' : ''}`}
            title={`${ui(service.label)} (${service.shortcut})`}
            onClick={() => onSelect?.(service.id)}
          >
            <Icon name={service.icon} size={15} />
            <span className="workspace-service-tab-label">{ui(service.label)}</span>
            {badge?.live && <i className="workspace-service-live-dot" aria-hidden="true" />}
            {badge?.count > 0 && (
              <span className={`workspace-service-badge${badge.tone ? ` is-${badge.tone}` : ''}`}>
                {badge.count > 99 ? '99+' : badge.count}
              </span>
            )}
          </button>
        );
      })}
    </nav>
  );
}
