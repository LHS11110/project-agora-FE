import { useEffect, useMemo, useRef, useState } from 'react';
import { canUseGpuObject } from './gpuObjectStore.js';
import { changedItemIds } from '../itemSnapshots.js';

// Objects are captured for the GPU from their DOM, and only objects in view had DOM.
// Everything that came into view later (zooming out, panning) appeared as DOM first:
// hundreds of elements mounted mid-gesture, the DOM split the renderer into extra
// layers that were created and destroyed as it came and went (each new layer blank
// until its first frame), and the capture that ended it needed the object to stay in
// view for a while. Objects at the edge of a zoomed view never were.
//
// While nobody is interacting, objects out of view are mounted a few at a time in a
// hidden host and captured there, nearest first. When they come into view they are
// drawn by the GPU at once.
//
// When the GPU draws everything (`gpuOnly`), this host is where every object is
// captured, those in view first (nearest the middle of the view), and an object that
// changed is captured again here while its last picture stays on screen.

// Two capture batches (useGpuObjects.js runs two at a time, up to 32 objects each).
export const WARM_BATCH = 48;
// While the loading screen waits for every capture (`eager`, entryCapture.js) nobody
// interacts: both captures run full.
export const EAGER_BATCH = 64;
// An object that is not captured within BATCH_TIMEOUT_MS (still loading, or capture
// paused by gestures) gives way; it is tried again later. Failures are the store's
// (`failed`). Once only stragglers remain mounted the host is filled up again, instead
// of the whole pipeline waiting for its slowest object.
const QUIET_MS = 1200, POLL_MS = 900, EAGER_POLL_MS = 150, BATCH_TIMEOUT_MS = 12_000, SKIP_MS = 30_000, VIEW_FIRST_MS = 20_000;
// GPU-only: objects in view wait on this host, so it starts sooner and checks more often.
const ONLY_QUIET_MS = 300, ONLY_POLL_MS = 250;
const INPUTS = ['wheel', 'pointerdown', 'pointermove', 'keydown', 'touchmove'];

/** Ids to capture next, nearest to `center` first. `items`: an item map, or a Map of candidates. */
export function pickWarmBatch(items, { isCaptured, isSkipped, inScene, center, limit = WARM_BATCH }) {
  const candidates = [];
  for (const [id, item] of items instanceof Map ? items : Object.entries(items || {})) {
    if (!item || inScene(id) || !canUseGpuObject(item) || isCaptured(id, item) || isSkipped(id, item)) continue;
    const x = (Number(item.x) || 0) + (Number(item.width) || 0) / 2 - center.x;
    const y = (Number(item.y) || 0) + (Number(item.height) || 0) / 2 - center.y;
    candidates.push([x * x + y * y, id]);
  }
  candidates.sort((a, b) => a[0] - b[0]);
  return candidates.slice(0, limit).map(([, id]) => id);
}

/**
 * @returns {string[]} ids to mount in the capture host now
 */
/** `keepDom`: ids the page keeps as DOM on purpose (styled, live, hovered...): never captured. */
/**
 * Objects that may still need a capture: capturable ones not captured yet. Kept with
 * the items (only changed ids are looked at again) instead of scanning every object on
 * every poll; with many objects that scan took most of the main thread.
 */
export class WarmCandidates {
  constructor() { this.items = null; this.pending = new Map(); this.epoch = 0; }
  /** `epoch`: the store's (it was cleared: every object is a candidate again). */
  update(items, captured, epoch = 0) {
    if (epoch !== this.epoch) { this.epoch = epoch; this.items = null; }
    const changed = this.items ? changedItemIds(this.items, items) : null;
    const consider = (id, item) => { if (item && canUseGpuObject(item) && !captured(id, item)) this.pending.set(id, item); else this.pending.delete(id); };
    if (changed) for (const id of changed) consider(id, items[id]);
    else if (items !== this.items) { this.pending.clear(); for (const [id, item] of Object.entries(items || {})) consider(id, item); }
    this.items = items;
    // Those captured since: a capture never changes the items.
    for (const [id, item] of this.pending) if (captured(id, item)) this.pending.delete(id);
    return this.pending;
  }
}

