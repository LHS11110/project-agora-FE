// Pure-JS format parsers, serializers, and templates for Agent Rules documents.
// Runs identically in browser UI and Node MCP server without DOM dependencies.

export const RULE_FORMATS = Object.freeze(['markdown', 'json', 'yaml', 'xml', 'text']);

export function fileExtension(path = '') {
  const clean = String(path || '').trim();
  const slash = clean.lastIndexOf('/');
  const base = slash >= 0 ? clean.slice(slash + 1) : clean;
  const dot = base.lastIndexOf('.');
  if (dot <= 0 || dot === base.length - 1) return '';
  return base.slice(dot + 1).toLowerCase();
}

export function ruleFileFormat(path = '') {
  const ext = fileExtension(path);
  if (ext === 'md' || ext === 'markdown' || ext === 'mdx') return 'markdown';
  if (ext === 'json' || ext === 'jsonc') return 'json';
  if (ext === 'yaml' || ext === 'yml') return 'yaml';
  if (ext === 'xml' || ext === 'xsd' || ext === 'svg') return 'xml';
  return 'text';
}

export function isRichRuleExtension(path = '') {
  const ext = fileExtension(path);
  return ['md', 'markdown', 'json', 'yaml', 'yml', 'xml'].includes(ext);
}

export function monacoLanguageForRulePath(path = '') {
  const fmt = ruleFileFormat(path);
  if (fmt === 'markdown') return 'markdown';
  if (fmt === 'json') return 'json';
  if (fmt === 'yaml') return 'yaml';
  if (fmt === 'xml') return 'xml';
  return 'plaintext';
}

export function formatBadgeMeta(path = '') {
  const fmt = ruleFileFormat(path);
  switch (fmt) {
    case 'markdown': return { label: 'MD', color: '#7055d6' };
    case 'json': return { label: 'JSON', color: '#d97706' };
    case 'yaml': return { label: 'YAML', color: '#059669' };
    case 'xml': return { label: 'XML', color: '#2563eb' };
    default: return { label: 'TXT', color: '#64748b' };
  }
}

// ---------------------------------------------------------------------------
// Markdown Frontmatter + Prose / Requirements-Matrix Parser & Serializer
// ---------------------------------------------------------------------------

function normalizeNewlines(raw) {
  return String(raw ?? '').replace(/\r\n?/g, '\n');
}

export function parseFrontmatter(raw) {
  const text = normalizeNewlines(raw);
  const match = /^---\n([\s\S]*?)\n---(?:\n|$)/.exec(text);
  if (!match) return { frontmatter: {}, body: text };
  const frontmatter = {};
  for (const line of match[1].split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const colon = trimmed.indexOf(':');
    if (colon <= 0) continue;
    const key = trimmed.slice(0, colon).trim();
    let value = trimmed.slice(colon + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (key) frontmatter[key] = value;
  }
  return { frontmatter, body: text.slice(match[0].length) };
}

function serializeFrontmatterValue(value) {
  const str = String(value ?? '').trim();
  if (!str) return '""';
  if (/[:#\[\]{},&*!|>'"%@`]/.test(str) || /^\s|\s$/.test(str)) {
    return JSON.stringify(str);
  }
  return str;
}

export function serializeFrontmatter(meta = {}) {
  const entries = Object.entries(meta).filter(([k, v]) => k && v !== undefined && v !== null && String(v).trim() !== '');
  if (!entries.length) return '';
  return `---\n${entries.map(([k, v]) => `${k}: ${serializeFrontmatterValue(v)}`).join('\n')}\n---\n\n`;
}

function splitMarkdownTableRow(line) {
  let trimmed = line.trim();
  if (trimmed.startsWith('|')) trimmed = trimmed.slice(1);
  if (trimmed.endsWith('|') && !trimmed.endsWith('\\|')) trimmed = trimmed.slice(0, -1);
  const cells = [];
  let current = '';
  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i];
    if (ch === '\\' && trimmed[i + 1] === '|') {
      current += '|';
      i += 1;
    } else if (ch === '|') {
      cells.push(unescapeTableCell(current));
      current = '';
    } else {
      current += ch;
    }
  }
  cells.push(unescapeTableCell(current));
  return cells;
}

function unescapeTableCell(raw) {
  return String(raw ?? '')
    .trim()
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/\\\|/g, '|');
}

function escapeTableCell(raw) {
  return String(raw ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/\|/g, '\\|')
    .replace(/\n/g, '<br>')
    .trim();
}

