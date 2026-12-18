import { useEffect, useState } from 'react';
import { BUSY } from './useGpuObjects.js';

const MAX_WAIT_MS = 1500;

/** Whether `element` already shows what its GPU picture shows. */
export function drawnDom(element) {
  return !element.matches(BUSY) && !element.querySelector(BUSY)
    && [...element.querySelectorAll('img')].every(image => image.complete);
}

/**
 * GPU-only: the object selected alone shows its own DOM, to be used and edited. Its picture
 * stays until that DOM is drawn (a lazily loaded part, a formula, a graph), and while it is
 * being dragged. Returns `id` from then on, else null.
 */
export function useOpenedObject(id, { sceneRef, dragRef }) {
  const [opened, setOpened] = useState(null);
  useEffect(() => {
    setOpened(null);
    if (id == null) return undefined;
    const since = performance.now();
    let frame = 0, drawn = 0;
    const look = () => {
      const element = sceneRef.current?.querySelector(`.canvas-depth-layer .canvas-object[data-item-id="${CSS.escape(id)}"]`);
      const late = performance.now() - since > MAX_WAIT_MS;
      // Twice in a row: an effect of the first render may start the work that is waited for.
      drawn = element && (late || drawnDom(element)) ? drawn + 1 : 0;
      if (drawn >= 2 && !dragRef.current) setOpened(id);
      else frame = requestAnimationFrame(look);
    };
    frame = requestAnimationFrame(look);
    return () => cancelAnimationFrame(frame);
  }, [id, sceneRef, dragRef]);
  return opened === id ? opened : null;
}