export function useWarmCapture({ store, items, active, sceneIds, keepDom, omit, boardRef, center, gpuOnly = false, eager = false }) {
  const [batch, setBatch] = useState([]);
  const latest = useRef(null);
  latest.current = { store, items, active, sceneIds, keepDom, omit, center, gpuOnly, eager };
  const skipped = useRef(new Map());
  const candidates = useRef(null); if (!candidates.current) candidates.current = new WarmCandidates();
  useEffect(() => {
    let disposed = false, timer = null, lastInput = 0, current = [], waitingSince = null;
    const mountedAt = new Map();
    const input = event => { if (event.type !== 'pointermove' || event.buttons) lastInput = performance.now(); };
    for (const type of INPUTS) window.addEventListener(type, input, { capture: true, passive: true });
    const quiet = () => performance.now() - lastInput >= (latest.current.gpuOnly ? ONLY_QUIET_MS : QUIET_MS) && !/\bcamera-(?:moving|zooming)\b/.test(boardRef.current?.className || '');
    const tick = () => {
      timer = null;
      if (disposed) return;
      const { store: gpu, items: all, active: on, sceneIds: inView, keepDom: dom, omit: hidden, center: middle } = latest.current;
      const now = performance.now();
      const captured = (id, item) => Boolean(gpu.get(id, item)) || gpu.refused.get(id) === item || gpu.failed?.get(id) === item;
      // What is in view is captured first (useGpuObjects.js); give it a while.
      const viewPending = () => [...(boardRef.current?.querySelectorAll('.canvas-depth-layer .canvas-object[data-item-id]') || [])]
        .some(element => { const id = element.dataset.itemId, item = all[id]; return canUseGpuObject(item) && !dom?.has(id) && !captured(id, item); });
      const skip = skipped.current;
      const isSkipped = (id, item) => { const until = skip.get(id); return Boolean(until && until.item === item && until.at > now); };
      const limit = latest.current.eager ? EAGER_BATCH : WARM_BATCH;
      const left = current.filter(id => all[id] && !captured(id, all[id]) && !inView.has(id));
      const keep = left.filter(id => now - (mountedAt.get(id) ?? now) < BATCH_TIMEOUT_MS);
      for (const id of left) if (!keep.includes(id)) skip.set(id, { item: all[id], at: now + SKIP_MS });
      // Most of the batch is still on its way: let it finish.
      if (keep.length > limit / 4) { schedule(); return; }
      for (const [id, until] of skip) if (until.at <= now || all[id] !== until.item) skip.delete(id);
      let next = keep;
      if (on && gpu.enabled && !document.hidden && quiet()) {
        const waiting = !latest.current.gpuOnly && viewPending();
        waitingSince = waiting ? waitingSince ?? now : null;
        if (!waiting || now - waitingSince > VIEW_FIRST_MS) {
          const kept = new Set(keep);
          next = [...keep, ...pickWarmBatch(candidates.current.update(all, captured, gpu.epoch), { isCaptured: captured, isSkipped: (id, item) => kept.has(id) || isSkipped(id, item),
            inScene: id => inView.has(id) || Boolean(dom?.has(id)) || Boolean(hidden?.(all[id])), center: middle(), limit: limit - keep.length })];
        }
      }
      for (const id of next) if (!mountedAt.has(id)) mountedAt.set(id, now);
      for (const id of mountedAt.keys()) if (!next.includes(id)) mountedAt.delete(id);
      if (next.length !== current.length || next.some((id, index) => id !== current[index])) { current = next; setBatch(next); }
      schedule();
    };
    const schedule = () => { if (!disposed && timer === null) timer = setTimeout(tick, latest.current.eager ? EAGER_POLL_MS : latest.current.gpuOnly ? ONLY_POLL_MS : POLL_MS); };
    schedule();
    return () => { disposed = true; clearTimeout(timer); for (const type of INPUTS) window.removeEventListener(type, input, { capture: true }); };
  }, [boardRef]);
  // Never mount an object twice: one that came into view is the scene's.
  return useMemo(() => batch.filter(id => items[id] && !sceneIds.has(id) && !keepDom?.has(id)), [batch, items, sceneIds, keepDom]);
}