function isSeparatorLine(line) {
  const trimmed = line.trim();
  if (!trimmed.includes('-')) return false;
  const cells = splitMarkdownTableRow(trimmed);
  return cells.length > 0 && cells.every(cell => /^:?-{3,}:?$/.test(cell.trim()));
}

export function parseMarkdownTable(body) {
  const lines = normalizeNewlines(body).split('\n');
  for (let i = 0; i < lines.length - 1; i++) {
    const headerLine = lines[i].trim();
    const sepLine = lines[i + 1].trim();
    if (!headerLine.includes('|') || !isSeparatorLine(sepLine)) continue;
    const rawCols = splitMarkdownTableRow(headerLine);
    if (!rawCols.length) continue;
    const columns = rawCols.map((col, idx) => col || `Column ${idx + 1}`);
    const rows = [];
    let end = i + 2;
    while (end < lines.length) {
      const rowLine = lines[end].trim();
      if (!rowLine || !rowLine.includes('|')) break;
      const cells = splitMarkdownTableRow(rowLine);
      const normalized = columns.map((_, idx) => cells[idx] ?? '');
      rows.push(normalized);
      end += 1;
    }
    return {
      found: true,
      startLine: i,
      endLine: end,
      columns,
      rows,
      before: lines.slice(0, i).join('\n').trim(),
      after: lines.slice(end).join('\n').trim(),
    };
  }
  return { found: false, columns: [], rows: [], before: normalizeNewlines(body).trim(), after: '' };
}

export function serializeMarkdownTable(columns, rows) {
  const safeCols = (Array.isArray(columns) && columns.length ? columns : ['ID', 'Rule', 'Priority'])
    .map((c, i) => escapeTableCell(c) || `Column ${i + 1}`);
  const header = `| ${safeCols.join(' | ')} |`;
  const sep = `| ${safeCols.map(() => '---').join(' | ')} |`;
  const bodyRows = (Array.isArray(rows) ? rows : []).map(row => {
    const cells = safeCols.map((_, idx) => escapeTableCell(Array.isArray(row) ? row[idx] ?? '' : ''));
    return `| ${cells.join(' | ')} |`;
  });
  return [header, sep, ...bodyRows].join('\n');
}

