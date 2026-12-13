import { canUseGpuObject } from './gpuObjectStore.js';
import { isDrawableCanvasItem } from '../drawableItems.js';

// When the GPU draws everything, an object shows a grey stand-in (loadingProxy) until
// its capture arrives. Opening a canvas used to reveal the board as soon as the server
// copy was loaded, so the first view, and everything reached by zooming out or panning
// afterwards, was stand-ins filling in one batch at a time. The loading screen now stays
// until every object is captured (useWarmCapture.js captures them nearest the middle of
// the view first; captureCache.js brings back those kept from an earlier visit). On a
// canvas with more than ENTRY_MAX_OBJECTS of them, it waits for the objects in view.
// It gives up waiting after ENTRY_MAX_MS so a slow or failing capture never keeps the
// canvas shut.
export const ENTRY_MAX_MS = 60_000;
export const ENTRY_MAX_OBJECTS = 1500;

/** The objects the loading screen waits for, as `{ id, item }`: all drawn, capturable ones,
 * or `inView()` (spatial index entries in the viewport) when there are too many. */
export function entryTargets(items, inView) {
  const all = [];
  for (const [id, item] of Object.entries(items || {})) {
    // Items the board never draws (portfolio settings, chat rooms) are never captured.
    if (!isDrawableCanvasItem(item) || !canUseGpuObject(item)) continue;
    if (all.length >= ENTRY_MAX_OBJECTS) return inView();
    all.push({ id, item });
  }
  return all;
}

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
    if (store.get(id, item) || store.refused.get(id) === item || store.failed?.get(id) === item) done++;
  }
  return { total, done };
}

/** Whether the loading screen may give way: once true it stays true (the caller
 * latches it), so captures redone later never cover the canvas again. */
export function entryReady({ editable, gpuOnly, progress, waitedMs }) {
  if (!editable) return false;
  if (!gpuOnly || !progress) return true;
  return progress.done >= progress.total || waitedMs >= ENTRY_MAX_MS;
}

// After entry, objects can still lack a capture: new ones, ones someone else added, and
// any the loading screen stopped waiting for. In view, these show their DOM until their
// capture arrives (useGpuObjects.js captures them in place) instead of a stand-in.
// Mounting DOM mid-gesture is what made the canvas flicker, so the caller keeps the
// previous set while the camera moves, and at most MAX_WAITING_DOM are mounted.
export const MAX_WAITING_DOM = 24;

/** Ids among `entries` (in view) with no capture yet, current or stale. One of
 * `previous` stays until its new capture is on screen (phase `gpu`), so its DOM never
 * leaves a frame empty. */
export function waitingForCapture(entries, { store, omit, previous, limit = MAX_WAITING_DOM }) {
  const ids = [];
  for (const entry of entries || []) {
    const id = String(entry.id), item = entry.item;
    if (!item || !canUseGpuObject(item) || omit?.(item)) continue;
    const capture = store.get(id, item);
    if (capture ? !(capture.phase === 'both' && previous?.has(id)) : store.peek(id)) continue;
    if (store.refused.get(id) === item || store.failed?.get(id) === item) continue;
    ids.push(id);
    if (ids.length >= limit) break;
  }
  return ids;
}
