import { objectContentView } from '../objectContentCache.js';
import { renderValueEqual } from '../canvasRenderEquality.js';
import { inheritConnectorObjectSize } from '../connectors/objectMetrics.js';
import { canRasterStyle } from '../styling/styledShapeRaster.js';
import { hasAdvancedStyle } from '../styling/objectStyleModel.js';
import { isVectorItem, isRasterImage } from '../vectorHitTest.js';

const MAX_ENTRIES = 1000, MAX_BYTES = 64_000_000;
const CONFIRM_TIMEOUT_MS = 5000;
const EMPTY = new Map();
// Runtime objects that hold still between runs. Others (a terminal) stay DOM.
const STILL_ROLES = new Set(['timer', 'notebook', 'notebook-cell', 'executor', 'output']);
let nextKey = 1;

/** Captured images by key, for the rasterizer. Descriptors carry only the key. */
const images = new Map();
export const snapshotImage = key => images.get(key) || null;

/** Objects the GPU can stand in for: everything normally rendered as DOM except
 * what never holds still (terminals, HTML frames, media, a counting timer). */
export function canUseGpuObject(item) {
  // A frame is a huge box holding only an outline and a caption: cheaper as DOM.
  if (!item || isRasterImage(item) || ['connector', 'stroke', 'frame'].includes(item.kind)) return false;
  // Plain vectors are already drawn by the GPU; heavily styled ones use the DOM.
  if (isVectorItem(item) && (!hasAdvancedStyle(item) || canRasterStyle(item))) return false;
  if (item.runtimeRole && (!STILL_ROLES.has(item.runtimeRole) || item.timerDeadline)) return false;
  if (item.language === 'html' && ['text', 'code'].includes(item.kind)) return false;
  if (item.kind === 'link' && item.mediaType && item.mediaType !== 'link') return false;
  const state = item.runtimeState;
  return !(state?.running || state?.status === 'running' || state?.status === 'queued');
}
/** Contents that respond to a press before the object is selected: these return to
 * the DOM as soon as the pointer is over them. */
export const isPressable = item => Boolean(item?.runtimeRole) || ['question', 'value', 'project', 'pdf', 'link', 'user-group'].includes(item?.kind)
  || (['text', 'code'].includes(item?.kind) && Boolean(item.language));
/** Objects drawn from other canvas items as well as their own. */
export const hasOutsideContent = item => ['notebook', 'notebook-cell'].includes(item?.runtimeRole);

/**
 * Which canvas objects are currently drawn by the GPU instead of the DOM.
 *
 * An entry is created once the object's DOM has been captured. Its phase is
 * `dom` while the object is being used (the capture is kept for later), `both`
 * while the GPU picture is on its way to the screen, and `gpu` once it has been
 * presented and the DOM can go.
 */
export function createGpuObjectStore() {
  const listeners = new Set();
  let entries = EMPTY, bytes = 0, disabled = false, notifyQueued = false;
  const deadlines = new Map();
  const emit = () => {
    if (notifyQueued) return;
    notifyQueued = true;
    queueMicrotask(() => { notifyQueued = false; for (const listener of listeners) listener(); });
  };
  const write = change => { const next = new Map(entries); change(next); entries = next; emit(); };
  const forget = (map, id) => {
    const entry = map.get(id);
    if (!entry) return;
    entry.unsubscribe?.(); images.delete(entry.key); bytes -= entry.bytes; clearTimeout(deadlines.get(id)); deadlines.delete(id);
    map.delete(id);
  };
  const awaitPresentation = id => {
    clearTimeout(deadlines.get(id));
    // A layer without a GPU renderer never presents; the object then stays DOM.
    const timer = setTimeout(() => { if (entries.get(id)?.phase === 'both') { api.refused.set(id, entries.get(id).item); api.invalidate(id); } }, CONFIRM_TIMEOUT_MS);
    timer?.unref?.();
    deadlines.set(id, timer);
  };
  const api = {
    refused: new Map(),
    subscribe: listener => { listeners.add(listener); return () => listeners.delete(listener); },
    getSnapshot: () => entries,
    get enabled() { return !disabled; },
    /** The captured entry if it still shows `item` as it is now. */
    get(id, item) {
      const entry = entries.get(String(id));
      if (!entry || !item) return null;
      if (entry.item !== item) {
        if (!renderValueEqual(objectContentView(entry.item), objectContentView(item)) || !canUseGpuObject(item)) return null;
        // Placement changed: keep the measured size that connectors route around.
        inheritConnectorObjectSize(entry.item, item);
        entry.item = item;
      }
      return entry;
    },
    set(id, { item, snapshot, html, unsubscribe }) {
      if (disabled) { unsubscribe?.(); return; }
      id = String(id);
      write(next => {
        forget(next, id);
        const key = `gpu${nextKey++}`;
        images.set(key, snapshot);
        bytes += snapshot.bytes;
        next.set(id, { key, item, html, phase: 'both', bytes: snapshot.bytes, width: snapshot.width, height: snapshot.height, rotation: snapshot.rotation, itemRotation: Number(item.rotation) || 0, unsubscribe });
        for (const old of next.keys()) { if (next.size <= MAX_ENTRIES && bytes <= MAX_BYTES) break; if (old !== id) forget(next, old); }
      });
      awaitPresentation(id);
    },
    setPhase(id, phase) {
      id = String(id);
      const entry = entries.get(id);
      if (!entry || entry.phase === phase) return;
      write(next => next.set(id, { ...entry, phase }));
      if (phase === 'both') awaitPresentation(id); else { clearTimeout(deadlines.get(id)); deadlines.delete(id); }
    },
    /** A GPU frame containing the capture `key` of object `id` is on screen. */
    confirm(id, key) { const entry = entries.get(String(id)); if (entry?.key === key && entry.phase === 'both') api.setPhase(id, 'gpu'); },
    invalidate(id) { id = String(id); if (entries.has(id)) write(next => forget(next, id)); },
    clear() { api.refused.clear(); if (entries.size) write(next => { for (const id of [...next.keys()]) forget(next, id); }); },
    /** The GPU is gone: every object returns to the DOM for good. */
    disable() { disabled = true; api.clear(); },
  };
  return api;
}

/** The sprite standing in for a captured object, as a scene item. */
export function gpuObjectProxy(item, entry, world) {
  return {
    kind: 'shape', shapeType: 'rectangle', __snapshot: entry.key,
    x: item.x, y: item.y, width: entry.width / world.width, height: entry.height / world.height,
    rotation: entry.rotation + (Number(item.rotation) || 0) - entry.itemRotation,
    depth: item.depth, strokeEnabled: false, shadowEnabled: false,
  };
}