function extractHeadingAndDescription(text) {
  const lines = normalizeNewlines(text).split('\n');
  let idx = 0;
  while (idx < lines.length && !lines[idx].trim()) idx++;
  let heading = '';
  if (idx < lines.length && /^#\s+/.test(lines[idx].trim())) {
    heading = lines[idx].trim().replace(/^#\s+/, '').trim();
    idx++;
    while (idx < lines.length && !lines[idx].trim()) idx++;
  }
  let description = '';
  const descLines = [];
  while (idx < lines.length && lines[idx].trim().startsWith('>')) {
    descLines.push(lines[idx].trim().replace(/^>\s?/, ''));
    idx++;
  }
  if (descLines.length) {
    description = descLines.join('\n').trim();
    while (idx < lines.length && !lines[idx].trim()) idx++;
  }
  const rest = lines.slice(idx).join('\n').trim();
  return { heading, description, rest };
}

export function matrixRowsToRecords(columns, rows) {
  const cols = Array.isArray(columns) ? columns : [];
  return (Array.isArray(rows) ? rows : []).map(row => {
    const record = {};
    cols.forEach((col, idx) => {
      record[col] = Array.isArray(row) ? String(row[idx] ?? '') : '';
    });
    return record;
  });
}

export function parseMarkdownRule(raw = '') {
  const { frontmatter, body } = parseFrontmatter(raw);
  const table = parseMarkdownTable(body);
  const explicitMode = frontmatter.mode === 'matrix' || frontmatter.mode === 'prose' ? frontmatter.mode : '';
  const mode = explicitMode || (table.found ? 'matrix' : 'prose');
  const headerSource = table.found ? table.before : body;
  const { heading, description, rest } = extractHeadingAndDescription(headerSource);
  const columns = table.found && table.columns.length
    ? table.columns
    : ['규칙 ID', '규칙 내용', '우선순위', '적용 범위'];
  const rows = table.found ? table.rows : [];
  const proseBody = table.found
    ? [rest, serializeMarkdownTable(table.columns, table.rows), table.after].filter(Boolean).join('\n\n')
    : rest;
  return {
    frontmatter,
    heading: heading || frontmatter.title || '',
    description: description || frontmatter.description || '',
    mode,
    proseBody,
    trailingNotes: table.found ? table.after : '',
    matrix: {
      columns,
      rows,
      records: matrixRowsToRecords(columns, rows),
    },
  };
}

export function serializeMarkdownMatrix({
  frontmatter = {},
  heading = '',
  description = '',
  columns = ['규칙 ID', '규칙 내용', '우선순위', '적용 범위'],
  rows = [],
  trailingNotes = '',
} = {}) {
  const nextMeta = { ...frontmatter, mode: 'matrix' };
  if (heading && !nextMeta.title) nextMeta.title = heading;
  const parts = [];
  const fm = serializeFrontmatter(nextMeta);
  if (heading) parts.push(`# ${heading.trim()}`);
  if (description && description.trim()) {
    parts.push(description.trim().split('\n').map(l => `> ${l}`).join('\n'));
  }
  parts.push(serializeMarkdownTable(columns, rows));
  if (trailingNotes && trailingNotes.trim()) parts.push(trailingNotes.trim());
  return `${fm}${parts.join('\n\n')}\n`;
}

export function serializeMarkdownProse({
  frontmatter = {},
  heading = '',
  description = '',
  proseBody = '',
} = {}) {
  const nextMeta = { ...frontmatter };
  if (nextMeta.mode === 'matrix') nextMeta.mode = 'prose';
  if (heading && !nextMeta.title) nextMeta.title = heading;
  const parts = [];
  const fm = serializeFrontmatter(nextMeta);
  if (heading) parts.push(`# ${heading.trim()}`);
  if (description && description.trim()) {
    parts.push(description.trim().split('\n').map(l => `> ${l}`).join('\n'));
  }
  if (proseBody && proseBody.trim()) parts.push(proseBody.trim());
  return `${fm}${parts.join('\n\n')}\n`;
}

export function nextMatrixRowId(rows = []) {
  for (let i = rows.length - 1; i >= 0; i--) {
    const first = String(rows[i]?.[0] || '').trim();
    const match = /^([A-Za-z_-]*?)(\d+)$/.exec(first);
    if (match) {
      const prefix = match[1];
      const num = Number(match[2]) + 1;
      const padded = String(num).padStart(match[2].length, '0');
      return `${prefix}${padded}`;
    }
  }
  return `R-${String(rows.length + 1).padStart(3, '0')}`;
}

// ---------------------------------------------------------------------------
// JSON Parser & Formatter
// ---------------------------------------------------------------------------

export function parseJsonRule(raw = '') {
  const source = String(raw ?? '').trim();
  if (!source) return { ok: true, value: {}, error: null };
  try {
    return { ok: true, value: JSON.parse(source), error: null };
  } catch (err) {
    return { ok: false, value: null, error: err?.message || 'Invalid JSON' };
  }
}

export function formatJsonRule(valueOrRaw) {
  if (typeof valueOrRaw === 'string') {
    const parsed = parseJsonRule(valueOrRaw);
    if (!parsed.ok) return valueOrRaw;
    return `${JSON.stringify(parsed.value, null, 2)}\n`;
  }
  return `${JSON.stringify(valueOrRaw, null, 2)}\n`;
}

// ---------------------------------------------------------------------------
// Pure-JS YAML Parser & Serializer (Objects, Arrays, Scalars, Block Strings)
// ---------------------------------------------------------------------------

function stripYamlInlineComment(text) {
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '\\' && inDouble) { i++; continue; }
    if (ch === "'" && !inDouble) inSingle = !inSingle;
    else if (ch === '"' && !inSingle) inDouble = !inDouble;
    else if (ch === '#' && !inSingle && !inDouble && (i === 0 || /\s/.test(text[i - 1]))) {
      return text.slice(0, i).trimEnd();
    }
  }
  return text.trimEnd();
}

function splitFlowItems(inner) {
  const items = [];
  let cur = '';
  let depth = 0;
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i];
    if (ch === '\\' && inDouble) { cur += ch + (inner[i + 1] || ''); i++; continue; }
    if (ch === "'" && !inDouble) inSingle = !inSingle;
    else if (ch === '"' && !inSingle) inDouble = !inDouble;
    else if (!inSingle && !inDouble) {
      if (ch === '[' || ch === '{') depth++;
      else if (ch === ']' || ch === '}') depth--;
      else if (ch === ',' && depth === 0) {
        items.push(cur.trim());
        cur = '';
        continue;
      }
    }
    cur += ch;
  }
  if (cur.trim()) items.push(cur.trim());
  return items;
}

