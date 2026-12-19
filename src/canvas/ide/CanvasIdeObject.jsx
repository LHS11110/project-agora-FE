import { useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import Icon from '../../components/Icon.jsx';
import { ui } from '../../i18n/locale.js';
import { useUiLocale } from '../../i18n/useUiLocale.js';
import {
  baseName,
  fileBadgeColor,
  formatCountdown,
  inferLanguageFromPath,
  isRunnableLanguage,
  runtimeLanguageFor,
  joinPath,
  normalizeIdePath,
} from './ideModel.js';
import { detectVizLanguageFromPath } from '../codeViz/codeVizEngine.js';
import './canvas-ide-object.css';

const stop = event => event.stopPropagation();
const MAX_IDLE_TREE_ROWS = 48;
const MAX_IDLE_PREVIEW_LINES = 60;

const EMPTY_IDE_STATE = {
  connected: false,
  idleTimeoutMs: 300_000,
  directories: {},
  loadingDirs: {},
  stagedSummary: {},
  openFiles: {},
  previewCache: {},
  revision: 0,
};

function flattenVisibleTree(rootPath, directories, expandedDirs, maxRows = 120) {
  const rows = [];
  const walk = (dirPath, depth) => {
    const entries = directories[dirPath] || [];
    for (const entry of entries) {
      if (rows.length >= maxRows) return;
      rows.push({ entry, depth });
      if (entry.type === 'directory' && expandedDirs.has(entry.path)) {
        walk(entry.path, depth + 1);
      }
    }
  };
  walk(rootPath, 0);
  return rows;
}

/**
 * Canvas IDE Object — renders VM `/workspace` directory tree, opens files into
 * the concurrency-locked collaborative staging area (Yjs), supports live editing
 * and saving, and renders purely static HTML while idle so the Canvas WebGPU
 * object pipeline (`WgpuCanvasRenderer`) draws it on the GPU.
 */
export default function CanvasIdeObject({
  id,
  item,
  store,
  selected = false,
  readOnly = false,
  canExecute = false,
  onChange,
}) {
  useUiLocale();
  const fieldId = useId();
  const ideStore = store?.ide || null;
  const subscribe = useCallback(
    fn => (ideStore ? ideStore.subscribe(fn) : () => {}),
    [ideStore],
  );
  const getSnapshot = useCallback(
    () => (ideStore ? ideStore.getSnapshot() : EMPTY_IDE_STATE),
    [ideStore],
  );
  const ideState = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

  const rootPath = normalizeIdePath(item.ideRootPath || '/');
  const persistedOpenPath = item.ideOpenPath ? normalizeIdePath(item.ideOpenPath) : '';
  const persistedTabs = useMemo(
    () => (Array.isArray(item.ideOpenTabs) ? item.ideOpenTabs.map(normalizeIdePath).filter(p => p && p !== '/') : []),
    [item.ideOpenTabs],
  );

  const [localPath, setLocalPath] = useState(persistedOpenPath);
  const [localTabs, setLocalTabs] = useState(persistedTabs);
  const [expandedDirs, setExpandedDirs] = useState(() => new Set([rootPath]));
  const [creating, setCreating] = useState(null); // null | { kind: 'file' | 'folder' }
  const [createName, setCreateName] = useState('');
  const [busyPath, setBusyPath] = useState('');
  const [execution, setExecution] = useState(null);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [clock, setClock] = useState(Date.now());
  const textareaRef = useRef(null);
  const gutterRef = useRef(null);
  const attemptedDirRef = useRef('');
  const attemptedFileRef = useRef('');

  useEffect(() => {
    setLocalPath(persistedOpenPath);
  }, [persistedOpenPath]);

  useEffect(() => {
    setLocalTabs(persistedTabs);
  }, [persistedTabs]);

  useEffect(() => {
    setExpandedDirs(prev => (prev.has(rootPath) ? prev : new Set([...prev, rootPath])));
  }, [rootPath]);

  useEffect(() => {
    if (!ideState.connected) {
      attemptedDirRef.current = '';
      attemptedFileRef.current = '';
    }
  }, [ideState.connected]);

  // Only tick countdown while actively selected so idle objects stay mutation-free for WebGPU capture.
  useEffect(() => {
    if (!selected) return undefined;
    setClock(Date.now());
    const timer = setInterval(() => setClock(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [selected]);

  // A passive canvas thumbnail must not boot the VM.
  useEffect(() => {
    if (!selected || !ideStore || !ideState.connected) return;
    if (ideState.directories[rootPath]) {
      attemptedDirRef.current = '';
      return;
    }
    if (ideState.loadingDirs[rootPath] || attemptedDirRef.current === rootPath) return;
    attemptedDirRef.current = rootPath;
    ideStore.listDirectory(rootPath).catch(err => {
      if (err?.message) setError(err.message);
    });
  }, [selected, ideStore, ideState.connected, ideState.directories, ideState.loadingDirs, rootPath]);

  const activePath = localPath || persistedOpenPath || localTabs[0] || '';
  const tabs = useMemo(() => {
    const list = [...localTabs];
    if (activePath && !list.includes(activePath)) list.unshift(activePath);
    return list.slice(0, 12);
  }, [localTabs, activePath]);

  const activeFile = activePath ? ideState.openFiles[activePath] : null;
  const activeSummary = activePath ? ideState.stagedSummary[activePath] : null;
  const activePreview = activePath ? ideState.previewCache[activePath] : null;
  const activeSession = activePath && ideStore ? ideStore.getSession(activePath) : null;

  // Sync open file preview:
  // - If someone has already staged `activePath`, attach to the live staged session.
  // - Otherwise load a read-only disk preview (do NOT auto-stage evicted/idle files!).
  useEffect(() => {
    if (!selected || !ideStore || !ideState.connected || !activePath) return;
    if (ideState.openFiles[activePath]) {
      attemptedFileRef.current = '';
      return;
    }
    const mode = ideState.stagedSummary[activePath] ? 'open' : 'preview';
    if (mode === 'preview' && ideState.previewCache[activePath]) {
      attemptedFileRef.current = '';
      return;
    }
    const attemptKey = `${mode}:${activePath}`;
    if (attemptedFileRef.current === attemptKey) return;
    attemptedFileRef.current = attemptKey;
    const task = mode === 'open' ? ideStore.openFile(activePath) : ideStore.loadPreview(activePath);
    task.catch(err => {
      if (err?.message) setError(err.message);
    });
  }, [selected, ideStore, ideState.connected, ideState.openFiles, ideState.stagedSummary, ideState.previewCache, activePath]);

  const persistSelection = useCallback((nextPath, nextTabs) => {
    setLocalPath(nextPath);
    setLocalTabs(nextTabs);
    if (!readOnly && onChange) {
      onChange(id, {
        ideOpenPath: nextPath,
        ideOpenTabs: nextTabs.slice(0, 16),
      });
    }
  }, [id, onChange, readOnly]);

  const handleOpenFile = useCallback(async path => {
    if (!ideStore) return;
    const clean = normalizeIdePath(path);
    setError('');
    setNotice('');
    setBusyPath(clean);
    const nextTabs = localTabs.includes(clean) ? localTabs : [...localTabs, clean].slice(-12);
    persistSelection(clean, nextTabs);
    try {
      await ideStore.openFile(clean);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusyPath('');
    }
  }, [ideStore, localTabs, persistSelection]);

  const handleCloseTab = useCallback((event, path) => {
    event.stopPropagation();
    const clean = normalizeIdePath(path);
    const nextTabs = tabs.filter(p => p !== clean);
    const nextPath = activePath === clean ? (nextTabs[nextTabs.length - 1] || '') : activePath;
    persistSelection(nextPath, nextTabs);
    ideStore?.releaseFile(clean);
  }, [activePath, ideStore, persistSelection, tabs]);

  const handleToggleDir = useCallback(async dirPath => {
    const clean = normalizeIdePath(dirPath);
    setExpandedDirs(prev => {
      const next = new Set(prev);
      if (next.has(clean)) next.delete(clean);
      else next.add(clean);
      return next;
    });
    if (ideStore && !ideState.directories[clean]) {
      try {
        await ideStore.listDirectory(clean);
      } catch (err) {
        setError(err.message);
      }
    }
  }, [ideStore, ideState.directories]);

  const handleRefresh = useCallback(async () => {
    if (!ideStore) return;
    attemptedDirRef.current = '';
    attemptedFileRef.current = '';
    setError('');
    try {
      await Promise.allSettled([
        ideStore.listDirectory(rootPath, { force: true }),
        ideStore.refreshStagingList(),
      ]);
      if (activePath && !ideState.openFiles[activePath] && !ideState.stagedSummary[activePath]) {
        await ideStore.loadPreview(activePath, { force: true });
      }
    } catch (err) {
      setError(err.message);
    }
  }, [ideStore, rootPath, activePath, ideState.openFiles, ideState.stagedSummary]);

  const handleSave = useCallback(async ({ force = false, unstage = false } = {}) => {
    if (!ideStore || !activePath || readOnly) return;
    setError('');
    setNotice('');
    try {
      await ideStore.saveFile(activePath, { force, unstage });
      setNotice(unstage ? ui('저장 후 스테이징 해제됨') : ui('VM 디스크에 저장됨'));
      setTimeout(() => setNotice(''), 2400);
    } catch (err) {
      setError(err.message);
    }
  }, [ideStore, activePath, readOnly]);

  const handleCreateSubmit = async event => {
    event.preventDefault();
    if (!ideStore || !creating || !createName.trim()) return;
    const target = joinPath(rootPath, createName.trim());
    setError('');
    try {
      if (creating.kind === 'folder') {
        await ideStore.createFolder(target);
      } else {
        await ideStore.createFile(target, '');
        await handleOpenFile(target);
      }
      setCreating(null);
      setCreateName('');
    } catch (err) {
      setError(err.message);
    }
  };

  const handleCodeChange = event => {
    if (!activeSession || readOnly) return;
    activeSession.applyLocalText(event.target.value);
  };

  const handleEditorKeyDown = event => {
    event.stopPropagation();
    if (event.nativeEvent?.isComposing || event.altKey) return;
    if (event.shiftKey && event.key === 'Enter' && canRun) {
      event.preventDefault();
      if (!event.repeat) void runFile();
      return;
    }
    if ((event.ctrlKey || event.metaKey) && (event.code === 'KeyS' || event.key.toLowerCase() === 's')) {
      event.preventDefault();
      void handleSave();
      return;
    }
    const isZ = event.code === 'KeyZ' || event.key.toLowerCase() === 'z';
    const isY = event.code === 'KeyY' || event.key.toLowerCase() === 'y';
    if (!readOnly && (event.ctrlKey || event.metaKey) && isZ && !event.shiftKey) {
      event.preventDefault();
      activeSession?.undo();
      return;
    }
    if (!readOnly && (event.ctrlKey || event.metaKey) && (isY || (event.shiftKey && isZ))) {
      event.preventDefault();
      activeSession?.redo();
      return;
    }
    if (event.key === 'Tab' && textareaRef.current && activeSession && !readOnly) {
      event.preventDefault();
      const el = textareaRef.current;
      const start = el.selectionStart;
      const end = el.selectionEnd;
      const value = el.value;
      const next = `${value.slice(0, start)}  ${value.slice(end)}`;
      activeSession.applyLocalText(next);
      requestAnimationFrame(() => {
        el.selectionStart = el.selectionEnd = start + 2;
      });
    }
  };

  const handleEditorScroll = event => {
    if (gutterRef.current) {
      gutterRef.current.scrollTop = event.currentTarget.scrollTop;
    }
  };

  const treeRows = useMemo(
    () => flattenVisibleTree(rootPath, ideState.directories, expandedDirs, selected ? 140 : MAX_IDLE_TREE_ROWS),
    [rootPath, ideState.directories, expandedDirs, selected],
  );

  const displayText = activeFile ? activeFile.text : (activePreview?.text ?? '');
  const isStaged = Boolean(activeFile || activeSummary);
  const isDirty = Boolean(activeFile?.dirty ?? activeSummary?.dirty);
  const isInteractiveEditor = Boolean(selected && !readOnly && activeFile && activeSession);
  const language = activePath ? inferLanguageFromPath(activePath) : '';
  const remainingMs = selected && activeFile?.expiresAt ? Math.max(0, activeFile.expiresAt - clock) : null;
  const stagedCount = Object.keys(ideState.stagedSummary || {}).length;

  const lines = useMemo(() => {
    const raw = String(displayText || '').split('\n');
    return isInteractiveEditor ? raw : raw.slice(0, MAX_IDLE_PREVIEW_LINES);
  }, [displayText, isInteractiveEditor]);

  const busy = Boolean(busyPath || activeFile?.saving);
  const hasSource = selected && activeFile && activeSession;
  const canRun = hasSource && canExecute && store?.executeTrace && isRunnableLanguage(language);
  const vizLanguage = hasSource && store?.openIdeService && detectVizLanguageFromPath(activePath);
  const result = execution?.path === activePath ? execution : null;
  async function runFile(buildOnly = false) {
    if (!canRun || execution?.running) return;
    const path = activePath;
    setExecution({path, running: true});
    try {
      const response = await store.executeTrace({
        objectId: String(id), language: runtimeLanguageFor(language), code: activeSession.getText(),
        ...(buildOnly ? { action: 'build' } : {}),
      });
      const text = [response.output ?? response.stdout, response.error ?? response.stderr].filter(Boolean).join('\n');
      setExecution({path, text, exitCode: response.exitCode ?? response.exit_code ?? (response.error ? 1 : 0)});
    } catch (err) {
      setExecution({path, text: err.message || ui('VM 실행에 실패했습니다.'), exitCode: 1});
    }
  }

  return (
    <section
      className={`canvas-ide-object${selected ? ' is-selected' : ''}${isDirty ? ' is-dirty' : ''}`}
      aria-busy={busy ? 'true' : undefined}
      data-ide-role="canvas-ide"
    >
      <header className="cide-header">
        <div className="cide-title-group">
          <span className="cide-mark" aria-hidden="true"><Icon name="code" size={14} /></span>
          <strong className="cide-title">{item.ideTitle || ui('Workspace IDE')}</strong>
          <span className="cide-root-pill" title={rootPath}>{rootPath}</span>
          {stagedCount > 0 && (
            <span className="cide-stage-count" title={ui('현재 스테이징 영역에 올라간 파일 수')}>
              {ui('스테이징 {v0}', { v0: stagedCount })}
            </span>
          )}
        </div>

        <div className="cide-header-actions" data-object-action="ide" onPointerDown={stop}>
          {isStaged && (
            <span className={`cide-status-pill${isDirty ? ' is-dirty' : ''}`}>
              {isDirty ? ui('미저장') : ui('스테이징')}
              {remainingMs !== null && ` · ${formatCountdown(remainingMs)}`}
            </span>
          )}
          {!readOnly && activeFile && (
            <>
              <button
                type="button"
                className="cide-icon-btn"
                data-object-action="ide"
                disabled={!activeSession?.canUndo?.()}
                title={ui('실행 취소 (Ctrl+Z)')}
                aria-label={ui('실행 취소')}
                onClick={() => activeSession?.undo()}
              >
                ↩
              </button>
              <button
                type="button"
                className="cide-icon-btn"
                data-object-action="ide"
                disabled={!activeSession?.canRedo?.()}
                title={ui('다시 실행 (Ctrl+Shift+Z)')}
                aria-label={ui('다시 실행')}
                onClick={() => activeSession?.redo()}
              >
                ↪
              </button>
              <button
                type="button"
                className={`cide-btn${isDirty ? ' is-primary' : ''}`}
                data-object-action="ide"
                disabled={Boolean(activeFile.saving)}
                title={ui('VM 디스크에 저장 (Ctrl+S)')}
                onClick={() => handleSave()}
              >
                {activeFile.saving ? ui('저장 중…') : ui('저장')}
              </button>
            </>
          )}
          <button
            type="button"
            className="cide-icon-btn"
            data-object-action="ide"
            title={ui('디렉터리 새로고침')}
            onClick={handleRefresh}
          >
            <Icon name="reset" size={12} />
          </button>
          {store?.openIdeService && (
            <button
              type="button"
              className="cide-btn"
              data-object-action="ide"
              title={ui('전체 화면 IDE 서비스로 열기')}
              onClick={() => store.openIdeService(activePath)}
            >
              {ui('전체 IDE')}
            </button>
          )}
        </div>
      </header>

      <div
        className="cide-body"
        data-object-action="ide"
        onPointerDown={event => {
          if (selected || event.target.closest('button,input,textarea,form')) stop(event);
        }}
        onKeyDown={event => {
          if (selected) stop(event);
        }}
        onDoubleClick={stop}
        onWheel={event => {
          if (selected) stop(event);
        }}
      >
        {/* Directory Structure Visualizer */}
        <aside className="cide-tree" aria-label={ui('VM 디렉터리 구조')}>
          <div className="cide-tree-head">
            <span>{ui('탐색기')}</span>
            {selected && !readOnly && (
              <span className="cide-tree-tools">
                <button
                  type="button"
                  data-object-action="ide"
                  title={ui('새 파일')}
                  onClick={() => { setCreating({ kind: 'file' }); setCreateName(''); }}
                >
                  ＋
                </button>
                <button
                  type="button"
                  data-object-action="ide"
                  title={ui('새 폴더')}
                  onClick={() => { setCreating({ kind: 'folder' }); setCreateName(''); }}
                >
                  <Icon name="folder" size={11} />
                </button>
              </span>
            )}
          </div>

          {selected && !readOnly && creating && (
            <form className="cide-create-form" onSubmit={handleCreateSubmit}>
              <input
                id={`${fieldId}-create`}
                autoFocus
                placeholder={creating.kind === 'folder' ? ui('폴더 이름') : ui('파일 이름 (예: main.py)')}
                value={createName}
                onChange={e => setCreateName(e.target.value)}
                onKeyDown={e => {
                  e.stopPropagation();
                  if (e.key === 'Escape') setCreating(null);
                }}
              />
              <button type="submit" data-object-action="ide">{ui('생성')}</button>
            </form>
          )}

          <div className="cide-tree-list">
            {!ideState.connected ? (
              <div className="cide-tree-empty">{ui('VM 연결 대기 중…')}</div>
            ) : ideState.loadingDirs[rootPath] && treeRows.length === 0 ? (
              <div className="cide-tree-empty">{ui('디렉터리 불러오는 중…')}</div>
            ) : treeRows.length === 0 ? (
              <div className="cide-tree-empty">{ui('파일이 없습니다')}</div>
            ) : (
              treeRows.map(({ entry, depth }) => {
                const isDir = entry.type === 'directory';
                const expanded = expandedDirs.has(entry.path);
                const staged = ideState.stagedSummary[entry.path];
                const openInfo = ideState.openFiles[entry.path];
                const rowDirty = Boolean(openInfo?.dirty ?? staged?.dirty);
                const rowStaged = Boolean(staged || openInfo);
                const isCurrent = activePath === entry.path;
                return (
                  <button
                    key={entry.path}
                    type="button"
                    data-object-action="ide"
                    className={`cide-tree-item${isCurrent ? ' is-active' : ''}${rowStaged ? ' is-staged' : ''}`}
                    style={{ paddingLeft: `${8 + depth * 12}px` }}
                    title={entry.path}
                    onClick={() => (isDir ? handleToggleDir(entry.path) : handleOpenFile(entry.path))}
                  >
                    <span className="cide-tree-glyph" aria-hidden="true">
                      {isDir ? (expanded ? '▾' : '▸') : (
                        <i className="cide-file-dot" style={{ backgroundColor: fileBadgeColor(entry.path) }} />
                      )}
                    </span>
                    <span className="cide-tree-label">{entry.name}</span>
                    {rowStaged && (
                      <span className={`cide-mini-pill${rowDirty ? ' is-dirty' : ''}`}>
                        {rowDirty ? 'M' : 'S'}
                      </span>
                    )}
                  </button>
                );
              })
            )}
          </div>
        </aside>

        {/* Code Editor & Tabs Pane */}
        <div className="cide-editor-pane">
          {tabs.length > 0 && (
            <div className="cide-tabs" role="tablist">
              {tabs.map(tabPath => {
                const openInfo = ideState.openFiles[tabPath];
                const staged = ideState.stagedSummary[tabPath];
                const tabDirty = Boolean(openInfo?.dirty ?? staged?.dirty);
                const tabActive = tabPath === activePath;
                return (
                  <div
                    key={tabPath}
                    className={`cide-tab${tabActive ? ' is-active' : ''}`}
                    role="tab"
                    aria-selected={tabActive}
                  >
                    <button
                      type="button"
                      className="cide-tab-btn"
                      data-object-action="ide"
                      title={tabPath}
                      onClick={() => handleOpenFile(tabPath)}
                    >
                      <i className="cide-file-dot" style={{ backgroundColor: fileBadgeColor(tabPath) }} />
                      <span>{baseName(tabPath)}</span>
                      {tabDirty && <i className="cide-dirty-dot" />}
                    </button>
                    {selected && !readOnly && (
                      <button
                        type="button"
                        className="cide-tab-close"
                        data-object-action="ide"
                        aria-label={ui('탭 닫기')}
                        onClick={e => handleCloseTab(e, tabPath)}
                      >
                        ×
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {(canRun || vizLanguage) && (
            <div className="cide-execution" data-object-action="ide" onPointerDown={stop}>
              {canRun && <button type="button" className="cide-btn is-primary" disabled={execution?.running}
                onClick={() => runFile()} title="Shift+Enter">{ui(execution?.running ? 'VM 실행 중…' : 'VM 실행')}</button>}
              {canRun && language === 'rust' && <button type="button" className="cide-btn"
                disabled={execution?.running} onClick={() => runFile(true)}>{ui('사전 빌드')}</button>}
              {vizLanguage && <button type="button" className="cide-btn"
                onClick={() => store.openIdeService(activePath, {
                  vizOpen: true, vizLanguage, vizStep: 0, vizCode: activeSession.getText(),
                })}>{ui('한 줄 실행 · 시각화')}</button>}
              {canRun && result && !result.running && <>
                <span>{ui('종료 코드')} {result.exitCode}</span>
                <button type="button" className="cide-icon-btn" aria-label={ui('닫기')} onClick={()=>setExecution(null)}>×</button>
              </>}
            </div>
          )}
          {canRun && result && !result.running && (
            <pre className="cide-output" role="status" data-object-action="ide" onPointerDown={stop}
              onWheel={stop}>{result.text || ui('실행 결과가 없습니다.')}</pre>
          )}
          {error && (
            <div className="cide-banner is-error" role="alert">
              <span>{error}</span>
              {activeFile?.conflict && !readOnly && (
                <button type="button" data-object-action="ide" onClick={() => handleSave({ force: true })}>
                  {ui('덮어쓰기')}
                </button>
              )}
            </div>
          )}
          {!error && notice && <div className="cide-banner is-ok">{notice}</div>}

          {!activePath ? (
            <div className="cide-empty-editor">
              <Icon name="code" size={22} />
              <strong>{ui('VM 파일을 선택해 편집하세요')}</strong>
              <p>{ui('파일을 열면 스테이징 영역에 올라가 참여자들과 Yjs로 실시간 공동 편집됩니다.')}</p>
            </div>
          ) : busyPath === activePath && !activeFile ? (
            <div className="cide-empty-editor">
              <strong>{ui('스테이징 영역에서 여는 중…')}</strong>
              <span>{activePath}</span>
            </div>
          ) : isInteractiveEditor ? (
            <div className="cide-code-shell is-editing">
              <div className="cide-gutter" ref={gutterRef} aria-hidden="true">
                {lines.map((_, idx) => <span key={idx}>{idx + 1}</span>)}
              </div>
              <textarea
                id={`${fieldId}-code`}
                ref={textareaRef}
                className="cide-textarea"
                spellCheck={false}
                autoCapitalize="off"
                autoComplete="off"
                autoCorrect="off"
                value={displayText}
                onChange={handleCodeChange}
                onKeyDown={handleEditorKeyDown}
                onScroll={handleEditorScroll}
                aria-label={`${baseName(activePath)} ${ui('코드 편집기')}`}
              />
            </div>
          ) : (
            <div
              className="cide-code-shell is-static"
              onClick={selected && !readOnly && activePath ? () => handleOpenFile(activePath) : undefined}
            >
              {selected && !readOnly && !activeFile && activePath && (
                <div className="cide-stage-prompt">
                  <span>{ui('읽기 전용 미리보기 (VM 디스크)')}</span>
                  <button type="button" data-object-action="ide" onClick={() => handleOpenFile(activePath)}>
                    {ui('스테이징하여 편집')}
                  </button>
                </div>
              )}
              <div className="cide-static-code">
                <div className="cide-gutter" aria-hidden="true">
                  {lines.map((_, idx) => <span key={idx}>{idx + 1}</span>)}
                </div>
                <pre className="cide-code-preview"><code>{lines.join('\n') || ' '}</code></pre>
              </div>
            </div>
          )}
        </div>
      </div>

      <footer className="cide-footer">
        <span className="cide-footer-path" title={activePath || rootPath}>
          {activePath || rootPath}
        </span>
        <span className="cide-footer-meta">
          {language && <span>{language}</span>}
          {activeFile?.editors?.length > 0 && (
            <span>{ui('{v0}명 편집', { v0: activeFile.editors.length })}</span>
          )}
          <span className="cide-gpu-tag">Yjs · WebGPU</span>
        </span>
      </footer>
    </section>
  );
}
