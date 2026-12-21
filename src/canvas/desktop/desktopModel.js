export const DESKTOP_ROLE = 'desktop';
export const DESKTOP_MODES = ['private', 'shared'];
export const DESKTOP_DEFAULT_SESSION = 'main';
export const DESKTOP_DEFAULT_RESOLUTION = '1280x720';
export const DESKTOP_DEFAULT_QUALITY = 'balanced';
export const DESKTOP_DEFAULT_SCALE = 'fit';
export const DESKTOP_DEFAULT_TRANSPORT = 'auto';
export const DESKTOP_DEFAULT_BITRATE_KBPS = 5000;
export const DESKTOP_PREFS_KEY = 'agora.desktop.prefs.v1';
export const DESKTOP_SESSION_RE = /^[a-zA-Z0-9_-]{1,64}$/;

export const DESKTOP_RESOLUTIONS = [
  { id: '1024x768', label: '1024×768', width: 1024, height: 768 },
  { id: '1280x720', label: '1280×720', width: 1280, height: 720 },
  { id: '1600x900', label: '1600×900', width: 1600, height: 900 },
  { id: '1920x1080', label: '1920×1080', width: 1920, height: 1080 },
];

export const DESKTOP_QUALITY_PRESETS = [
  { id: 'low', label: '절약', qualityLevel: 2, compressionLevel: 3, summary: '저대역폭 · 빠른 반응' },
  { id: 'balanced', label: '균형', qualityLevel: 6, compressionLevel: 1, summary: '속도 · 선명도 균형' },
  { id: 'high', label: '고화질', qualityLevel: 8, compressionLevel: 1, summary: '선명한 텍스트 · UI' },
  { id: 'lossless', label: '최고', qualityLevel: 9, compressionLevel: 0, summary: '최대 화질 · 무압축 우선' },
];

export const DESKTOP_SCALE_MODES = [
  { id: 'fit', label: '화면에 맞춤', scaleViewport: true, clipViewport: false, resizeSession: false },
  { id: 'actual', label: '원본 1:1', scaleViewport: false, clipViewport: true, resizeSession: false },
  { id: 'auto', label: '창 크기 자동', scaleViewport: false, clipViewport: false, resizeSession: true },
];

export const DESKTOP_TRANSPORTS = [
  { id: 'auto', label: '자동 (NVENC H.264)' },
  { id: 'rfb', label: 'VNC 호환' },
];

export function clampBitrateKbps(value, fallback = DESKTOP_DEFAULT_BITRATE_KBPS) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(1000, Math.min(16000, Math.round(n / 500) * 500));
}

export function clampVncLevel(value, fallback = 6) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(0, Math.min(9, Math.round(n)));
}

export function getQualityPreset(id) {
  return DESKTOP_QUALITY_PRESETS.find(p => p.id === id) || DESKTOP_QUALITY_PRESETS[1];
}

export function getScaleMode(id) {
  return DESKTOP_SCALE_MODES.find(m => m.id === id) || DESKTOP_SCALE_MODES[0];
}

export function matchQualityPresetId(qualityLevel, compressionLevel) {
  const q = clampVncLevel(qualityLevel, 6);
  const c = clampVncLevel(compressionLevel, 2);
  const match = DESKTOP_QUALITY_PRESETS.find(p => p.qualityLevel === q && p.compressionLevel === c);
  return match ? match.id : 'custom';
}

export function readDesktopPreferences(storage = typeof window !== 'undefined' ? window.localStorage : null) {
  const fallbackPreset = getQualityPreset(DESKTOP_DEFAULT_QUALITY);
  const defaults = {
    qualityPreset: fallbackPreset.id,
    qualityLevel: fallbackPreset.qualityLevel,
    compressionLevel: fallbackPreset.compressionLevel,
    scaleMode: DESKTOP_DEFAULT_SCALE,
    transport: DESKTOP_DEFAULT_TRANSPORT,
    bitrateKbps: DESKTOP_DEFAULT_BITRATE_KBPS,
  };
  if (!storage || typeof storage.getItem !== 'function') return defaults;
  try {
    const raw = storage.getItem(DESKTOP_PREFS_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw);
    const qualityLevel = clampVncLevel(parsed?.qualityLevel, defaults.qualityLevel);
    const compressionLevel = clampVncLevel(parsed?.compressionLevel, defaults.compressionLevel);
    const scaleMode = DESKTOP_SCALE_MODES.some(m => m.id === parsed?.scaleMode) ? parsed.scaleMode : defaults.scaleMode;
    const transport = DESKTOP_TRANSPORTS.some(t => t.id === parsed?.transport) ? parsed.transport : defaults.transport;
    const bitrateKbps = clampBitrateKbps(parsed?.bitrateKbps, defaults.bitrateKbps);
    return {
      qualityPreset: matchQualityPresetId(qualityLevel, compressionLevel),
      qualityLevel,
      compressionLevel,
      scaleMode,
      transport,
      bitrateKbps,
    };
  } catch {
    return defaults;
  }
}

export function saveDesktopPreferences(prefs, storage = typeof window !== 'undefined' ? window.localStorage : null) {
  const qualityLevel = clampVncLevel(prefs?.qualityLevel, 6);
  const compressionLevel = clampVncLevel(prefs?.compressionLevel, 1);
  const scaleMode = DESKTOP_SCALE_MODES.some(m => m.id === prefs?.scaleMode) ? prefs.scaleMode : DESKTOP_DEFAULT_SCALE;
  const transport = DESKTOP_TRANSPORTS.some(t => t.id === prefs?.transport) ? prefs.transport : DESKTOP_DEFAULT_TRANSPORT;
  const bitrateKbps = clampBitrateKbps(prefs?.bitrateKbps, DESKTOP_DEFAULT_BITRATE_KBPS);
  const normalized = {
    qualityPreset: matchQualityPresetId(qualityLevel, compressionLevel),
    qualityLevel,
    compressionLevel,
    scaleMode,
    transport,
    bitrateKbps,
  };
  if (storage && typeof storage.setItem === 'function') {
    try {
      storage.setItem(DESKTOP_PREFS_KEY, JSON.stringify(normalized));
    } catch { /* ignore quota / private mode */ }
  }
  return normalized;
}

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

export function formatBytesCompact(bytes) {
  const value = Math.max(0, Number(bytes) || 0);
  if (value >= 1024 ** 3) return `${(value / 1024 ** 3).toFixed(1)}G`;
  if (value >= 1024 ** 2) return `${Math.round(value / 1024 ** 2)}M`;
  if (value >= 1024) return `${Math.round(value / 1024)}K`;
  return `${Math.round(value)}B`;
}

export function formatNetRate(bytesPerSec) {
  const value = Math.max(0, Number(bytesPerSec) || 0);
  if (value >= 1024 ** 2) return `${(value / 1024 ** 2).toFixed(1)}MB/s`;
  if (value >= 1024) return `${Math.round(value / 1024)}KB/s`;
  return `${Math.round(value)}B/s`;
}

export function metricTone(percent) {
  const pct = Number(percent) || 0;
  if (pct >= 85) return 'hot';
  if (pct >= 65) return 'warn';
  return 'ok';
}