function findUnquotedColon(text) {
  let inSingle = false;
  let inDouble = false;
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '\\' && inDouble) { i++; continue; }
    if (ch === "'" && !inDouble) inSingle = !inSingle;
    else if (ch === '"' && !inSingle) inDouble = !inDouble;
    else if (!inSingle && !inDouble) {
      if (ch === '[' || ch === '{') depth++;
      else if (ch === ']' || ch === '}') depth--;
      else if (ch === ':' && depth === 0 && (i === text.length - 1 || /\s/.test(text[i + 1]))) {
        return i;
      }
    }
  }
  return -1;
}

function parseYamlScalar(raw) {
  const value = stripYamlInlineComment(String(raw ?? '')).trim();
  if (value === '' || value === 'null' || value === '~') return null;
  if (value === 'true') return true;
  if (value === 'false') return false;
  if (/^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(value)) {
    const num = Number(value);
    if (Number.isFinite(num)) return num;
  }
  if (value.startsWith('"') && value.endsWith('"') && value.length >= 2) {
    try { return JSON.parse(value); } catch { return value.slice(1, -1); }
  }
  if (value.startsWith("'") && value.endsWith("'") && value.length >= 2) {
    return value.slice(1, -1).replace(/''/g, "'");
  }
  if (value.startsWith('[') && value.endsWith(']')) {
    const inner = value.slice(1, -1).trim();
    if (!inner) return [];
    return splitFlowItems(inner).map(parseYamlScalar);
  }
  if (value.startsWith('{') && value.endsWith('}')) {
    const inner = value.slice(1, -1).trim();
    if (!inner) return {};
    const out = {};
    for (const part of splitFlowItems(inner)) {
      const colon = findUnquotedColon(part);
      if (colon < 0) throw new Error(`Invalid inline YAML mapping entry: ${part}`);
      const k = String(parseYamlScalar(part.slice(0, colon)) ?? '').trim();
      out[k] = parseYamlScalar(part.slice(colon + 1));
    }
    return out;
  }
  return value;
}

