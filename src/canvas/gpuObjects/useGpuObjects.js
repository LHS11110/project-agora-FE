import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { changedItemIds } from '../itemSnapshots.js';
import { objectShadow } from '../objectShadow.js';
import { hasHardwareWebGPU } from '../wgpu/webgpuSupport.js';
import { hasHardwareWebGL } from '../gpuCapability.js';
import { hitTestVector } from '../vectorHitTest.js';
import { canSnapshot, snapshotElements, snapshotObstacle } from './domSnapshot.js';
import { GPU_LOST_EVENT } from './gpuLostEvent.js';
import { canUseGpuObject, hasOutsideContent, isPressable, sameSurroundings, showsConnectedImages } from './gpuObjectStore.js';
import { contentKey, keepCaptures, restoreCaptures } from './captureCache.js';
import { isConstrainedDevice } from '../deviceProfile.js';

const STABLE_MS = 700, ONLY_HANDOVER_STABLE_MS = 80, OFFSCREEN_STABLE_MS = 40, USER_GROUP_STABLE_MS = 260, REMOTE_STABLE_MS = 750, TICK_MS = 120, MAX_CAPTURES = 2, BATCH_OBJECTS = 32, BATCH_ELEMENTS = 400, QUIET_MS = 1200, ONLY_QUIET_MS = 220, RETRY_MS = 15_000, HOVER_MS = 140;
// These load previews or pages after mounting; give them time to finish without
// leaving newly created objects invisible for seconds.
const LOADS_LATER = new Set(['pdf', 'link']);
/** DOM whose contents are still to come. */
export const BUSY = '[aria-busy="true"],[role="progressbar"],.mathjax-output:empty,.canvas-code-editor[data-status="loading"]';

/** Follows what `id` shows besides its item: its runs, and what is connected to its page. */
function watchOutside(runtimeStore, id, changed) {
  const stops = [runtimeStore?.subscribe?.(id, changed), runtimeStore?.webAssets?.subscribe(id, changed)].filter(Boolean);
  return stops.length ? () => { for (const stop of stops) stop(); } : undefined;
}

/** Markup as seen by the viewer, without ids that differ on every mount. */
const visibleHtml = element => element.innerHTML.replace(/\s(?:id|for|name|aria-controls|aria-labelledby|aria-describedby)="[^"]*"/g, '');

/** World pixels around an object's box that its shadow or frame may paint. */
function paddingFor(item) {
  const shadow = objectShadow(item);
  const reach = shadow.enabled ? shadow.blur * 3 + Math.max(Math.abs(shadow.x), Math.abs(shadow.y)) : 0;
  return Math.ceil(Math.max(32, reach + (item.kind === 'note' ? 40 : 16)));
}

/**
 * Captures idle DOM objects for the GPU and returns the id of the object that the
 * pointer is over, when that object must be DOM to react to a press.
 */
/**
 * `gpuOnly`: the GPU draws every object. DOM in the scene is then either what the
 * viewer sees (`domIds`: being edited, live) or an invisible shell (`.gpu-shell`)
 * carrying handles and controls over the GPU picture; a shell is never captured, and
 * a hovered object keeps its picture.
 * `surroundings`: a ref to what is connected to each object (sameSurroundings).
 */
