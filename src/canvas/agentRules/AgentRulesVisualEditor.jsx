import { useCallback, useId, useMemo, useState } from 'react';
import Icon from '../../components/Icon.jsx';
import MarkdownText from '../../components/MarkdownText.jsx';
import CanvasCodeEditor from '../CanvasCodeEditor.jsx';
import { ui } from '../../i18n/locale.js';
import { useUiLocale } from '../../i18n/useUiLocale.js';
import {
  formatBadgeMeta,
  formatJsonRule,
  monacoLanguageForRulePath,
  nextMatrixRowId,
  parseJsonRule,
  parseMarkdownRule,
  parseXmlRule,
  parseYamlRule,
  ruleFileFormat,
  serializeMarkdownMatrix,
  serializeMarkdownProse,
  serializeXmlRule,
  serializeYamlRule,
} from './agentRulesFormats.js';

const MAX_IDLE_MATRIX_ROWS = 18;
const MAX_IDLE_CODE_LINES = 42;
const MAX_STRUCTURED_DEPTH = 6;
const PRIORITY_PRESETS = ['P0', 'P1', 'P2', 'P3'];
const VALUE_TYPES = ['string', 'number', 'boolean', 'object', 'array', 'null'];

function isPriorityColumn(name = '') {
  const lower = String(name || '').toLowerCase();
  return lower.includes('priority') || lower.includes('우선') || lower.includes('중요');
}

function valueTypeOf(val) {
  if (val === null || val === undefined) return 'null';
  if (Array.isArray(val)) return 'array';
  return typeof val;
}

function coerceValueType(current, nextType) {
  if (nextType === 'null') return null;
  if (nextType === 'boolean') return Boolean(current && current !== 'false' && current !== '0');
  if (nextType === 'number') {
    const num = Number(current);
    return Number.isFinite(num) ? num : 0;
  }
  if (nextType === 'string') {
    return current === null || current === undefined
      ? ''
      : typeof current === 'object'
        ? JSON.stringify(current)
        : String(current);
  }
  if (nextType === 'array') return Array.isArray(current) ? current : (current == null ? [] : [current]);
  if (nextType === 'object') {
    return current && typeof current === 'object' && !Array.isArray(current) ? current : {};
  }
  return '';
}

function priorityTone(value = '') {
  const v = String(value || '').trim().toUpperCase();
  if (v === 'P0' || v === 'CRITICAL' || v === 'HIGH' || v === '필수') return 'p0';
  if (v === 'P1' || v === 'MEDIUM') return 'p1';
  if (v === 'P2' || v === 'LOW') return 'p2';
  return 'default';
}

// ---------------------------------------------------------------------------
// Recursive JSON / YAML Structured Data Visual Editor
// ---------------------------------------------------------------------------