export function parseYamlRule(raw = '') {
  const source = normalizeNewlines(raw);
  const rawLines = source.split('\n');
  const lines = [];
  for (let i = 0; i < rawLines.length; i++) {
    const line = rawLines[i];
    if (/^\s*$/.test(line) || /^\s*#/.test(line) || /^\s*---\s*$/.test(line) || /^\s*\.\.\.\s*$/.test(line)) {
      continue;
    }
    if (/^\t/.test(line)) {
      return { ok: false, value: null, error: `Line ${i + 1}: YAML indentation must use spaces, not tabs` };
    }
    const indent = line.match(/^ */)[0].length;
    lines.push({ indent, text: line.slice(indent), raw: line, lineNo: i + 1 });
  }
  if (!lines.length) return { ok: true, value: {}, error: null };

  let cursor = 0;

  function parseBlockScalar(parentIndent, style) {
    const startLineNo = lines[cursor - 1].lineNo;
    const collected = [];
    let blockIndent = null;
    for (let rawIdx = startLineNo; rawIdx < rawLines.length; rawIdx++) {
      const rawLine = rawLines[rawIdx];
      if (/^\s*$/.test(rawLine)) {
        collected.push('');
        continue;
      }
      const ind = rawLine.match(/^ */)[0].length;
      if (ind <= parentIndent) break;
      if (blockIndent === null) blockIndent = ind;
      collected.push(rawLine.slice(Math.min(blockIndent, ind)));
      // Advance cursor past any parsed non-empty line in `lines`
      while (cursor < lines.length && lines[cursor].lineNo <= rawIdx + 1) cursor++;
    }
    while (collected.length && collected[collected.length - 1] === '') collected.pop();
    return style.startsWith('>') ? collected.join(' ') : collected.join('\n');
  }

  function parseNode(expectedIndent) {
    if (cursor >= lines.length) return null;
    const first = lines[cursor];
    if (first.indent < expectedIndent) return null;
    if (first.text === '-' || first.text.startsWith('- ')) {
      return parseSequence(first.indent);
    }
    if (findUnquotedColon(first.text) >= 0) {
      return parseMapping(first.indent);
    }
    cursor++;
    return parseYamlScalar(first.text);
  }

  function parseSequence(baseIndent) {
    const arr = [];
    while (cursor < lines.length) {
      const cur = lines[cursor];
      if (cur.indent < baseIndent) break;
      if (cur.indent > baseIndent) {
        throw new Error(`Line ${cur.lineNo}: Unexpected indentation in YAML list`);
      }
      if (!(cur.text === '-' || cur.text.startsWith('- '))) break;
      const afterDash = cur.text.slice(1).trim();
      cursor++;
      if (!afterDash) {
        if (cursor < lines.length && lines[cursor].indent > baseIndent) {
          arr.push(parseNode(lines[cursor].indent));
        } else {
          arr.push(null);
        }
        continue;
      }
      if (afterDash === '|' || afterDash === '|-' || afterDash === '>' || afterDash === '>-') {
        arr.push(parseBlockScalar(baseIndent, afterDash));
        continue;
      }
      const colon = findUnquotedColon(afterDash);
      if (colon >= 0) {
        // Inline mapping inside sequence item (`- id: R-1\n  priority: P0`)
        const itemIndent = baseIndent + 2;
        const obj = {};
        const key = String(parseYamlScalar(afterDash.slice(0, colon)) ?? '').trim();
        const rest = afterDash.slice(colon + 1).trim();
        if (!rest) {
          obj[key] = cursor < lines.length && lines[cursor].indent > itemIndent
            ? parseNode(lines[cursor].indent)
            : null;
        } else if (rest === '|' || rest === '|-' || rest === '>' || rest === '>-') {
          obj[key] = parseBlockScalar(itemIndent, rest);
        } else {
          obj[key] = parseYamlScalar(rest);
        }
        while (cursor < lines.length && lines[cursor].indent >= itemIndent) {
          if (lines[cursor].indent > itemIndent) {
            throw new Error(`Line ${lines[cursor].lineNo}: Unexpected indentation in list mapping`);
          }
          const subColon = findUnquotedColon(lines[cursor].text);
          if (subColon < 0) break;
          const subKey = String(parseYamlScalar(lines[cursor].text.slice(0, subColon)) ?? '').trim();
          const subRest = lines[cursor].text.slice(subColon + 1).trim();
          cursor++;
          if (!subRest) {
            obj[subKey] = cursor < lines.length && lines[cursor].indent > itemIndent
              ? parseNode(lines[cursor].indent)
              : null;
          } else if (subRest === '|' || subRest === '|-' || subRest === '>' || subRest === '>-') {
            obj[subKey] = parseBlockScalar(itemIndent, subRest);
          } else {
            obj[subKey] = parseYamlScalar(subRest);
          }
        }
        arr.push(obj);
      } else {
        arr.push(parseYamlScalar(afterDash));
      }
    }
    return arr;
  }

  function parseMapping(baseIndent) {
    const obj = {};
    while (cursor < lines.length) {
      const cur = lines[cursor];
      if (cur.indent < baseIndent) break;
      if (cur.indent > baseIndent) {
        throw new Error(`Line ${cur.lineNo}: Unexpected indentation in YAML mapping`);
      }
      if (cur.text === '-' || cur.text.startsWith('- ')) break;
      const colon = findUnquotedColon(cur.text);
      if (colon < 0) {
        throw new Error(`Line ${cur.lineNo}: Expected "key: value" in YAML mapping`);
      }
      const key = String(parseYamlScalar(cur.text.slice(0, colon)) ?? '').trim();
      const rest = cur.text.slice(colon + 1).trim();
      cursor++;
      if (!rest) {
        if (cursor < lines.length && lines[cursor].indent > baseIndent) {
          obj[key] = parseNode(lines[cursor].indent);
        } else if (cursor < lines.length && lines[cursor].indent === baseIndent && (lines[cursor].text === '-' || lines[cursor].text.startsWith('- '))) {
          obj[key] = parseSequence(baseIndent);
        } else {
          obj[key] = null;
        }
      } else if (rest === '|' || rest === '|-' || rest === '>' || rest === '>-') {
        obj[key] = parseBlockScalar(baseIndent, rest);
      } else {
        obj[key] = parseYamlScalar(rest);
      }
    }
    return obj;
  }

  try {
    const value = parseNode(lines[0].indent);
    if (cursor < lines.length) {
      return { ok: false, value: null, error: `Line ${lines[cursor].lineNo}: Unexpected trailing YAML content` };
    }
    return { ok: true, value, error: null };
  } catch (err) {
    return { ok: false, value: null, error: err?.message || 'Invalid YAML' };
  }
}

