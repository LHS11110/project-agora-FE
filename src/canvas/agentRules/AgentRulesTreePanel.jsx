import { useId, useMemo, useState } from 'react';
import Icon from '../../components/Icon.jsx';
import { ui } from '../../i18n/locale.js';
import { useUiLocale } from '../../i18n/useUiLocale.js';
import { createRuleTemplate, formatBadgeMeta } from './agentRulesFormats.js';
import { buildRuleTree, joinRulePath, ruleBaseName, ruleParentDir } from './agentRulesModel.js';

const FILE_TEMPLATES = [
  { id: 'markdown-matrix', ext: '.md', label: '행렬 (.md)', mode: 'matrix' },
  { id: 'markdown-prose', ext: '.md', label: '평문 (.md)', mode: 'prose' },
  { id: 'json', ext: '.json', label: 'JSON', mode: undefined },
  { id: 'yaml', ext: '.yaml', label: 'YAML', mode: undefined },
  { id: 'xml', ext: '.xml', label: 'XML', mode: undefined },
  { id: 'text', ext: '.txt', label: 'TXT', mode: undefined },
];

function applyExtension(rawName, ext) {
  const clean = String(rawName || '').trim();
  if (!clean) return `new-rule${ext}`;
  const dot = clean.lastIndexOf('.');
  if (dot > 0) return clean;
  return `${clean}${ext}`;
}