function StructuredNode({
  value,
  pathKey,
  depth,
  readOnly,
  interactive,
  onChange,
}) {
  const type = valueTypeOf(value);

  if (type === 'object') {
    const entries = Object.entries(value || {});
    const updateKey = (oldKey, newKey) => {
      const clean = newKey.trim();
      if (!clean || clean === oldKey || Object.hasOwn(value, clean)) return;
      const next = {};
      for (const [k, v] of entries) {
        next[k === oldKey ? clean : k] = v;
      }
      onChange(next);
    };
    const updateVal = (key, nextVal) => onChange({ ...value, [key]: nextVal });
    const removeKey = key => {
      const next = { ...value };
      delete next[key];
      onChange(next);
    };
    const addField = () => {
      let idx = entries.length + 1;
      while (Object.hasOwn(value, `key_${idx}`)) idx++;
      onChange({ ...value, [`key_${idx}`]: '' });
    };

    return (
      <div className={`ar-struct-group is-object${depth === 0 ? ' is-root' : ''}`}>
        {entries.length === 0 && (
          <div className="ar-struct-empty">{ui('빈 객체 {}')}</div>
        )}
        {entries.slice(0, interactive ? 120 : 16).map(([k, v]) => {
          const childType = valueTypeOf(v);
          const isContainer = childType === 'object' || childType === 'array';
          return (
            <div key={`${pathKey}.${k}`} className={`ar-struct-row${isContainer ? ' is-container' : ''}`}>
              <div className="ar-struct-row-head">
                {interactive && !readOnly ? (
                  <input
                    type="text"
                    name="rule-struct-key"
                    className="ar-struct-key"
                    defaultValue={k}
                    aria-label={ui('키 이름')}
                    onBlur={e => updateKey(k, e.target.value)}
                    onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }}
                  />
                ) : (
                  <span className="ar-struct-key is-static">{k}</span>
                )}
                <span className="ar-struct-colon">:</span>
                {!isContainer && (
                  <StructuredScalar
                    value={v}
                    type={childType}
                    readOnly={readOnly}
                    interactive={interactive}
                    onChange={nv => updateVal(k, nv)}
                  />
                )}
                {interactive && !readOnly && (
                  <div className="ar-struct-controls">
                    <select
                      name="rule-struct-type"
                      className="ar-struct-type"
                      aria-label={ui('값 유형')}
                      value={childType}
                      onChange={e => updateVal(k, coerceValueType(v, e.target.value))}
                    >
                      {VALUE_TYPES.map(t => <option key={t} value={t}>{t}</option>)}
                    </select>
                    <button
                      type="button"
                      className="ar-icon-btn is-danger"
                      title={ui('속성 삭제')}
                      aria-label={ui('속성 삭제')}
                      onClick={() => removeKey(k)}
                    >
                      <Icon name="close" size={11} />
                    </button>
                  </div>
                )}
              </div>
              {isContainer && depth < MAX_STRUCTURED_DEPTH && (
                <div className="ar-struct-children">
                  <StructuredNode
                    value={v}
                    pathKey={`${pathKey}.${k}`}
                    depth={depth + 1}
                    readOnly={readOnly}
                    interactive={interactive}
                    onChange={nv => updateVal(k, nv)}
                  />
                </div>
              )}
            </div>
          );
        })}
        {interactive && !readOnly && (
          <button type="button" className="ar-mini-btn" onClick={addField}>
            <Icon name="plus" size={11} />
            <span>{ui('속성 추가')}</span>
          </button>
        )}
      </div>
    );
  }

  if (type === 'array') {
    const arr = Array.isArray(value) ? value : [];
    const updateIdx = (idx, nv) => onChange(arr.map((item, i) => (i === idx ? nv : item)));
    const removeIdx = idx => onChange(arr.filter((_, i) => i !== idx));
    const addItem = () => {
      const sample = arr.length > 0 && valueTypeOf(arr[0]) === 'object'
        ? Object.fromEntries(Object.keys(arr[0]).map(k => [k, '']))
        : '';
      onChange([...arr, sample]);
    };

    return (
      <div className={`ar-struct-group is-array${depth === 0 ? ' is-root' : ''}`}>
        {arr.length === 0 && (
          <div className="ar-struct-empty">{ui('빈 배열 []')}</div>
        )}
        {arr.slice(0, interactive ? 100 : 12).map((item, idx) => {
          const childType = valueTypeOf(item);
          const isContainer = childType === 'object' || childType === 'array';
          return (
            <div key={`${pathKey}[${idx}]`} className={`ar-struct-row${isContainer ? ' is-container' : ''}`}>
              <div className="ar-struct-row-head">
                <span className="ar-struct-index">#{idx + 1}</span>
                {!isContainer && (
                  <StructuredScalar
                    value={item}
                    type={childType}
                    readOnly={readOnly}
                    interactive={interactive}
                    onChange={nv => updateIdx(idx, nv)}
                  />
                )}
                {interactive && !readOnly && (
                  <div className="ar-struct-controls">
                    <select
                      name="rule-struct-type"
                      className="ar-struct-type"
                      aria-label={ui('값 유형')}
                      value={childType}
                      onChange={e => updateIdx(idx, coerceValueType(item, e.target.value))}
                    >
                      {VALUE_TYPES.map(t => <option key={t} value={t}>{t}</option>)}
                    </select>
                    <button
                      type="button"
                      className="ar-icon-btn is-danger"
                      title={ui('항목 삭제')}
                      aria-label={ui('항목 삭제')}
                      onClick={() => removeIdx(idx)}
                    >
                      <Icon name="close" size={11} />
                    </button>
                  </div>
                )}
              </div>
              {isContainer && depth < MAX_STRUCTURED_DEPTH && (
                <div className="ar-struct-children">
                  <StructuredNode
                    value={item}
                    pathKey={`${pathKey}[${idx}]`}
                    depth={depth + 1}
                    readOnly={readOnly}
                    interactive={interactive}
                    onChange={nv => updateIdx(idx, nv)}
                  />
                </div>
              )}
            </div>
          );
        })}
        {interactive && !readOnly && (
          <button type="button" className="ar-mini-btn" onClick={addItem}>
            <Icon name="plus" size={11} />
            <span>{ui('항목 추가')}</span>
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="ar-struct-group is-root">
      <StructuredScalar
        value={value}
        type={type}
        readOnly={readOnly}
        interactive={interactive}
        onChange={onChange}
      />
    </div>
  );
}

function StructuredScalar({ value, type, readOnly, interactive, onChange }) {
  if (!interactive || readOnly) {
    return (
      <span className={`ar-struct-val is-${type}`}>
        {type === 'null' ? 'null' : type === 'boolean' ? String(Boolean(value)) : String(value ?? '')}
      </span>
    );
  }
  if (type === 'boolean') {
    return (
      <label className="ar-struct-bool">
        <input
          type="checkbox"
          name="rule-struct-bool"
          checked={Boolean(value)}
          aria-label={ui('불리언 값')}
          onChange={e => onChange(e.target.checked)}
        />
        <span>{value ? 'true' : 'false'}</span>
      </label>
    );
  }
  if (type === 'null') {
    return <span className="ar-struct-val is-null">null</span>;
  }
  if (type === 'number') {
    return (
      <input
        type="number"
        name="rule-struct-number"
        className="ar-struct-input is-number"
        aria-label={ui('숫자 값')}
        value={Number.isFinite(value) ? value : 0}
        onChange={e => {
          const n = Number(e.target.value);
          onChange(Number.isFinite(n) ? n : 0);
        }}
      />
    );
  }
  return (
    <input
      type="text"
      name="rule-struct-string"
      className="ar-struct-input"
      aria-label={ui('문자열 값')}
      value={String(value ?? '')}
      onChange={e => onChange(e.target.value)}
    />
  );
}

// ---------------------------------------------------------------------------
// Recursive XML Tree Visual Editor
// ---------------------------------------------------------------------------

function XmlNodeEditor({ node, depth, readOnly, interactive, onChange, onDelete }) {
  const attrs = Object.entries(node?.attrs || {});
  const children = Array.isArray(node?.children) ? node.children : [];

  const updateTag = nextTag => {
    const clean = nextTag.trim().replace(/[^A-Za-z0-9_.:-]/g, '_');
    if (clean) onChange({ ...node, tag: clean });
  };
  const updateAttrKey = (oldKey, nextKey) => {
    const clean = nextKey.trim().replace(/[^A-Za-z0-9_.:-]/g, '_');
    if (!clean || clean === oldKey) return;
    const next = {};
    for (const [k, v] of attrs) next[k === oldKey ? clean : k] = v;
    onChange({ ...node, attrs: next });
  };
  const updateAttrVal = (key, val) => onChange({ ...node, attrs: { ...(node.attrs || {}), [key]: val } });
  const removeAttr = key => {
    const next = { ...(node.attrs || {}) };
    delete next[key];
    onChange({ ...node, attrs: next });
  };
  const addAttr = () => {
    let idx = attrs.length + 1;
    while (Object.hasOwn(node.attrs || {}, `attr${idx}`)) idx++;
    onChange({ ...node, attrs: { ...(node.attrs || {}), [`attr${idx}`]: '' } });
  };
  const addChild = () => {
    onChange({
      ...node,
      children: [...children, { tag: 'rule', attrs: { id: `R-${children.length + 1}` }, text: '', children: [] }],
    });
  };
  const updateChild = (idx, nextChild) => {
    onChange({ ...node, children: children.map((c, i) => (i === idx ? nextChild : c)) });
  };
  const removeChild = idx => {
    onChange({ ...node, children: children.filter((_, i) => i !== idx) });
  };

  return (
    <div className={`ar-xml-node${depth === 0 ? ' is-root' : ''}`}>
      <div className="ar-xml-node-head">
        <span className="ar-xml-bracket">&lt;</span>
        {interactive && !readOnly ? (
          <input
            type="text"
            name="rule-xml-tag"
            className="ar-xml-tag-input"
            defaultValue={node.tag}
            aria-label={ui('XML 태그 이름')}
            onBlur={e => updateTag(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }}
          />
        ) : (
          <strong className="ar-xml-tag">{node.tag}</strong>
        )}
        <span className="ar-xml-bracket">&gt;</span>

        {interactive && !readOnly && (
          <div className="ar-xml-actions">
            <button type="button" className="ar-mini-btn" onClick={addAttr}>
              <Icon name="plus" size={10} />
              <span>{ui('속성')}</span>
            </button>
            <button type="button" className="ar-mini-btn" onClick={addChild}>
              <Icon name="plus" size={10} />
              <span>{ui('하위 태그')}</span>
            </button>
            {onDelete && (
              <button type="button" className="ar-icon-btn is-danger" title={ui('노드 삭제')} aria-label={ui('노드 삭제')} onClick={onDelete}>
                <Icon name="trash" size={11} />
              </button>
            )}
          </div>
        )}
      </div>

      {attrs.length > 0 && (
        <div className="ar-xml-attrs">
          {attrs.map(([k, v]) => (
            <div key={k} className="ar-xml-attr-chip">
              {interactive && !readOnly ? (
                <>
                  <input
                    type="text"
                    name="rule-xml-attr-key"
                    className="ar-xml-attr-key"
                    defaultValue={k}
                    aria-label={ui('속성 이름')}
                    onBlur={e => updateAttrKey(k, e.target.value)}
                  />
                  <span>=</span>
                  <input
                    type="text"
                    name="rule-xml-attr-val"
                    className="ar-xml-attr-val"
                    value={v}
                    aria-label={ui('속성 값')}
                    onChange={e => updateAttrVal(k, e.target.value)}
                  />
                  <button type="button" className="ar-icon-btn" title={ui('속성 삭제')} aria-label={ui('속성 삭제')} onClick={() => removeAttr(k)}>
                    <Icon name="close" size={10} />
                  </button>
                </>
              ) : (
                <span><b>{k}</b>=&quot;{v}&quot;</span>
              )}
            </div>
          ))}
        </div>
      )}

      {(interactive && !readOnly) || node.text ? (
        <div className="ar-xml-text-row">
          {interactive && !readOnly ? (
            <input
              type="text"
              name="rule-xml-text"
              className="ar-xml-text-input"
              value={node.text || ''}
              placeholder={ui('태그 텍스트 내용')}
              aria-label={ui('태그 텍스트 내용')}
              onChange={e => onChange({ ...node, text: e.target.value })}
            />
          ) : (
            <p className="ar-xml-text-static">{node.text}</p>
          )}
        </div>
      ) : null}

      {children.length > 0 && depth < MAX_STRUCTURED_DEPTH && (
        <div className="ar-xml-children">
          {children.slice(0, interactive ? 60 : 12).map((child, idx) => (
            <XmlNodeEditor
              key={`${child.tag}-${idx}`}
              node={child}
              depth={depth + 1}
              readOnly={readOnly}
              interactive={interactive}
              onChange={nc => updateChild(idx, nc)}
              onDelete={() => removeChild(idx)}
            />
          ))}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Main Extension-Aware Agent Rules Visual + IDE Editor
// ---------------------------------------------------------------------------

export default function AgentRulesVisualEditor({
  path = '',
  content = '',
  mode,
  onChangeContent,
  onChangeMode,
  readOnly = false,
  interactive = true,
  compact = false,
  renderCodeEditor,
  onSave,
}) {
  useUiLocale();
  const fieldId = useId();
  const format = ruleFileFormat(path);
  const badge = formatBadgeMeta(path);
  const monacoLanguage = monacoLanguageForRulePath(path);

  const mdParsed = useMemo(
    () => (format === 'markdown' ? parseMarkdownRule(content) : null),
    [format, content],
  );
  const jsonParsed = useMemo(
    () => (format === 'json' ? parseJsonRule(content) : null),
    [format, content],
  );
  const yamlParsed = useMemo(
    () => (format === 'yaml' ? parseYamlRule(content) : null),
    [format, content],
  );
  const xmlParsed = useMemo(
    () => (format === 'xml' ? parseXmlRule(content) : null),
    [format, content],
  );

  // Active editor view per file format
  const [localView, setLocalView] = useState(null); // null -> follow mode / auto-detected
  const [matrixFilter, setMatrixFilter] = useState('');
  const [newColumnName, setNewColumnName] = useState('');
  const [prosePreview, setProsePreview] = useState(false);

  const effectiveView = useMemo(() => {
    if (localView && localView.path === path) return localView.view;
    if (format === 'markdown') {
      if (mode === 'code' || mode === 'matrix' || mode === 'prose') return mode;
      return mdParsed?.mode || 'prose';
    }
    if (mode === 'code') return 'code';
    return 'visual';
  }, [localView, path, format, mode, mdParsed?.mode]);

  const selectView = useCallback(nextView => {
    setLocalView({ path, view: nextView });
    onChangeMode?.(nextView === 'visual' ? undefined : nextView);
  }, [path, onChangeMode]);

  // ---- Markdown Matrix mutations ----
  const commitMatrix = useCallback(patch => {
    if (!mdParsed || readOnly) return;
    const next = serializeMarkdownMatrix({
      frontmatter: patch.frontmatter ?? mdParsed.frontmatter,
      heading: patch.heading ?? mdParsed.heading,
      description: patch.description ?? mdParsed.description,
      columns: patch.columns ?? mdParsed.matrix.columns,
      rows: patch.rows ?? mdParsed.matrix.rows,
      trailingNotes: patch.trailingNotes ?? mdParsed.trailingNotes,
    });
    onChangeContent?.(next);
  }, [mdParsed, readOnly, onChangeContent]);

  const commitProse = useCallback(patch => {
    if (!mdParsed || readOnly) return;
    const next = serializeMarkdownProse({
      frontmatter: patch.frontmatter ?? mdParsed.frontmatter,
      heading: patch.heading ?? mdParsed.heading,
      description: patch.description ?? mdParsed.description,
      proseBody: patch.proseBody ?? mdParsed.proseBody,
    });
    onChangeContent?.(next);
  }, [mdParsed, readOnly, onChangeContent]);

  const handleAddColumn = event => {
    event?.preventDefault();
    if (!mdParsed || readOnly) return;
    const cols = [...mdParsed.matrix.columns];
    const label = newColumnName.trim() || `${ui('열')} ${cols.length + 1}`;
    const nextCols = [...cols, label];
    const nextRows = mdParsed.matrix.rows.map(row => [...row, '']);
    setNewColumnName('');
    commitMatrix({ columns: nextCols, rows: nextRows });
  };

  const handleRenameColumn = (colIdx, label) => {
    if (!mdParsed || readOnly) return;
    const nextCols = mdParsed.matrix.columns.map((c, i) => (i === colIdx ? (label.trim() || c) : c));
    commitMatrix({ columns: nextCols });
  };

  const handleMoveColumn = (colIdx, delta) => {
    if (!mdParsed || readOnly) return;
    const target = colIdx + delta;
    const cols = [...mdParsed.matrix.columns];
    if (target < 0 || target >= cols.length) return;
    [cols[colIdx], cols[target]] = [cols[target], cols[colIdx]];
    const nextRows = mdParsed.matrix.rows.map(row => {
      const copy = [...row];
      [copy[colIdx], copy[target]] = [copy[target], copy[colIdx]];
      return copy;
    });
    commitMatrix({ columns: cols, rows: nextRows });
  };

  const handleRemoveColumn = colIdx => {
    if (!mdParsed || readOnly || mdParsed.matrix.columns.length <= 1) return;
    const nextCols = mdParsed.matrix.columns.filter((_, i) => i !== colIdx);
    const nextRows = mdParsed.matrix.rows.map(row => row.filter((_, i) => i !== colIdx));
    commitMatrix({ columns: nextCols, rows: nextRows });
  };

  const handleAddRow = () => {
    if (!mdParsed || readOnly) return;
    const cols = mdParsed.matrix.columns;
    const rows = mdParsed.matrix.rows;
    const newRow = cols.map((col, idx) => {
      if (idx === 0) return nextMatrixRowId(rows);
      if (isPriorityColumn(col)) return 'P1';
      return '';
    });
    commitMatrix({ rows: [...rows, newRow] });
  };

  const handleUpdateCell = (rowIdx, colIdx, value) => {
    if (!mdParsed || readOnly) return;
    const nextRows = mdParsed.matrix.rows.map((row, r) => (
      r === rowIdx ? row.map((cell, c) => (c === colIdx ? value : cell)) : row
    ));
    commitMatrix({ rows: nextRows });
  };

  const handleMoveRow = (rowIdx, delta) => {
    if (!mdParsed || readOnly) return;
    const target = rowIdx + delta;
    const rows = [...mdParsed.matrix.rows];
    if (target < 0 || target >= rows.length) return;
    [rows[rowIdx], rows[target]] = [rows[target], rows[rowIdx]];
    commitMatrix({ rows });
  };

  const handleDuplicateRow = rowIdx => {
    if (!mdParsed || readOnly) return;
    const rows = [...mdParsed.matrix.rows];
    const cloned = [...(rows[rowIdx] || [])];
    if (cloned.length) cloned[0] = nextMatrixRowId(rows);
    rows.splice(rowIdx + 1, 0, cloned);
    commitMatrix({ rows });
  };

  const handleRemoveRow = rowIdx => {
    if (!mdParsed || readOnly) return;
    commitMatrix({ rows: mdParsed.matrix.rows.filter((_, i) => i !== rowIdx) });
  };

  const insertProseSnippet = snippet => {
    if (!mdParsed || readOnly) return;
    const cur = mdParsed.proseBody || '';
    const glue = cur && !cur.endsWith('\n') ? '\n' : '';
    commitProse({ proseBody: `${cur}${glue}${snippet}` });
  };

  const handleFormatCode = () => {
    if (readOnly) return;
    if (format === 'json' && jsonParsed?.ok) onChangeContent?.(formatJsonRule(jsonParsed.value));
    else if (format === 'yaml' && yamlParsed?.ok) onChangeContent?.(serializeYamlRule(yamlParsed.value));
    else if (format === 'xml' && xmlParsed?.ok) onChangeContent?.(serializeXmlRule(xmlParsed));
  };

  const renderStaticCode = () => {
    const lines = String(content || '').split('\n').slice(0, MAX_IDLE_CODE_LINES);
    return (
      <div className="ar-static-code">
        {lines.map((line, idx) => (
          <div key={idx} className="ar-code-line">
            <span className="ar-code-ln">{idx + 1}</span>
            <span className="ar-code-txt">{line || ' '}</span>
          </div>
        ))}
      </div>
    );
  };

  const filteredMatrixRows = useMemo(() => {
    if (!mdParsed) return [];
    const needle = matrixFilter.trim().toLowerCase();
    return mdParsed.matrix.rows
      .map((row, idx) => ({ row, idx }))
      .filter(({ row }) => !needle || row.some(cell => String(cell || '').toLowerCase().includes(needle)));
  }, [mdParsed, matrixFilter]);

  if (!path) {
    return (
      <div className="ar-empty-editor">
        <Icon name="document" size={24} />
        <p>{ui('왼쪽 탐색기에서 규칙 파일을 선택하거나 새 파일을 생성하세요.')}</p>
      </div>
    );
  }

  return (
    <div className={`ar-editor${compact ? ' is-compact' : ''}`} data-rule-format={format} data-rule-view={effectiveView}>
      {/* Extension-Aware View Switcher Toolbar */}
      <div className="ar-editor-bar">
        <div className="ar-editor-file-meta">
          <span className="ar-format-badge" style={{ '--ar-badge-color': badge.color }}>{badge.label}</span>
          <code className="ar-editor-path" title={path}>{path}</code>
        </div>

        <div className="ar-editor-mode-tabs" role="tablist" aria-label={ui('편집 모드')}>
          {format === 'markdown' ? (
            <>
              <button
                type="button"
                role="tab"
                aria-selected={effectiveView === 'matrix'}
                className={`ar-mode-btn${effectiveView === 'matrix' ? ' is-active' : ''}`}
                onClick={() => selectView('matrix')}
              >
                <Icon name="table" size={12} />
                <span>{ui('행렬')}</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={effectiveView === 'prose'}
                className={`ar-mode-btn${effectiveView === 'prose' ? ' is-active' : ''}`}
                onClick={() => selectView('prose')}
              >
                <Icon name="document" size={12} />
                <span>{ui('평문')}</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={effectiveView === 'code'}
                className={`ar-mode-btn${effectiveView === 'code' ? ' is-active' : ''}`}
                onClick={() => selectView('code')}
              >
                <Icon name="code" size={12} />
                <span>{ui('IDE 코드')}</span>
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                role="tab"
                aria-selected={effectiveView !== 'code'}
                className={`ar-mode-btn${effectiveView !== 'code' ? ' is-active' : ''}`}
                onClick={() => selectView('visual')}
              >
                <Icon name="layers" size={12} />
                <span>
                  {format === 'json' ? ui('JSON 구조')
                    : format === 'yaml' ? ui('YAML 구조')
                    : format === 'xml' ? ui('XML 트리')
                    : ui('텍스트')}
                </span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={effectiveView === 'code'}
                className={`ar-mode-btn${effectiveView === 'code' ? ' is-active' : ''}`}
                onClick={() => selectView('code')}
              >
                <Icon name="code" size={12} />
                <span>{ui('IDE 코드')}</span>
              </button>
              {interactive && !readOnly && ['json', 'yaml', 'xml'].includes(format) && (
                <button
                  type="button"
                  className="ar-mini-btn"
                  title={ui('문서 서식 정렬')}
                  onClick={handleFormatCode}
                >
                  {ui('정렬')}
                </button>
              )}
            </>
          )}
        </div>
      </div>

      {/* Main Editor Surface */}
      <div className="ar-editor-body">
        {effectiveView === 'code' ? (
          interactive ? (
            <div className="ar-monaco-wrap">
              {renderCodeEditor ? (
                renderCodeEditor({
                  value: content,
                  language: monacoLanguage,
                  onChange: next => { if (!readOnly) onChangeContent?.(next); },
                  onSave,
                })
              ) : (
                <CanvasCodeEditor
                  key={path}
                  value={content}
                  language={monacoLanguage}
                  onChange={next => { if (!readOnly) onChangeContent?.(next); }}
                  onSave={onSave}
                />
              )}
            </div>
          ) : (
            renderStaticCode()
          )
        ) : format === 'markdown' && effectiveView === 'matrix' && mdParsed ? (
          <div className="ar-matrix-view">
            {/* Document Header & Metadata */}
            <div className="ar-doc-meta">
              {interactive && !readOnly ? (
                <>
                  <input
                    id={`${fieldId}-md-heading`}
                    type="text"
                    className="ar-doc-title-input"
                    value={mdParsed.heading}
                    placeholder={ui('규칙 문서 제목')}
                    aria-label={ui('규칙 문서 제목')}
                    onChange={e => commitMatrix({ heading: e.target.value, frontmatter: { ...mdParsed.frontmatter, title: e.target.value } })}
                  />
                  <div className="ar-doc-meta-row">
                    <label className="ar-meta-field">
                      <span>{ui('적용 범위')}</span>
                      <input
                        type="text"
                        name="rule-md-scope"
                        value={mdParsed.frontmatter.scope || ''}
                        placeholder="src/**"
                        aria-label={ui('적용 범위')}
                        onChange={e => commitMatrix({ frontmatter: { ...mdParsed.frontmatter, scope: e.target.value } })}
                      />
                    </label>
                    <label className="ar-meta-field">
                      <span>{ui('트리거')}</span>
                      <select
                        name="rule-md-trigger"
                        aria-label={ui('트리거')}
                        value={mdParsed.frontmatter.trigger || 'always_on'}
                        onChange={e => commitMatrix({ frontmatter: { ...mdParsed.frontmatter, trigger: e.target.value } })}
                      >
                        <option value="always_on">always_on</option>
                        <option value="glob">glob</option>
                        <option value="model_decision">model_decision</option>
                        <option value="manual">manual</option>
                      </select>
                    </label>
                  </div>
                  <input
                    type="text"
                    name="rule-md-description"
                    className="ar-doc-desc-input"
                    value={mdParsed.description}
                    placeholder={ui('규칙 설명 (마크다운 인용문으로 저장됩니다)')}
                    aria-label={ui('규칙 설명')}
                    onChange={e => commitMatrix({ description: e.target.value })}
                  />
                </>
              ) : (
                <div className="ar-doc-static-head">
                  <strong>{mdParsed.heading || path}</strong>
                  {mdParsed.frontmatter.scope && <span className="ar-meta-chip">{mdParsed.frontmatter.scope}</span>}
                  {mdParsed.description && <p>{mdParsed.description}</p>}
                </div>
              )}
            </div>

            {/* Matrix Column & Row Controls */}
            {interactive && (
              <div className="ar-matrix-toolbar">
                <div className="ar-matrix-search">
                  <Icon name="search" size={12} />
                  <input
                    type="text"
                    name="rule-matrix-filter"
                    value={matrixFilter}
                    placeholder={ui('규칙 검색…')}
                    aria-label={ui('규칙 검색')}
                    onChange={e => setMatrixFilter(e.target.value)}
                  />
                </div>
                {!readOnly && (
                  <>
                    <form className="ar-add-col-form" onSubmit={handleAddColumn}>
                      <input
                        type="text"
                        name="rule-matrix-new-column"
                        value={newColumnName}
                        placeholder={ui('새 열 이름 (예: 검증 기준)')}
                        aria-label={ui('새 열 이름')}
                        onChange={e => setNewColumnName(e.target.value)}
                      />
                      <button type="submit" className="ar-mini-btn">
                        <Icon name="plus" size={11} />
                        <span>{ui('열 추가')}</span>
                      </button>
                    </form>
                    <button type="button" className="ar-mini-btn is-primary" onClick={handleAddRow}>
                      <Icon name="plus" size={11} />
                      <span>{ui('규칙 추가')}</span>
                    </button>
                  </>
                )}
              </div>
            )}

            {/* Requirements Matrix Table */}
            <div className="ar-matrix-table-wrap">
              <table className="ar-matrix-table">
                <thead>
                  <tr>
                    {mdParsed.matrix.columns.map((col, colIdx) => (
                      <th key={colIdx}>
                        {interactive && !readOnly ? (
                          <div className="ar-col-head-edit">
                            <input
                              type="text"
                              name="rule-matrix-column-name"
                              className="ar-col-name-input"
                              value={col}
                              aria-label={ui('열 이름')}
                              onChange={e => handleRenameColumn(colIdx, e.target.value)}
                            />
                            <span className="ar-col-head-btns">
                              <button
                                type="button"
                                className="ar-icon-btn"
                                disabled={colIdx === 0}
                                title={ui('열 왼쪽으로 이동')}
                                aria-label={ui('열 왼쪽으로 이동')}
                                onClick={() => handleMoveColumn(colIdx, -1)}
                              >‹</button>
                              <button
                                type="button"
                                className="ar-icon-btn"
                                disabled={colIdx === mdParsed.matrix.columns.length - 1}
                                title={ui('열 오른쪽으로 이동')}
                                aria-label={ui('열 오른쪽으로 이동')}
                                onClick={() => handleMoveColumn(colIdx, 1)}
                              >›</button>
                              <button
                                type="button"
                                className="ar-icon-btn is-danger"
                                disabled={mdParsed.matrix.columns.length <= 1}
                                title={ui('열 삭제')}
                                aria-label={ui('열 삭제')}
                                onClick={() => handleRemoveColumn(colIdx)}
                              >×</button>
                            </span>
                          </div>
                        ) : (
                          <span>{col}</span>
                        )}
                      </th>
                    ))}
                    {interactive && !readOnly && <th className="ar-row-ops-col">{ui('작업')}</th>}
                  </tr>
                </thead>
                <tbody>
                  {(interactive ? filteredMatrixRows : filteredMatrixRows.slice(0, MAX_IDLE_MATRIX_ROWS)).map(({ row, idx: rowIdx }) => (
                    <tr key={rowIdx}>
                      {mdParsed.matrix.columns.map((col, colIdx) => {
                        const cellValue = row[colIdx] ?? '';
                        const isPrio = isPriorityColumn(col);
                        return (
                          <td key={colIdx} className={colIdx === 0 ? 'is-id-col' : isPrio ? 'is-prio-col' : ''}>
                            {interactive && !readOnly ? (
                              isPrio ? (
                                <div className="ar-prio-cell">
                                  <input
                                    type="text"
                                    name="rule-matrix-priority"
                                    className={`ar-cell-input is-prio-tone-${priorityTone(cellValue)}`}
                                    value={cellValue}
                                    aria-label={col}
                                    onChange={e => handleUpdateCell(rowIdx, colIdx, e.target.value)}
                                  />
                                  <div className="ar-prio-picks">
                                    {PRIORITY_PRESETS.map(p => (
                                      <button
                                        key={p}
                                        type="button"
                                        className={`ar-prio-chip${cellValue === p ? ' is-active' : ''}`}
                                        onClick={() => handleUpdateCell(rowIdx, colIdx, p)}
                                      >{p}</button>
                                    ))}
                                  </div>
                                </div>
                              ) : (
                                <textarea
                                  rows={1}
                                  name="rule-matrix-cell"
                                  className="ar-cell-textarea"
                                  value={cellValue}
                                  aria-label={col}
                                  onChange={e => handleUpdateCell(rowIdx, colIdx, e.target.value)}
                                />
                              )
                            ) : (
                              isPrio ? (
                                <span className={`ar-prio-badge is-${priorityTone(cellValue)}`}>{cellValue || '—'}</span>
                              ) : (
                                <span className="ar-cell-static">{cellValue || '—'}</span>
                              )
                            )}
                          </td>
                        );
                      })}
                      {interactive && !readOnly && (
                        <td className="ar-row-ops-cell">
                          <button type="button" className="ar-icon-btn" disabled={rowIdx === 0} title={ui('위로 이동')} aria-label={ui('위로 이동')} onClick={() => handleMoveRow(rowIdx, -1)}>↑</button>
                          <button type="button" className="ar-icon-btn" disabled={rowIdx === mdParsed.matrix.rows.length - 1} title={ui('아래로 이동')} aria-label={ui('아래로 이동')} onClick={() => handleMoveRow(rowIdx, 1)}>↓</button>
                          <button type="button" className="ar-icon-btn" title={ui('행 복제')} aria-label={ui('행 복제')} onClick={() => handleDuplicateRow(rowIdx)}>
                            <Icon name="copy" size={11} />
                          </button>
                          <button type="button" className="ar-icon-btn is-danger" title={ui('행 삭제')} aria-label={ui('행 삭제')} onClick={() => handleRemoveRow(rowIdx)}>
                            <Icon name="trash" size={11} />
                          </button>
                        </td>
                      )}
                    </tr>
                  ))}
                  {filteredMatrixRows.length === 0 && (
                    <tr>
                      <td colSpan={mdParsed.matrix.columns.length + (interactive && !readOnly ? 1 : 0)} className="ar-table-empty">
                        {ui('등록된 규칙 행이 없습니다. 규칙 추가 버튼으로 새 항목을 작성하세요.')}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        ) : format === 'markdown' && mdParsed ? (
          /* Markdown Prose Visual Editor */
          <div className="ar-prose-view">
            <div className="ar-doc-meta">
              {interactive && !readOnly ? (
                <>
                  <input
                    id={`${fieldId}-prose-heading`}
                    type="text"
                    className="ar-doc-title-input"
                    value={mdParsed.heading}
                    placeholder={ui('규칙 문서 제목')}
                    aria-label={ui('규칙 문서 제목')}
                    onChange={e => commitProse({ heading: e.target.value, frontmatter: { ...mdParsed.frontmatter, title: e.target.value } })}
                  />
                  <div className="ar-doc-meta-row">
                    <label className="ar-meta-field">
                      <span>{ui('적용 범위')}</span>
                      <input
                        type="text"
                        name="rule-md-scope"
                        value={mdParsed.frontmatter.scope || ''}
                        placeholder="**/*"
                        aria-label={ui('적용 범위')}
                        onChange={e => commitProse({ frontmatter: { ...mdParsed.frontmatter, scope: e.target.value } })}
                      />
                    </label>
                    <label className="ar-meta-field">
                      <span>{ui('트리거')}</span>
                      <select
                        name="rule-md-trigger"
                        aria-label={ui('트리거')}
                        value={mdParsed.frontmatter.trigger || 'always_on'}
                        onChange={e => commitProse({ frontmatter: { ...mdParsed.frontmatter, trigger: e.target.value } })}
                      >
                        <option value="always_on">always_on</option>
                        <option value="glob">glob</option>
                        <option value="model_decision">model_decision</option>
                        <option value="manual">manual</option>
                      </select>
                    </label>
                  </div>
                </>
              ) : (
                <div className="ar-doc-static-head">
                  <strong>{mdParsed.heading || path}</strong>
                  {mdParsed.frontmatter.scope && <span className="ar-meta-chip">{mdParsed.frontmatter.scope}</span>}
                </div>
              )}
            </div>

            {interactive && !readOnly && (
              <div className="ar-prose-toolbar">
                <button type="button" className="ar-mini-btn" onClick={() => insertProseSnippet('## ')}>{ui('소제목')}</button>
                <button type="button" className="ar-mini-btn" onClick={() => insertProseSnippet('- ')}>{ui('목록')}</button>
                <button type="button" className="ar-mini-btn" onClick={() => insertProseSnippet('- [ ] ')}>{ui('체크리스트')}</button>
                <button type="button" className="ar-mini-btn" onClick={() => insertProseSnippet('```\n\n```\n')}>{ui('코드 블록')}</button>
                <button
                  type="button"
                  className={`ar-mini-btn ar-prose-preview-toggle${prosePreview ? ' is-active' : ''}`}
                  onClick={() => setProsePreview(v => !v)}
                >
                  <Icon name="eye" size={11} />
                  <span>{ui(prosePreview ? '편집기로' : '미리보기')}</span>
                </button>
              </div>
            )}

            {interactive && !readOnly && !prosePreview ? (
              <textarea
                name="rule-md-prose"
                className="ar-prose-textarea"
                value={mdParsed.proseBody}
                placeholder={ui('마크다운 평문 규칙을 입력하세요…')}
                aria-label={ui('마크다운 평문 편집')}
                onChange={e => commitProse({ proseBody: e.target.value })}
              />
            ) : (
              <div className="ar-prose-rendered">
                <MarkdownText source={mdParsed.proseBody || mdParsed.description || ''} />
              </div>
            )}
          </div>
        ) : format === 'json' && jsonParsed ? (
          <div className="ar-structured-view">
            {!jsonParsed.ok ? (
              <div className="ar-parse-error" role="alert">
                <strong>{ui('JSON 문법 오류')}</strong>
                <p>{jsonParsed.error}</p>
                {interactive && (
                  <button type="button" className="ar-mini-btn is-primary" onClick={() => selectView('code')}>
                    {ui('IDE 코드에서 수정')}
                  </button>
                )}
              </div>
            ) : (
              <StructuredNode
                value={jsonParsed.value}
                pathKey="$"
                depth={0}
                readOnly={readOnly}
                interactive={interactive}
                onChange={nextVal => onChangeContent?.(formatJsonRule(nextVal))}
              />
            )}
          </div>
        ) : format === 'yaml' && yamlParsed ? (
          <div className="ar-structured-view">
            {!yamlParsed.ok ? (
              <div className="ar-parse-error" role="alert">
                <strong>{ui('YAML 구문 오류')}</strong>
                <p>{yamlParsed.error}</p>
                {interactive && (
                  <button type="button" className="ar-mini-btn is-primary" onClick={() => selectView('code')}>
                    {ui('IDE 코드에서 수정')}
                  </button>
                )}
              </div>
            ) : (
              <StructuredNode
                value={yamlParsed.value}
                pathKey="$"
                depth={0}
                readOnly={readOnly}
                interactive={interactive}
                onChange={nextVal => onChangeContent?.(serializeYamlRule(nextVal))}
              />
            )}
          </div>
        ) : format === 'xml' && xmlParsed ? (
          <div className="ar-structured-view">
            {!xmlParsed.ok ? (
              <div className="ar-parse-error" role="alert">
                <strong>{ui('XML 구문 오류')}</strong>
                <p>{xmlParsed.error}</p>
                {interactive && (
                  <button type="button" className="ar-mini-btn is-primary" onClick={() => selectView('code')}>
                    {ui('IDE 코드에서 수정')}
                  </button>
                )}
              </div>
            ) : (
              <XmlNodeEditor
                node={xmlParsed.root}
                depth={0}
                readOnly={readOnly}
                interactive={interactive}
                onChange={nextRoot => onChangeContent?.(serializeXmlRule({ declaration: xmlParsed.declaration, root: nextRoot }))}
              />
            )}
          </div>
        ) : (
          /* Plain Text Fallback */
          <div className="ar-text-view">
            {interactive && !readOnly ? (
              <textarea
                name="rule-plain-text"
                className="ar-prose-textarea"
                value={content}
                placeholder={ui('에이전트 규칙 내용을 입력하세요…')}
                aria-label={ui('규칙 텍스트 편집')}
                onChange={e => onChangeContent?.(e.target.value)}
              />
            ) : (
              renderStaticCode()
            )}
          </div>
        )}
      </div>
    </div>
  );
}
