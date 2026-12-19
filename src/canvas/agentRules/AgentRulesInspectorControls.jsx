import { useId } from 'react';
import Icon from '../../components/Icon.jsx';
import { ui } from '../../i18n/locale.js';
import { useUiLocale } from '../../i18n/useUiLocale.js';
import { createRuleTemplate } from './agentRulesFormats.js';
import {
  DEFAULT_AGENT_RULES_ROOT,
  MAX_AGENT_RULES_TITLE,
  buildAgentRulesPatch,
  isValidRuleRoot,
  normalizeRulePath,
  readAgentRulesData,
  upsertRuleFile,
} from './agentRulesModel.js';

export default function AgentRulesInspectorControls({
  id,
  item,
  onChange,
  onOpenInIde,
}) {
  useUiLocale();
  const fieldId = useId();
  const rulesData = readAgentRulesData(item);
  const files = rulesData.files;
  const fileCount = files.filter(e => e.kind === 'file').length;
  const folderCount = files.filter(e => e.kind === 'folder').length;
  const defaultMode = rulesData.defaultMode;
  const emitPatch = patch => onChange?.(buildAgentRulesPatch(item, patch));

  const quickAddFile = (tpl, baseName, ext, mode) => {
    let idx = 1;
    let candidate = `/rules/${baseName}${ext}`;
    while (files.some(e => e.path === candidate)) {
      idx++;
      candidate = `/rules/${baseName}-${idx}${ext}`;
    }
    const nextFiles = upsertRuleFile(files, candidate, createRuleTemplate(tpl, baseName), mode);
    emitPatch({ agentRulesFiles: nextFiles, agentRulesActivePath: candidate });
  };

  return (
    <section className="inspector-section">
      <strong className="inspector-label">{ui('에이전트 규칙 설정')}</strong>
      <label className="inspector-field-stack">
        <span>{ui('규칙 세트 이름')}</span>
        <input
          id={`${fieldId}-rules-title`}
          type="text"
          maxLength={MAX_AGENT_RULES_TITLE}
          value={rulesData.title || ''}
          placeholder={ui('에이전트 규칙')}
          aria-label={ui('규칙 세트 이름')}
          onChange={e => emitPatch({ agentRulesTitle: e.target.value.slice(0, MAX_AGENT_RULES_TITLE) })}
        />
      </label>

      <label className="inspector-field-stack">
        <span>{ui('VM 동기화 루트 경로')}</span>
        <input
          id={`${fieldId}-rules-root`}
          type="text"
          defaultValue={rulesData.root || DEFAULT_AGENT_RULES_ROOT}
          placeholder="/.agents/rules"
          aria-label={ui('VM 동기화 루트 경로')}
          onBlur={e => {
            const normalized = normalizeRulePath(e.target.value || DEFAULT_AGENT_RULES_ROOT);
            if (isValidRuleRoot(normalized)) emitPatch({ agentRulesRoot: normalized });
          }}
        />
      </label>

      <div className="inspector-field-row">
        <span>{ui('기본 마크다운 형식')}</span>
        <div className="inspector-segmented">
          <button
            type="button"
            className={defaultMode === 'matrix' ? 'is-active' : ''}
            onClick={() => emitPatch({ agentRulesDefaultMode: 'matrix' })}
          >
            {ui('행렬')}
          </button>
          <button
            type="button"
            className={defaultMode === 'prose' ? 'is-active' : ''}
            onClick={() => emitPatch({ agentRulesDefaultMode: 'prose' })}
          >
            {ui('평문')}
          </button>
        </div>
      </div>

      <div className="inspector-field-stack">
        <span>{ui('빠른 규칙 문서 추가')}</span>
        <div className="ar-inspector-quick-grid">
          <button type="button" className="inspector-secondary-action" onClick={() => quickAddFile('markdown-matrix', 'requirements', '.md', 'matrix')}>
            + {ui('행렬 (.md)')}
          </button>
          <button type="button" className="inspector-secondary-action" onClick={() => quickAddFile('markdown-prose', 'guide', '.md', 'prose')}>
            + {ui('평문 (.md)')}
          </button>
          <button type="button" className="inspector-secondary-action" onClick={() => quickAddFile('json', 'config', '.json')}>
            + JSON
          </button>
          <button type="button" className="inspector-secondary-action" onClick={() => quickAddFile('yaml', 'policy', '.yaml')}>
            + YAML
          </button>
          <button type="button" className="inspector-secondary-action" onClick={() => quickAddFile('xml', 'schema', '.xml')}>
            + XML
          </button>
        </div>
      </div>

      {onOpenInIde && (
        <button
          type="button"
          className="inspector-secondary-action"
          onClick={() => onOpenInIde(id, rulesData.activePath || '')}
        >
          <Icon name="code" size={14} />
          <span>{ui('IDE 페이지에서 편집')}</span>
        </button>
      )}

      <small className="inspector-hint">
        {ui('폴더 {folders}개 · 파일 {files}개 · MCP 리소스 canvas://agent-rules 및 도구 canvas_agent_rules로 접근할 수 있습니다.', {
          folders: folderCount,
          files: fileCount,
        })}
      </small>
    </section>
  );
}
