import { useCallback, useEffect, useRef } from 'react';
import { CANVAS_SAVE_FPS } from './canvasConstants.js';

/** Keep only each stroke's latest state until the next save frame. */
export function useCanvasStrokeSaveBatch({ sendBatch, pendingItemChangesRef, flushRef }) {
  const changesRef = useRef(new Map());
  const latestRef = useRef({ sendBatch, pendingItemChangesRef });
  const scheduleRef = useRef(() => {});
  latestRef.current = { sendBatch, pendingItemChangesRef };
  const enqueue = useCallback((id, item, previous) => {
    const key = String(id);
    const queued = changesRef.current.get(key);
    const basePrevious = queued ? queued.previous : previous;
    if (!item && !basePrevious && queued) {
      changesRef.current.delete(key);
      return;
    }
    changesRef.current.set(key, { id: key, item, previous: basePrevious });
    scheduleRef.current();
  }, []);
  // A change already applied through patchItems must not be re-sent as a copy:
  // that repeats a full point comparison, history record and redraw per stroke.
  const discard = useCallback((id) => { changesRef.current.delete(String(id)); }, []);
  const flush = useCallback(({ force = false } = {}) => {
    if (!changesRef.current.size) return;
    const { sendBatch, pendingItemChangesRef } = latestRef.current;
    const inFlight = new Set(pendingItemChangesRef.current.map(change => change.id));
    const frame = [];
    for (const [id, change] of changesRef.current) {
      if (!force && inFlight.has(id)) continue;
      const item = change.item ? { ...change.item, points: [...change.item.points] } : null;
      frame.push({ id, previous: change.previous, payload: item
        ? { type: 'item_update', item_id: id, item }
        : { type: 'item_delete', item_id: id } });
    }
    // Keep the latest frame queued while membership or connection recovery
    // blocks editing. Never drop a stroke/deletion because a send was refused.
    if (frame.length && sendBatch(frame) !== false) {
      for (const { id } of frame) changesRef.current.delete(id);
    }
    if (changesRef.current.size) scheduleRef.current();
  }, []);
  flushRef.current = flush;
  useEffect(() => {
    let frameId = 0;
    let lastFrame = 0;
    const interval = 1000 / CANVAS_SAVE_FPS;
    // Run the animation loop only while stroke changes are actually queued so an
    // idle canvas never wakes the main thread at 60-120Hz.
    const tick = now => {
      frameId = 0;
      if (!changesRef.current.size) return;
      if (!lastFrame) lastFrame = now;
      const elapsed = now - lastFrame;
      if (elapsed >= interval) {
        lastFrame = now - elapsed % interval;
        flush();
      }
      if (changesRef.current.size && !frameId) {
        frameId = requestAnimationFrame(tick);
      }
    };
    const schedule = () => {
      if (!frameId && changesRef.current.size) {
        lastFrame = 0;
        frameId = requestAnimationFrame(tick);
      }
    };
    scheduleRef.current = schedule;
    const forceFlush = () => { if (changesRef.current.size) flush({ force: true }); };
    const onVisibilityChange = () => { if (document.hidden) forceFlush(); };
    if (changesRef.current.size) schedule();
    window.addEventListener('pagehide', forceFlush);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      scheduleRef.current = () => {};
      if (frameId) cancelAnimationFrame(frameId);
      forceFlush();
      window.removeEventListener('pagehide', forceFlush);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      if (flushRef.current === flush) flushRef.current = null;
    };
  }, [flush, flushRef]);
  return { enqueue, discard, flush };
}
