import {
  createRuleTemplate,
  fileExtension,
  parseRuleDocument,
  ruleFileFormat,
  serializeMarkdownMatrix,
  serializeMarkdownProse,
} from './agentRulesFormats.js';

export const AGENT_RULES_ROLE = 'agent-rules';
export const DEFAULT_AGENT_RULES_ROOT = '/.agents/rules';
export const MAX_AGENT_RULES_ENTRIES = 64;
export const MAX_AGENT_RULES_PATH = 256;
export const MAX_AGENT_RULES_TITLE = 120;
export const MAX_AGENT_RULES_TOTAL_BYTES = 262_144;

export const isAgentRulesObject = item => item?.kind === 'shape'
  && (item.format === AGENT_RULES_ROLE || item.runtimeRole === AGENT_RULES_ROLE);

const PARSED_RULES_CACHE = new WeakMap();

function parseRulesEnvelope(rawText) {
  if (typeof rawText !== 'string' || !rawText.trim()) return null;
  try {
    const parsed = JSON.parse(rawText);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * Reads normalized Agent Rules metadata + directory files from either the
 * BE-whitelisted (`format: 'agent-rules'`, `title`, `text` JSON envelope) or
 * legacy (`runtimeRole: 'agent-rules'`, `agentRules*`) representation.
 */
export function readAgentRulesData(item) {
  if (!item || typeof item !== 'object') {
    const files = defaultAgentRulesFiles('matrix');
    return {
      title: 'Agent Rules',
      root: DEFAULT_AGENT_RULES_ROOT,
      defaultMode: 'matrix',
      activePath: '/rules/requirements.md',
      files,
    };
  }
  const cached = PARSED_RULES_CACHE.get(item);
  if (cached) return cached;

  const env = parseRulesEnvelope(item.text);
  const defaultMode = (env?.defaultMode ?? item.agentRulesDefaultMode) === 'prose' ? 'prose' : 'matrix';
  const rawTitle = typeof item.title === 'string' && item.title.length > 0
    ? item.title
    : (typeof item.agentRulesTitle === 'string' ? item.agentRulesTitle : (typeof env?.title === 'string' ? env.title : 'Agent Rules'));
  const rawRoot = env?.root ?? item.agentRulesRoot ?? DEFAULT_AGENT_RULES_ROOT;
  const root = isValidRuleRoot(rawRoot) ? normalizeRulePath(rawRoot) : DEFAULT_AGENT_RULES_ROOT;
  const rawFiles = Array.isArray(env?.files)
    ? env.files
    : (Array.isArray(item.agentRulesFiles) ? item.agentRulesFiles : []);
  const files = normalizeAgentRulesFiles(rawFiles);
  const rawActive = env?.activePath ?? item.agentRulesActivePath ?? '';
  const activePath = rawActive && findRuleEntry(files, rawActive)?.kind === 'file'
    ? normalizeRulePath(rawActive)
    : (files.find(entry => entry.kind === 'file')?.path || '');

  const data = {
    title: String(rawTitle || '').slice(0, MAX_AGENT_RULES_TITLE),
    root,
    defaultMode,
    activePath,
    files,
  };
  PARSED_RULES_CACHE.set(item, data);
  return data;
}

/**
 * Encodes an Agent Rules state update using ONLY BE-whitelisted shape fields
 * (`format`, `title`, `text`) so live broker validation accepts create & patch.
 */
export function buildAgentRulesPatch(item, patch = {}) {
  const current = readAgentRulesData(item);
  const nextTitle = patch.agentRulesTitle !== undefined
    ? String(patch.agentRulesTitle || '').slice(0, MAX_AGENT_RULES_TITLE)
    : patch.title !== undefined
      ? String(patch.title || '').slice(0, MAX_AGENT_RULES_TITLE)
      : current.title;
  const rawRoot = patch.agentRulesRoot !== undefined
    ? patch.agentRulesRoot
    : patch.root !== undefined
      ? patch.root
      : current.root;
  const nextRoot = isValidRuleRoot(rawRoot || '') ? normalizeRulePath(rawRoot) : current.root;
  const rawMode = patch.agentRulesDefaultMode !== undefined
    ? patch.agentRulesDefaultMode
    : patch.defaultMode !== undefined
      ? patch.defaultMode
      : current.defaultMode;
  const nextDefaultMode = rawMode === 'prose' ? 'prose' : 'matrix';
  const nextFiles = patch.agentRulesFiles !== undefined
    ? normalizeAgentRulesFiles(patch.agentRulesFiles)
    : patch.files !== undefined
      ? normalizeAgentRulesFiles(patch.files)
      : current.files;
  const rawActive = patch.agentRulesActivePath !== undefined
    ? patch.agentRulesActivePath
    : patch.activePath !== undefined
      ? patch.activePath
      : current.activePath;
  const nextActive = rawActive && isValidRulePath(normalizeRulePath(rawActive))
    ? normalizeRulePath(rawActive)
    : '';
  return {
    format: AGENT_RULES_ROLE,
    title: nextTitle,
    text: JSON.stringify({
      v: 1,
      root: nextRoot,
      defaultMode: nextDefaultMode,
      activePath: nextActive,
      files: nextFiles,
    }),
  };
}

export function normalizeRulePath(raw) {
  if (typeof raw !== 'string') return '/';
  let value = raw.trim().replace(/\\/g, '/');
  if (!value.startsWith('/')) value = '/' + value;
  const parts = [];
  for (const segment of value.split('/')) {
    if (!segment || segment === '.') continue;
    if (segment === '..') parts.pop();
    else parts.push(segment);
  }
  return '/' + parts.join('/');
}

export function isValidRulePath(path) {
  if (typeof path !== 'string' || !path.startsWith('/') || path.length > MAX_AGENT_RULES_PATH || path.includes('\\') || path.includes('\0')) {
    return false;
  }
  if (path === '/') return false;
  const parts = path.slice(1).split('/');
  return parts.every(part => part.length > 0 && part.length <= 120 && part !== '.' && part !== '..');
}

export function isValidRuleRoot(path) {
  if (typeof path !== 'string' || !path.startsWith('/') || path.length > MAX_AGENT_RULES_PATH || path.includes('\\') || path.includes('\0')) {
    return false;
  }
  if (path === '/') return true;
  const parts = path.slice(1).split('/');
  return parts.every(part => part.length > 0 && part.length <= 120 && part !== '.' && part !== '..');
}

export function ruleParentDir(path) {
  const clean = normalizeRulePath(path);
  if (clean === '/') return '/';
  const idx = clean.lastIndexOf('/');
  return idx <= 0 ? '/' : clean.slice(0, idx);
}

export function ruleBaseName(path) {
  const clean = normalizeRulePath(path);
  if (clean === '/') return 'rules';
  const idx = clean.lastIndexOf('/');
  return clean.slice(idx + 1);
}

export function joinRulePath(dir, name) {
  const cleanDir = normalizeRulePath(dir);
  const cleanName = String(name || '').trim().replace(/^\/+|\/+$/g, '');
  if (!cleanName) return cleanDir;
  return normalizeRulePath(cleanDir === '/' ? `/${cleanName}` : `${cleanDir}/${cleanName}`);
}

function collectAncestorFolders(path) {
  const folders = [];
  let cur = ruleParentDir(path);
  while (cur && cur !== '/') {
    folders.push(cur);
    cur = ruleParentDir(cur);
  }
  return folders.reverse();
}

export function normalizeAgentRulesFiles(rawEntries) {
  const list = Array.isArray(rawEntries) ? rawEntries : [];
  const byPath = new Map();
  for (const raw of list) {
    if (!raw || typeof raw !== 'object') continue;
    const path = normalizeRulePath(raw.path || '');
    if (!isValidRulePath(path)) continue;
    const kind = raw.kind === 'folder' ? 'folder' : 'file';
    for (const folder of collectAncestorFolders(path)) {
      if (!byPath.has(folder)) byPath.set(folder, { path: folder, kind: 'folder' });
    }
    if (kind === 'folder') {
      byPath.set(path, { path, kind: 'folder' });
    } else {
      const entry = {
        path,
        kind: 'file',
        content: typeof raw.content === 'string' ? raw.content : '',
      };
      if (raw.mode === 'prose' || raw.mode === 'matrix' || raw.mode === 'code') {
        entry.mode = raw.mode;
      }
      byPath.set(path, entry);
    }
  }
  return [...byPath.values()]
    .sort((a, b) => {
      const dirA = ruleParentDir(a.path);
      const dirB = ruleParentDir(b.path);
      if (dirA === dirB && a.kind !== b.kind) return a.kind === 'folder' ? -1 : 1;
      return a.path.localeCompare(b.path);
    })
    .slice(0, MAX_AGENT_RULES_ENTRIES);
}

export function defaultAgentRulesFiles(defaultMode = 'matrix') {
  const requirementsMd = serializeMarkdownMatrix({
    frontmatter: { title: 'Agent Requirements', trigger: 'always_on', scope: 'src/**' },
    heading: 'Agent Requirements',
    description: 'CLI 및 AI 에이전트 작업 시 준수할 요구사항 정의서',
    columns: ['규칙 ID', '규칙 내용', '우선순위', '적용 범위'],
    rows: [
      ['R-001', '코드 변경 후 단위 테스트와 빌드를 반드시 검증한다.', 'P0', 'all'],
      ['R-002', '보안 민감 정보·토큰은 저장소에 기록하지 않는다.', 'P0', 'security'],
      ['R-003', 'UI 문자열은 다국어 번역 키를 함께 갱신한다.', 'P1', 'frontend'],
    ],
  });
  const guidelinesMd = serializeMarkdownProse({
    frontmatter: { title: 'General Guidelines', trigger: 'always_on', scope: '**/*' },
    heading: 'General Guidelines',
    description: '일반 평문 형태의 에이전트 작업 가이드',
    proseBody: '## 작업 절차\n- 요구사항과 기존 설계를 먼저 확인합니다.\n- 변경은 작은 단위로 나누어 검증합니다.\n- 최종 보고에는 변경 파일과 검증 결과를 명시합니다.\n',
  });
  return normalizeAgentRulesFiles([
    { path: '/rules', kind: 'folder' },
    { path: '/rules/requirements.md', kind: 'file', mode: defaultMode === 'prose' ? 'prose' : 'matrix', content: requirementsMd },
    { path: '/rules/guidelines.md', kind: 'file', mode: 'prose', content: guidelinesMd },
    { path: '/config', kind: 'folder' },
    { path: '/config/agent.json', kind: 'file', content: createRuleTemplate('json', 'CLI Agent Config') },
    { path: '/config/policy.yaml', kind: 'file', content: createRuleTemplate('yaml', 'Execution Policy') },
    { path: '/config/prompt.xml', kind: 'file', content: createRuleTemplate('xml', 'Agent Directives') },
  ]);
}

export function newAgentRulesObject(options = {}) {
  const defaultMode = options.defaultMode === 'prose' ? 'prose' : 'matrix';
  const files = Array.isArray(options.files) && options.files.length
    ? normalizeAgentRulesFiles(options.files)
    : defaultAgentRulesFiles(defaultMode);
  const preferredDefault = defaultMode === 'prose' ? '/rules/guidelines.md' : '/rules/requirements.md';
  const firstFile = files.find(entry => entry.kind === 'file' && entry.path === preferredDefault)?.path
    || files.find(entry => entry.kind === 'file')?.path
    || '';
  const title = String(options.title || 'Agent Rules').slice(0, MAX_AGENT_RULES_TITLE);
  const root = isValidRuleRoot(options.root || '') ? normalizeRulePath(options.root) : DEFAULT_AGENT_RULES_ROOT;
  const activePath = options.activePath && isValidRulePath(normalizeRulePath(options.activePath))
    ? normalizeRulePath(options.activePath)
    : firstFile;
  return {
    format: AGENT_RULES_ROLE,
    title,
    text: JSON.stringify({
      v: 1,
      root,
      defaultMode,
      activePath,
      files,
    }),
  };
}

export function findRuleEntry(files, targetPath) {
  const clean = normalizeRulePath(targetPath || '');
  return (Array.isArray(files) ? files : []).find(entry => entry.path === clean) || null;
}

export function upsertRuleFile(files, targetPath, content, mode) {
  const clean = normalizeRulePath(targetPath);
  if (!isValidRulePath(clean)) throw new Error('Invalid rule file path');
  const next = (Array.isArray(files) ? files : []).filter(entry => entry.path !== clean);
  const prev = findRuleEntry(files, clean);
  const entry = {
    path: clean,
    kind: 'file',
    content: typeof content === 'string' ? content : (prev?.content ?? ''),
  };
  const resolvedMode = mode ?? prev?.mode;
  if (resolvedMode === 'prose' || resolvedMode === 'matrix' || resolvedMode === 'code') {
    entry.mode = resolvedMode;
  }
  next.push(entry);
  const normalized = normalizeAgentRulesFiles(next);
  if (normalized.length > MAX_AGENT_RULES_ENTRIES) {
    throw new Error(`Maximum ${MAX_AGENT_RULES_ENTRIES} rule entries exceeded`);
  }
  return normalized;
}

export function createRuleFolder(files, folderPath) {
  const clean = normalizeRulePath(folderPath);
  if (!isValidRulePath(clean)) throw new Error('Invalid rule folder path');
  const existing = findRuleEntry(files, clean);
  if (existing && existing.kind === 'file') {
    throw new Error('A file already exists at this path');
  }
  const next = [...(Array.isArray(files) ? files : []), { path: clean, kind: 'folder' }];
  return normalizeAgentRulesFiles(next);
}

export function deleteRuleEntry(files, targetPath) {
  const clean = normalizeRulePath(targetPath);
  const prefix = `${clean}/`;
  return normalizeAgentRulesFiles(
    (Array.isArray(files) ? files : []).filter(entry => entry.path !== clean && !entry.path.startsWith(prefix)),
  );
}

export function renameRuleEntry(files, oldPath, newPath) {
  const from = normalizeRulePath(oldPath);
  const to = normalizeRulePath(newPath);
  if (!isValidRulePath(from) || !isValidRulePath(to)) throw new Error('Invalid rule path');
  if (from === to) return normalizeAgentRulesFiles(files);
  if (to.startsWith(`${from}/`)) throw new Error('Cannot move a folder into itself');
  const list = Array.isArray(files) ? files : [];
  if (!list.some(entry => entry.path === from)) throw new Error(`Entry not found: ${from}`);
  if (list.some(entry => entry.path === to)) throw new Error(`Target already exists: ${to}`);
  const prefix = `${from}/`;
  const next = list.map(entry => {
    if (entry.path === from) return { ...entry, path: to };
    if (entry.path.startsWith(prefix)) return { ...entry, path: `${to}${entry.path.slice(from.length)}` };
    return entry;
  });
  return normalizeAgentRulesFiles(next);
}

export function buildRuleTree(files) {
  const entries = normalizeAgentRulesFiles(files);
  const root = { path: '/', name: '/', kind: 'folder', children: [] };
  const nodeMap = new Map([['/', root]]);
  for (const entry of entries) {
    const parentPath = ruleParentDir(entry.path);
    const parent = nodeMap.get(parentPath) || root;
    const node = {
      ...entry,
      name: ruleBaseName(entry.path),
      ext: entry.kind === 'file' ? fileExtension(entry.path) : '',
      format: entry.kind === 'file' ? ruleFileFormat(entry.path) : 'folder',
      children: [],
    };
    parent.children.push(node);
    if (entry.kind === 'folder') nodeMap.set(entry.path, node);
  }
  const sortChildren = node => {
    node.children.sort((a, b) => {
      if (a.kind !== b.kind) return a.kind === 'folder' ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
    for (const child of node.children) sortChildren(child);
  };
  sortChildren(root);
  return root.children;
}

export function describeRuleEntry(entry, { includeContent = false, includeParsed = false } = {}) {
  const base = {
    path: entry.path,
    name: ruleBaseName(entry.path),
    kind: entry.kind,
    ...(entry.kind === 'file' ? {
      extension: fileExtension(entry.path),
      format: ruleFileFormat(entry.path),
      ...(entry.mode ? { mode: entry.mode } : {}),
      bytes: String(entry.content || '').length,
    } : {}),
  };
  if (entry.kind === 'file' && includeContent) {
    base.content = String(entry.content || '');
  }
  if (entry.kind === 'file' && includeParsed) {
    const parsed = parseRuleDocument(entry.path, entry.content || '');
    base.parseOk = parsed.ok;
    if (parsed.error) base.parseError = parsed.error;
    base.parsed = parsed.parsed;
  }
  return base;
}

export function searchRuleFiles(files, query = '') {
  const needle = String(query || '').trim().toLowerCase();
  const entries = normalizeAgentRulesFiles(files).filter(e => e.kind === 'file');
  const matches = [];
  for (const entry of entries) {
    const content = String(entry.content || '');
    const pathMatch = !needle || entry.path.toLowerCase().includes(needle);
    const contentMatch = !needle || content.toLowerCase().includes(needle);
    if (!pathMatch && !contentMatch) continue;
    const snippetLines = needle
      ? content.split('\n').filter(line => line.toLowerCase().includes(needle)).slice(0, 5)
      : content.split('\n').slice(0, 3);
    matches.push({
      ...describeRuleEntry(entry, { includeParsed: true }),
      matchedLines: snippetLines,
    });
  }
  return matches;
}

function validRuleEntries(entries) {
  if (!Array.isArray(entries) || entries.length > MAX_AGENT_RULES_ENTRIES) return false;
  const seen = new Set();
  let totalBytes = 0;
  for (const entry of entries) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return false;
    if (!isValidRulePath(entry.path) || seen.has(entry.path)) return false;
    seen.add(entry.path);
    if (entry.kind !== 'folder' && entry.kind !== 'file') return false;
    if (entry.kind === 'folder') {
      if (entry.content !== undefined) return false;
    } else {
      if (typeof entry.content !== 'string') return false;
      totalBytes += entry.content.length;
      if (entry.mode !== undefined && !['prose', 'matrix', 'code'].includes(entry.mode)) return false;
    }
  }
  return totalBytes <= MAX_AGENT_RULES_TOTAL_BYTES;
}

export function validAgentRulesItem(item) {
  if (!item || typeof item !== 'object') return false;
  if (item.title !== undefined && (typeof item.title !== 'string' || item.title.length > MAX_AGENT_RULES_TITLE)) {
    return false;
  }
  if (item.agentRulesTitle !== undefined && (typeof item.agentRulesTitle !== 'string' || item.agentRulesTitle.length > MAX_AGENT_RULES_TITLE)) {
    return false;
  }
  if (item.agentRulesRoot !== undefined && !isValidRuleRoot(item.agentRulesRoot)) {
    return false;
  }
  if (item.agentRulesDefaultMode !== undefined && !['prose', 'matrix'].includes(item.agentRulesDefaultMode)) {
    return false;
  }
  if (item.agentRulesActivePath !== undefined && item.agentRulesActivePath !== '' && !isValidRulePath(item.agentRulesActivePath)) {
    return false;
  }
  if (item.agentRulesFiles !== undefined && !validRuleEntries(item.agentRulesFiles)) {
    return false;
  }
  if (item.text !== undefined && item.text !== '') {
    const env = parseRulesEnvelope(item.text);
    if (!env) return false;
    if (env.root !== undefined && !isValidRuleRoot(env.root)) return false;
    if (env.defaultMode !== undefined && !['prose', 'matrix'].includes(env.defaultMode)) return false;
    if (env.activePath !== undefined && env.activePath !== '' && !isValidRulePath(env.activePath)) return false;
    if (env.files !== undefined && !validRuleEntries(env.files)) return false;
  }
  return true;
}
