export const IDE_ROLE = 'ide';
export const DEFAULT_IDE_IDLE_MS = 300_000;
export const MIN_IDE_IDLE_MS = 10_000;
export const MAX_IDE_IDLE_MS = 3_600_000;

export const IDLE_TIMEOUT_PRESETS = [
  { label: '30초', ms: 30_000 },
  { label: '1분', ms: 60_000 },
  { label: '5분', ms: 300_000 },
  { label: '10분', ms: 600_000 },
  { label: '15분', ms: 900_000 },
];

export const isIdeObject = item => item?.kind === 'shape' && item.runtimeRole === IDE_ROLE;

export const newIdeObject = (rootPath = '/', openPath = '') => ({
  ideTitle: 'Workspace IDE',
  ideRootPath: normalizeIdePath(rootPath),
  ideOpenPath: openPath ? normalizeIdePath(openPath) : '',
  ideOpenTabs: openPath ? [normalizeIdePath(openPath)] : [],
});

export function normalizeIdePath(raw) {
  if (typeof raw !== 'string') return '/';
  let value = raw.trim().replace(/\\/g, '/');
  if (!value.startsWith('/')) value = '/' + value;
  const parts = [];
  for (const segment of value.split('/')) {
    if (!segment || segment === '.') continue;
    if (segment === '..') {
      parts.pop();
    } else {
      parts.push(segment);
    }
  }
  return '/' + parts.join('/');
}

export function isValidWorkspacePath(path) {
  if (typeof path !== 'string' || !path.startsWith('/') || path.length > 4096 || path.includes('\\') || path.includes('\0')) {
    return false;
  }
  if (path === '/') return true;
  const parts = path.slice(1).split('/');
  return parts.every(part => part.length > 0 && part.length <= 255 && part !== '.' && part !== '..' && !part.startsWith('.agora-write-'));
}

export function parentDir(path) {
  const clean = normalizeIdePath(path);
  if (clean === '/') return '/';
  const idx = clean.lastIndexOf('/');
  return idx <= 0 ? '/' : clean.slice(0, idx);
}

export function baseName(path) {
  const clean = normalizeIdePath(path);
  if (clean === '/') return 'workspace';
  const idx = clean.lastIndexOf('/');
  return clean.slice(idx + 1);
}

export function joinPath(dir, name) {
  const cleanDir = normalizeIdePath(dir);
  const cleanName = String(name || '').trim().replace(/^\/+|\/+$/g, '');
  if (!cleanName) return cleanDir;
  return normalizeIdePath(cleanDir === '/' ? `/${cleanName}` : `${cleanDir}/${cleanName}`);
}

const EXTENSION_LANGUAGE = {
  js: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  jsx: 'javascript',
  ts: 'typescript',
  mts: 'typescript',
  cts: 'typescript',
  tsx: 'typescript',
  py: 'python',
  pyw: 'python',
  c: 'c',
  h: 'c',
  cc: 'cpp',
  cpp: 'cpp',
  cxx: 'cpp',
  hpp: 'cpp',
  hh: 'cpp',
  java: 'java',
  rs: 'rust',
  go: 'go',
  lean: 'lean4',
  json: 'json',
  md: 'markdown',
  markdown: 'markdown',
  html: 'html',
  htm: 'html',
  css: 'css',
  scss: 'scss',
  less: 'less',
  sh: 'shell',
  bash: 'shell',
  zsh: 'shell',
  yml: 'yaml',
  yaml: 'yaml',
  sql: 'sql',
  xml: 'xml',
  svg: 'xml',
  toml: 'ini',
  ini: 'ini',
  ex: 'elixir',
  exs: 'elixir',
  dockerfile: 'dockerfile',
  txt: 'plaintext',
};

const RUNNABLE_LANGUAGES = new Set(['python', 'javascript', 'c', 'cpp', 'bash', 'shell', 'java', 'rust', 'lean4']);

export function inferLanguageFromPath(path) {
  const name = baseName(path).toLowerCase();
  if (name === 'dockerfile') return 'dockerfile';
  const dot = name.lastIndexOf('.');
  if (dot < 0) return 'plaintext';
  return EXTENSION_LANGUAGE[name.slice(dot + 1)] || 'plaintext';
}

export function isRunnableLanguage(language) {
  return RUNNABLE_LANGUAGES.has(language);
}

export function runtimeLanguageFor(language) {
  return language === 'shell' ? 'bash' : language;
}

export function fileBadgeColor(path) {
  const lang = inferLanguageFromPath(path);
  switch (lang) {
    case 'javascript': return '#d6a42b';
    case 'typescript': return '#3b82f6';
    case 'python': return '#3b8c6e';
    case 'cpp':
    case 'c': return '#6852d6';
    case 'java': return '#d96b43';
    case 'rust': return '#b85c38';
    case 'lean4': return '#7c5ce6';
    case 'json': return '#8e7cc3';
    case 'html': return '#e06c50';
    case 'css':
    case 'scss': return '#4d88d6';
    case 'shell': return '#4e9a67';
    case 'markdown': return '#64748b';
    default: return '#8b8ea3';
  }
}

export function formatCountdown(remainingMs) {
  const ms = Math.max(0, Number(remainingMs) || 0);
  const totalSec = Math.ceil(ms / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}
