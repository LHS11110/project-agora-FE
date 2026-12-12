import { canUseGpuObject } from './gpuObjectStore.js';

// When the GPU draws everything, an object shows a grey stand-in (loadingProxy) until
// its capture arrives. Opening a canvas used to reveal the board as soon as the server
// copy was loaded, so most of the first view was stand-ins filling in one batch at a
// time. The loading screen now stays up until the objects in view are captured
// (useWarmCapture.js captures them nearest the middle of the view first), and gives up
// waiting after ENTRY_MAX_MS so a slow or failing capture never keeps the canvas shut.
export const ENTRY_MAX_MS = 20_000;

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