function formatYamlScalar(value) {
  if (value === null || value === undefined) return 'null';
  if (typeof value === 'boolean' || typeof value === 'number') return String(value);
  const str = String(value);
  if (str === '') return '""';
  if (/^(true|false|null|~|-?\d+(\.\d+)?)$/i.test(str) || /[:#\[\]{},&*!|>'"%@`\n]/.test(str) || /^\s|\s$/.test(str) || str.startsWith('-')) {
    return JSON.stringify(str);
  }
  return str;
}

function formatYamlKey(key) {
  const str = String(key ?? '');
  if (!str || /[:#\[\]{},&*!|>'"%@`\s]/.test(str)) return JSON.stringify(str);
  return str;
}

export function serializeYamlRule(value, indent = 0) {
  const pad = ' '.repeat(indent);
  if (value === null || value === undefined || typeof value !== 'object') {
    return `${pad}${formatYamlScalar(value)}${indent === 0 ? '\n' : ''}`;
  }
  if (Array.isArray(value)) {
    if (!value.length) return `${pad}[]${indent === 0 ? '\n' : ''}`;
    const lines = value.map(item => {
      if (item === null || item === undefined || typeof item !== 'object') {
        return `${pad}- ${formatYamlScalar(item)}`;
      }
      if (Array.isArray(item)) {
        if (!item.length) return `${pad}- []`;
        return `${pad}-\n${serializeYamlRule(item, indent + 2)}`;
      }
      const entries = Object.entries(item);
      if (!entries.length) return `${pad}- {}`;
      const [firstKey, firstVal] = entries[0];
      const firstLine = (firstVal !== null && typeof firstVal === 'object' && (!Array.isArray(firstVal) ? Object.keys(firstVal).length : firstVal.length))
        ? `${pad}- ${formatYamlKey(firstKey)}:\n${serializeYamlRule(firstVal, indent + 4)}`
        : `${pad}- ${formatYamlKey(firstKey)}: ${Array.isArray(firstVal) ? '[]' : (firstVal && typeof firstVal === 'object' ? '{}' : formatYamlScalar(firstVal))}`;
      const rest = entries.slice(1).map(([k, v]) => serializeYamlEntry(k, v, indent + 2));
      return [firstLine, ...rest].join('\n');
    });
    return `${lines.join('\n')}${indent === 0 ? '\n' : ''}`;
  }
  const entries = Object.entries(value);
  if (!entries.length) return `${pad}{}${indent === 0 ? '\n' : ''}`;
  const out = entries.map(([k, v]) => serializeYamlEntry(k, v, indent)).join('\n');
  return `${out}${indent === 0 ? '\n' : ''}`;
}

function serializeYamlEntry(key, val, indent) {
  const pad = ' '.repeat(indent);
  const k = formatYamlKey(key);
  if (typeof val === 'string' && val.includes('\n')) {
    const body = val.split('\n').map(l => `${' '.repeat(indent + 2)}${l}`).join('\n');
    return `${pad}${k}: |\n${body}`;
  }
  if (val !== null && typeof val === 'object') {
    if (Array.isArray(val)) {
      if (!val.length) return `${pad}${k}: []`;
      return `${pad}${k}:\n${serializeYamlRule(val, indent + 2)}`;
    }
    if (!Object.keys(val).length) return `${pad}${k}: {}`;
    return `${pad}${k}:\n${serializeYamlRule(val, indent + 2)}`;
  }
  return `${pad}${k}: ${formatYamlScalar(val)}`;
}

// ---------------------------------------------------------------------------
// Pure-JS XML Parser & Serializer (Well-Formedness Checked, Node + Browser)
// ---------------------------------------------------------------------------

function decodeXmlEntities(str) {
  return String(str ?? '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&amp;/g, '&');
}

function encodeXmlEntities(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function parseXmlRule(raw = '') {
  const src = normalizeNewlines(raw).trim();
  if (!src) {
    return { ok: true, declaration: '<?xml version="1.0" encoding="UTF-8"?>', root: { tag: 'rules', attrs: {}, text: '', children: [] }, error: null };
  }

  let i = 0;
  let declaration = '';

  const skipWsAndComments = () => {
    while (i < src.length) {
      if (/\s/.test(src[i])) { i++; continue; }
      if (src.startsWith('<!--', i)) {
        const end = src.indexOf('-->', i + 4);
        if (end < 0) throw new Error('Unclosed XML comment');
        i = end + 3;
        continue;
      }
      if (src.startsWith('<?', i)) {
        const end = src.indexOf('?>', i + 2);
        if (end < 0) throw new Error('Unclosed XML processing instruction');
        const pi = src.slice(i, end + 2);
        if (pi.startsWith('<?xml')) declaration = pi;
        i = end + 2;
        continue;
      }
      break;
    }
  };

  const readName = () => {
    const start = i;
    while (i < src.length && /[A-Za-z0-9_.:-]/.test(src[i])) i++;
    if (i === start) throw new Error(`Expected XML identifier near index ${i}`);
    return src.slice(start, i);
  };

  const parseElement = () => {
    skipWsAndComments();
    if (src[i] !== '<' || src[i + 1] === '/') {
      throw new Error(`Expected opening tag near index ${i}`);
    }
    i++; // '<'
    const tag = readName();
    const attrs = {};
    while (i < src.length) {
      while (i < src.length && /\s/.test(src[i])) i++;
      if (src.startsWith('/>', i)) {
        i += 2;
        return { tag, attrs, text: '', children: [] };
      }
      if (src[i] === '>') {
        i++;
        break;
      }
      const attrName = readName();
      while (i < src.length && /\s/.test(src[i])) i++;
      if (src[i] !== '=') throw new Error(`Expected "=" after attribute "${attrName}" on <${tag}>`);
      i++;
      while (i < src.length && /\s/.test(src[i])) i++;
      const quote = src[i];
      if (quote !== '"' && quote !== "'") throw new Error(`Expected quoted value for attribute "${attrName}" on <${tag}>`);
      i++;
      const valStart = i;
      const valEnd = src.indexOf(quote, i);
      if (valEnd < 0) throw new Error(`Unclosed attribute "${attrName}" on <${tag}>`);
      attrs[attrName] = decodeXmlEntities(src.slice(valStart, valEnd));
      i = valEnd + 1;
    }

    const children = [];
    const textParts = [];
    while (i < src.length) {
      if (src.startsWith('</', i)) {
        i += 2;
        const closeTag = readName();
        while (i < src.length && /\s/.test(src[i])) i++;
        if (src[i] !== '>') throw new Error(`Expected ">" closing </${closeTag}>`);
        i++;
        if (closeTag !== tag) throw new Error(`Mismatched closing tag </${closeTag}>, expected </${tag}>`);
        return { tag, attrs, text: textParts.join('').trim(), children };
      }
      if (src.startsWith('<!--', i)) {
        const end = src.indexOf('-->', i + 4);
        if (end < 0) throw new Error('Unclosed XML comment');
        i = end + 3;
        continue;
      }
      if (src.startsWith('<![CDATA[', i)) {
        const end = src.indexOf(']]>', i + 9);
        if (end < 0) throw new Error('Unclosed CDATA section');
        textParts.push(src.slice(i + 9, end));
        i = end + 3;
        continue;
      }
      if (src[i] === '<') {
        children.push(parseElement());
      } else {
        const nextTag = src.indexOf('<', i);
        if (nextTag < 0) throw new Error(`Unclosed tag <${tag}>`);
        textParts.push(decodeXmlEntities(src.slice(i, nextTag)));
        i = nextTag;
      }
    }
    throw new Error(`Unclosed tag <${tag}>`);
  };

  try {
    skipWsAndComments();
    const root = parseElement();
    skipWsAndComments();
    if (i < src.length) {
      return { ok: false, declaration, root: null, error: `Unexpected content after </${root.tag}>` };
    }
    return { ok: true, declaration: declaration || '<?xml version="1.0" encoding="UTF-8"?>', root, error: null };
  } catch (err) {
    return { ok: false, declaration, root: null, error: err?.message || 'Invalid XML' };
  }
}

function serializeXmlNode(node, indent = 0) {
  const pad = ' '.repeat(indent);
  const tag = String(node?.tag || 'item').replace(/[^A-Za-z0-9_.:-]/g, '_') || 'item';
  const attrs = Object.entries(node?.attrs || {})
    .filter(([k]) => Boolean(String(k || '').trim()))
    .map(([k, v]) => ` ${String(k).replace(/[^A-Za-z0-9_.:-]/g, '_')}="${encodeXmlEntities(v)}"`)
    .join('');
  const children = Array.isArray(node?.children) ? node.children : [];
  const text = String(node?.text ?? '').trim();
  if (!children.length && !text) {
    return `${pad}<${tag}${attrs} />`;
  }
  if (!children.length) {
    return `${pad}<${tag}${attrs}>${encodeXmlEntities(text)}</${tag}>`;
  }
  const inner = [];
  if (text) inner.push(`${' '.repeat(indent + 2)}${encodeXmlEntities(text)}`);
  for (const child of children) inner.push(serializeXmlNode(child, indent + 2));
  return `${pad}<${tag}${attrs}>\n${inner.join('\n')}\n${pad}</${tag}>`;
}

export function serializeXmlRule({ declaration = '<?xml version="1.0" encoding="UTF-8"?>', root } = {}) {
  const decl = declaration ? `${declaration.trim()}\n` : '';
  return `${decl}${serializeXmlNode(root || { tag: 'rules', attrs: {}, text: '', children: [] }, 0)}\n`;
}

// ---------------------------------------------------------------------------
// Unified Document Parser (used by UI + MCP server) & Starter Templates
// ---------------------------------------------------------------------------

export function parseRuleDocument(path, content = '') {
  const format = ruleFileFormat(path);
  if (format === 'markdown') {
    return { format, ok: true, error: null, parsed: parseMarkdownRule(content) };
  }
  if (format === 'json') {
    const res = parseJsonRule(content);
    return { format, ok: res.ok, error: res.error, parsed: res.value };
  }
  if (format === 'yaml') {
    const res = parseYamlRule(content);
    return { format, ok: res.ok, error: res.error, parsed: res.value };
  }
  if (format === 'xml') {
    const res = parseXmlRule(content);
    return { format, ok: res.ok, error: res.error, parsed: res.ok ? { declaration: res.declaration, root: res.root } : null };
  }
  return { format: 'text', ok: true, error: null, parsed: { lines: normalizeNewlines(content).split('\n') } };
}

export function createRuleTemplate(templateType = 'markdown-matrix', title = 'Agent Rule') {
  const safeTitle = String(title || 'Agent Rule').trim() || 'Agent Rule';
  if (templateType === 'markdown-matrix') {
    return serializeMarkdownMatrix({
      frontmatter: { title: safeTitle, trigger: 'always_on', scope: '**/*' },
      heading: safeTitle,
      description: 'CLI 및 AI 에이전트가 준수해야 하는 요구사항·규칙 매트릭스입니다.',
      columns: ['규칙 ID', '규칙 내용', '우선순위', '적용 범위'],
      rows: [
        ['R-001', '모든 변경 전 기존 테스트와 스키마 계약을 확인합니다.', 'P0', 'all'],
        ['R-002', '외부 비밀 키와 토큰을 코드나 로그에 노출하지 않습니다.', 'P0', 'security'],
      ],
    });
  }
  if (templateType === 'markdown-prose' || templateType === 'markdown') {
    return serializeMarkdownProse({
      frontmatter: { title: safeTitle, trigger: 'always_on', scope: '**/*' },
      heading: safeTitle,
      description: '에이전트 작업 시 참고할 일반 규칙 문서입니다.',
      proseBody: '## 작업 원칙\n- 변경 범위를 최소화하고 명확한 근거를 남깁니다.\n- 테스트 및 빌드 결과를 확인한 뒤 완료를 보고합니다.\n',
    });
  }
  if (templateType === 'json') {
    return formatJsonRule({
      name: safeTitle,
      version: '1.0',
      enabled: true,
      rules: [
        { id: 'R-001', priority: 'P0', action: 'require_tests' },
      ],
    });
  }
  if (templateType === 'yaml') {
    return serializeYamlRule({
      name: safeTitle,
      trigger: 'always_on',
      policies: [
        { id: 'P-001', level: 'strict', description: 'Verify lint and tests before commit' },
      ],
    });
  }
  if (templateType === 'xml') {
    return serializeXmlRule({
      root: {
        tag: 'agent-rules',
        attrs: { name: safeTitle, version: '1.0' },
        text: '',
        children: [
          { tag: 'rule', attrs: { id: 'R-001', priority: 'P0' }, text: 'Follow repository coding standards and verify builds.', children: [] },
        ],
      },
    });
  }
  return `# ${safeTitle}\n- Rule 1\n- Rule 2\n`;
}
