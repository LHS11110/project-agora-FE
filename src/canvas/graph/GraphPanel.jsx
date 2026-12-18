import { useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { placeGraphPanel } from './graphNavigation.js';

const stop = event => event.stopPropagation();
const MARGIN = 12;

/** The part of the screen the panel may use beside `graph`: the page without its panels. */
function freeArea(page, graph) {
  const rectOf = selector => {
    const rect = page.querySelector(selector)?.getBoundingClientRect();
    return rect?.width > 0 && rect.height > 0 ? rect : null;
  };
  const bounds = page.getBoundingClientRect();
  const area = { left: bounds.left + MARGIN, right: bounds.right - MARGIN, top: bounds.top + MARGIN, bottom: bounds.bottom - MARGIN };
  const top = rectOf('.canvas-topbar'), inspector = rectOf('.canvas-panel-slot-inspector'), tools = rectOf('.canvas-panel-slot-tools'), dock = rectOf('.canvas-quick-dock');
  if (top) area.top = Math.max(area.top, top.bottom + MARGIN);
  if (dock) area.bottom = Math.min(area.bottom, dock.top - MARGIN);
  // A panel that leaves hardly any room (a narrow screen) is covered instead.
  if (inspector && inspector.left - bounds.left > 420) area.right = Math.min(area.right, inspector.left - MARGIN);
  if (tools && area.right - tools.right > 420 && graph.left > tools.right) area.left = Math.max(area.left, tools.right + MARGIN);
  return area;
}

/** Tools of the selected graph, kept beside it on the screen at their own size. */
export default function GraphPanel({ anchorRef, children }) {
  const panelRef = useRef(null), [page, setPage] = useState(null);
  useLayoutEffect(() => { setPage(anchorRef.current?.closest('.canvas-app-page') || document.body); }, [anchorRef]);
  // The graph moves with the camera, its object and its panels: follow it frame by frame.
  useLayoutEffect(() => {
    if (!page) return undefined;
    let frame = 0, placed = '';
    const place = () => {
      frame = requestAnimationFrame(place);
      const panel = panelRef.current, graph = anchorRef.current?.getBoundingClientRect();
      if (!panel || !graph) return;
      const stage = anchorRef.current.closest('.canvas-stage')?.getBoundingClientRect();
      const away = stage && (graph.right < stage.left || graph.left > stage.right || graph.bottom < stage.top || graph.top > stage.bottom);
      const area = freeArea(page, graph), height = Math.max(200, area.bottom - area.top);
      const { left, top } = placeGraphPanel(graph, { width: panel.offsetWidth, height: Math.min(panel.offsetHeight, height) }, area);
      const key = [left, top, Math.round(height), away].join();
      if (key === placed) return;
      placed = key;
      Object.assign(panel.style, { left: `${left}px`, top: `${top}px`, maxHeight: `${height}px`, visibility: away ? 'hidden' : 'visible' });
    };
    place();
    return () => cancelAnimationFrame(frame);
  }, [page, anchorRef]);
  if (!page) return null;
  return createPortal(<aside ref={panelRef} className="graph-panel" data-object-action="graph" style={{ visibility: 'hidden' }}
    onPointerDown={stop} onPointerMove={stop} onPointerUp={stop} onClick={stop} onDoubleClick={stop} onKeyDown={stop} onWheel={stop}>{children}</aside>, page);
}
