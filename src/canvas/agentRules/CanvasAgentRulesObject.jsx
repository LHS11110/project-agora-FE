import { useCallback, useMemo, useState, useSyncExternalStore } from 'react';
import Icon from '../../components/Icon.jsx';
import { ui } from '../../i18n/locale.js';
import { useUiLocale } from '../../i18n/useUiLocale.js';
import AgentRulesTreePanel from './AgentRulesTreePanel.jsx';
import AgentRulesVisualEditor from './AgentRulesVisualEditor.jsx';
import {
  DEFAULT_AGENT_RULES_ROOT,
  createRuleFolder,
  deleteRuleEntry,
  findRuleEntry,
  joinRulePath,
  normalizeAgentRulesFiles,
  renameRuleEntry,
  upsertRuleFile,
} from './agentRulesModel.js';
import './agent-rules.css';

const stop = event => event.stopPropagation();
const EMPTY_IDE = { connected: false };

/**
 * Canvas Agent Rules Object — structured directory/file authoring studio for CLI
 * and AI agent rules (Markdown Prose & Matrix Requirements, JSON, YAML, XML, TXT).
 * Renders crisp static HTML while idle so the WebGPU object pipeline draws it with
 * 0 DOM, and activates full Visual + Monaco IDE editing on single selection.
 */
