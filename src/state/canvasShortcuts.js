import { useCallback, useSyncExternalStore } from 'react';

// Favorites and recently opened canvases are a per-user, per-browser preference.
// Only canvas ids are kept; names and access come from the canvas list the server returns,
// so deleted or no-longer-shared canvases drop out on their own.
export const SHORTCUTS_KEY_PREFIX = 'frelog_canvas_shortcuts:';
export const RECENT_LIMIT = 12;
export const FAVORITE_LIMIT = 200;
const EMPTY = Object.freeze({ favorites: Object.freeze([]), recent: Object.freeze([]) });

export function shortcutsKey(userId) { return `${SHORTCUTS_KEY_PREFIX}${userId}`; }

export function parseShortcuts(raw) {
  try {
    const value = JSON.parse(raw);
    if (!value || typeof value !== 'object') return EMPTY;
    const favorites = [...new Set((Array.isArray(value.favorites) ? value.favorites : []).map(String).filter(Boolean))].slice(0, FAVORITE_LIMIT);
    const seen = new Set();
    const recent = (Array.isArray(value.recent) ? value.recent : [])
      .filter(entry => entry && entry.id != null && Number.isFinite(entry.at))
      .map(entry => ({ id: String(entry.id), at: entry.at }))
      .sort((a, b) => b.at - a.at)
      .filter(entry => !seen.has(entry.id) && seen.add(entry.id))
      .slice(0, RECENT_LIMIT);
    return { favorites, recent };
  } catch { return EMPTY; }
}

export function toggleFavorite(state, canvasId) {
  const id = String(canvasId);
  const favorites = state.favorites.includes(id)
    ? state.favorites.filter(item => item !== id)
    : [id, ...state.favorites].slice(0, FAVORITE_LIMIT);
  return { ...state, favorites };
}

export function recordVisit(state, canvasId, at = Date.now()) {
  const id = String(canvasId);
  return { ...state, recent: [{ id, at }, ...state.recent.filter(entry => entry.id !== id)].slice(0, RECENT_LIMIT) };
}

export function forgetCanvas(state, canvasId) {
  const id = String(canvasId);
  return { favorites: state.favorites.filter(item => item !== id), recent: state.recent.filter(entry => entry.id !== id) };
}

export function clearRecent(state) { return { ...state, recent: [] }; }

// Shared store so every mounted view (and other tabs via the storage event) sees one value.
const cache = new Map();
const listeners = new Set();
function storage() { try { return typeof window === 'undefined' ? null : window.localStorage; } catch { return null; } }
function read(userId) {
  const key = shortcutsKey(userId);
  if (!cache.has(key)) {
    let raw = null;
    try { raw = storage()?.getItem(key) ?? null; } catch { /* Storage may be blocked. */ }
    cache.set(key, raw ? parseShortcuts(raw) : EMPTY);
  }
  return cache.get(key);
}
function emit() { listeners.forEach(listener => listener()); }
export function updateCanvasShortcuts(userId, update) {
  if (userId == null) return;
  const key = shortcutsKey(userId);
  const next = update(read(userId));
  cache.set(key, next);
  try { storage()?.setItem(key, JSON.stringify(next)); } catch { /* Keep the in-memory value. */ }
  emit();
}
function onStorage(event) {
  if (event.key && !event.key.startsWith(SHORTCUTS_KEY_PREFIX)) return;
  if (event.key) cache.delete(event.key); else cache.clear();
  emit();
}
function subscribe(listener) {
  if (!listeners.size && typeof window !== 'undefined') window.addEventListener('storage', onStorage);
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (!listeners.size && typeof window !== 'undefined') window.removeEventListener('storage', onStorage);
  };
}

export function recordCanvasVisit(userId, canvasId) {
  if (canvasId == null || canvasId === '') return;
  updateCanvasShortcuts(userId, state => recordVisit(state, canvasId));
}

export function useCanvasShortcuts(userId) {
  const state = useSyncExternalStore(subscribe, () => (userId == null ? EMPTY : read(userId)), () => EMPTY);
  const update = useCallback(fn => updateCanvasShortcuts(userId, fn), [userId]);
  return {
    ...state,
    isFavorite: canvasId => state.favorites.includes(String(canvasId)),
    toggleFavorite: canvasId => update(current => toggleFavorite(current, canvasId)),
    forget: canvasId => update(current => forgetCanvas(current, canvasId)),
    clearRecent: () => update(clearRecent),
  };
}
