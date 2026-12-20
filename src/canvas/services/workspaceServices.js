export const WORKSPACE_SERVICES = [
  { id: 'canvas', label: '캔버스', shortLabel: 'Canvas', icon: 'grid', shortcut: 'Alt+1' },
  { id: 'channels', label: '채널 · 통화', shortLabel: 'Channels', icon: 'chat', shortcut: 'Alt+2' },
  { id: 'projects', label: '프로젝트', shortLabel: 'Projects', icon: 'table', shortcut: 'Alt+3' },
  { id: 'ide', label: 'IDE', shortLabel: 'IDE', icon: 'code', shortcut: 'Alt+4' },
  { id: 'desktop', label: '데스크톱', shortLabel: 'Desktop', icon: 'monitor', shortcut: 'Alt+5' },
];

const VALID_SERVICES = new Set(WORKSPACE_SERVICES.map(s => s.id));

export function normalizeService(value) {
  return VALID_SERVICES.has(value) ? value : 'canvas';
}

export function serviceFromLocation(pathname = '', search = '') {
  const parts = String(pathname || '').split('/').filter(Boolean);
  // /canvases/:canvasId/:service
  if (parts.length >= 3 && parts[0] === 'canvases' && VALID_SERVICES.has(parts[2])) {
    return parts[2];
  }
  try {
    const params = new URLSearchParams(search || '');
    const view = params.get('view');
    if (VALID_SERVICES.has(view)) return view;
  } catch { /* ignore */ }
  return 'canvas';
}

export function serviceUrl(canvasId, service) {
  const id = encodeURIComponent(String(canvasId ?? ''));
  const normalized = normalizeService(service);
  return normalized === 'canvas' ? `/canvases/${id}` : `/canvases/${id}/${normalized}`;
}
