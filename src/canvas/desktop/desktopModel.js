export const DESKTOP_ROLE = 'desktop';
export const DESKTOP_MODES = ['private', 'shared'];
export const DESKTOP_DEFAULT_SESSION = 'main';
export const DESKTOP_DEFAULT_RESOLUTION = '1280x720';
export const DESKTOP_SESSION_RE = /^[a-zA-Z0-9_-]{1,64}$/;

export const DESKTOP_RESOLUTIONS = [
  { id: '1024x768', label: '1024×768', width: 1024, height: 768 },
  { id: '1280x720', label: '1280×720', width: 1280, height: 720 },
  { id: '1600x900', label: '1600×900', width: 1600, height: 900 },
  { id: '1920x1080', label: '1920×1080', width: 1920, height: 1080 },
];

export const DESKTOP_PRESET_ROOMS = [
  { id: 'main', label: '공용 작업실' },
  { id: 'review', label: '코드 리뷰' },
  { id: 'demo', label: '데모 화면' },
];

export function isDesktopObject(item) {
  return Boolean(item && item.kind === 'shape' && item.runtimeRole === DESKTOP_ROLE);
}

export function normalizeDesktopMode(mode) {
  return mode === 'shared' ? 'shared' : 'private';
}

export function normalizeDesktopSessionId(sessionId) {
  const value = String(sessionId ?? '').trim();
  if (!value) return DESKTOP_DEFAULT_SESSION;
  const cleaned = value.replace(/[^a-zA-Z0-9_-]/g, '-').replace(/-+/g, '-').slice(0, 64);
  return cleaned || DESKTOP_DEFAULT_SESSION;
}

export function parseDesktopResolution(value) {
  const match = DESKTOP_RESOLUTIONS.find(r => r.id === value);
  return match || DESKTOP_RESOLUTIONS[1];
}

export function newDesktopObject(options = {}) {
  const desktopMode = normalizeDesktopMode(options.mode);
  const desktopSession = normalizeDesktopSessionId(options.sessionId);
  const desktopResolution = parseDesktopResolution(options.resolution).id;
  return {
    kind: 'shape',
    shapeType: 'rectangle',
    runtimeRole: DESKTOP_ROLE,
    desktopMode,
    desktopSession,
    desktopResolution,
  };
}

export function readDesktopConfig(item) {
  return {
    title: typeof item?.title === 'string' ? item.title : '',
    mode: normalizeDesktopMode(item?.desktopMode),
    sessionId: normalizeDesktopSessionId(item?.desktopSession),
    resolution: parseDesktopResolution(item?.desktopResolution).id,
  };
}

export function validDesktopItem(item) {
  if (!isDesktopObject(item)) return false;
  if (item.desktopMode !== undefined && !DESKTOP_MODES.includes(item.desktopMode)) return false;
  if (item.desktopSession !== undefined && (typeof item.desktopSession !== 'string' || !DESKTOP_SESSION_RE.test(item.desktopSession))) return false;
  if (item.desktopResolution !== undefined && !DESKTOP_RESOLUTIONS.some(r => r.id === item.desktopResolution)) return false;
  return true;
}

/**
 * Convert pointer coordinates into normalized [0, 1] framebuffer space.
 * Returns null if outside the rendered remote canvas rect.
 */
export function normalizeCursorPoint(clientX, clientY, rect) {
  if (!rect || rect.width <= 0 || rect.height <= 0) return null;
  const x = (clientX - rect.left) / rect.width;
  const y = (clientY - rect.top) / rect.height;
  if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || x > 1 || y < 0 || y > 1) return null;
  return { x: Number(x.toFixed(4)), y: Number(y.toFixed(4)) };
}

/**
 * Filter collaborative cursor packets to other active users with in-bounds positions.
 */
export function filterPeerCursors(users, selfId) {
  if (!Array.isArray(users)) return [];
  return users.filter(entry => {
    if (!entry || entry.id === selfId) return false;
    const x = Number(entry.x);
    const y = Number(entry.y);
    return Number.isFinite(x) && Number.isFinite(y) && x >= 0 && x <= 1 && y >= 0 && y <= 1;
  });
}
