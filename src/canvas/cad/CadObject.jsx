import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import Icon from '../../components/Icon.jsx';
import { ui } from '../../i18n/locale.js';
import { useUiLocale } from '../../i18n/useUiLocale.js';
import GraphPanel from '../graph/GraphPanel.jsx';
import { pointInGraph, wheelZoomFactor } from '../graph/graphNavigation.js';
import {
  CAD_COLORS,
  CAD_PRESETS,
  CAD_SHAPE_CATALOG,
  CAD_SNAP_STEPS,
  DEFAULT_CAD_VIEW,
  MAX_CAD_SHAPES,
  createCadShape,
  normalizeCadShape,
  normalizeCadView,
  snapValue,
} from './cadModel.js';
import {
  alignShapes,
  combineBounds,
  computeShapeWorldBounds,
  dropShapesToWorkplane,
  duplicateShapes,
  evaluateCadScene,
  exportSceneToOBJ,
  exportSceneToSTL,
  groupShapes,
  mirrorShapes,
  ungroupShapes,
} from './cadCsgEngine.js';
import {
  CAD_VIEW_PRESETS,
  buildCadCamera,
  computeSelectionGizmos,
  fitCadViewToBounds,
  hitTestCadGizmo,
  intersectRayVerticalPlane,
  intersectRayZPlane,
  orbitCadView,
  panCadView,
  pickCadShape,
  screenToRay,
  zoomCadView,
} from './cadNavigation.js';
import { renderCadToCanvas } from './cadWebGpuRenderer.js';
import './cad-object.css';

const SHAPE_GLYPHS = {
  box: '■',
  cylinder: '●',
  sphere: '◉',
  cone: '▲',
  roof: '⌂',
  wedge: '◣',
  pyramid: '△',
  torus: '◎',
  'half-sphere': '◗',
  polygon: '⬡',
  tube: '◯',
  star: '★',
};