export default function CanvasAgentRulesObject({
  id,
  item,
  store,
  selected = false,
  readOnly = false,
  onChange,
}) {
  useUiLocale();
  const ideStore = store?.ide || null;
  const subscribeIde = useCallback(fn => (ideStore ? ideStore.subscribe(fn) : () => {}), [ideStore]);
  const getIdeSnapshot = useCallback(() => (ideStore ? ideStore.getSnapshot() : EMPTY_IDE), [ideStore]);
  const ideState = useSyncExternalStore(subscribeIde, getIdeSnapshot, getIdeSnapshot);

  const files = useMemo(() => normalizeAgentRulesFiles(item?.agentRulesFiles), [item?.agentRulesFiles]);
  const fileCount = useMemo(() => files.filter(e => e.kind === 'file').length, [files]);
  const activePath = useMemo(() => {
    const requested = item?.agentRulesActivePath;
    if (requested && findRuleEntry(files, requested)?.kind === 'file') return requested;
    return files.find(e => e.kind === 'file')?.path || '';
  }, [files, item?.agentRulesActivePath]);
  const activeEntry = useMemo(() => findRuleEntry(files, activePath), [files, activePath]);

  const [syncing, setSyncing] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  const patchItem = useCallback(patch => {
    if (readOnly || !onChange) return;
    onChange(id, patch);
  }, [id, onChange, readOnly]);

  const handleSelectFile = useCallback(nextPath => {
    setError('');
    patchItem({ agentRulesActivePath: nextPath });
  }, [patchItem]);

  const handleCreateFile = useCallback((targetPath, content, mode) => {
    try {
      setError('');
      const nextFiles = upsertRuleFile(files, targetPath, content, mode);
      patchItem({ agentRulesFiles: nextFiles, agentRulesActivePath: targetPath });
    } catch (err) {
      setError(err?.message || ui('파일을 생성할 수 없습니다.'));
    }
  }, [files, patchItem]);

  const handleCreateFolder = useCallback(folderPath => {
    try {
      setError('');
      const nextFiles = createRuleFolder(files, folderPath);
      patchItem({ agentRulesFiles: nextFiles });
    } catch (err) {
      setError(err?.message || ui('폴더를 생성할 수 없습니다.'));
    }
  }, [files, patchItem]);

  const handleRenameEntry = useCallback((oldPath, newPath) => {
    try {
      setError('');
      const nextFiles = renameRuleEntry(files, oldPath, newPath);
      let nextActive = activePath;
      if (activePath === oldPath) nextActive = newPath;
      else if (activePath.startsWith(`${oldPath}/`)) nextActive = `${newPath}${activePath.slice(oldPath.length)}`;
      patchItem({ agentRulesFiles: nextFiles, agentRulesActivePath: nextActive });
    } catch (err) {
      setError(err?.message || ui('이름을 변경할 수 없습니다.'));
    }
  }, [files, activePath, patchItem]);

  const handleDeleteEntry = useCallback(targetPath => {
    try {
      setError('');
      const nextFiles = deleteRuleEntry(files, targetPath);
      const stillValid = nextFiles.some(e => e.kind === 'file' && e.path === activePath);
      const nextActive = stillValid ? activePath : (nextFiles.find(e => e.kind === 'file')?.path || '');
      patchItem({ agentRulesFiles: nextFiles, agentRulesActivePath: nextActive });
    } catch (err) {
      setError(err?.message || ui('항목을 삭제할 수 없습니다.'));
    }
  }, [files, activePath, patchItem]);

  const handleChangeContent = useCallback(nextContent => {
    if (!activePath || readOnly) return;
    try {
      const nextFiles = upsertRuleFile(files, activePath, nextContent, activeEntry?.mode);
      patchItem({ agentRulesFiles: nextFiles });
    } catch (err) {
      setError(err?.message || ui('규칙 내용을 저장할 수 없습니다.'));
    }
  }, [files, activePath, activeEntry?.mode, readOnly, patchItem]);

  const handleChangeMode = useCallback(nextMode => {
    if (!activePath || readOnly) return;
    try {
      const nextFiles = upsertRuleFile(files, activePath, activeEntry?.content ?? '', nextMode);
      patchItem({ agentRulesFiles: nextFiles });
    } catch {
      /* Ignore transient mode update errors. */
    }
  }, [files, activePath, activeEntry?.content, readOnly, patchItem]);

  const handleSyncToVm = useCallback(async () => {
    if (!ideStore || !ideState.connected || readOnly) return;
    setSyncing(true);
    setError('');
    setNotice('');
    try {
      const root = item?.agentRulesRoot || DEFAULT_AGENT_RULES_ROOT;
      await ideStore.createFolder(root).catch(() => {});
      for (const entry of files) {
        const vmPath = joinRulePath(root, entry.path);
        if (entry.kind === 'folder') {
          await ideStore.createFolder(vmPath).catch(() => {});
        } else {
          await ideStore.createFile(vmPath, entry.content || '');
        }
      }
      setNotice(ui('VM 워크스페이스({root})에 동기화했습니다.', { root }));
      setTimeout(() => setNotice(''), 2600);
    } catch (err) {
      setError(err?.message || ui('VM 동기화에 실패했습니다.'));
    } finally {
      setSyncing(false);
    }
  }, [ideStore, ideState.connected, readOnly, item?.agentRulesRoot, files]);

  const rootLabel = item?.agentRulesRoot || DEFAULT_AGENT_RULES_ROOT;

  return (
    <section
      className={`canvas-agent-rules-object${selected ? ' is-selected' : ''}`}
      data-rules-role="agent-rules"
    >
      <header className="ar-header">
        <div className="ar-title-group">
          <span className="ar-mark" aria-hidden="true"><Icon name="shield" size={14} /></span>
          <strong className="ar-title">{item?.agentRulesTitle || ui('에이전트 규칙')}</strong>
          <span className="ar-root-pill" title={rootLabel}>{rootLabel}</span>
          <span className="ar-count-pill">{ui('{count}개 파일', { count: fileCount })}</span>
          <span className="ar-mcp-pill" title={ui('MCP 서버에서 canvas://agent-rules 및 canvas_agent_rules로 접근 가능')}>MCP</span>
        </div>

        <div className="ar-header-actions" data-object-action="agent-rules" onPointerDown={stop}>
          {selected && !readOnly && ideStore && ideState.connected && (
            <button
              type="button"
              className="ar-hdr-btn"
              disabled={syncing}
              title={ui('규칙 디렉터리를 VM /workspace에 동기화')}
              onClick={handleSyncToVm}
            >
              {ui(syncing ? '동기화 중…' : 'VM 동기화')}
            </button>
          )}
          {store?.openIdeService && (
            <button
              type="button"
              className="ar-hdr-btn is-primary"
              title={ui('IDE 페이지에서 규칙 디렉터리와 에디터 열기')}
              onClick={() => store.openIdeService('', { ideTab: 'rules', rulesObjectId: id, rulesPath: activePath })}
            >
              {ui('전체 IDE')}
            </button>
          )}
        </div>
      </header>

      {(error || notice) && (
        <div className={`ar-status-banner${error ? ' is-error' : ''}`} role="status">
          <span>{error || notice}</span>
          {selected && (
            <button type="button" onClick={() => { setError(''); setNotice(''); }} aria-label={ui('닫기')}>×</button>
          )}
        </div>
      )}

      <div
        className="ar-body"
        data-object-action="agent-rules"
        onPointerDown={event => {
          if (selected || event.target.closest('button,input,textarea,select,form')) stop(event);
        }}
        onKeyDown={event => {
          if (selected) stop(event);
        }}
        onDoubleClick={stop}
        onWheel={event => {
          if (selected) stop(event);
        }}
      >
        <AgentRulesTreePanel
          files={files}
          activePath={activePath}
          interactive={selected}
          readOnly={readOnly}
          onSelectFile={handleSelectFile}
          onCreateFile={handleCreateFile}
          onCreateFolder={handleCreateFolder}
          onRenameEntry={handleRenameEntry}
          onDeleteEntry={handleDeleteEntry}
        />

        <div className="ar-editor-pane">
          <AgentRulesVisualEditor
            path={activePath}
            content={activeEntry?.content ?? ''}
            mode={activeEntry?.mode}
            interactive={selected}
            readOnly={readOnly}
            compact
            onChangeContent={handleChangeContent}
            onChangeMode={handleChangeMode}
          />
        </div>
      </div>
    </section>
  );
}