function TreeBranch({
  node,
  depth,
  activePath,
  expandedDirs,
  interactive,
  readOnly,
  onToggleDir,
  onSelectFile,
  onStartCreate,
  onStartRename,
  onDelete,
}) {
  const isFolder = node.kind === 'folder';
  const expanded = expandedDirs.has(node.path);
  const isActive = !isFolder && activePath === node.path;
  const badge = !isFolder ? formatBadgeMeta(node.path) : null;

  return (
    <div className="ar-tree-node">
      <div
        className={`ar-tree-row${isActive ? ' is-active' : ''}`}
        style={{ paddingLeft: `${8 + depth * 13}px` }}
      >
        <button
          type="button"
          className="ar-tree-btn"
          onClick={() => (isFolder ? onToggleDir(node.path) : onSelectFile(node.path))}
        >
          {isFolder ? (
            <Icon name="chevron" size={10} className={`ar-tree-chevron${expanded ? ' is-open' : ''}`} />
          ) : (
            <span className="ar-tree-ext-dot" style={{ backgroundColor: badge.color }} />
          )}
          <Icon name={isFolder ? 'folder' : 'document'} size={12} className="ar-tree-icon" />
          <span className="ar-tree-name" title={node.path}>{node.name}</span>
          {!isFolder && (
            <span className="ar-tree-ext-pill" style={{ color: badge.color }}>{badge.label}</span>
          )}
        </button>

        {interactive && !readOnly && (
          <span className="ar-tree-row-actions">
            {isFolder && (
              <>
                <button type="button" title={ui('새 규칙 파일')} aria-label={ui('새 규칙 파일')} onClick={() => onStartCreate(node.path, 'file')}>
                  <Icon name="plus" size={10} />
                </button>
                <button type="button" title={ui('새 폴더')} aria-label={ui('새 폴더')} onClick={() => onStartCreate(node.path, 'folder')}>
                  <Icon name="folder" size={10} />
                </button>
              </>
            )}
            <button type="button" title={ui('이름 변경')} aria-label={ui('이름 변경')} onClick={() => onStartRename(node)}>
              <Icon name="pen" size={10} />
            </button>
            <button type="button" title={ui('삭제')} aria-label={ui('삭제')} onClick={() => onDelete(node.path)}>
              <Icon name="trash" size={10} />
            </button>
          </span>
        )}
      </div>

      {isFolder && expanded && node.children.length > 0 && (
        <div className="ar-tree-children">
          {node.children.map(child => (
            <TreeBranch
              key={child.path}
              node={child}
              depth={depth + 1}
              activePath={activePath}
              expandedDirs={expandedDirs}
              interactive={interactive}
              readOnly={readOnly}
              onToggleDir={onToggleDir}
              onSelectFile={onSelectFile}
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

export default function AgentRulesTreePanel({
  files = [],
  activePath = '',
  interactive = true,
  readOnly = false,
  onSelectFile,
  onCreateFile,
  onCreateFolder,
  onRenameEntry,
  onDeleteEntry,
}) {
  useUiLocale();
  const fieldId = useId();
  const tree = useMemo(() => buildRuleTree(files), [files]);

  const [expandedDirs, setExpandedDirs] = useState(() => {
    const initial = new Set(['/']);
    for (const entry of files) {
      if (entry.kind === 'folder') initial.add(entry.path);
    }
    return initial;
  });
  const [creating, setCreating] = useState(null); // null | { dir, kind: 'file' | 'folder' }
  const [createName, setCreateName] = useState('');
  const [templateId, setTemplateId] = useState('markdown-matrix');
  const [renaming, setRenaming] = useState(null); // null | { path, name }
  const [renameVal, setRenameVal] = useState('');

  const handleToggleDir = dirPath => {
    setExpandedDirs(prev => {
      const next = new Set(prev);
      if (next.has(dirPath)) next.delete(dirPath);
      else next.add(dirPath);
      return next;
    });
  };

  const handleStartCreate = (dir, kind) => {
    setRenaming(null);
    setCreating({ dir, kind });
    setCreateName('');
    setExpandedDirs(prev => new Set([...prev, dir]));
  };

  const handleCreateSubmit = event => {
    event.preventDefault();
    if (!creating) return;
    if (creating.kind === 'folder') {
      const folderName = createName.trim();
      if (!folderName) return;
      const targetPath = joinRulePath(creating.dir, folderName);
      onCreateFolder?.(targetPath);
      setExpandedDirs(prev => new Set([...prev, creating.dir, targetPath]));
    } else {
      const tpl = FILE_TEMPLATES.find(t => t.id === templateId) || FILE_TEMPLATES[0];
      const finalName = applyExtension(createName.trim(), tpl.ext);
      const targetPath = joinRulePath(creating.dir, finalName);
      const title = finalName.replace(/\.[^.]+$/, '');
      const content = createRuleTemplate(tpl.id, title);
      onCreateFile?.(targetPath, content, tpl.mode);
    }
    setCreating(null);
    setCreateName('');
  };

  const handleRenameSubmit = event => {
    event.preventDefault();
    if (!renaming || !renameVal.trim()) return;
    const nextPath = joinRulePath(ruleParentDir(renaming.path), renameVal.trim());
    if (nextPath !== renaming.path) {
      onRenameEntry?.(renaming.path, nextPath);
    }
    setRenaming(null);
  };

  return (
    <aside className="ar-tree-panel" aria-label={ui('규칙 디렉터리 구조')}>
      <div className="ar-tree-head">
        <span>{ui('규칙 탐색기')}</span>
        {interactive && !readOnly && (
          <span className="ar-tree-head-tools">
            <button type="button" title={ui('새 규칙 파일')} aria-label={ui('새 규칙 파일')} onClick={() => handleStartCreate('/', 'file')}>
              <Icon name="plus" size={11} />
            </button>
            <button type="button" title={ui('새 폴더')} aria-label={ui('새 폴더')} onClick={() => handleStartCreate('/', 'folder')}>
              <Icon name="folder" size={11} />
            </button>
          </span>
        )}
      </div>

      {interactive && !readOnly && creating && (
        <form className="ar-tree-form" onSubmit={handleCreateSubmit}>
          <div className="ar-tree-form-title">
            {creating.dir === '/' ? '/' : `${creating.dir}/`} · {ui(creating.kind === 'folder' ? '새 폴더' : '새 규칙 파일')}
          </div>
          {creating.kind === 'file' && (
            <div className="ar-template-chips">
              {FILE_TEMPLATES.map(tpl => (
                <button
                  key={tpl.id}
                  type="button"
                  className={`ar-tpl-chip${templateId === tpl.id ? ' is-active' : ''}`}
                  onClick={() => setTemplateId(tpl.id)}
                >
                  {ui(tpl.label)}
                </button>
              ))}
            </div>
          )}
          <input
            id={`${fieldId}-create`}
            type="text"
            autoFocus
            value={createName}
            placeholder={creating.kind === 'folder' ? ui('폴더 이름 (예: specs)') : ui('파일 이름 (예: api-rules)')}
            aria-label={ui(creating.kind === 'folder' ? '새 폴더 이름' : '새 파일 이름')}
            onChange={e => setCreateName(e.target.value)}
          />
          <div className="ar-tree-form-actions">
            <button type="submit" className="ar-mini-btn is-primary">{ui('생성')}</button>
            <button type="button" className="ar-mini-btn" onClick={() => setCreating(null)}>{ui('취소')}</button>
          </div>
        </form>
      )}

      {interactive && !readOnly && renaming && (
        <form className="ar-tree-form" onSubmit={handleRenameSubmit}>
          <div className="ar-tree-form-title">{ui('이름 변경')} · {ruleBaseName(renaming.path)}</div>
          <input
            id={`${fieldId}-rename`}
            type="text"
            autoFocus
            value={renameVal}
            aria-label={ui('새 이름')}
            onChange={e => setRenameVal(e.target.value)}
          />
          <div className="ar-tree-form-actions">
            <button type="submit" className="ar-mini-btn is-primary">{ui('변경')}</button>
            <button type="button" className="ar-mini-btn" onClick={() => setRenaming(null)}>{ui('취소')}</button>
          </div>
        </form>
      )}

      <div className="ar-tree-list">
        {tree.length === 0 ? (
          <div className="ar-tree-empty">{ui('규칙 파일이 없습니다.')}</div>
        ) : (
          tree.map(node => (
            <TreeBranch
              key={node.path}
              node={node}
              depth={0}
              activePath={activePath}
              expandedDirs={expandedDirs}
              interactive={interactive}
              readOnly={readOnly}
              onToggleDir={handleToggleDir}
              onSelectFile={onSelectFile}
              onStartCreate={handleStartCreate}
              onStartRename={n => {
                setCreating(null);
                setRenaming({ path: n.path, name: n.name });
                setRenameVal(n.name);
              }}
              onDelete={onDeleteEntry}
            />
          ))
        )}
      </div>
    </aside>
  );
}