export function useGpuObjects({ store, sceneRef, boardRef, active, items, domIds, world, camera, spatialIndex, hitOrder, pointerPosition, runtimeStore, editorsByItem, resetKey, inView: entriesInView, gpuOnly = false, allowHover = true, surroundings = null, entering = false }) {
  const latest = useRef(null);
  latest.current = { active, items, domIds, world, camera, spatialIndex, hitOrder, pointerPosition, runtimeStore, editorsByItem, gpuOnly, allowHover, scope: resetKey, entering };
  const [hovered, setHovered] = useState(null);
  latest.current.hovered = hovered;
  const wake = useRef(() => {});

  const restored = useRef(null);
  // Before the next paint: what replaces the captures is committed with it.
  useLayoutEffect(() => { store.clear(); wake.current(); return () => { store.clear(); restored.current = null; }; }, [store, resetKey]);
  useEffect(() => { if (active) wake.current(); }, [active]);
  // Captures kept from an earlier visit (captureCache.js), once the objects are known.
  useEffect(() => {
    if (!store.enabled || restored.current === resetKey || !items || !Object.keys(items).length) return;
    restored.current = resetKey;
    const epoch = store.epoch, scope = resetKey, asked = items;
    const wanted = () => store.epoch === epoch && store.enabled;
    const inView = new Set((entriesInView?.() || []).map(entry => String(entry.id)));
    restoreCaptures(scope, asked, { inView, wanted, onBatch: found => {
      const current = latest.current.items, captures = [];
      // Objects already showing their DOM hand over to the GPU once it has drawn them.
      const shown = new Set([...(sceneRef.current?.querySelectorAll('.canvas-depth-layer .canvas-object[data-item-id]:not(.gpu-shell)') || [])].map(element => element.dataset.itemId));
      for (const [id, { snapshot, html, stale }] of found) {
        const item = current[id];
        if (!item || store.get(id, item) || (item !== asked[id] && contentKey(item) !== contentKey(asked[id]))) continue;
        // Their DOM is newer than a picture by another build.
        if (stale && shown.has(id)) continue;
        captures.push({ id, item, snapshot, html, stale, offscreen: !shown.has(id) });
      }
      store.restore(captures);
    } }).then(() => { if (wanted()) store.finishRestoring(); });
    // `entriesInView` only orders the work: the view when the objects arrived is enough.
  }, [items, resetKey, store, sceneRef]);
  const previousItems = useRef(items), previousSurroundings = useRef(null);
  useEffect(() => {
    const before = previousItems.current;
    previousItems.current = items;
    const around = surroundings?.current || null, aroundBefore = previousSurroundings.current;
    previousSurroundings.current = around;
    if (before === items) return;
    const changed = changedItemIds(before, items);
    const outside = !changed || changed.some(id => [before?.[id], items?.[id]].some(item => item && hasOutsideContent(item)));
    for (const [id, entry] of store.getSnapshot()) {
      const item = items[id];
      if (!item) store.remove(id);
      else if ((outside && hasOutsideContent(item)) || (showsConnectedImages(item) && !sameSurroundings(aroundBefore, around, id)) || ((!changed || changed.includes(id)) && !store.get(id, item))) store.invalidate(id);
    }
    wake.current();
  }, [items, store, surroundings]);
  // An object in use is DOM; its capture waits to be reused.
  useEffect(() => {
    for (const id of [...domIds, gpuOnly ? null : hovered].filter(Boolean)) store.setPhase(id, 'dom');
    wake.current();
  }, [domIds, hovered, store, gpuOnly]);

  useEffect(() => {
    let disposed = false, timer = null, observer = null;
    const constrained = isConstrainedDevice();
    const maxCaptures = constrained ? 1 : MAX_CAPTURES;
    const batchObjects = constrained ? 8 : BATCH_OBJECTS;
    const batchElements = constrained ? 240 : BATCH_ELEMENTS;
    const sliceMs = constrained ? 4 : 6;
    const nextDelayMs = constrained ? 160 : 80;
    const maxObstacleChecks = constrained ? 16 : Infinity;
    // Most of a capture is waiting for its image to settle, so desktop overlaps two;
    // constrained tablets run one smaller batch at a time to protect idle headroom.
    const capturing = new Set();
    let running = 0;
    // One object that cannot be captured (a font or image that will not embed) fails its
    // whole batch: each object of a failed batch is then tried alone.
    const touched = new WeakMap(), retryAt = new WeakMap(), solo = new WeakSet();
    const schedule = (delay = TICK_MS) => { if (!disposed && timer === null) timer = setTimeout(tick, delay); };
    const blocked = (id, element) => {
      const { domIds: dom, hovered: over, editorsByItem: editors, gpuOnly: only } = latest.current;
      return dom.has(id) || (!only && over === id) || editors?.get?.(id)?.length || element.contains(document.activeElement) || element.classList.contains('gpu-shell');
    };
    // Each step of a capture can hold the main thread for tens of milliseconds, so it
    // runs only once the user has let go, and gives way as soon as they return.
    let lastInput = 0;
    const input = event => { if (event.type !== 'pointermove' || event.buttons) lastInput = performance.now(); };
    const INPUTS = ['wheel', 'pointerdown', 'pointermove', 'pointerup', 'keydown', 'touchmove'];
    for (const type of INPUTS) window.addEventListener(type, input, { capture: true, passive: true });
    const gesturing = () => {
      const quietMs = latest.current.gpuOnly ? ONLY_QUIET_MS : QUIET_MS;
      return performance.now() - lastInput < quietMs || /\bcamera-(?:moving|zooming)\b/.test(boardRef.current?.className || '') || Boolean(sceneRef.current?.querySelector('.object-dragging'));
    };
    const idle = async () => {
      if (disposed) return;
      // While the entry loading overlay is still up, yield minimally so slow mobile/tablet
      // CPUs finish initial in-view 1:1 captures before the canvas opens.
      if (latest.current.gpuOnly && latest.current.entering) {
        await new Promise(resolve => setTimeout(resolve, 0));
        return;
      }
      await new Promise(resolve => setTimeout(resolve, constrained ? 16 : 0));
      do await new Promise(resolve => (typeof requestIdleCallback === 'function' ? requestIdleCallback(resolve, { timeout: constrained ? 250 : 1000 }) : setTimeout(resolve, 50)));
      while (!disposed && gesturing() && await new Promise(resolve => setTimeout(resolve, 200, true)));
    };
    const capture = async (batch, startedAt) => {
      // A capture begun before everything was cleared (another theme or language) shows
      // the old look: neither the store nor the kept captures may take it for the new one.
      const { scope, entering: duringEntry } = latest.current, epoch = store.epoch;
      for (const target of batch) target.html = visibleHtml(target.element);
      let snapshots = [];
      try { snapshots = await snapshotElements(batch.map(({ element, item }) => ({ element, pad: paddingFor(item) })), idle, { sliceMs: duringEntry ? 12 : sliceMs, prechecked: true }); } catch { /* stay DOM */ }
      // Swapping the DOM for a picture re-renders the scene: not in mid-gesture.
      while (!disposed && gesturing()) await new Promise(resolve => setTimeout(resolve, latest.current.gpuOnly ? 100 : 300));
      if (disposed || store.epoch !== epoch) return;
      const kept = [];
      batch.forEach(({ id, element, item, html }, index) => {
        const snapshot = snapshots[index];
        if (!snapshot) {
          if (batch.length > 1 && !solo.has(element)) { solo.add(element); retryAt.set(element, performance.now() + 300); return; }
          retryAt.set(element, performance.now() + RETRY_MS);
          if (latest.current.items[id] === item) store.markFailed(id, item);
          return;
        }
        const still = latest.current.active && latest.current.items[id] === item && element.isConnected && touched.get(element) <= startedAt && visibleHtml(element) === html && !blocked(id, element);
        if (still) { store.set(id, { item, snapshot, html, offscreen: Boolean(element.closest('.canvas-capture-host')) && !sceneRef.current?.querySelector(`.canvas-depth-layer .canvas-object[data-item-id="${CSS.escape(id)}"]:not(.gpu-shell)`), unsubscribe: watchOutside(latest.current.runtimeStore, id, () => store.invalidate(id)) }); kept.push({ id, item, snapshot, html }); }
      });
      if (kept.length) keepCaptures(scope, kept);
      // The markup is kept (or not wanted): only the decoded image is needed from here.
      for (const snapshot of snapshots) if (snapshot) snapshot.source = undefined;
    };
    const tick = () => {
      timer = null;
      const { active: on, items: current } = latest.current;
      const scene = sceneRef.current;
      if (disposed || !on || !store.enabled || !scene) return;
      // Never compete with a gesture.
      if (document.hidden || gesturing() || document.fonts?.status === 'loading') { schedule(latest.current.gpuOnly ? 120 : 600); return; }
      const now = performance.now();
      let pending = false, elements = 0, obstacleChecks = 0;
      const batch = [];
      for (const element of scene.querySelectorAll('.canvas-object[data-item-id]')) {
        const id = element.dataset.itemId, item = current[id];
        if (!canUseGpuObject(item) || store.refused.get(id) === item || capturing.has(id) || blocked(id, element)) continue;
        if (element.classList.contains('gpu-shell')) continue;
        const entry = store.get(id, item);
        if (entry && entry.phase !== 'dom') continue;
        // A selected object's DOM also shows the selection: what is captured is the copy out of
        // sight (useWarmCapture.js), and a picture of this very item is still right.
        const marked = latest.current.gpuOnly && element.classList.contains('selected');
        if (entry && (marked || visibleHtml(element) === entry.html)) { store.setPhase(id, 'both'); continue; }
        if (marked) continue;
        if (!touched.has(element)) touched.set(element, now);
        pending = true;
        const isOffscreen = Boolean(element.closest('.canvas-capture-host'));
        const wait = LOADS_LATER.has(item.kind) ? REMOTE_STABLE_MS : item.kind === 'user-group' ? USER_GROUP_STABLE_MS : isOffscreen ? OFFSCREEN_STABLE_MS : (latest.current.gpuOnly ? ONLY_HANDOVER_STABLE_MS : STABLE_MS);
        if (now - touched.get(element) < wait || now < (retryAt.get(element) || 0)) continue;
        if (obstacleChecks >= maxObstacleChecks) break;
        obstacleChecks++;
        const obstacle = element.matches(BUSY) || element.querySelector(BUSY) ? 'busy' : snapshotObstacle(element);
        if (obstacle) {
          retryAt.set(element, now + (obstacle === 'busy' || obstacle === 'loading' || obstacle === 'animated' || obstacle === 'unmeasured' ? 140 : 2000));
          // Live or oversized content never becomes a picture as it is.
          if (obstacle === 'live' || obstacle === 'large') store.markFailed(id, item);
          continue;
        }
        if (solo.has(element) && batch.length) continue;
        const size = element.getElementsByTagName('*').length + 1;
        if (batch.length && elements + size > batchElements) break;
        batch.push({ id, element, item }); elements += size;
        if (solo.has(element)) break;
        if (batch.length >= batchObjects) break;
      }
      if (batch.length && running < maxCaptures) {
        running++;
        for (const { id } of batch) capturing.add(id);
        capture(batch, now).finally(() => { running--; for (const { id } of batch) capturing.delete(id); schedule(nextDelayMs); });
        if (running < maxCaptures) schedule(nextDelayMs);
        return;
      }
      if (pending) schedule();
    };
    wake.current = () => schedule();
    const lost = () => store.disable();
    window.addEventListener(GPU_LOST_EVENT, lost);
    Promise.all([canSnapshot(), hasHardwareWebGPU().then(ok => ok || hasHardwareWebGL())]).then(([readable, gpu]) => {
      if (disposed) return;
      if (!readable || !gpu) { store.disable(); return; }
      observer = new MutationObserver(records => {
        const now = performance.now();
        for (const record of records) {
          const node = record.target.nodeType === Node.ELEMENT_NODE ? record.target : record.target.parentElement;
          const element = node?.closest?.('.canvas-object[data-item-id]');
          if (element) {
            touched.set(element, now);
            if (record.attributeName === 'aria-busy' || record.attributeName === 'data-status') retryAt.delete(element);
          }
        }
        schedule();
      });
      if (sceneRef.current) observer.observe(sceneRef.current, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['class', 'src', 'd', 'value', 'aria-busy', 'data-status', 'hidden', 'disabled'] });
      schedule();
    });
    return () => { disposed = true; clearTimeout(timer); observer?.disconnect(); window.removeEventListener(GPU_LOST_EVENT, lost); for (const type of INPUTS) window.removeEventListener(type, input, { capture: true }); };
  }, [store, sceneRef, boardRef]);

  useEffect(() => {
    const stage = boardRef.current;
    if (!stage) return undefined;
    let timer = null;
    const over = event => {
      const { items: current, hovered: id, allowHover: canHover } = latest.current;
      if (!canHover || event.pointerType !== 'mouse' || event.buttons || !store.getSnapshot().size) return null;
      if (/\b(?:camera-moving|camera-zooming|panning|camera-coasting)\b/.test(stage.className || '') || sceneRef.current?.querySelector('.object-dragging')) return null;
      const target = event.target.closest?.('.canvas-object')?.dataset.itemId;
      if (target && target === id) return id;
      const { spatialIndex: index, pointerPosition: position, world: size, camera: view, hitOrder: order } = latest.current;
      const hit = hitTestVector(index, position(event), size, view.scale, order, view.scale, store.drawn);
      return hit && isPressable(hit.item) && store.drawn(hit.id, current[hit.id]) ? String(hit.id) : null;
    };
    const move = event => {
      if (timer !== null) return;
      timer = setTimeout(() => {
        timer = null;
        const next = over(event), id = latest.current.hovered;
        // Keep a control that has focus mounted.
        if (next !== id && !(id && document.activeElement?.closest?.('.canvas-object')?.dataset.itemId === id)) setHovered(next);
      }, HOVER_MS);
    };
    const leave = () => {
      clearTimeout(timer);
      timer = null;
      const id = latest.current.hovered;
      if (id && document.activeElement?.closest?.('.canvas-object')?.dataset.itemId !== id) setHovered(null);
    };
    stage.addEventListener('pointermove', move, { passive: true });
    stage.addEventListener('pointerleave', leave, { passive: true });
    return () => { clearTimeout(timer); stage.removeEventListener('pointermove', move); stage.removeEventListener('pointerleave', leave); };
  }, [store, boardRef]);
  return allowHover ? hovered : null;
}