function triggerDownload(filename, content, mime) {
  if (typeof document === 'undefined' || typeof Blob === 'undefined') return;
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Tinkercad-style 3D CAD & CSG Boolean Modeling Canvas Object (WebGPU).
 *
 * - Idle: renders as a pure transparent WebGPU 3D viewport (no heavy card chrome) so Canvas's
 *   Rust wgpu GPU-object pipeline captures it and keeps .canvas-depth-layer at 0 DOM.
 * - Selected (alone): opens interactive 3D picking, Tinkercad resize/lift/rotate gizmos,
 *   ViewCube, and floating Shape Library + CSG/Align/Mirror/STL toolbar (CadPanel).
 */
export default function CadObject({ id, item, selected = false, readOnly = false, onChange }) {
  useUiLocale();
  const fieldId = useId();
  const rootRef = useRef(null);
  const canvasRef = useRef(null);
  const dragRef = useRef(null);
  const unsavedRef = useRef({});
  const saveTimerRef = useRef(0);

  const persistedView = useMemo(() => normalizeCadView(item.cadView), [item.cadView]);
  const persistedShapes = useMemo(
    () => (Array.isArray(item.cadShapes) ? item.cadShapes.map((s, i) => normalizeCadShape(s, i)) : []),
    [item.cadShapes],
  );

  const [liveView, setLiveView] = useState(null);
  const [liveShapes, setLiveShapes] = useState(null);
  const [selectedShapeIds, setSelectedShapeIds] = useState([]);
  const [activeHandleId, setActiveHandleId] = useState(null);
  const [orbitMode, setOrbitMode] = useState(false);
  const [dockOpen, setDockOpen] = useState(true);
  const [dockTab, setDockTab] = useState('shapes'); // 'shapes' | 'inspector' | 'list'
  const [subPanel, setSubPanel] = useState(null); // null | 'align' | 'mirror'
  const [rendererBackend, setRendererBackend] = useState('webgpu');
  const [boxSize, setBoxSize] = useState({ width: 520, height: 380 });

  const view = liveView || persistedView;
  const shapes = liveShapes || persistedShapes;
  const viewRef = useRef(view);
  viewRef.current = view;
  const shapesRef = useRef(shapes);
  shapesRef.current = shapes;

  const commit = useCallback(patch => {
    clearTimeout(saveTimerRef.current);
    const change = { ...unsavedRef.current, ...patch };
    unsavedRef.current = {};
    if (readOnly || !onChange || !Object.keys(change).length) return;
    onChange(id, change);
  }, [id, onChange, readOnly]);
  const commitRef = useRef(commit);
  commitRef.current = commit;
  useEffect(() => () => commitRef.current(), []);

  useEffect(() => {
    if (selected) {
      setDockOpen(true);
    } else {
      commitRef.current();
      dragRef.current = null;
      setLiveView(null);
      setLiveShapes(null);
      setSelectedShapeIds([]);
      setActiveHandleId(null);
      setSubPanel(null);
    }
  }, [selected]);

  useEffect(() => {
    delete unsavedRef.current.cadShapes;
    setLiveShapes(null);
  }, [persistedShapes]);

  useEffect(() => {
    if (!dragRef.current && !unsavedRef.current.cadView) setLiveView(null);
  }, [persistedView]);

  // Prune selection when shapes change
  const validSelectedIds = useMemo(() => {
    const idSet = new Set(shapes.map(s => s.id));
    return selectedShapeIds.filter(sid => idSet.has(sid));
  }, [shapes, selectedShapeIds]);

  const primaryShape = useMemo(
    () => (validSelectedIds.length === 1 ? shapes.find(s => s.id === validSelectedIds[0]) || null : null),
    [shapes, validSelectedIds],
  );

  // Measure viewport box for crisp DPR WebGPU rendering
  useEffect(() => {
    const el = rootRef.current;
    if (!el) return undefined;
    const update = () => {
      const w = Math.max(140, Math.round(el.clientWidth || 520));
      const h = Math.max(110, Math.round(el.clientHeight || 380));
      setBoxSize(prev => (prev.width === w && prev.height === h ? prev : { width: w, height: h }));
    };
    update();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const isDark = typeof document !== 'undefined' && Boolean(document.querySelector('.canvas-app-page[data-theme="dark"]'));

  // Evaluate CSG + meshes (cached by shape geometry key)
  const evaluated = useMemo(() => evaluateCadScene(shapes), [shapes]);

  const camera = useMemo(
    () => buildCadCamera(view, boxSize.width / Math.max(1, boxSize.height)),
    [view, boxSize.width, boxSize.height],
  );

  const selectionGizmos = useMemo(() => {
    if (!selected || readOnly || !primaryShape || primaryShape.locked) return null;
    const evalItem = evaluated.items.find(it => it.id === primaryShape.id);
    return evalItem ? computeSelectionGizmos(primaryShape, evalItem.bounds, camera) : null;
  }, [selected, readOnly, primaryShape, evaluated, camera]);

  // Execute WebGPU render pass whenever scene, view, selection, or size changes
  useEffect(() => {
    let cancelled = false;
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const pw = Math.max(2, Math.round(boxSize.width * dpr));
    const ph = Math.max(2, Math.round(boxSize.height * dpr));
    if (canvas.width !== pw || canvas.height !== ph) {
      canvas.width = pw;
      canvas.height = ph;
    }
    rootRef.current?.setAttribute('aria-busy', 'true');
    renderCadToCanvas(evaluated, canvas, view, {
      dpr,
      isDark,
      selectedIds: selected ? validSelectedIds : [],
      gizmos: selectionGizmos,
      activeHandleId,
      isCancelled: () => cancelled,
    }).then(backend => {
      if (cancelled) return;
      if (backend !== 'none') setRendererBackend(backend);
    }).finally(() => {
      if (!cancelled) rootRef.current?.removeAttribute('aria-busy');
    });
    return () => { cancelled = true; };
  }, [evaluated, view, boxSize.width, boxSize.height, isDark, selected, validSelectedIds, selectionGizmos, activeHandleId]);

  const updateShapes = useCallback((updater, persist = true) => {
    const rawNext = typeof updater === 'function' ? updater(shapesRef.current) : updater;
    const next = rawNext.slice(0, MAX_CAD_SHAPES).map((s, i) => normalizeCadShape(s, i));
    shapesRef.current = next;
    setLiveShapes(next);
    unsavedRef.current.cadShapes = next;
    if (persist) commit();
  }, [commit]);

  const updateView = useCallback((patch, persist = true) => {
    const next = normalizeCadView({ ...viewRef.current, ...patch });
    viewRef.current = next;
    setLiveView(next);
    unsavedRef.current.cadView = next;
    if (persist) commit();
  }, [commit]);

  // ---------- Tinkercad Actions ----------

  const addShape = type => {
    if (readOnly || shapes.length >= MAX_CAD_SHAPES) return;
    const offsetStep = (shapes.length % 5) * 6 - 12;
    const shape = createCadShape(type, {
      pos: [snapValue(offsetStep, view.snapGrid), snapValue(-offsetStep * 0.5, view.snapGrid), view.workplaneZ || 0],
    });
    updateShapes([...shapes, shape]);
    setSelectedShapeIds([shape.id]);
    setDockTab('inspector');
  };

  const patchSelectedShapes = (patchFn, persist = true) => {
    if (readOnly || !validSelectedIds.length) return;
    const sel = new Set(validSelectedIds);
    updateShapes(list => list.map(s => (sel.has(s.id) && !s.locked ? normalizeCadShape({ ...s, ...(typeof patchFn === 'function' ? patchFn(s) : patchFn) }) : s)), persist);
  };

  const handleGroup = () => {
    if (readOnly || validSelectedIds.length < 2) return;
    const res = groupShapes(shapes, validSelectedIds);
    if (!res) return;
    updateShapes(res.shapes);
    setSelectedShapeIds(res.selectedIds);
    setDockTab('inspector');
  };

  const handleUngroup = () => {
    if (readOnly || !validSelectedIds.length) return;
    const res = ungroupShapes(shapes, validSelectedIds);
    if (!res) return;
    updateShapes(res.shapes);
    setSelectedShapeIds(res.selectedIds);
  };

  const handleDuplicate = () => {
    if (readOnly || !validSelectedIds.length || shapes.length >= MAX_CAD_SHAPES) return;
    const res = duplicateShapes(shapes, validSelectedIds, view.snapGrid);
    if (!res) return;
    updateShapes(res.shapes);
    setSelectedShapeIds(res.selectedIds);
  };

  const handleDelete = () => {
    if (readOnly || !validSelectedIds.length) return;
    const sel = new Set(validSelectedIds);
    updateShapes(list => list.filter(s => !sel.has(s.id) || s.locked));
    setSelectedShapeIds([]);
  };

  const handleDropToWorkplane = () => {
    if (readOnly || !validSelectedIds.length) return;
    const next = dropShapesToWorkplane(shapes, validSelectedIds, view.workplaneZ || 0);
    if (next) updateShapes(next);
  };

  const handleAlign = (axis, mode) => {
    if (readOnly || validSelectedIds.length < 2) return;
    const next = alignShapes(shapes, validSelectedIds, axis, mode);
    if (next) updateShapes(next);
  };

  const handleMirror = axis => {
    if (readOnly || !validSelectedIds.length) return;
    const next = mirrorShapes(shapes, validSelectedIds, axis);
    if (next) updateShapes(next);
  };

  const handleFitView = () => {
    const targetItems = validSelectedIds.length
      ? evaluated.items.filter(it => validSelectedIds.includes(it.id))
      : evaluated.items;
    const bounds = combineBounds(targetItems.map(it => it.bounds));
    updateView(fitCadViewToBounds(viewRef.current, bounds));
  };

  const applyPreset = presetId => {
    if (readOnly) return;
    const preset = CAD_PRESETS.find(p => p.id === presetId);
    if (!preset) return;
    const nextShapes = preset.shapes().map((s, i) => normalizeCadShape(s, i));
    const nextView = normalizeCadView({ ...view, ...preset.view });
    unsavedRef.current = {};
    setLiveShapes(nextShapes);
    setLiveView(nextView);
    setSelectedShapeIds([]);
    commit({ cadShapes: nextShapes, cadView: nextView });
  };

  const handleExportSTL = () => triggerDownload(`agora-cad-${id || 'model'}.stl`, exportSceneToSTL(evaluated, `agora_${id || 'cad'}`), 'model/stl');
  const handleExportOBJ = () => triggerDownload(`agora-cad-${id || 'model'}.obj`, exportSceneToOBJ(evaluated, `agora_${id || 'cad'}`), 'text/plain');

  // ---------- 3D Viewport Pointer & Wheel Interactions ----------

  const handlePointerDown = event => {
    if (!selected || dragRef.current) return;
    if (event.currentTarget.closest('.canvas-stage')?.classList.contains('space-panning')) return;
    event.stopPropagation();
    event.preventDefault();
    event.currentTarget.setPointerCapture?.(event.pointerId);

    const at = pointInGraph(event, event.currentTarget, item.rotation);
    const cam = buildCadCamera(viewRef.current, at.width / Math.max(1, at.height));

    // Right button or Alt+Left or Orbit mode -> Orbit; Middle or Shift+Right -> Pan
    if (event.button === 1 || (event.button === 2 && event.shiftKey)) {
      dragRef.current = { kind: 'pan', pointerId: event.pointerId, at, view: viewRef.current, moved: false };
      return;
    }
    if (event.button === 2 || (event.button === 0 && (event.altKey || orbitMode))) {
      dragRef.current = { kind: 'orbit', pointerId: event.pointerId, at, view: viewRef.current, moved: false };
      return;
    }
    if (event.button !== 0) return;

    // 1. Hit-test Tinkercad 3D Gizmos first
    if (!readOnly && selectionGizmos && primaryShape) {
      const handle = hitTestCadGizmo(selectionGizmos, cam.mvp, at.x, at.y, at.width, at.height);
      if (handle) {
        const ray = screenToRay(at.x / at.width, at.y / at.height, cam);
        const planeHit = handle.kind === 'lift' || handle.kind === 'height'
          ? intersectRayVerticalPlane(ray, handle.pos, cam)
          : intersectRayZPlane(ray, selectionGizmos.baseZ);
        setActiveHandleId(handle.id);
        dragRef.current = {
          kind: 'gizmo',
          handle,
          pointerId: event.pointerId,
          shape: primaryShape,
          bounds: selectionGizmos.bounds,
          startHit: planeHit,
          startAngle: planeHit ? Math.atan2(planeHit[1] - primaryShape.pos[1], planeHit[0] - primaryShape.pos[0]) : 0,
          camera: cam,
          moved: false,
        };
        return;
      }
    }

    // 2. Raycast 3D Shapes
    const ray = screenToRay(at.x / at.width, at.y / at.height, cam);
    const hit = pickCadShape(evaluated, ray);
    if (hit) {
      let nextSelection;
      if (event.shiftKey) {
        nextSelection = validSelectedIds.includes(hit.id)
          ? validSelectedIds.filter(sid => sid !== hit.id)
          : [...validSelectedIds, hit.id];
      } else {
        nextSelection = validSelectedIds.includes(hit.id) ? validSelectedIds : [hit.id];
      }
      setSelectedShapeIds(nextSelection);
      if (nextSelection.length === 1) setDockTab('inspector');

      const hitShape = shapesRef.current.find(s => s.id === hit.id);
      if (!readOnly && !event.shiftKey && hitShape && !hitShape.locked) {
        const startPlane = intersectRayZPlane(ray, hit.point[2]);
        if (startPlane) {
          dragRef.current = {
            kind: 'move',
            pointerId: event.pointerId,
            ids: nextSelection,
            startShapes: shapesRef.current,
            startPlane,
            planeZ: hit.point[2],
            camera: cam,
            moved: false,
          };
          return;
        }
      }
      return;
    }

    // 3. Empty workplane: click clears selection; drag orbits camera smoothly
    dragRef.current = { kind: 'orbit-or-clear', pointerId: event.pointerId, at, view: viewRef.current, moved: false };
  };

  const handlePointerMove = event => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    event.stopPropagation();
    const at = pointInGraph(event, event.currentTarget, item.rotation);
    const snap = viewRef.current.snapGrid || 1;

    if (drag.kind === 'orbit' || drag.kind === 'orbit-or-clear') {
      const dx = at.x - drag.at.x, dy = at.y - drag.at.y;
      if (!drag.moved && Math.hypot(dx, dy) < 3) return;
      drag.moved = true;
      updateView(orbitCadView(drag.view, dx, dy), false);
      return;
    }
    if (drag.kind === 'pan') {
      const dx = at.x - drag.at.x, dy = at.y - drag.at.y;
      if (!drag.moved && Math.hypot(dx, dy) < 2) return;
      drag.moved = true;
      updateView(panCadView(drag.view, dx, dy, at.width, at.height), false);
      return;
    }
    if (drag.kind === 'move') {
      const ray = screenToRay(at.x / at.width, at.y / at.height, drag.camera);
      const cur = intersectRayZPlane(ray, drag.planeZ);
      if (!cur) return;
      const dx = snapValue(cur[0] - drag.startPlane[0], snap);
      const dy = snapValue(cur[1] - drag.startPlane[1], snap);
      if (!drag.moved && Math.hypot(dx, dy) < 0.05) return;
      drag.moved = true;
      const moveIds = new Set(drag.ids);
      updateShapes(drag.startShapes.map(s => (moveIds.has(s.id) && !s.locked
        ? normalizeCadShape({ ...s, pos: [snapValue(s.pos[0] + dx, snap), snapValue(s.pos[1] + dy, snap), s.pos[2]] })
        : s)), false);
      return;
    }
    if (drag.kind === 'gizmo' && drag.startHit) {
      const { handle, shape, bounds, camera: cam } = drag;
      const ray = screenToRay(at.x / at.width, at.y / at.height, cam);
      drag.moved = true;
      if (handle.kind === 'lift') {
        const cur = intersectRayVerticalPlane(ray, handle.pos, cam);
        if (!cur) return;
        const dz = snapValue(cur[2] - drag.startHit[2], snap);
        updateShapes(list => list.map(s => (s.id === shape.id
          ? normalizeCadShape({ ...s, pos: [shape.pos[0], shape.pos[1], snapValue(shape.pos[2] + dz, snap)] })
          : s)), false);
      } else if (handle.kind === 'height') {
        const cur = intersectRayVerticalPlane(ray, handle.pos, cam);
        if (!cur) return;
        const dz = cur[2] - drag.startHit[2];
        const nextH = Math.max(1, snapValue(shape.size[2] + dz, snap));
        updateShapes(list => list.map(s => (s.id === shape.id
          ? normalizeCadShape({ ...s, size: [shape.size[0], shape.size[1], nextH] })
          : s)), false);
      } else if (handle.kind === 'corner') {
        const cur = intersectRayZPlane(ray, bounds.minZ);
        if (!cur) return;
        const [sxSign, sySign] = handle.corner;
        const anchorX = sxSign > 0 ? bounds.minX : bounds.maxX;
        const anchorY = sySign > 0 ? bounds.minY : bounds.maxY;
        const nextW = Math.max(2, snapValue(Math.abs(cur[0] - anchorX), snap));
        const nextD = Math.max(2, snapValue(Math.abs(cur[1] - anchorY), snap));
        const nextCx = anchorX + sxSign * nextW * 0.5;
        const nextCy = anchorY + sySign * nextD * 0.5;
        updateShapes(list => list.map(s => (s.id === shape.id
          ? normalizeCadShape({ ...s, pos: [Math.round(nextCx * 100) / 100, Math.round(nextCy * 100) / 100, shape.pos[2]], size: [nextW, nextD, shape.size[2]] })
          : s)), false);
      } else if (handle.kind === 'rotate') {
        const cur = intersectRayZPlane(ray, bounds.minZ);
        if (!cur) return;
        const angle = Math.atan2(cur[1] - shape.pos[1], cur[0] - shape.pos[0]);
        const deltaDeg = ((angle - drag.startAngle) * 180) / Math.PI;
        const snappedDeg = event.shiftKey ? Math.round(shape.rot[2] + deltaDeg) : Math.round((shape.rot[2] + deltaDeg) / 15) * 15;
        updateShapes(list => list.map(s => (s.id === shape.id
          ? normalizeCadShape({ ...s, rot: [shape.rot[0], shape.rot[1], snappedDeg] })
          : s)), false);
      }
    }
  };

  const handlePointerUp = event => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    event.stopPropagation();
    dragRef.current = null;
    setActiveHandleId(null);
    if (drag.kind === 'orbit-or-clear' && !drag.moved) {
      setSelectedShapeIds([]);
      return;
    }
    if (drag.moved) commit();
  };

  // Non-passive wheel zoom on selected CAD viewport
  const wheelRef = useRef(null);
  wheelRef.current = event => {
    if (!selected || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    event.stopPropagation();
    if (dragRef.current || !event.deltaY) return;
    updateView(zoomCadView(viewRef.current, wheelZoomFactor(event)), false);
    clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(() => commitRef.current(), 350);
  };
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    const onWheel = event => wheelRef.current(event);
    canvas.addEventListener('wheel', onWheel, { passive: false });
    return () => canvas.removeEventListener('wheel', onWheel);
  }, []);

  const canGroup = !readOnly && validSelectedIds.length >= 2;
  const canUngroup = !readOnly && validSelectedIds.some(sid => shapes.find(s => s.id === sid)?.type === 'group');
  const canAlign = !readOnly && validSelectedIds.length >= 2;
  const hasSelection = validSelectedIds.length > 0;

  // Tinkercad keyboard shortcuts while the CAD object is selected
  const shortcutsRef = useRef(null);
  shortcutsRef.current = {
    selected,
    readOnly,
    hasSelection,
    canGroup,
    canUngroup,
    handleGroup,
    handleUngroup,
    handleDuplicate,
    handleDropToWorkplane,
    handleDelete,
    handleFitView,
    toggleOrtho: () => updateView({ ortho: !viewRef.current.ortho }),
  };
  useEffect(() => {
    if (!selected) return undefined;
    const onKeyDown = event => {
      const s = shortcutsRef.current;
      if (!s?.selected || event.isComposing) return;
      if (event.target?.closest?.('input, textarea, select, [contenteditable="true"]')) return;
      const key = event.key.toLowerCase();
      const mod = event.ctrlKey || event.metaKey;
      if (mod && key === 'g' && !event.shiftKey && s.canGroup) {
        event.preventDefault(); event.stopPropagation(); s.handleGroup(); return;
      }
      if (mod && key === 'g' && event.shiftKey && s.canUngroup) {
        event.preventDefault(); event.stopPropagation(); s.handleUngroup(); return;
      }
      if (mod && key === 'd' && s.hasSelection && !s.readOnly) {
        event.preventDefault(); event.stopPropagation(); s.handleDuplicate(); return;
      }
      if (!mod && !event.altKey && key === 'd' && s.hasSelection && !s.readOnly) {
        event.preventDefault(); event.stopPropagation(); s.handleDropToWorkplane(); return;
      }
      if (!mod && !event.altKey && key === 'f') {
        event.preventDefault(); event.stopPropagation(); s.handleFitView(); return;
      }
      if (!mod && !event.altKey && key === 'p') {
        event.preventDefault(); event.stopPropagation(); s.toggleOrtho(); return;
      }
      if (!mod && (event.key === 'Delete' || event.key === 'Backspace') && s.hasSelection && !s.readOnly) {
        event.preventDefault(); event.stopPropagation(); s.handleDelete();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [selected]);

  return (
    <div
      ref={rootRef}
      className={`cad-object-surface${selected ? ' is-selected' : ''}${orbitMode ? ' is-orbit' : ''}`}
      data-cad-renderer={rendererBackend}
    >
      <canvas
        ref={canvasRef}
        className="cad-webgpu-canvas"
        aria-label={ui('3D CAD 모델링 작업평면')}
        onContextMenu={e => { if (selected) e.preventDefault(); }}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onLostPointerCapture={handlePointerUp}
      />

      {/* Tinkercad ViewCube & Camera Controls (only while selected) */}
      {selected && (
        <div className="cad-viewcube-overlay" data-object-action="cad" onPointerDown={e => e.stopPropagation()}>
          <div className="cad-viewcube-grid" role="group" aria-label={ui('3D 시점 전환')}>
            <button type="button" onClick={() => updateView(CAD_VIEW_PRESETS.top)} title={ui('위에서 보기')}>{ui('위')}</button>
            <button type="button" onClick={() => updateView(CAD_VIEW_PRESETS.front)} title={ui('앞에서 보기')}>{ui('앞')}</button>
            <button type="button" onClick={() => updateView(CAD_VIEW_PRESETS.right)} title={ui('오른쪽에서 보기')}>{ui('우')}</button>
            <button type="button" onClick={() => updateView(CAD_VIEW_PRESETS.left)} title={ui('왼쪽에서 보기')}>{ui('좌')}</button>
            <button type="button" onClick={() => updateView(CAD_VIEW_PRESETS.back)} title={ui('뒤에서 보기')}>{ui('뒤')}</button>
            <button type="button" onClick={() => updateView({ ...CAD_VIEW_PRESETS.home, target: [...DEFAULT_CAD_VIEW.target], distance: DEFAULT_CAD_VIEW.distance })} title={ui('기본 시점')}>{ui('홈')}</button>
          </div>
          <div className="cad-viewcube-tools">
            <button type="button" onClick={handleFitView} title={ui('화면에 맞추기')}>{ui('맞춤')}</button>
            <button
              type="button"
              className={view.ortho ? 'is-active' : ''}
              onClick={() => updateView({ ortho: !view.ortho })}
              title={ui('투시·직교 투영 전환')}
            >{ui(view.ortho ? '직교' : '투시')}</button>
            <span className={`cad-backend-badge${rendererBackend === 'webgpu' ? ' is-webgpu' : ''}`}>
              {rendererBackend === 'webgpu' ? 'WebGPU' : '2D'}
            </span>
          </div>
        </div>
      )}

      {/* Floating Tinkercad Studio Panel beside the CAD object (only while selected) */}
      {selected && (
        <GraphPanel anchorRef={rootRef}>
          <div className="cad-floating-bar">
            <div className="cad-mode-pill" role="group" aria-label={ui('조작 모드')}>
              <button type="button" className={!orbitMode ? 'is-active' : ''} onClick={() => setOrbitMode(false)}>{ui('선택')}</button>
              <button type="button" className={orbitMode ? 'is-active' : ''} onClick={() => setOrbitMode(true)}>{ui('회전')}</button>
            </div>
            <button type="button" className="cad-mini-btn" disabled={!canGroup} title={ui('솔리드·구멍 CSG 그룹화')} onClick={handleGroup}>{ui('그룹')}</button>
            <button type="button" className="cad-mini-btn" disabled={!canUngroup} title={ui('CSG 그룹 해제')} onClick={handleUngroup}>{ui('해제')}</button>
            <button type="button" className={`cad-mini-btn${subPanel === 'align' ? ' is-active' : ''}`} disabled={!canAlign} title={ui('선택 도형 정렬')} onClick={() => setSubPanel(p => (p === 'align' ? null : 'align'))}>{ui('정렬')}</button>
            <button type="button" className={`cad-mini-btn${subPanel === 'mirror' ? ' is-active' : ''}`} disabled={readOnly || !hasSelection} title={ui('대칭 뒤집기')} onClick={() => setSubPanel(p => (p === 'mirror' ? null : 'mirror'))}>{ui('대칭')}</button>
            <button type="button" className="cad-mini-btn" disabled={readOnly || !hasSelection} title={ui('작업평면 바닥에 붙이기')} onClick={handleDropToWorkplane}>{ui('바닥')}</button>
            <button type="button" className="cad-mini-btn" disabled={readOnly || !hasSelection} title={ui('도형 복제')} onClick={handleDuplicate}>{ui('복제')}</button>
            <button type="button" className="cad-mini-btn" disabled={readOnly || !hasSelection} title={ui('선택 도형 삭제')} onClick={handleDelete}>
              <Icon name="trash" size={11} />
            </button>
            <button
              type="button"
              className={`cad-mini-btn${dockOpen ? ' is-active' : ''}`}
              aria-expanded={dockOpen}
              onClick={() => setDockOpen(v => !v)}
            >
              <Icon name="cube3d" size={12} />
            </button>
          </div>

          {subPanel === 'align' && canAlign && (
            <div className="cad-sub-bar">
              {[['x', 'X'], ['y', 'Y'], ['z', 'Z']].map(([axis, label]) => (
                <div key={axis} className="cad-sub-group">
                  <span>{label}</span>
                  <button type="button" onClick={() => handleAlign(axis, 'min')}>{ui('최소')}</button>
                  <button type="button" onClick={() => handleAlign(axis, 'center')}>{ui('중앙')}</button>
                  <button type="button" onClick={() => handleAlign(axis, 'max')}>{ui('최대')}</button>
                </div>
              ))}
            </div>
          )}

          {subPanel === 'mirror' && hasSelection && !readOnly && (
            <div className="cad-sub-bar">
              <div className="cad-sub-group">
                <span>{ui('반전 축')}</span>
                <button type="button" onClick={() => handleMirror('x')}>X</button>
                <button type="button" onClick={() => handleMirror('y')}>Y</button>
                <button type="button" onClick={() => handleMirror('z')}>Z</button>
              </div>
            </div>
          )}

          <p className="cad-panel-hint">
            {ui('클릭: 도형 선택 · 드래그: 이동/기즈모 · 우클릭 드래그: 3D 회전 · 휠: 줌')}
          </p>

          {dockOpen && (
            <section className="cad-editor-dock" aria-label={ui('3D 모델링 편집기')}>
              <header className="cad-dock-header">
                <div className="cad-dock-tabs" role="tablist">
                  <button type="button" role="tab" aria-selected={dockTab === 'shapes'} className={dockTab === 'shapes' ? 'is-active' : ''} onClick={() => setDockTab('shapes')}>{ui('기본 도형')}</button>
                  <button type="button" role="tab" aria-selected={dockTab === 'inspector'} className={dockTab === 'inspector' ? 'is-active' : ''} onClick={() => setDockTab('inspector')}>{ui('속성')}</button>
                  <button type="button" role="tab" aria-selected={dockTab === 'list'} className={dockTab === 'list' ? 'is-active' : ''} onClick={() => setDockTab('list')}>
                    {ui('목록')} ({shapes.length})
                  </button>
                </div>
              </header>

              {dockTab === 'shapes' && (
                <div className="cad-dock-body">
                  <div className="cad-preset-row">
                    <select
                      id={`${fieldId}-preset`}
                      aria-label={ui('예제 3D 모델')}
                      disabled={readOnly}
                      defaultValue=""
                      onChange={e => {
                        if (e.target.value) {
                          applyPreset(e.target.value);
                          e.target.value = '';
                        }
                      }}
                    >
                      <option value="">{ui('예제 모델 불러오기…')}</option>
                      {CAD_PRESETS.map(p => (
                        <option key={p.id} value={p.id}>{ui(p.label)}</option>
                      ))}
                    </select>
                  </div>
                  <div className="cad-shape-grid">
                    {CAD_SHAPE_CATALOG.map(entry => (
                      <button
                        key={entry.type}
                        type="button"
                        className="cad-shape-tile"
                        disabled={readOnly || shapes.length >= MAX_CAD_SHAPES}
                        onClick={() => addShape(entry.type)}
                      >
                        <span className="cad-shape-glyph" style={{ color: entry.defaultColor }}>{SHAPE_GLYPHS[entry.type] || '■'}</span>
                        <span className="cad-shape-label">{ui(entry.label)}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {dockTab === 'inspector' && (
                <div className="cad-dock-body">
                  {!hasSelection ? (
                    <p className="cad-empty-note">{ui('작업평면에서 3D 도형을 클릭해 크기·회전·솔리드/구멍을 편집하세요.')}</p>
                  ) : (
                    <div className="cad-prop-stack">
                      <div className="cad-solid-hole-row">
                        <button
                          type="button"
                          className={`cad-mode-card${(primaryShape?.mode ?? 'solid') === 'solid' ? ' is-active' : ''}`}
                          disabled={readOnly}
                          onClick={() => patchSelectedShapes({ mode: 'solid' })}
                        >
                          <span className="cad-swatch-dot" style={{ background: primaryShape?.color || '#3498db' }} />
                          <span>{ui('솔리드')}</span>
                        </button>
                        <button
                          type="button"
                          className={`cad-mode-card is-hole${primaryShape?.mode === 'hole' ? ' is-active' : ''}`}
                          disabled={readOnly}
                          onClick={() => patchSelectedShapes({ mode: 'hole' })}
                        >
                          <span className="cad-hole-stripe-dot" />
                          <span>{ui('구멍')}</span>
                        </button>
                      </div>

                      <div className="cad-color-palette">
                        {CAD_COLORS.map(c => (
                          <button
                            key={c}
                            type="button"
                            className={`cad-color-chip${primaryShape?.color?.toLowerCase() === c.toLowerCase() ? ' is-active' : ''}`}
                            style={{ background: c }}
                            aria-label={c}
                            disabled={readOnly}
                            onClick={() => patchSelectedShapes({ color: c, mode: 'solid' })}
                          />
                        ))}
                      </div>

                      {primaryShape?.type === 'group' && (
                        <label className="cad-check-row">
                          <input name="cad-multicolor"
                            type="checkbox"
                            checked={Boolean(primaryShape.multicolor)}
                            disabled={readOnly}
                            onChange={e => patchSelectedShapes({ multicolor: e.target.checked })}
                          />
                          <span>{ui('다중 색상 유지')}</span>
                        </label>
                      )}

                      {primaryShape && (
                        <>
                          <div className="cad-vec-section">
                            <span className="cad-vec-title">{ui('크기 (mm)')}</span>
                            <div className="cad-vec-inputs">
                              {[['W', 0], ['D', 1], ['H', 2]].map(([lbl, idx]) => (
                                <label key={lbl}>
                                  <span>{lbl}</span>
                                  <input name={`cad-size-${lbl}`}
                                    type="number"
                                    min={1}
                                    max={200}
                                    step={view.snapGrid}
                                    disabled={readOnly || primaryShape.locked}
                                    value={primaryShape.size[idx]}
                                    onChange={e => {
                                      const v = Math.max(1, Math.min(200, Number(e.target.value) || 1));
                                      patchSelectedShapes(s => {
                                        const size = [...s.size];
                                        size[idx] = v;
                                        return { size };
                                      });
                                    }}
                                  />
                                </label>
                              ))}
                            </div>
                          </div>

                          <div className="cad-vec-section">
                            <span className="cad-vec-title">{ui('위치 (mm)')}</span>
                            <div className="cad-vec-inputs">
                              {[['X', 0], ['Y', 1], ['Z', 2]].map(([lbl, idx]) => (
                                <label key={lbl}>
                                  <span>{lbl}</span>
                                  <input name={`cad-pos-${lbl}`}
                                    type="number"
                                    min={-250}
                                    max={250}
                                    step={view.snapGrid}
                                    disabled={readOnly || primaryShape.locked}
                                    value={primaryShape.pos[idx]}
                                    onChange={e => {
                                      const v = Math.max(-250, Math.min(250, Number(e.target.value) || 0));
                                      patchSelectedShapes(s => {
                                        const pos = [...s.pos];
                                        pos[idx] = v;
                                        return { pos };
                                      });
                                    }}
                                  />
                                </label>
                              ))}
                            </div>
                          </div>

                          <div className="cad-vec-section">
                            <span className="cad-vec-title">{ui('회전 (°)')}</span>
                            <div className="cad-vec-inputs">
                              {[['RX', 0], ['RY', 1], ['RZ', 2]].map(([lbl, idx]) => (
                                <label key={lbl}>
                                  <span>{lbl}</span>
                                  <input name={`cad-rot-${lbl}`}
                                    type="number"
                                    min={-360}
                                    max={360}
                                    step={15}
                                    disabled={readOnly || primaryShape.locked}
                                    value={primaryShape.rot[idx]}
                                    onChange={e => {
                                      const v = Math.max(-360, Math.min(360, Number(e.target.value) || 0));
                                      patchSelectedShapes(s => {
                                        const rot = [...s.rot];
                                        rot[idx] = v;
                                        return { rot };
                                      });
                                    }}
                                  />
                                </label>
                              ))}
                            </div>
                          </div>

                          {primaryShape.type !== 'group' && primaryShape.params && Object.keys(primaryShape.params).length > 0 && (
                            <div className="cad-vec-section">
                              <span className="cad-vec-title">{ui('도형 세부 설정')}</span>
                              {'bevel' in primaryShape.params && (
                                <label className="cad-slider-row">
                                  <span>{ui('모따기')} ({primaryShape.params.bevel})</span>
                                  <input name="cad-bevel" type="range" min={0} max={5} step={0.2} disabled={readOnly} value={primaryShape.params.bevel}
                                    onChange={e => patchSelectedShapes(s => ({ params: { ...s.params, bevel: Number(e.target.value) } }))} />
                                </label>
                              )}
                              {'sides' in primaryShape.params && (
                                <label className="cad-slider-row">
                                  <span>{ui('면수')} ({primaryShape.params.sides})</span>
                                  <input name="cad-sides" type="range" min={primaryShape.type === 'pyramid' || primaryShape.type === 'polygon' ? 3 : 8}
                                    max={primaryShape.type === 'pyramid' ? 8 : primaryShape.type === 'polygon' ? 12 : 48} step={1}
                                    disabled={readOnly} value={primaryShape.params.sides}
                                    onChange={e => patchSelectedShapes(s => ({ params: { ...s.params, sides: Number(e.target.value) } }))} />
                                </label>
                              )}
                              {'topRadius' in primaryShape.params && (
                                <label className="cad-slider-row">
                                  <span>{ui('윗면 비율')} ({primaryShape.params.topRadius})</span>
                                  <input name="cad-top-radius" type="range" min={0} max={1} step={0.05} disabled={readOnly} value={primaryShape.params.topRadius}
                                    onChange={e => patchSelectedShapes(s => ({ params: { ...s.params, topRadius: Number(e.target.value) } }))} />
                                </label>
                              )}
                              {'tube' in primaryShape.params && (
                                <label className="cad-slider-row">
                                  <span>{ui('튜브 두께')} ({primaryShape.params.tube})</span>
                                  <input name="cad-tube" type="range" min={0.1} max={0.46} step={0.02} disabled={readOnly} value={primaryShape.params.tube}
                                    onChange={e => patchSelectedShapes(s => ({ params: { ...s.params, tube: Number(e.target.value) } }))} />
                                </label>
                              )}
                              {'wall' in primaryShape.params && (
                                <label className="cad-slider-row">
                                  <span>{ui('벽 두께')} ({primaryShape.params.wall})</span>
                                  <input name="cad-wall" type="range" min={0.1} max={0.44} step={0.02} disabled={readOnly} value={primaryShape.params.wall}
                                    onChange={e => patchSelectedShapes(s => ({ params: { ...s.params, wall: Number(e.target.value) } }))} />
                                </label>
                              )}
                              {'points' in primaryShape.params && (
                                <label className="cad-slider-row">
                                  <span>{ui('꼭짓점')} ({primaryShape.params.points})</span>
                                  <input name="cad-points" type="range" min={4} max={10} step={1} disabled={readOnly} value={primaryShape.params.points}
                                    onChange={e => patchSelectedShapes(s => ({ params: { ...s.params, points: Number(e.target.value) } }))} />
                                </label>
                              )}
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  )}
                </div>
              )}

              {dockTab === 'list' && (
                <div className="cad-dock-body cad-list-body">
                  {shapes.length === 0 ? (
                    <p className="cad-empty-note">{ui('배치된 3D 도형이 없습니다.')}</p>
                  ) : shapes.map(s => {
                    const isSel = validSelectedIds.includes(s.id);
                    return (
                      <div key={s.id} className={`cad-list-row${isSel ? ' is-active' : ''}`}>
                        <button
                          type="button"
                          className="cad-list-select"
                          onClick={e => {
                            if (e.shiftKey) {
                              setSelectedShapeIds(prev => (prev.includes(s.id) ? prev.filter(x => x !== s.id) : [...prev, s.id]));
                            } else {
                              setSelectedShapeIds([s.id]);
                            }
                          }}
                        >
                          <span className={s.mode === 'hole' ? 'cad-hole-stripe-dot' : 'cad-swatch-dot'} style={s.mode === 'hole' ? undefined : { background: s.color }} />
                          <span className="cad-list-name">{s.name}</span>
                          {s.type === 'group' && <span className="cad-group-tag">CSG</span>}
                        </button>
                        {!readOnly && (
                          <div className="cad-list-actions">
                            <button type="button" title={ui('표시 토글')} onClick={() => updateShapes(list => list.map(x => (x.id === s.id ? { ...x, hidden: !x.hidden } : x)))}>
                              <Icon name={s.hidden ? 'eyeOff' : 'eye'} size={12} />
                            </button>
                            <button type="button" title={ui('잠금 토글')} onClick={() => updateShapes(list => list.map(x => (x.id === s.id ? { ...x, locked: !x.locked } : x)))}>
                              <Icon name={s.locked ? 'lock' : 'unlock'} size={12} />
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              <footer className="cad-dock-footer">
                <label className="cad-snap-select">
                  <span>{ui('스냅')}</span>
                  <select name="cad-snap-grid" value={view.snapGrid} onChange={e => updateView({ snapGrid: Number(e.target.value) })}>
                    {CAD_SNAP_STEPS.map(step => <option key={step} value={step}>{step} mm</option>)}
                  </select>
                </label>
                <div className="cad-export-btns">
                  <button type="button" onClick={handleExportSTL} title={ui('3D 프린팅용 STL 내보내기')}>STL</button>
                  <button type="button" onClick={handleExportOBJ} title={ui('Wavefront OBJ 내보내기')}>OBJ</button>
                </div>
              </footer>
            </section>
          )}
        </GraphPanel>
      )}
    </div>
  );
}
