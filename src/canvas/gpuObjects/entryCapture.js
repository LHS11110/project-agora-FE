import { canUseGpuObject, showsConnectedImages } from './gpuObjectStore.js';

// When the GPU draws everything, an object needs a capture of its DOM before the GPU can
// draw it. The loading screen used to stay until every object of the canvas was captured:
// tens of seconds during which the canvas was already loaded. It now gives way as soon as
// the server copy is there and the view's captures kept from an earlier visit
// (captureCache.js) are back, or after ENTRY_MAX_MS: those arriving later take over from
// the DOM as any new capture does. Objects in view without a capture show their DOM
// meanwhile (`waitingForCapture`), and all others are captured in the background, those
// nearest the view first (useWarmCapture.js).
// Docs: docs/benchmarks/canvas-entry-capture-2026-12-13.md
export const ENTRY_MAX_MS = 300;
export const ENTRY_EXACT_MAX_MS = 4000;

/** Captures still missing among `entries` (spatial index entries: `{ id, item }`).
 * Objects kept as DOM (`keepDom`), hidden ones (`omit`) and those the GPU never
 * captures don't count; a refused or failed capture counts as done (the object
 * falls back to its DOM, which is no stand-in). */
export function entryCaptureProgress(entries, { store, keepDom, omit }) {
  let total = 0, done = 0;
  for (const entry of entries || []) {
    const id = String(entry.id), item = entry.item;
    if (!item || !canUseGpuObject(item) || keepDom?.has(id) || omit?.(item)) continue;
    total++;
    if (store.get(id, item) || store.peek(id) || store.refused.get(id) === item || store.failed?.get(id) === item) done++;
  }
  return { total, done };
}

/** Whether the loading screen may give way. `restored`: all kept captures are
 * back, so whatever `progress` (of the view) still misses has to be captured anew.
 * With `exact: true`, waits until in-view objects have exact 1:1 GPU captures
 * (bounded by `ENTRY_EXACT_MAX_MS`) so simplified preview cards are never shown. */
export function entryReady({ editable, gpuOnly, progress, restored, waitedMs, exact = false }) {
  if (!editable) return false;
  if (!gpuOnly || !progress) return true;
  if (exact) return progress.done >= progress.total || waitedMs >= ENTRY_EXACT_MAX_MS;
  if (restored) return true;
  return progress.done >= progress.total || waitedMs >= ENTRY_MAX_MS;
}

// Objects can lack a capture: on a first visit, new ones, ones someone else added. These
// show their DOM until their capture arrives (useGpuObjects.js captures them in place)
// instead of a stand-in. That goes for the whole area the scene is prepared for
// (renderWindow.js), not just the view: while the camera moves, the page renders only as
// that area runs out, so whatever comes into view before then must already be mounted.
// While it moves the set only grows: unmounting and remounting DOM mid-gesture is what
// made the canvas flicker. Objects too small to read are left out (`tiny`): their
// simplified picture is what the GPU shows at that size anyway.
//
// Those in view are mounted at once, the others ROOM_STEP at a time every ROOM_STEP_MS,
// up to MAX_WAITING_DOM in all (while the camera moves all of them at once: the view may
// reach them before the next render), so that mounting them never holds up a frame for long.
export const MAX_WAITING_DOM = 480, ROOM_STEP = 24, ROOM_STEP_MS = 50;

/** Spatial index entries in view first, then the others the scene is prepared for. */
export function viewFirst(index, view, prepared) {
  const inView = index.query(view), seen = new Set(inView.map(entry => entry.id));
  return { inView, around: index.query(prepared).filter(entry => !seen.has(entry.id)) };
}

/** The ids to show as DOM, given room for `room` of them, and whether more are waiting. */
export function waitingDom({ inView, around }, { room, previous, moving, ...options }) {
  const visible = waitingForCapture(inView, { ...options, previous, limit: MAX_WAITING_DOM });
  const limit = Math.min(MAX_WAITING_DOM, Math.max(moving ? MAX_WAITING_DOM : room, visible.length));
  const all = visible.length > limit ? visible : [...visible, ...waitingForCapture(around, { ...options, previous, limit: limit - visible.length + 1 })];
  let ids = all.slice(0, limit);
  if (moving) { const grown = new Set([...previous, ...ids]); if (grown.size <= MAX_WAITING_DOM) ids = [...grown]; }
  return { ids, more: all.length > limit && limit < MAX_WAITING_DOM, limit };
}

/** Ids among `entries` (in view) with no capture yet, current or stale. A capture set
 * aside while the object's DOM was in use (phase `dom`) counts as none: the DOM stays
 * until the GPU has taken over again, instead of a stand-in taking its place. So does an
 * outdated capture of a container or network object: these report on something running
 * or just connected, and what they say has to be what is so now. One of
 * `previous` stays until its new capture is on screen (phase `gpu`), so its DOM never
 * leaves a frame empty. */
export function waitingForCapture(entries, { store, omit, tiny, previous, limit = MAX_WAITING_DOM }) {
  const ids = [];
  for (const entry of entries || []) {
    const id = String(entry.id), item = entry.item;
    if (!item || !canUseGpuObject(item) || omit?.(item) || tiny?.(item)) continue;
    const capture = store.get(id, item);
    const last = capture || store.peek(id);
    if (last && last.phase !== 'dom' && !(last.stale && showsConnectedImages(item)) && !(capture?.phase === 'both' && previous?.has(id))) continue;
    if (store.refused.get(id) === item || store.failed?.get(id) === item) continue;
    ids.push(id);
    if (ids.length >= limit) break;
  }
  return ids;
}

/**
 * Minimal GPU-only DOM handover set: mounts DOM ONLY for objects actively returning
 * from DOM editing (`phase === 'dom'`) or an in-flight `both` presentation handover.
 * Uncaptured and stale static objects stay 0-DOM and capture seamlessly offscreen
 * in `.canvas-capture-host` without ever mounting visible DOM outside editing.
 */
export function handoverWaitingIds(entries, { store, omit, previous }) {
  const ids = [];
  for (const entry of entries || []) {
    const id = String(entry.id), item = entry.item;
    if (!item || !canUseGpuObject(item) || omit?.(item)) continue;
    if (store.refused.get(id) === item || store.failed?.get(id) === item) continue;
    const capture = store.get(id, item);
    const last = capture || store.peek(id);
    if (!last) continue;
    if (last.phase === 'dom' || (capture?.phase === 'both' && previous?.has(id))) {
      ids.push(id);
    }
  }
  return ids;
}
