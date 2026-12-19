import { OpenPath, GithubFile, IdeDialog, takeSnapshot } from '../ide/IdeTools.jsx';
import ServicePanel, { useServiceWidth } from './ServicePanel.jsx';
import { useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { ui } from '../../i18n/locale.js';
import { useUiLocale } from '../../i18n/useUiLocale.js';
import Icon from '../../components/Icon.jsx';
import TerminalObject from '../runtime/TerminalObject.jsx';
import IdeYjsMonacoEditor from '../ide/IdeYjsMonacoEditor.jsx';
import IdeCodeVizPanel from '../codeViz/IdeCodeVizPanel.jsx';
import FlowEditor from '../flow/FlowEditor.jsx';
import { isFlow } from '../flow/model.js';
import AgentRulesTreePanel from '../agentRules/AgentRulesTreePanel.jsx';
import AgentRulesVisualEditor from '../agentRules/AgentRulesVisualEditor.jsx';
import { isRichRuleExtension } from '../agentRules/agentRulesFormats.js';
import {
  DEFAULT_AGENT_RULES_ROOT,
  MAX_AGENT_RULES_TITLE,
  buildAgentRulesPatch,
  createRuleFolder,
  deleteRuleEntry,
  findRuleEntry,
  isAgentRulesObject,
  isValidRuleRoot,
  joinRulePath,
  normalizeRulePath,
  readAgentRulesData,
  renameRuleEntry,
  upsertRuleFile,
} from '../agentRules/agentRulesModel.js';
import '../agentRules/agent-rules.css';
import {
  IDLE_TIMEOUT_PRESETS,
  baseName,
  fileBadgeColor,
  formatCountdown,
  inferLanguageFromPath,
  isRunnableLanguage,
  joinPath,
  parentDir,
  runtimeLanguageFor,
} from '../ide/ideModel.js';
import './ide-service.css';

function FileTreeNode({
  entry,
  depth,
  ideState,
  expandedDirs,
  activePath,
  canWrite,
  onToggleDir,
  onSelectDir,
  onOpenFile,
  onStartCreate,
  onStartRename,
  onDelete,
}) {
  const isDir = entry.type === 'directory';
  const expanded = expandedDirs.has(entry.path);
  const children = ideState.directories[entry.path] || [];
  const loading = Boolean(ideState.loadingDirs[entry.path]);
  const staged = ideState.stagedSummary[entry.path];
  const openInfo = ideState.openFiles[entry.path];
  const dirty = Boolean(openInfo?.dirty ?? staged?.dirty);
  const isStaged = Boolean(staged || openInfo);
  const isActive = activePath === entry.path;

  return (
    <div className="ide-tree-node">
      <div
        className={`ide-tree-row${isActive ? ' is-active' : ''}${isStaged ? ' is-staged' : ''}`}
        style={{ paddingLeft: `${10 + depth * 14}px` }}
      >
        {isDir && (
          <button type="button" className="ide-tree-toggle" aria-expanded={expanded}
            aria-label={entry.name} onClick={() => onToggleDir(entry.path)}>
            <Icon name="chevron" size={11} className={`ide-tree-chevron${expanded ? ' is-open' : ''}`} />
          </button>
        )}
        <button
          type="button"
          className="ide-tree-select"
          aria-pressed={isActive}
          onClick={() => (isDir ? onSelectDir(entry.path) : onOpenFile(entry.path))}
        >
          {!isDir && <span className="ide-file-dot" style={{ backgroundColor: fileBadgeColor(entry.path) }} />}
          <Icon name={isDir ? 'folder' : 'document'} size={13} className="ide-tree-icon" />
          <span className="ide-tree-name" title={entry.path}>{entry.name}</span>
          {isStaged && (
            <span
              className={`ide-stage-pill${dirty ? ' is-dirty' : ''}`}
              title={dirty ? ui('스테이징됨 · 미저장 변경사항 있음 (VM 디스크 미반영)') : ui('스테이징됨')}
            >
              {dirty ? 'M' : 'S'}
            </span>
          )}
        </button>

        {canWrite && (
          <span className="ide-tree-actions">
            {isDir && (
              <>
                <button type="button" title={ui('새 파일')} onClick={() => onStartCreate(entry.path, 'file')}>
                  <Icon name="plus" size={11} />
                </button>
                <button type="button" title={ui('새 폴더')} onClick={() => onStartCreate(entry.path, 'folder')}>
                  <Icon name="folder" size={11} />
                </button>
              </>
            )}
            <button type="button" title={ui('이름 변경')} onClick={() => onStartRename(entry)}>
              <Icon name="pen" size={11} />
            </button>
            <button type="button" title={ui('삭제')} onClick={() => onDelete(entry)}>
              <Icon name="trash" size={11} />
            </button>
          </span>
        )}
      </div>

      {isDir && expanded && (
        <div className="ide-tree-children">
          {loading && !children.length && (
            <div className="ide-tree-empty" style={{ paddingLeft: `${26 + depth * 14}px` }}>{ui('불러오는 중…')}</div>
          )}
          {!loading && !children.length && (
            <div className="ide-tree-empty" style={{ paddingLeft: `${26 + depth * 14}px` }}>{ui('비어 있음')}</div>
          )}
          {children.map(child => (
            <FileTreeNode
              key={child.path}
              entry={child}
              depth={depth + 1}
              ideState={ideState}
              expandedDirs={expandedDirs}
              activePath={activePath}
              canWrite={canWrite}
              onToggleDir={onToggleDir}
              onSelectDir={onSelectDir}
              onOpenFile={onOpenFile}
              onStartCreate={onStartCreate}
              onStartRename={onStartRename}
              onDelete={onDelete}
            />
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * Full-screen VM IDE Service modeled after VS Code / Zed and harmonised with
 * FreLog's canvas design tokens. Supports:
 * - Real VM `/workspace` file explorer (create/mkdir/rename/delete)
 * - Concurrency-locked staging area with live countdown & idle auto-save/evict
 * - Real-time Yjs collaborative editing & remote cursors
 * - Side-by-side Staged vs VM Disk diff verification
 * - Integrated real VM terminal (`@xterm/xterm`) & code execution
 */
export default function IdeServiceView({
  canvasId,
  user,
  agoraToken,
  items = {},
  ideStore,
  runtimeStore,
  theme = 'light',
  canWrite = false,
  canExecute = false,
  initialPath = '',
  initialTab = '',
  initialRulesObjectId = '',
  initialRulesPath = '',
  initialVizOpen = false,
  initialVizLanguage = 'python',
  initialVizCode = '',
  initialVizStep = 0,
  initialVizNonce = 0,
  onExecuteCode,
  onPlaceIdeObjectOnCanvas,
  onCreateFlow, onUpdateFlow, canWriteFlow, initialFlowId, canRunFlow,
  onPlaceAgentRulesOnCanvas,
  onPlaceCodeVizOnCanvas,
  onUpdateAgentRulesObject,
  onFocusCanvasObject,
}) {
  useUiLocale();
  const fieldId = useId();
  const ideState = useSyncExternalStore(ideStore.subscribe, ideStore.getSnapshot, ideStore.getSnapshot);

  const [layoutRef, width] = useServiceWidth();
  const compact = width < 800;
  const [drawer, setDrawer] = useState('');
  useEffect(() => { setDrawer(''); }, [compact]);
  const [collapsed, setCollapsed] = useState(false);
  const panelOpen = compact ? drawer === 'files' : !collapsed;
  const selectPanel = tab => {
    if (compact) setDrawer('files');
    else setCollapsed(panelOpen && sidebarTab === tab);
    setSidebarTab(tab);
  };
  const [sidebarTab, setSidebarTab] = useState(initialTab === 'rules' ? 'rules' : 'explorer'); // 'explorer' | 'staging' | 'rules'
  const [activeEditorKind, setActiveEditorKind] = useState(initialTab === 'flow' ? 'flow' : initialTab === 'rules' ? 'rules' : 'vm'); // 'vm' | 'rules'
  const [activeRulesId, setActiveRulesId] = useState(initialRulesObjectId || '');
  const [activeRulesPath, setActiveRulesPath] = useState(initialRulesPath || '');
  const [vmVisualMode, setVmVisualMode] = useState(false);
  const [syncingRules, setSyncingRules] = useState(false);
  const [expandedDirs, setExpandedDirs] = useState(() => new Set(['/']));
  const [root, setRoot] = useState('/');
  const [selectedDir, setSelectedDir] = useState('');
  const targetDir = selectedDir || root;
  const [tool, setTool] = useState('');
  const [recipient, setRecipient] = useState('');
  const [selection, setSelection] = useState(null);
  const [snapshot, setSnapshot] = useState(null);
  const [flowId, setFlowId] = useState(initialFlowId || '');
  const flows = useMemo(() => activeEditorKind === 'flow' ? Object.keys(items).filter(id => isFlow(items[id])) : [], [activeEditorKind,items]);
  const activeFlow = flows.includes(flowId) ? flowId : flows[0];
  const [openTabs, setOpenTabs] = useState([]);
  const [activePath, setActivePath] = useState('');
  const [loadingPath, setLoadingPath] = useState('');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [createModal, setCreateModal] = useState(null); // { dir, kind }
  const [createName, setCreateName] = useState('');
  const [renameTarget, setRenameTarget] = useState(null);
  const [renameValue, setRenameValue] = useState('');
  const [showDiskDiff, setShowDiskDiff] = useState(false);
  const [diskSnapshot, setDiskSnapshot] = useState(null);
  const [bottomOpen, setBottomOpen] = useState(true);
  const [bottomTab, setBottomTab] = useState('terminal'); // 'terminal' | 'output'
  const [runOutput, setRunOutput] = useState(null);
  const [running, setRunning] = useState(false);
  const [vizPanelOpen, setVizPanelOpen] = useState(Boolean(initialVizOpen));
  const [debugCursor, setDebugCursor] = useState({ activeLine: null, nextLine: null });
  const [breakpointsByPath, setBreakpointsByPath] = useState(() => ({}));
  const stepControlRef = useRef(null);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (initialVizOpen) setVizPanelOpen(true);
  }, [initialVizOpen, initialVizNonce]);

  const activeFileBreakpoints = useMemo(
    () => (activePath ? (breakpointsByPath[activePath] || new Set()) : new Set()),
    [activePath, breakpointsByPath],
  );

  const handleToggleFileBreakpoint = useCallback(lineNumber => {
    if (!activePath) return;
    setBreakpointsByPath(prev => {
      const nextSet = new Set(prev[activePath] || []);
      if (nextSet.has(lineNumber)) nextSet.delete(lineNumber);
      else nextSet.add(lineNumber);
      return { ...prev, [activePath]: nextSet };
    });
  }, [activePath]);

  const handleDebugCursorChange = useCallback(cursor => {
    setDebugCursor(prev => (
      prev.activeLine === cursor.activeLine && prev.nextLine === cursor.nextLine ? prev : cursor
    ));
  }, []);

  const openTabsRef = useRef(openTabs);
  openTabsRef.current = openTabs;

  useEffect(() => {
    if (!ideState.connected) {
      setRecipient('');
      setSelection(null);
      setSnapshot(null);
      return;
    }
    return () => ideStore.sendContext({type:'ide_context_close'});
  }, [ideStore, ideState.connected]);

  useEffect(() => {
    if (!ideState.connected) return;
    if (!recipient) { ideStore.sendContext({type:'ide_context_set'}); return; }
    const timer = setTimeout(() => ideStore.sendContext({
      type:'ide_context_set', recipient, active:openTabs.includes(activePath) ? activePath : null,
      files:openTabs, selection:selection?.path===activePath ? selection.range : null,
      excerpt:selection?.path===activePath ? selection.excerpt : null,
    }), 100);
    return () => clearTimeout(timer);
  }, [recipient, selection, activePath, openTabs, ideStore, ideState.connected]);

  useEffect(() => {
    const handle = e => {
      if (e.key.toLowerCase() !== 'p' || !(e.ctrlKey || e.metaKey) || e.altKey || tool) return;
      e.preventDefault();e.stopPropagation();setDrawer('');setTool('file');
    };
    window.addEventListener('keydown',handle,true);
    return () => window.removeEventListener('keydown',handle,true);
  }, [tool]);

  // Live 1-second tick for staging auto-save countdowns.
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  // Load workspace root directory & staging list on mount/connect.
  useEffect(() => {
    if (!ideState.connected) return;
    ideStore.listDirectory(root, { force: true }).catch(err => setError(err.message));
    ideStore.refreshStagingList().catch(() => {});
  }, [ideStore, ideState.connected, root]);

  const handleOpenFile = useCallback(async path => {
    setError('');
    setNotice('');
    setShowDiskDiff(false);
    setDiskSnapshot(null);
    setLoadingPath(path);
    try {
      const existing = openTabsRef.current.includes(path);
      if (!existing && openTabsRef.current.length >= 64) throw Error('최대 64개 파일을 열 수 있습니다.');
      if (!existing || !ideStore.getSession(path)) {
        if (existing) ideStore.releaseFile(path);
        await ideStore.openFile(path);
      }
      setOpenTabs(cur => (cur.includes(path) ? cur : [...cur, path]));
      setActivePath(path);
      setSelectedDir('');
      setActiveEditorKind('vm');
      setVmVisualMode(false);
      setDrawer('');
      return true;
    } catch (err) {
      setError(err.message);
    } finally {
      setLoadingPath('');
    }
  }, [ideStore]);

  useEffect(() => {
    if (initialPath && ideState.connected && initialPath !== activePath) {
      void handleOpenFile(initialPath);
    }
  }, [initialPath, ideState.connected]);

  const ruleSets = useMemo(
    () => Object.entries(items || {})
      .filter(([, item]) => isAgentRulesObject(item))
      .map(([id, item]) => ({ id, item })),
    [items],
  );

  useEffect(() => {
    if (initialTab === 'rules') {
      setSidebarTab('rules');
      setActiveEditorKind('rules');
      setCollapsed(false);
    }
    if (initialRulesObjectId) setActiveRulesId(initialRulesObjectId);
    if (initialRulesPath) setActiveRulesPath(initialRulesPath);
  }, [initialTab, initialRulesObjectId, initialRulesPath]);

  const selectedRuleSet = useMemo(() => {
    if (!ruleSets.length) return null;
    return ruleSets.find(entry => entry.id === activeRulesId) || ruleSets[0];
  }, [ruleSets, activeRulesId]);

  const selectedRuleData = useMemo(
    () => (selectedRuleSet ? readAgentRulesData(selectedRuleSet.item) : null),
    [selectedRuleSet],
  );

  const selectedRuleFiles = useMemo(
    () => (selectedRuleData ? selectedRuleData.files : []),
    [selectedRuleData],
  );

  const effectiveRulePath = useMemo(() => {
    if (!selectedRuleSet) return '';
    if (activeRulesPath && findRuleEntry(selectedRuleFiles, activeRulesPath)?.kind === 'file') {
      return activeRulesPath;
    }
    const persisted = selectedRuleData?.activePath;
    if (persisted && findRuleEntry(selectedRuleFiles, persisted)?.kind === 'file') return persisted;
    return selectedRuleFiles.find(e => e.kind === 'file')?.path || '';
  }, [selectedRuleSet, selectedRuleData, selectedRuleFiles, activeRulesPath]);

  const activeRuleEntry = useMemo(
    () => (effectiveRulePath ? findRuleEntry(selectedRuleFiles, effectiveRulePath) : null),
    [selectedRuleFiles, effectiveRulePath],
  );

  const patchSelectedRuleSet = useCallback(patch => {
    if (!selectedRuleSet || !canWrite || !onUpdateAgentRulesObject) return;
    onUpdateAgentRulesObject(selectedRuleSet.id, buildAgentRulesPatch(selectedRuleSet.item, patch));
  }, [selectedRuleSet, canWrite, onUpdateAgentRulesObject]);

  const handleCreateRuleSet = useCallback(() => {
    if (!canWrite || !onPlaceAgentRulesOnCanvas) return;
    const newId = onPlaceAgentRulesOnCanvas({ switchToCanvas: false });
    if (newId) {
      setActiveRulesId(newId);
      setActiveRulesPath('/rules/requirements.md');
      setSidebarTab('rules');
      setActiveEditorKind('rules');
      setNotice(ui('새 에이전트 규칙 세트를 캔버스와 IDE에 생성했습니다.'));
    }
  }, [canWrite, onPlaceAgentRulesOnCanvas]);

  const handleSyncRuleSetToVm = useCallback(async () => {
    if (!selectedRuleSet || !ideState.connected || !canWrite) return;
    setSyncingRules(true);
    setError('');
    setNotice('');
    try {
      const targetRoot = selectedRuleData?.root || DEFAULT_AGENT_RULES_ROOT;
      await ideStore.createFolder(targetRoot).catch(() => {});
      for (const entry of selectedRuleFiles) {
        const vmPath = joinRulePath(targetRoot, entry.path);
        if (entry.kind === 'folder') {
          await ideStore.createFolder(vmPath).catch(() => {});
        } else {
          await ideStore.createFile(vmPath, entry.content || '');
        }
      }
      setNotice(ui('규칙 디렉터리를 VM {root} 경로에 동기화했습니다.', { root: targetRoot }));
      ideStore.listDirectory(root, { force: true }).catch(() => {});
    } catch (err) {
      setError(err?.message || ui('VM 동기화에 실패했습니다.'));
    } finally {
      setSyncingRules(false);
    }
  }, [selectedRuleSet, selectedRuleFiles, ideState.connected, canWrite, ideStore, root]);

  // Release opened file refs on unmount (does not discard server staging!).
  useEffect(() => () => {
    for (const p of openTabsRef.current) {
      ideStore.releaseFile(p);
    }
  }, [ideStore]);

  const handleCloseTab = (path, event) => {
    event?.stopPropagation();
    ideStore.releaseFile(path);
    setOpenTabs(cur => {
      const next = cur.filter(p => p !== path);
      if (activePath === path) {
        setActivePath(next.at(-1) || '');
      }
      return next;
    });
  };

  const handleToggleDir = async dirPath => {
    if (expandedDirs.has(dirPath) && selectedDir.startsWith(dirPath + '/')) setSelectedDir(dirPath);
    setExpandedDirs(cur => {
      const next = new Set(cur);
      if (next.has(dirPath)) next.delete(dirPath);
      else next.add(dirPath);
      return next;
    });
    if (!ideState.directories[dirPath]) {
      try {
        await ideStore.listDirectory(dirPath, { force: true });
      } catch (err) {
        setError(err.message);
      }
    }
  };

  const selectDir = path => {
    setSelectedDir(path);
    if (!expandedDirs.has(path)) void handleToggleDir(path);
  };

  const openFolder = path => {
    setRoot(path);
    setSelectedDir(path);
    setExpandedDirs(new Set([path]));
    setCreateModal(null);
    setRenameTarget(null);
    setCollapsed(false);
    setSidebarTab('explorer');
    if (compact) setDrawer('files');
  };

  const handleSave = async (path = activePath, { unstage = false, force = false } = {}) => {
    if (!path) return;
    setError('');
    try {
      await ideStore.saveFile(path, { unstage, force });
      setNotice(ui(unstage ? '{name} 저장 후 스테이징에서 내렸습니다.' : '{name} 파일이 VM 디스크에 저장되었습니다.', { name: baseName(path) }));
      if (unstage) {
        setOpenTabs(cur => cur.filter(p => p !== path));
        if (activePath === path) setActivePath('');
      }
      if (showDiskDiff && path === activePath) {
        const disk = await ideStore.readDiskContent(path).catch(() => null);
        if (disk) setDiskSnapshot(disk);
      }
    } catch (err) {
      setError(err.message);
    }
  };

  const handleUnstage = async (path, saveFirst = false) => {
    setError('');
    try {
      await ideStore.unstageFile(path, { save: saveFirst });
      ideStore.releaseFile(path);
      setNotice(ui(saveFirst ? '{name} 저장 후 스테이징에서 내렸습니다.' : '{name} 파일을 스테이징 영역에서 내렸습니다.', { name: baseName(path) }));
      setOpenTabs(cur => cur.filter(p => p !== path));
      if (activePath === path) setActivePath('');
    } catch (err) {
      setError(err.message);
    }
  };

  const startCreate = (dir, kind) => {
    setExpandedDirs(cur => new Set([...cur, dir]));
    setCreateModal({ dir, kind });
    setCreateName('');
  };

  const handleCreateSubmit = async event => {
    event.preventDefault();
    if (!createModal || !createName.trim()) return;
    const targetPath = joinPath(createModal.dir, createName.trim());
    setError('');
    try {
      if (createModal.kind === 'folder') {
        await ideStore.createFolder(targetPath);
        setExpandedDirs(cur => new Set([...cur, createModal.dir, targetPath]));
      } else {
        await ideStore.createFile(targetPath, '');
        setExpandedDirs(cur => new Set([...cur, createModal.dir]));
        await handleOpenFile(targetPath);
      }
      setCreateModal(null);
      setCreateName('');
    } catch (err) {
      setError(err.message);
    }
  };

  const handleRenameSubmit = async event => {
    event.preventDefault();
    if (!renameTarget || !renameValue.trim()) return;
    const target = joinPath(parentDir(renameTarget.path), renameValue.trim());
    if (target === renameTarget.path) {
      setRenameTarget(null);
      return;
    }
    setError('');
    try {
      await ideStore.renamePath(renameTarget.path, target);
      if (renameTarget.type === 'directory') {
        const remap = path => path === renameTarget.path || path.startsWith(renameTarget.path + '/')
          ? target + path.slice(renameTarget.path.length) : path;
        setSelectedDir(remap);
        setExpandedDirs(current => new Set([...current].map(remap)));
      }
      if (openTabs.includes(renameTarget.path)) {
        setOpenTabs(cur => cur.map(p => (p === renameTarget.path ? target : p)));
        if (activePath === renameTarget.path) setActivePath(target);
      }
      setRenameTarget(null);
    } catch (err) {
      setError(err.message);
    }
  };

  const handleDeleteEntry = async entry => {
    if (!window.confirm(ui('{name} 항목을 VM 워크스페이스에서 삭제할까요?', { name: entry.name }))) return;
    setError('');
    try {
      await ideStore.deletePath(entry.path, { recursive: true });
      if (entry.type === 'directory') {
        const removed = path => path === entry.path || path.startsWith(entry.path + '/');
        setSelectedDir(path => removed(path) ? parentDir(entry.path) : path);
        setExpandedDirs(current => new Set([...current].filter(path => !removed(path))));
      }
      if (openTabs.includes(entry.path)) {
        setOpenTabs(cur => cur.filter(p => p !== entry.path));
        if (activePath === entry.path) setActivePath('');
      }
    } catch (err) {
      setError(err.message);
    }
  };

  const handleToggleDiskDiff = async () => {
    if (showDiskDiff) {
      setShowDiskDiff(false);
      return;
    }
    if (!activePath) return;
    try {
      const disk = await ideStore.readDiskContent(activePath);
      setDiskSnapshot(disk);
      setShowDiskDiff(true);
    } catch (err) {
      setError(err.message);
    }
  };

  const handleRunActiveFile = async (buildOnly = false) => {
    if (running || !activePath || !onExecuteCode || !canExecute) return;
    const lang = inferLanguageFromPath(activePath);
    if (!isRunnableLanguage(lang)) return;
    const session = ideStore.getSession(activePath);
    const code = session?.getText() ?? ideState.openFiles[activePath]?.text ?? '';
    setRunning(true);
    setBottomOpen(true);
    setBottomTab('output');
    setRunOutput({ path: activePath, language: lang, output: '', error: '', exitCode: null, running: true });
    try {
      const result = await onExecuteCode(
        { language: runtimeLanguageFor(lang), code, objectId: `ide-run-${canvasId}`, ...(buildOnly ? {action: 'build'} : {}) },
        buildOnly ? undefined : chunk => setRunOutput(cur => (cur ? { ...cur, output: (cur.output || '') + chunk } : cur)),
      );
      setRunOutput({
        path: activePath,
        language: lang,
        output: result?.output ?? result?.stdout ?? '',
        error: result?.error ?? result?.stderr ?? '',
        exitCode: result?.exitCode ?? result?.exit_code ?? 0,
        running: false,
      });
    } catch (err) {
      setRunOutput({ path: activePath, language: lang, output: '', error: err.message, exitCode: 1, running: false });
    } finally {
      setRunning(false);
    }
  };

  const activeFile = activePath ? ideState.openFiles[activePath] : null;
  const activeSession = activePath ? ideStore.getSession(activePath) : null;
  const activeLanguage = activePath ? inferLanguageFromPath(activePath) : 'plaintext';
  const stagedList = useMemo(
    () => Object.values(ideState.stagedSummary || {}).sort((a, b) => a.path.localeCompare(b.path)),
    [ideState.stagedSummary],
  );
  const rootEntries = ideState.directories[root] || [];
  const identity = user?.user_id ?? user?.email ?? `${user?.nickname}#${user?.tag_number}`;
  const titleKey = `agora_ide_terminal:${encodeURIComponent(identity)}:${canvasId}`;
  const [terminalLabel, setTerminalLabel] = useState(null);
  useEffect(() => {
    let title = '';
    try { title = localStorage.getItem(titleKey) || ''; } catch { /* Storage unavailable. */ }
    setTerminalLabel({ key: titleKey, title });
  }, [titleKey]);
  const terminalTitle = terminalLabel?.key === titleKey ? terminalLabel.title : '';
  const terminalObjectItem = useMemo(() => ({ fontSize: 13, title: terminalTitle }), [terminalTitle]);
  const renameTerminal = ({ title }) => {
    try {
      if (title) localStorage.setItem(titleKey, title);
      else localStorage.removeItem(titleKey);
    } catch { return false; }
    setTerminalLabel({ key: titleKey, title });
    return true;
  };
  const ideTerminalId = `mgmt-terminal-ide-${canvasId}`;

  return (
    <div ref={layoutRef} className="ide-service-layout" data-testid="ide-service-view">
      {['file','folder'].includes(tool) && <OpenPath root={targetDir} folder={tool==='folder'} store={ideStore}
        openFolder={openFolder}
        openFile={handleOpenFile} close={()=>setTool('')}/>}
      {tool==='git' && activeSession && <GithubFile key={activePath} canvasId={canvasId} agoraToken={agoraToken}
        path={activePath} session={activeSession} canWrite={canWrite} close={()=>setTool('')}/>}
      {tool==='share' && <IdeDialog title={ui('MCP · IDE 공유')} close={()=>setTool('')}>
        {recipient ? <>
          <p>{ui('계정 #{id}에 열린 파일 경로, 선택 범위와 선택 텍스트를 공유하고 있습니다.',{id:recipient})}</p>
          <button onClick={()=>{setRecipient('');setSelection(null);setSnapshot(null);setTool('')}}>{ui('공유 중지 및 캡처 삭제')}</button>
          <button onClick={async()=>{
            setTool('');
            try {
              const image=await takeSnapshot();
              setSnapshot({image,recipient,path:activePath});
            } catch(err){setError(err.message)}
          }}>{ui('화면 한 장 캡처 후 검토')}</button>
        </> : <form onSubmit={e=>{e.preventDefault();setRecipient(e.currentTarget.elements.targetId.value);setTool('')}}>
          <label>{ui('같은 그룹의 에이전트 또는 봇 사용자 ID')}<input name="targetId" required pattern="[1-9][0-9]{0,9}" inputMode="numeric"/></label>
          <p>{ui('입력한 계정에만 열린 파일 경로와 커서·선택 위치, 선택 텍스트(최대 2,000자)를 공유합니다. IDE를 닫으면 공유가 종료됩니다. 화면은 별도 확인 후 전달합니다.')}</p>
          <button className="primary" disabled={!ideState.connected}>{ui('공유 시작')}</button>
        </form>}
      </IdeDialog>}
      {snapshot && <IdeDialog title={ui('화면 공유 확인')} close={()=>setSnapshot(null)}>
        <p>{ui('계정 #{id}에서 60초간 조회할 수 있습니다. 비밀 정보가 보이지 않는지 확인하세요.',{id:snapshot.recipient})}</p>
        <img alt={ui('전송할 캡처')} src={'data:image/jpeg;base64,'+snapshot.image}/>
        <button className="primary" disabled={!recipient||snapshot.recipient!==recipient||activePath!==snapshot.path} onClick={()=>{
          if(ideStore.sendContext({type:'ide_context_image',image:snapshot.image}))setNotice('캡처 전송 요청 · 60초 후 만료');
          else setError('캡처를 전송할 수 없습니다.');
          setSnapshot(null);
        }}>{ui('이 화면 공유')}</button>
      </IdeDialog>}
      {/* Left Activity Rail */}
      <div className="ide-activity-rail">
        <button
          type="button"
          aria-expanded={panelOpen && sidebarTab === 'explorer'}
          className={panelOpen && sidebarTab === 'explorer' ? 'is-active' : ''}
          title={ui('파일 탐색기 (/workspace)')}
          onClick={() => selectPanel('explorer')}
        >
          <Icon name="folder" size={18} />
        </button>
        <button
          type="button"
          aria-expanded={panelOpen && sidebarTab === 'staging'}
          className={panelOpen && sidebarTab === 'staging' ? 'is-active' : ''}
          title={ui('스테이징 영역 (실시간 공동 편집 버퍼)')}
          onClick={() => selectPanel('staging')}
        >
          <Icon name="layers" size={18} />
          {stagedList.length > 0 && <span className="ide-rail-badge">{stagedList.length}</span>}
        </button>
        <button type="button" title={ui('에이전트 오케스트레이션')} aria-label={ui('에이전트 오케스트레이션')}
          className={activeEditorKind === 'flow' ? 'is-active' : ''}
          onClick={() => setActiveEditorKind(activeEditorKind === 'flow' ? 'vm' : 'flow')}>
          <Icon name="network" size={18}/>
        </button>
        <button
          type="button"
          aria-expanded={panelOpen && sidebarTab === 'rules'}
          className={panelOpen && sidebarTab === 'rules' ? 'is-active' : ''}
          title={ui('에이전트 규칙 (디렉터리 · 행렬 · JSON/YAML/XML · MCP)')}
          onClick={() => {
            selectPanel('rules');
            if (ruleSets.length > 0) setActiveEditorKind('rules');
          }}
        >
          <Icon name="shield" size={18} />
          {ruleSets.length > 0 && <span className="ide-rail-badge">{ruleSets.length}</span>}
        </button>
        <button title={ui('폴더 열기')} onClick={()=>setTool('folder')}><Icon name="folder" size={16}/>+</button>
        <button title={ui('파일 열기 (Ctrl+P)')} onClick={()=>setTool('file')}><Icon name="document" size={17}/></button>
        <button title={ui('GitHub 커밋 및 이력')} disabled={!activeSession} onClick={()=>setTool('git')}>Git</button>
        <button title={recipient ? ui('MCP 공유 중 · {recipient}', { recipient }) : ui('MCP 공유')} className={recipient?'is-sharing':''} onClick={()=>setTool('share')}>MCP</button>
        <button
          type="button"
          className={bottomOpen ? 'is-active' : ''}
          title={ui('VM 터미널 · 출력 토글')}
          onClick={() => setBottomOpen(v => !v)}
        >
          <Icon name="terminal" size={18} />
        </button>
        <button
          type="button"
          data-testid="ide-rail-viz-toggle"
          aria-expanded={vizPanelOpen}
          className={vizPanelOpen ? 'is-active' : ''}
          title={ui('우측 한 줄 실행 · 자료구조/메모리 시각화 패널 토글')}
          onClick={() => setVizPanelOpen(v => !v)}
        >
          <Icon name="dockRight" size={18} />
        </button>
        {onPlaceIdeObjectOnCanvas && canWrite && (
          <button
            type="button"
            className="ide-rail-bottom"
            title={ui(selectedDir || !activePath ? '캔버스에 WebGPU IDE 객체 배치' : '현재 파일을 캔버스 WebGPU IDE 객체로 배치')}
            onClick={() => onPlaceIdeObjectOnCanvas(selectedDir || (activePath ? parentDir(activePath) : root), selectedDir ? '' : activePath)}
          >
            <Icon name="grid" size={18} />
          </button>
        )}
      </div>

      {/* Sidebar: Explorer, Staging Area, OR Agent Rules */}
      <ServicePanel compact={compact} open={panelOpen}
        onDismiss={() => setDrawer('')} className="ide-sidebar" label={ui(sidebarTab === 'explorer' ? 'VM 파일 탐색기' : sidebarTab === 'rules' ? '에이전트 규칙' : '스테이징 영역')}>
        {sidebarTab === 'rules' ? (
          <>
            <header className="ide-sidebar-header">
              <strong>{ui('에이전트 규칙')}</strong>
              <div className="ide-sidebar-actions">
                {canWrite && onPlaceAgentRulesOnCanvas && (
                  <button type="button" title={ui('새 에이전트 규칙 세트 생성')} onClick={handleCreateRuleSet}>
                    <Icon name="plus" size={13} />
                  </button>
                )}
              </div>
            </header>

            {selectedRuleSet ? (
              <>
                <div className="ide-rules-set-bar">
                  <select
                    name="ide-rules-set-select"
                    aria-label={ui('규칙 세트 선택')}
                    value={selectedRuleSet.id}
                    onChange={e => {
                      setActiveRulesId(e.target.value);
                      setActiveRulesPath('');
                      setActiveEditorKind('rules');
                    }}
                  >
                    {ruleSets.map(({ id: setId, item: setItem }) => {
                      const meta = readAgentRulesData(setItem);
                      return (
                        <option key={setId} value={setId}>
                          {meta.title || ui('에이전트 규칙')} ({meta.root || DEFAULT_AGENT_RULES_ROOT})
                        </option>
                      );
                    })}
                  </select>
                  <div className="ide-rules-set-actions">
                    {onFocusCanvasObject && (
                      <button type="button" className="ide-small-btn" onClick={() => onFocusCanvasObject(selectedRuleSet.id)}>
                        <Icon name="grid" size={11} />
                        <span>{ui('캔버스에서 보기')}</span>
                      </button>
                    )}
                    {canWrite && ideState.connected && (
                      <button type="button" className="ide-small-btn is-primary" disabled={syncingRules} onClick={handleSyncRuleSetToVm}>
                        {ui(syncingRules ? '동기화 중…' : 'VM 동기화')}
                      </button>
                    )}
                  </div>
                </div>

                <div className="ide-rules-meta-box">
                  <label>
                    <span>{ui('규칙 세트 이름')}</span>
                    <input
                      type="text"
                      name="ide-rules-set-title"
                      disabled={!canWrite}
                      maxLength={MAX_AGENT_RULES_TITLE}
                      value={selectedRuleData?.title || ''}
                      placeholder={ui('에이전트 규칙')}
                      onChange={e => patchSelectedRuleSet({ agentRulesTitle: e.target.value.slice(0, MAX_AGENT_RULES_TITLE) })}
                    />
                  </label>
                  <label>
                    <span>{ui('VM 동기화 루트 경로')}</span>
                    <input
                      key={`${selectedRuleSet.id}:${selectedRuleData?.root || DEFAULT_AGENT_RULES_ROOT}`}
                      type="text"
                      name="ide-rules-set-root"
                      disabled={!canWrite}
                      defaultValue={selectedRuleData?.root || DEFAULT_AGENT_RULES_ROOT}
                      placeholder="/.agents/rules"
                      onBlur={e => {
                        const normalized = normalizeRulePath(e.target.value || DEFAULT_AGENT_RULES_ROOT);
                        if (isValidRuleRoot(normalized)) patchSelectedRuleSet({ agentRulesRoot: normalized });
                      }}
                    />
                  </label>
                </div>

                <AgentRulesTreePanel
                  files={selectedRuleFiles}
                  activePath={effectiveRulePath}
                  interactive
                  readOnly={!canWrite}
                  onSelectFile={nextPath => {
                    setActiveRulesPath(nextPath);
                    setActiveEditorKind('rules');
                    patchSelectedRuleSet({ agentRulesActivePath: nextPath });
                    setDrawer('');
                  }}
                  onCreateFile={(targetPath, content, mode) => {
                    try {
                      const nextFiles = upsertRuleFile(selectedRuleFiles, targetPath, content, mode);
                      patchSelectedRuleSet({ agentRulesFiles: nextFiles, agentRulesActivePath: targetPath });
                      setActiveRulesPath(targetPath);
                      setActiveEditorKind('rules');
                    } catch (err) {
                      setError(err?.message || ui('파일을 생성할 수 없습니다.'));
                    }
                  }}
                  onCreateFolder={folderPath => {
                    try {
                      patchSelectedRuleSet({ agentRulesFiles: createRuleFolder(selectedRuleFiles, folderPath) });
                    } catch (err) {
                      setError(err?.message || ui('폴더를 생성할 수 없습니다.'));
                    }
                  }}
                  onRenameEntry={(oldPath, newPath) => {
                    try {
                      const nextFiles = renameRuleEntry(selectedRuleFiles, oldPath, newPath);
                      const nextActive = effectiveRulePath === oldPath
                        ? newPath
                        : effectiveRulePath.startsWith(`${oldPath}/`)
                          ? `${newPath}${effectiveRulePath.slice(oldPath.length)}`
                          : effectiveRulePath;
                      patchSelectedRuleSet({ agentRulesFiles: nextFiles, agentRulesActivePath: nextActive });
                      setActiveRulesPath(nextActive);
                    } catch (err) {
                      setError(err?.message || ui('이름을 변경할 수 없습니다.'));
                    }
                  }}
                  onDeleteEntry={targetPath => {
                    try {
                      const nextFiles = deleteRuleEntry(selectedRuleFiles, targetPath);
                      const stillValid = nextFiles.some(e => e.kind === 'file' && e.path === effectiveRulePath);
                      const nextActive = stillValid ? effectiveRulePath : (nextFiles.find(e => e.kind === 'file')?.path || '');
                      patchSelectedRuleSet({ agentRulesFiles: nextFiles, agentRulesActivePath: nextActive });
                      setActiveRulesPath(nextActive);
                    } catch (err) {
                      setError(err?.message || ui('항목을 삭제할 수 없습니다.'));
                    }
                  }}
                />
              </>
            ) : (
              <div className="ide-staging-info-box">
                <p>{ui('캔버스에 아직 에이전트 규칙 세트가 없습니다. 규칙 세트를 생성하면 디렉터리·행렬·JSON/YAML/XML 문서를 관리하고 MCP로 노출할 수 있습니다.')}</p>
                {canWrite && onPlaceAgentRulesOnCanvas && (
                  <button type="button" className="ide-small-btn is-primary" onClick={handleCreateRuleSet}>
                    <Icon name="shield" size={12} />
                    <span>{ui('에이전트 규칙 세트 만들기')}</span>
                  </button>
                )}
              </div>
            )}
          </>
        ) : sidebarTab === 'explorer' ? (
          <>
            <header className="ide-sidebar-header">
              <button type="button" className="ide-root-select" aria-pressed={selectedDir === root}
                title={'/workspace' + (root === '/' ? '' : root)} onClick={() => selectDir(root)}>
                <strong>{root === '/' ? '/workspace' : root}</strong>
              </button>
              <div className="ide-sidebar-actions">
                {canWrite && (
                  <>
                    <button type="button" title={ui('새 파일')} onClick={() => { startCreate(targetDir, 'file'); }}>
                      <Icon name="plus" size={13} />
                    </button>
                    <button type="button" title={ui('새 폴더')} onClick={() => { startCreate(targetDir, 'folder'); }}>
                      <Icon name="folder" size={13} />
                    </button>
                  </>
                )}
                <button
                  type="button"
                  title={ui('디렉터리 새로고침')}
                  onClick={() => ideStore.refreshLoadedDirectories([...expandedDirs]).catch(err => setError(err.message))}
                >
                  <Icon name="reset" size={13} />
                </button>
              </div>
            </header>

            {createModal && (
              <form className="ide-inline-form" onSubmit={handleCreateSubmit}>
                <label>
                  <span>{createModal.dir} / {ui(createModal.kind === 'folder' ? '새 폴더' : '새 파일')}</span>
                  <input
                    id={`${fieldId}-create-name`}
                    autoFocus
                    placeholder={createModal.kind === 'folder' ? 'src' : 'main.py'}
                    value={createName}
                    onChange={e => setCreateName(e.target.value)}
                  />
                </label>
                <div>
                  <button type="submit" className="ide-small-btn is-primary">{ui('생성')}</button>
                  <button type="button" className="ide-small-btn" onClick={() => setCreateModal(null)}>{ui('취소')}</button>
                </div>
              </form>
            )}

            {renameTarget && (
              <form className="ide-inline-form" onSubmit={handleRenameSubmit}>
                <label>
                  <span>{ui('이름 변경')}: {renameTarget.name}</span>
                  <input
                    id={`${fieldId}-rename-val`}
                    autoFocus
                    value={renameValue}
                    onChange={e => setRenameValue(e.target.value)}
                  />
                </label>
                <div>
                  <button type="submit" className="ide-small-btn is-primary">{ui('변경')}</button>
                  <button type="button" className="ide-small-btn" onClick={() => setRenameTarget(null)}>{ui('취소')}</button>
                </div>
              </form>
            )}

            <div className="ide-tree-scroll">
              {ideState.loadingDirs[root] && !rootEntries.length && (
                <div className="ide-tree-empty">{ui('VM 워크스페이스를 불러오고 있습니다…')}</div>
              )}
              {!ideState.loadingDirs[root] && !rootEntries.length && (
                <div className="ide-tree-empty">{'폴더가 비어 있습니다.'}</div>
              )}
              {rootEntries.map(entry => (
                <FileTreeNode
                  key={entry.path}
                  entry={entry}
                  depth={0}
                  ideState={ideState}
                  expandedDirs={expandedDirs}
                  activePath={selectedDir || activePath}
                  canWrite={canWrite}
                  onSelectDir={selectDir}
                  onToggleDir={handleToggleDir}
                  onOpenFile={handleOpenFile}
                  onStartCreate={startCreate}
                  onStartRename={item => {
                    setRenameTarget(item);
                    setRenameValue(item.name);
                  }}
                  onDelete={handleDeleteEntry}
                />
              ))}
            </div>

            {/* Compact staging summary footer inside explorer */}
            {stagedList.length > 0 && (
              <button type="button" className="ide-explorer-staging-pill" onClick={() => setSidebarTab('staging')}>
                <Icon name="layers" size={13} />
                <span>{ui('스테이징 중')} {stagedList.length}{ui('개')}</span>
                <small>{stagedList.filter(s => s.dirty).length} {ui('미저장')}</small>
              </button>
            )}
          </>
        ) : (
          /* Staging Area Inspector */
          <>
            <header className="ide-sidebar-header">
              <strong>{ui('스테이징 영역')}</strong>
              <button type="button" title={ui('새로고침')} onClick={() => ideStore.refreshStagingList().catch(() => {})}>
                <Icon name="reset" size={13} />
              </button>
            </header>

            <div className="ide-staging-info-box">
              <p>{ui('파일을 열면 동시성 락(뮤텍스)으로 1회만 스테이징되며, 모든 참여자가 실시간 Yjs 버퍼를 공유합니다. 저장 전까지 VM 터미널에는 기존 디스크 파일이 유지됩니다.')}</p>
              <label className="ide-idle-select">
                <span>{ui('유휴 자동 저장·내림 시간')}</span>
                <select
                  id={`${fieldId}-idle-timeout`}
                  disabled={!canWrite}
                  value={ideState.idleTimeoutMs}
                  onChange={e => ideStore.setIdleTimeout(Number(e.target.value)).catch(err => setError(err.message))}
                >
                  {IDLE_TIMEOUT_PRESETS.map(p => (
                    <option key={p.ms} value={p.ms}>{ui(p.label)}</option>
                  ))}
                </select>
              </label>
            </div>

            <div className="ide-staging-list">
              {stagedList.map(item => {
                const remaining = Math.max(0, (item.expires_at || 0) - now);
                return (
                  <article key={item.path} className={`ide-staging-card${item.dirty ? ' is-dirty' : ''}`}>
                    <div className="ide-staging-card-head">
                      <button type="button" onClick={() => handleOpenFile(item.path)} title={item.path}>
                        <span className="ide-file-dot" style={{ backgroundColor: fileBadgeColor(item.path) }} />
                        <strong>{baseName(item.path)}</strong>
                      </button>
                      <span className={`ide-stage-pill${item.dirty ? ' is-dirty' : ''}`}>
                        {item.dirty ? ui('미저장') : ui('동기화됨')}
                      </span>
                    </div>
                    <small className="ide-staging-path">{item.path}</small>
                    <div className="ide-staging-meta">
                      <span><Icon name="clock" size={11} /> {formatCountdown(remaining)} {ui('후 자동 저장·내림')}</span>
                      <span><Icon name="user" size={11} /> {(item.editors || []).length}</span>
                    </div>
                    {canWrite && (
                      <div className="ide-staging-card-actions">
                        <button type="button" className="ide-small-btn is-primary" disabled={item.saving} onClick={() => handleSave(item.path)}>
                          {ui(item.saving ? '저장 중…' : 'VM 저장')}
                        </button>
                        <button type="button" className="ide-small-btn" disabled={item.saving} onClick={() => handleUnstage(item.path, item.dirty)}>
                          {ui(item.dirty ? '저장 후 내리기' : '내리기')}
                        </button>
                      </div>
                    )}
                  </article>
                );
              })}
              {!stagedList.length && (
                <p className="ide-tree-empty">{ui('현재 스테이징 영역에 올라간 파일이 없습니다.')}</p>
              )}
            </div>
          </>
        )}
      </ServicePanel>

      {/* Main Editor + Bottom Terminal Column */}
      <div className="ide-main-column">
        {/* Open File Tabs */}
        <div className="ide-tabs-bar" role="tablist">
          {selectedRuleSet && effectiveRulePath && (
            <div
              role="tab"
              aria-selected={activeEditorKind === 'rules'}
              className={`ide-tab${activeEditorKind === 'rules' ? ' is-active' : ''}`}
              onClick={() => { setActiveEditorKind('rules'); setSidebarTab('rules'); }}
            >
              <Icon name="shield" size={11} />
              <span className="ide-tab-label" title={effectiveRulePath}>
                {selectedRuleData?.title || ui('에이전트 규칙')}: {baseName(effectiveRulePath)}
              </span>
            </div>
          )}
          {openTabs.map(tabPath => {
            const info = ideState.openFiles[tabPath];
            const summary = ideState.stagedSummary[tabPath];
            const dirty = Boolean(info?.dirty ?? summary?.dirty);
            const active = activeEditorKind === 'vm' && tabPath === activePath;
            return (
              <div
                key={tabPath}
                role="tab"
                aria-selected={active}
                className={`ide-tab${active ? ' is-active' : ''}`}
                onClick={() => { setActiveEditorKind('vm'); void handleOpenFile(tabPath); }}
              >
                <span className="ide-file-dot" style={{ backgroundColor: fileBadgeColor(tabPath) }} />
                <span className="ide-tab-label" title={tabPath}>{baseName(tabPath)}</span>
                {dirty && <i className="ide-tab-dirty-dot" title={ui('미저장 변경사항')} />}
                <button type="button" className="ide-tab-close" onClick={e => handleCloseTab(tabPath, e)} aria-label={ui('탭 닫기')}>
                  <Icon name="close" size={11} />
                </button>
              </div>
            );
          })}
          {loadingPath && <span className="ide-tab-loading">{ui('스테이징 중')}: {baseName(loadingPath)}…</span>}
        </div>

        {/* Active File Action Bar */}
        {activeEditorKind === 'vm' && activePath && activeFile && (
          <div className="ide-editor-toolbar">
            <div className="ide-breadcrumb">
              <code title={'/workspace' + activePath}>{compact ? activePath.split('/').at(-1) : '/workspace' + activePath}</code>
              <span className="ide-lang-pill">{activeLanguage}</span>
              <span className={`ide-status-chip${activeFile.dirty ? ' is-dirty' : ' is-clean'}`}>
                {activeFile.dirty ? ui('스테이징 · 미저장') : ui('스테이징 · 저장됨')}
              </span>
              <span className="ide-countdown-chip" title={ui('아무도 이용하지 않으면 자동으로 VM에 저장되고 스테이징에서 내려갑니다.')}>
                <Icon name="clock" size={11} />
                {formatCountdown(Math.max(0, (activeFile.expiresAt || 0) - now))}
              </span>
              {(activeFile.editors || []).length > 0 && (
                <span className="ide-editors-chip">
                  <Icon name="user" size={11} />
                  {activeFile.editors.map(ed => ed.nickname).slice(0, 3).join(', ')}
                  {activeFile.editors.length > 3 ? ` +${activeFile.editors.length - 3}` : ''}
                </span>
              )}
            </div>

            <div className="ide-toolbar-actions">
              {canWrite && activeSession && (
                <>
                  <button
                    type="button"
                    className="ide-small-btn"
                    disabled={!activeSession.canUndo?.()}
                    onClick={() => activeSession.undo()}
                    title={ui('실행 취소 (Ctrl+Z)')}
                    aria-label={ui('실행 취소')}
                  >
                    ↩
                  </button>
                  <button
                    type="button"
                    className="ide-small-btn"
                    disabled={!activeSession.canRedo?.()}
                    onClick={() => activeSession.redo()}
                    title={ui('다시 실행 (Ctrl+Shift+Z)')}
                    aria-label={ui('다시 실행')}
                  >
                    ↪
                  </button>
                </>
              )}
              {isRichRuleExtension(activePath) && (
                <button
                  type="button"
                  className={`ide-small-btn${vmVisualMode ? ' is-active' : ''}`}
                  onClick={() => { setShowDiskDiff(false); setVmVisualMode(v => !v); }}
                  title={ui('확장자별 규칙 시각 편집 UI와 Monaco 코드 편집기 전환')}
                >
                  <Icon name={vmVisualMode ? 'code' : 'shield'} size={11} />
                  <span>{ui(vmVisualMode ? '코드 편집' : '규칙 UI 편집')}</span>
                </button>
              )}
              <button
                type="button"
                data-testid="ide-toolbar-viz-toggle"
                className={`ide-small-btn${vizPanelOpen ? ' is-active' : ''}`}
                onClick={() => setVizPanelOpen(v => !v)}
                title={ui('우측 패널에서 코드를 한 줄씩 실행하며 자료구조와 메모리 상태를 확인합니다.')}
              >
                <Icon name="dockRight" size={11} />
                <span>{ui(vizPanelOpen ? '시각화 닫기' : '한 줄 실행 · 시각화')}</span>
              </button>
              <button
                type="button"
                className={`ide-small-btn${showDiskDiff ? ' is-active' : ''}`}
                onClick={handleToggleDiskDiff}
                title={ui('스테이징 버퍼와 실제 VM 디스크(/workspace) 내용 비교')}
              >
                {ui(showDiskDiff ? '에디터로' : compact ? '비교' : '디스크와 비교')}
              </button>
              {activeLanguage === 'rust' && canExecute && (
                <button type="button" className="ide-small-btn" disabled={running} onClick={() => handleRunActiveFile(true)}>
                  {ui('사전 빌드')}
                </button>
              )}
              {isRunnableLanguage(activeLanguage) && canExecute && (
                <button type="button" className="ide-small-btn" disabled={running} onClick={() => handleRunActiveFile()}>
                  <Icon name="play" size={11} />
                  <span>{ui(running ? '실행 중…' : '실행')}</span>
                </button>
              )}
              {canWrite && (
                <>
                  <button
                    type="button"
                    className="ide-small-btn is-primary"
                    disabled={activeFile.saving}
                    onClick={() => handleSave(activePath)}
                  >
                    {ui(activeFile.saving ? '저장 중…' : compact ? '저장' : 'VM 저장 (Ctrl+S)')}
                  </button>
                  <button
                    type="button"
                    className="ide-small-btn"
                    disabled={activeFile.saving}
                    onClick={() => handleUnstage(activePath, activeFile.dirty)}
                  >
                    {ui('내리기')}
                  </button>
                </>
              )}
            </div>
          </div>
        )}

        {(error || notice || activeFile?.conflict) && (
          <div className={`ide-banner${error || activeFile?.conflict ? ' is-error' : ''}`} role="status">
            <span>{error || activeFile?.error || notice}</span>
            {activeFile?.conflict && canWrite && (
              <button type="button" className="ide-small-btn is-primary" onClick={() => handleSave(activePath, { force: true })}>
                {ui('스테이징 내용으로 강제 덮어쓰기')}
              </button>
            )}
            <button type="button" className="ide-banner-close" onClick={() => { setError(''); setNotice(''); }}>×</button>
          </div>
        )}

        {/* Editor Canvas OR Disk Comparison View OR Agent Rules Studio */}
        <div className="ide-editor-stage">
          {activeEditorKind === 'flow' ? (
            <div className="flow-workspace">
              <div className="flow-picker">
                <strong>{ui('오케스트레이션')}</strong>
                {activeFlow && <select id={`${fieldId}-flow-select`} name="ide-flow-select" aria-label={ui('워크플로 선택')} value={activeFlow} onChange={e=>setFlowId(e.target.value)}>
                  {flows.map(id=><option key={id} value={id}>{items[id].title} · {id.slice(0,6)}</option>)}
                </select>}
                <button disabled={!canWrite} onClick={()=>{ const id=onCreateFlow(); if(id) setFlowId(id); }}>{ui('＋ 새 워크플로')}</button>
                {activeFlow && <button onClick={()=>onFocusCanvasObject(activeFlow)}>{ui('캔버스에서 보기')}</button>}
              </div>
              {activeFlow ? <FlowEditor view={runtimeStore.flowView("ide:"+activeFlow)} canRun={canRunFlow(items[activeFlow])} key={activeFlow} id={activeFlow} item={items[activeFlow]} onChange={onUpdateFlow} readOnly={!canWriteFlow(items[activeFlow])}/>
                : <p>{ui('새 워크플로를 만들면 캔버스에도 같은 그래프가 추가됩니다.')}</p>}
            </div>
          ) : activeEditorKind === 'rules' && selectedRuleSet ? (
            <AgentRulesVisualEditor
              path={effectiveRulePath}
              content={activeRuleEntry?.content ?? ''}
              mode={activeRuleEntry?.mode}
              interactive
              readOnly={!canWrite}
              onChangeContent={nextContent => {
                if (!effectiveRulePath || !canWrite) return;
                try {
                  const nextFiles = upsertRuleFile(selectedRuleFiles, effectiveRulePath, nextContent, activeRuleEntry?.mode);
                  patchSelectedRuleSet({ agentRulesFiles: nextFiles });
                } catch (err) {
                  setError(err?.message || ui('규칙 내용을 저장할 수 없습니다.'));
                }
              }}
              onChangeMode={nextMode => {
                if (!effectiveRulePath || !canWrite) return;
                try {
                  const nextFiles = upsertRuleFile(selectedRuleFiles, effectiveRulePath, activeRuleEntry?.content ?? '', nextMode);
                  patchSelectedRuleSet({ agentRulesFiles: nextFiles });
                } catch { /* ignore */ }
              }}
            />
          ) : activePath && activeFile && activeSession ? (
            showDiskDiff ? (
              <div className="ide-diff-split">
                <section>
                  <header>
                    <strong>{ui('VM 디스크 원본 (/workspace)')}</strong>
                    <small>{ui('터미널에서 읽히는 실제 파일')}</small>
                  </header>
                  <pre>{diskSnapshot?.content ?? activeFile.baseContent}</pre>
                </section>
                <section>
                  <header>
                    <strong>{ui('실시간 스테이징 버퍼 (Yjs)')}</strong>
                    <small>{ui(activeFile.dirty ? '미저장 변경사항 있음' : '디스크와 동일')}</small>
                  </header>
                  <pre>{activeFile.text}</pre>
                </section>
              </div>
            ) : vmVisualMode && isRichRuleExtension(activePath) ? (
              <AgentRulesVisualEditor
                path={activePath}
                content={activeFile.text ?? ''}
                interactive
                readOnly={!canWrite}
                onChangeContent={nextText => {
                  if (canWrite) activeSession.applyLocalText(nextText);
                }}
                onSave={() => { if (canWrite) void handleSave(activePath); }}
                renderCodeEditor={() => (
                  <IdeYjsMonacoEditor
                    key={`${activePath}:${activeFile.stageId}`}
                    session={activeSession}
                    path={activePath}
                    language={activeLanguage}
                    theme={theme}
                    readOnly={!canWrite}
                    awareness={activeFile.awareness}
                    onSave={() => { if (canWrite) void handleSave(activePath); }}
                    onRun={() => { if (canExecute) void handleRunActiveFile(); }}
                    onCursorChange={(cursor, readSelection) => {
                      ideStore.sendAwareness(activePath, cursor);
                      const excerpt = recipient && readSelection ? Array.from(readSelection()).slice(0,2000).join('') : null;
                      if (recipient) setSelection({path:activePath, range:cursor, excerpt});
                    }}
                  />
                )}
              />
            ) : (
              <IdeYjsMonacoEditor
                key={`${activePath}:${activeFile.stageId}`}
                session={activeSession}
                path={activePath}
                language={activeLanguage}
                theme={theme}
                readOnly={!canWrite}
                awareness={activeFile.awareness}
                highlightedLine={vizPanelOpen && activeEditorKind === 'vm' ? debugCursor.activeLine : null}
                nextLine={vizPanelOpen && activeEditorKind === 'vm' ? debugCursor.nextLine : null}
                breakpoints={activeFileBreakpoints}
                onToggleBreakpoint={vizPanelOpen && activeEditorKind === 'vm' ? handleToggleFileBreakpoint : null}
                onStepOver={vizPanelOpen && activeEditorKind === 'vm' ? () => stepControlRef.current?.stepNext?.() : null}
                onStepBack={vizPanelOpen && activeEditorKind === 'vm' ? () => stepControlRef.current?.stepPrev?.() : null}
                onSave={() => { if (canWrite) void handleSave(activePath); }}
                onRun={() => { if (canExecute) void handleRunActiveFile(); }}
                onCursorChange={(cursor, readSelection) => {
                  ideStore.sendAwareness(activePath, cursor);
                  const excerpt = recipient && readSelection ? Array.from(readSelection()).slice(0,2000).join('') : null;
                  if (recipient) setSelection({path:activePath, range:cursor, excerpt});
                }}
              />
            )
          ) : (
            <div className="ide-welcome-screen">
              <div className="ide-welcome-icon"><Icon name="code" size={32} /></div>
              <h3>{ui('FreLog VM Studio IDE')}</h3>
              {activePath && !activeSession && <button className="ide-small-btn" onClick={()=>handleOpenFile(activePath)}>{ui('파일 다시 열기 ·')} {baseName(activePath)}</button>}
              <p>{ui('왼쪽 파일 탐색기에서 /workspace 파일을 열어 실시간 공동 편집을 시작하세요.')}</p>
              {compact && <button type="button" className="ide-small-btn is-primary" onClick={() => selectPanel('explorer')}>
                <Icon name="folder" size={14} />{ui('파일 탐색기 (/workspace)')}
              </button>}
              <ul>
                <li>{ui('파일 열기 시 뮤텍스 동시성 락으로 VM에서 1회만 스테이징 영역에 적재됩니다.')}</li>
                <li>{ui('여러 참여자가 동시에 편집할 때 경량 Yjs CRDT로 실시간 동기화됩니다.')}</li>
                <li>{ui('저장 전까지 VM 디스크는 유지되어 터미널에서는 기존 파일이 보입니다.')}</li>
                <li>{ui('유휴 시간({min}) 동안 활동이 없으면 자동으로 VM에 저장되고 스테이징에서 내려갑니다.', { min: formatCountdown(ideState.idleTimeoutMs) })}</li>
              </ul>
              {onPlaceIdeObjectOnCanvas && canWrite && (
                <button type="button" className="ide-small-btn is-primary" onClick={() => onPlaceIdeObjectOnCanvas(targetDir, '')}>
                  <Icon name="grid" size={13} />
                  <span>{ui('캔버스에 WebGPU IDE 객체 배치')}</span>
                </button>
              )}
              {onPlaceAgentRulesOnCanvas && canWrite && (
                <button type="button" className="ide-small-btn" onClick={handleCreateRuleSet}>
                  <Icon name="shield" size={13} />
                  <span>{ui('에이전트 규칙 세트 만들기')}</span>
                </button>
              )}
              <button type="button" className="ide-small-btn" data-testid="ide-welcome-viz-open" onClick={() => setVizPanelOpen(true)}>
                <Icon name="dockRight" size={13} />
                <span>{ui('우측 한 줄 실행 · 시각화 패널 열기')}</span>
              </button>
            </div>
          )}
        </div>

        {/* Bottom Resizable Terminal & Output Drawer */}
        {bottomOpen && (
          <section className="ide-bottom-panel" aria-label={ui('터미널 및 출력')}>
            <div className="ide-bottom-tabs">
              <button type="button" className={bottomTab === 'terminal' ? 'is-active' : ''} onClick={() => setBottomTab('terminal')}>
                {!terminalTitle && <Icon name="terminal" size={12} />}
                <span className="ide-terminal-title" title={terminalTitle || ui('VM 터미널')}>{terminalTitle || ui('VM 터미널')}</span>
              </button>
              <button type="button" className={bottomTab === 'output' ? 'is-active' : ''} onClick={() => setBottomTab('output')}>
                <Icon name="play" size={12} /> {ui('실행 출력')}
              </button>
              <button type="button" className="ide-bottom-close" onClick={() => setBottomOpen(false)} aria-label={ui('패널 닫기')}>
                <Icon name="close" size={12} />
              </button>
            </div>

            <div className="ide-bottom-body">
              <div className="ide-terminal-slot" hidden={bottomTab !== 'terminal'}>
                <TerminalObject
                  id={ideTerminalId}
                  item={terminalObjectItem}
                  defaultTitle={ui('VM 터미널')}
                  onTitleChange={renameTerminal}
                  store={runtimeStore}
                  selected={bottomOpen && bottomTab === 'terminal'}
                  canExecute={canExecute}
                />
              </div>

              {bottomTab === 'output' && (
                <div className="ide-output-slot">
                  {runOutput ? (
                    <>
                      <div className="ide-output-meta">
                        <strong>{runOutput.path}</strong>
                        <span>{runOutput.language}</span>
                        <span>{runOutput.running ? ui('실행 중…') : `${ui('종료 코드')}: ${runOutput.exitCode ?? 0}`}</span>
                      </div>
                      <pre className="ide-output-pre">
                        {runOutput.output || (!runOutput.error && !runOutput.running ? ui('(출력 없음)') : '')}
                        {runOutput.error ? `\n${runOutput.error}` : ''}
                      </pre>
                    </>
                  ) : (
                    <p className="ide-tree-empty">{ui('코드 파일을 열고 실행(Shift+Enter)하면 출력이 여기에 표시됩니다.')}</p>
                  )}
                </div>
              )}
            </div>
          </section>
        )}
      </div>

      {/* Right Collapsible Line-by-Line Debugger & Data Structure / Memory / Proof Visualizer */}
      <IdeCodeVizPanel
        open={vizPanelOpen}
        onClose={() => setVizPanelOpen(false)}
        activePath={activeEditorKind === 'vm' ? activePath : ''}
        activeCode={activeEditorKind === 'vm' ? (activeFile?.text ?? '') : ''}
        canWrite={canWrite}
        canExecute={canExecute}
        initialLanguage={initialVizLanguage}
        initialCode={initialVizCode}
        initialStep={initialVizStep}
        initialNonce={initialVizNonce}
        fileBreakpoints={activeFileBreakpoints}
        onToggleFileBreakpoint={handleToggleFileBreakpoint}
        onDebugCursorChange={handleDebugCursorChange}
        stepControlRef={stepControlRef}
        onExecuteCode={onExecuteCode}
        onPlaceCodeVizOnCanvas={onPlaceCodeVizOnCanvas}
      />
    </div>
  );
}
