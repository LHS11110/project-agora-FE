import { useCallback, useDeferredValue, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import Icon from '../../components/Icon.jsx';
import { ui } from '../../i18n/locale.js';
import { useUiLocale } from '../../i18n/useUiLocale.js';
import { createId } from '../canvasIds.js';
import {
  DEFAULT_GRAPH_VIEW,
  GRAPH_COLORS,
  GRAPH_PRESETS,
  MAX_GRAPH_EXPRESSIONS,
  normalizeGraphExpression,
  normalizeGraphView,
} from './graphModel.js';
import { compileGraphExpressions, formatEvalReadout } from './mathEngine.js';
import { buildGraphGeometry2D, buildGraphGeometry3D, parseHexColor } from './graphGeometry.js';
import { renderGraphToCanvas } from './graphWebGpuRenderer.js';
import { orbitGraphView, panGraphView, pointInGraph, wheelZoomFactor, zoomGraphView } from './graphNavigation.js';
import GraphPanel from './GraphPanel.jsx';
import './graph-object.css';

const KEYPAD_BUTTONS = [
  { label: 'd/dx', insert: 'd/dx()', cursorBack: 1, title: '미분 기호' },
  { label: "f'", insert: "f'(x)", cursorBack: 0, title: '도함수' },
  { label: '∫', insert: 'int(, t, 0, pi)', cursorBack: 11, title: '정적분 기호' },
  { label: 'Σ', insert: 'sum(, k, 1, 10)', cursorBack: 11, title: '합계 기호' },
  { label: '{:}', insert: '{x < 0: , }', cursorBack: 3, title: '조건부 함수' },
  { label: '[..]', insert: '[1...5]', cursorBack: 0, title: '배열·범위' },
  { label: '√', insert: 'sqrt()', cursorBack: 1, title: '제곱근' },
  { label: 'π', insert: 'pi', cursorBack: 0, title: '원주율 π' },
  { label: 'θ', insert: 'theta', cursorBack: 0, title: '각도 θ' },
  { label: '≤', insert: ' <= ', cursorBack: 0, title: '작거나 같음' },
  { label: '≥', insert: ' >= ', cursorBack: 0, title: '크거나 같음' },
];

/**
 * Frameless Desmos-style 2D/3D WebGPU Mathematical Graphing Object.
 *
 * When idle, renders purely as a transparent WebGPU-drawn graph (curves, shaded regions,
 * lit 3D surfaces, axes) with no enclosing box/card frame so it blends natively onto the
 * canvas and snapshots into the Canvas's own Rust wgpu WebGPU scene.
 * When selected (alone), dragging moves the coordinates, the wheel zooms them, Shift+drag
 * turns a 3D graph, and the expression editor opens beside it (GraphPanel). The page then
 * shows this DOM instead of the GPU's picture of it (useOpenedObject.js).
 */
export default function GraphObject({ id, item, selected = false, readOnly = false, onChange }) {
  useUiLocale();
  const fieldId = useId();
  const rootRef = useRef(null);
  const canvasRef = useRef(null);
  const activeInputRef = useRef(null);
  const dragViewRef = useRef(null);
  // What was changed here and not saved yet: a zoom in progress, an expression being typed.
  const unsavedRef = useRef({}), saveTimerRef = useRef(0);

  const mode = item.graphMode === '3d' ? '3d' : '2d';
  const persistedView = useMemo(() => normalizeGraphView(item.graphView), [item.graphView]);
  const persistedExprs = useMemo(
    () => (Array.isArray(item.graphExpressions) ? item.graphExpressions.map((e, i) => normalizeGraphExpression(e, i)) : []),
    [item.graphExpressions],
  );

  // Local smooth view during interactive 3D orbit / 2D pan before committing to canvas item
  const [liveView, setLiveView] = useState(null);
  const [liveExprs, setLiveExprs] = useState(null);
  const [dockOpen, setDockOpen] = useState(true);
  const [turning, setTurning] = useState(false);
  const [activeExprId, setActiveExprId] = useState(() => persistedExprs[0]?.id || '');
  const [playingSliderId, setPlayingSliderId] = useState(null);
  const [hoverTrace, setHoverTrace] = useState(null);
  const [rendererBackend, setRendererBackend] = useState('webgpu');
  const [boxSize, setBoxSize] = useState({ width: 480, height: 360 });

  const view = liveView || persistedView;
  const expressions = liveExprs || persistedExprs;
  const viewRef = useRef(view);
  viewRef.current = view;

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

  // Keep local state clean when deselected or when remote edits arrive
  useEffect(() => {
    if (selected) setDockOpen(true);
    else {
      commitRef.current();
      dragViewRef.current = null;
      setTurning(false);
      setLiveView(null);
      setLiveExprs(null);
      setPlayingSliderId(null);
      setHoverTrace(null);
    }
  }, [selected]);

  useEffect(() => {
    delete unsavedRef.current.graphExpressions;
    setLiveExprs(null);
  }, [persistedExprs]);

  useEffect(() => {
    if (!dragViewRef.current && !unsavedRef.current.graphView) setLiveView(null);
  }, [persistedView]);

  // Measure physical box size for crisp DPR WebGPU rendering
  useEffect(() => {
    const el = rootRef.current;
    if (!el) return undefined;
    const update = () => {
      const w = Math.max(120, Math.round(el.clientWidth || 480));
      const h = Math.max(96, Math.round(el.clientHeight || 360));
      setBoxSize(prev => (prev.width === w && prev.height === h ? prev : { width: w, height: h }));
    };
    update();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const isDark = typeof document !== 'undefined' && Boolean(document.querySelector('.canvas-app-page[data-theme="dark"]'));

  const compiled = useMemo(
    () => compileGraphExpressions(expressions, mode),
    [expressions, mode],
  );

  // Prioritize the controlled input over resampling CPU-only plots.
  const deferred = useDeferredValue(compiled);
  // Never draw what was compiled for the other mode.
  const plot = deferred.mode === mode ? deferred : compiled;
  // Turning a 3D graph only moves the camera: its surfaces stay as they are.
  const shape = mode === '3d' ? JSON.stringify({ ...view, yaw: 0, pitch: 0, distance: 0 }) : view;
  const geometry = useMemo(() => {
    if (mode === '3d') return buildGraphGeometry3D(plot, JSON.parse(shape), isDark);
    return buildGraphGeometry2D(plot, shape, boxSize.width, boxSize.height, isDark, Boolean(globalThis.navigator?.gpu));
  }, [plot, mode, shape, boxSize.width, boxSize.height, isDark]);

  // Execute WebGPU render pass whenever geometry, size, view, theme, or hover trace changes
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
    const hoverPt = hoverTrace ? (() => {
      const xSpan = Math.max(1e-9, view.xMax - view.xMin);
      const ySpan = Math.max(1e-9, view.yMax - view.yMin);
      const [r, g, b] = parseHexColor(hoverTrace.color);
      return {
        nx: ((hoverTrace.x - view.xMin) / xSpan) * 2 - 1,
        ny: ((hoverTrace.y - view.yMin) / ySpan) * 2 - 1,
        r, g, b,
      };
    })() : null;

    // Drawn later than the DOM: a picture of this object (useGpuObjects.js) waits for it.
    rootRef.current?.setAttribute('aria-busy', 'true');
    renderGraphToCanvas(geometry, canvas, view, { dpr, isDark, hoverPoint: hoverPt, isCancelled: () => cancelled }).then(backend => {
      if (cancelled) return;
      if (backend !== 'none') setRendererBackend(backend);
    }).finally(() => { if (!cancelled) rootRef.current?.removeAttribute('aria-busy'); });
    return () => { cancelled = true; };
  }, [geometry, view, boxSize.width, boxSize.height, isDark, hoverTrace]);

  const updateExpressions = useCallback((updater, persist = true) => {
    const next = (typeof updater === 'function' ? updater(expressions) : updater)
      .slice(0, MAX_GRAPH_EXPRESSIONS)
      .map((e, i) => normalizeGraphExpression(e, i));
    setLiveExprs(next);
    unsavedRef.current.graphExpressions = next;
    if (persist) commit();
  }, [expressions, commit]);

  const updateView = useCallback((patch, persist = true) => {
    const next = normalizeGraphView({ ...viewRef.current, ...patch });
    viewRef.current = next;
    setLiveView(next);
    unsavedRef.current.graphView = next;
    if (persist) commit();
  }, [commit]);

  // Slider playback animation (only while selected)
  useEffect(() => {
    if (!selected || !playingSliderId) return undefined;
    let rafId = 0;
    let lastTs = performance.now();
    let direction = 1;
    const tick = now => {
      const dt = Math.min(0.05, (now - lastTs) / 1000);
      lastTs = now;
      setLiveExprs(prev => {
        const list = prev || persistedExprs;
        return list.map(expr => {
          if (expr.id !== playingSliderId) return expr;
          const m = expr.latex.match(/^\s*([a-zA-Z_][a-zA-Z0-9_]*)\s*=\s*(-?[0-9.]+)\s*$/);
          if (!m) return expr;
          const sl = expr.slider || { min: -5, max: 5, step: 0.05 };
          const span = Math.max(0.01, sl.max - sl.min);
          let val = Number(m[2]) + direction * span * 0.25 * dt;
          if (val >= sl.max) { val = sl.max; direction = -1; }
          if (val <= sl.min) { val = sl.min; direction = 1; }
          return { ...expr, latex: `${m[1]} = ${Number(val.toFixed(3))}` };
        });
      });
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [selected, playingSliderId, persistedExprs]);

  // Dragging moves the coordinates; Shift (or the turn button) turns a 3D graph instead.
  const handleSurfacePointerDown = event => {
    if (!selected || event.button !== 0 || dragViewRef.current) return;
    if (event.currentTarget.closest('.canvas-stage')?.classList.contains('space-panning')) return;
    event.stopPropagation();
    event.preventDefault();
    // As elsewhere on the canvas: what was being typed is done, and keys go to the canvas.
    event.currentTarget.closest('.canvas-stage')?.focus({ preventScroll: true });
    event.currentTarget.setPointerCapture?.(event.pointerId);
    setHoverTrace(null);
    dragViewRef.current = {
      pointerId: event.pointerId,
      at: pointInGraph(event, event.currentTarget, item.rotation),
      view: viewRef.current,
      orbit: mode === '3d' && event.shiftKey !== turning,
      moved: false,
    };
  };

  const handleSurfacePointerMove = event => {
    const drag = dragViewRef.current;
    if (drag) {
      if (drag.pointerId !== event.pointerId) return;
      event.stopPropagation();
      const at = pointInGraph(event, event.currentTarget, item.rotation), dx = at.x - drag.at.x, dy = at.y - drag.at.y;
      if (!drag.moved && Math.hypot(dx, dy) < 2) return;
      drag.moved = true;
      updateView(drag.orbit ? orbitGraphView(drag.view, dx, dy) : panGraphView(drag.view, mode, dx, dy, at.width, at.height), false);
      return;
    }

    // Hover point trace along 2D curves while selected
    if (selected && mode === '2d' && geometry.hitCurves?.length) {
      const at = pointInGraph(event, event.currentTarget, item.rotation), u = at.x / at.width, v = at.y / at.height;
      const mx = view.xMin + u * (view.xMax - view.xMin);
      const my = view.yMax - v * (view.yMax - view.yMin);
      const xScale = at.width / Math.max(1e-9, view.xMax - view.xMin);
      const yScale = at.height / Math.max(1e-9, view.yMax - view.yMin);

      let best = null;
      let bestDist = 18; // px threshold
      for (const curve of geometry.hitCurves) {
        const c = curve.sample ? curve.sample(mx, my) : curve.coords;
        for (let i = 0; i < c.length; i += 2) {
          const pxDist = Math.hypot((c[i] - mx) * xScale, (c[i + 1] - my) * yScale);
          if (pxDist < bestDist) {
            bestDist = pxDist;
            best = { x: c[i], y: c[i + 1], color: curve.color, u: (c[i] - view.xMin) / (view.xMax - view.xMin), v: (view.yMax - c[i + 1]) / (view.yMax - view.yMin) };
          }
        }
      }
      setHoverTrace(best);
    }
  };

  const handleSurfacePointerUp = event => {
    if (!dragViewRef.current || dragViewRef.current.pointerId !== event.pointerId) return;
    event.stopPropagation();
    const { moved } = dragViewRef.current;
    dragViewRef.current = null;
    if (moved) commit();
  };

  const zoomGraph = (factor, at = null, persist = true) => updateView(zoomGraphView(viewRef.current, mode, factor, at), persist);

  // The wheel zooms where the pointer is; saved once it rests. React listens to wheels
  // passively, so the page would scroll too.
  const wheelRef = useRef(null);
  wheelRef.current = event => {
    if (!selected || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    event.stopPropagation();
    if (dragViewRef.current || !event.deltaY) return;
    const at = pointInGraph(event, canvasRef.current, item.rotation);
    setHoverTrace(null);
    zoomGraph(wheelZoomFactor(event), { u: at.x / at.width, v: at.y / at.height }, false);
    clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(() => commitRef.current(), 400);
  };
  useEffect(() => {
    const canvas = canvasRef.current, onWheel = event => wheelRef.current(event);
    canvas.addEventListener('wheel', onWheel, { passive: false });
    return () => canvas.removeEventListener('wheel', onWheel);
  }, []);

  // Back to the first coordinates and camera; what is shown (axes, grid...) stays.
  const resetGraphView = () => {
    const { xMin, xMax, yMin, yMax, zMin, zMax, yaw, pitch, distance } = DEFAULT_GRAPH_VIEW;
    updateView({ xMin, xMax, yMin, yMax, zMin, zMax, yaw, pitch, distance,
      ...(mode === '3d' ? { xMin: -5, xMax: 5, yMin: -5, yMax: 5, zMin: -3.5, zMax: 3.5 } : {}) });
  };

  const applyPreset = presetId => {
    const preset = GRAPH_PRESETS.find(p => p.id === presetId);
    if (!preset) return;
    const nextExprs = preset.expressions.map((e, i) => normalizeGraphExpression({ ...e, id: createId() }, i));
    const nextView = normalizeGraphView({ ...view, ...preset.view });
    unsavedRef.current = {};
    setLiveExprs(nextExprs);
    setLiveView(nextView);
    setActiveExprId(nextExprs[0]?.id || '');
    commit({
      graphMode: preset.mode,
      graphExpressions: nextExprs,
      graphView: nextView,
    });
  };

  const pendingFocus = useRef(null);
  useLayoutEffect(() => {
    const target = pendingFocus.current;
    if (!target) return;
    pendingFocus.current = null;
    // The editor is elsewhere in the page (GraphPanel).
    const input = document.getElementById(`${fieldId}-expr-${target.id}`);
    if (!input) return;
    input.focus({ preventScroll: true });
    input.setSelectionRange(target.start, target.end);
    input.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  });

  const addExpression = (initialLatex = '', index = expressions.length) => {
    if (readOnly || expressions.length >= MAX_GRAPH_EXPRESSIONS) return;
    const nextId = createId();
    const color = GRAPH_COLORS[expressions.length % GRAPH_COLORS.length];
    pendingFocus.current = { id: nextId, start: initialLatex.length, end: initialLatex.length };
    updateExpressions([...expressions.slice(0, index), { id: nextId, latex: initialLatex, color },
      ...expressions.slice(index)]);
    setActiveExprId(nextId);
  };

  const pasteRows = (event, idx) => {
    if (readOnly) return;
    const lines = event.clipboardData.getData('text/plain').trimEnd().split(/\r?\n/);
    if (lines.length < 2) return;
    event.preventDefault();
    event.stopPropagation();
    const { value, selectionStart, selectionEnd } = event.currentTarget;
    lines[0] = value.slice(0, selectionStart) + lines[0];
    const pos = lines.at(-1).length;
    lines[lines.length - 1] += value.slice(selectionEnd);
    if (expressions.length + lines.length - 1 > MAX_GRAPH_EXPRESSIONS ||
        lines.some(line => line.length > 1000)) return;
    const rows = lines.map((latex, i) => i === 0 ? { ...expressions[idx], latex } :
      { id: createId(), latex, color: GRAPH_COLORS[(expressions.length + i - 1) % GRAPH_COLORS.length] });
    pendingFocus.current = { id: rows.at(-1).id, start: pos, end: pos };
    updateExpressions([...expressions.slice(0, idx), ...rows, ...expressions.slice(idx + 1)]);
  };

  const editRow = (event, idx) => {
    event.stopPropagation();
    if (readOnly || event.nativeEvent.isComposing || event.keyCode === 229 ||
        event.ctrlKey || event.metaKey || event.altKey) return;
    const { key, currentTarget: input } = event;
    const { selectionStart: start, selectionEnd: end, value } = input;
    if (key === 'Enter') {
      event.preventDefault();
      if (expressions.length < MAX_GRAPH_EXPRESSIONS) addExpression('', idx + 1);
      else if (liveExprs) commit({ graphExpressions: liveExprs });
      return;
    }
    const remove = key === 'Backspace' && !value && idx > 0;
    if (remove || (!event.shiftKey && (key === 'ArrowUp' || key === 'ArrowDown'))) {
      const next = expressions[idx + (key === 'ArrowDown' ? 1 : -1)];
      if (!next) return;
      event.preventDefault();
      const pos = remove ? next.latex.length : Math.min(start, next.latex.length);
      pendingFocus.current = { id: next.id, start: pos, end: pos };
      setActiveExprId(next.id);
      if (remove) updateExpressions(expressions.filter((_, i) => i !== idx));
      return;
    }
    const pairs = { '(': ')', '[': ']', '{': '}' };
    if (start === end && Object.values(pairs).includes(key) && value[start] === key) {
      event.preventDefault();
      input.setSelectionRange(start + 1, start + 1);
      return;
    }
    const erasePair = key === 'Backspace' && start === end && start > 0 &&
      value[start] && pairs[value[start - 1]] === value[start];
    if (!erasePair && (!Object.hasOwn(pairs, key) || value.length > 998)) return;
    event.preventDefault();
    const latex = erasePair ? value.slice(0, start - 1) + value.slice(end + 1)
      : value.slice(0, start) + key + value.slice(start, end) + pairs[key] + value.slice(end);
    const offset = erasePair ? -1 : 1;
    pendingFocus.current = { id: expressions[idx].id, start: start + offset, end: end + offset };
    updateExpressions(expressions.map((row, i) => i === idx ? { ...row, latex } : row), false);
  };

  const insertSymbol = btn => {
    const targetId = activeExprId || expressions[expressions.length - 1]?.id;
    if (!targetId) {
      addExpression(btn.insert);
      return;
    }
    const input = activeInputRef.current;
    updateExpressions(list => list.map(expr => {
      if (expr.id !== targetId) return expr;
      if (input && input.dataset.exprId === targetId) {
        const start = input.selectionStart ?? expr.latex.length;
        const end = input.selectionEnd ?? expr.latex.length;
        const nextLatex = expr.latex.slice(0, start) + btn.insert + expr.latex.slice(end);
        const nextPos = start + btn.insert.length - (btn.cursorBack || 0);
        requestAnimationFrame(() => {
          input.focus();
          input.setSelectionRange(nextPos, nextPos);
        });
        return { ...expr, latex: nextLatex };
      }
      return { ...expr, latex: expr.latex + btn.insert };
    }));
  };

  const cycleColor = exprId => {
    updateExpressions(list => list.map(e => {
      if (e.id !== exprId) return e;
      const idx = GRAPH_COLORS.indexOf(e.color);
      return { ...e, color: GRAPH_COLORS[(idx + 1) % GRAPH_COLORS.length] };
    }));
  };

  return (
    <div
      ref={rootRef}
      className={`graph-object-surface${selected ? ' is-selected' : ''}`}
      data-graph-mode={mode}
      data-graph-renderer={rendererBackend}
    >
      {/* Pure Frameless WebGPU Graph Surface */}
      <canvas
        ref={canvasRef}
        className="graph-webgpu-canvas"
        aria-label={ui(mode === '3d' ? '3D 수식 그래프' : '2D 수식 그래프')}
        onPointerDown={handleSurfacePointerDown}
        onPointerMove={handleSurfacePointerMove}
        onPointerUp={handleSurfacePointerUp}
        onPointerCancel={handleSurfacePointerUp}
        onLostPointerCapture={handleSurfacePointerUp}
        onPointerLeave={() => setHoverTrace(null)}
      />

      {/* Hover Point Coordinate Callout (2D selected) */}
      {selected && hoverTrace && (
        <div
          className="graph-trace-tooltip"
          style={{
            left: `${Math.max(8, Math.min(92, hoverTrace.u * 100))}%`,
            top: `${Math.max(8, Math.min(88, hoverTrace.v * 100))}%`,
            '--trace-color': hoverTrace.color,
          }}
        >
          ({formatEvalReadout(hoverTrace.x)}, {formatEvalReadout(hoverTrace.y)})
        </div>
      )}

      {/* Beside the graph on the screen, over everything else (only while selected) */}
      {selected && (
        <GraphPanel anchorRef={rootRef}>
        <div className="graph-floating-bar">
          <div className="graph-mode-pill" role="group" aria-label={ui('그래프 차원')}>
            <button
              type="button"
              className={mode === '2d' ? 'is-active' : ''}
              disabled={readOnly}
              onClick={() => commit({ graphMode: '2d' })}
            >2D</button>
            <button
              type="button"
              className={mode === '3d' ? 'is-active' : ''}
              disabled={readOnly}
              onClick={() => commit({ graphMode: '3d' })}
            >3D</button>
          </div>
          <button type="button" className="graph-mini-btn" title={ui('그래프 확대')} onClick={() => zoomGraph(0.75)}>+</button>
          <button type="button" className="graph-mini-btn" title={ui('그래프 축소')} onClick={() => zoomGraph(1.33)}>−</button>
          <button type="button" className="graph-mini-btn" title={ui('보기 초기화')} onClick={resetGraphView}>
            <Icon name="reset" size={11} />
          </button>
          <button
            type="button"
            className={`graph-mini-btn${dockOpen ? ' is-active' : ''}`}
            aria-expanded={dockOpen}
            title={ui('수식 편집기 토글')}
            onClick={() => setDockOpen(v => !v)}
          >
            <Icon name="math" size={12} />
            <span>{ui('수식')}</span>
          </button>
          {mode === '3d' && (
            <button
              type="button"
              className={`graph-mini-btn${turning ? ' is-active' : ''}`}
              aria-pressed={turning}
              title={ui('드래그로 3D 회전')}
              onClick={() => setTurning(v => !v)}
            >
              {ui('회전')}
            </button>
          )}
        </div>
        <p className="graph-panel-hint">{ui(mode !== '3d' ? '드래그: 좌표 이동 · 휠: 확대·축소'
          : turning ? '드래그: 회전 · Shift+드래그: 좌표 이동 · 휠: 확대·축소' : '드래그: 좌표 이동 · Shift+드래그: 회전 · 휠: 확대·축소')}</p>
        {dockOpen && (
        <section className="graph-editor-dock" aria-label={ui('수식 그래프 편집기')}>
          <header className="graph-dock-header">
            <select
              id={`${fieldId}-preset`}
              name="graph-preset"
              className="graph-preset-select"
              aria-label={ui('예제 수식 불러오기')}
              disabled={readOnly}
              defaultValue=""
              onChange={e => {
                if (e.target.value) {
                  applyPreset(e.target.value);
                  e.target.value = '';
                }
              }}
            >
              <option value="">{ui('예제 수식…')}</option>
              {GRAPH_PRESETS.map(p => (
                <option key={p.id} value={p.id}>{ui(p.label)}</option>
              ))}
            </select>
            {!readOnly && (
              <button
                type="button"
                className="graph-add-expr-btn"
                disabled={expressions.length >= MAX_GRAPH_EXPRESSIONS}
                onClick={() => addExpression('')}
              >
                ＋ {ui('수식')}
              </button>
            )}
          </header>

          <div className="graph-expr-list">
            {compiled.parsed.map((entry, idx) => {
              const expr = entry.item;
              const isActive = activeExprId === expr.id;
              const sliderRange = expr.slider || { min: -5, max: 5, step: 0.1 };
              return (
                <div key={expr.id} className={`graph-expr-row${isActive ? ' is-active' : ''}${entry.error ? ' has-error' : ''}`}>
                  <div className="graph-expr-main">
                    <span className="graph-expr-index">{idx + 1}</span>
                    <button
                      type="button"
                      className={`graph-color-dot${expr.visible === false ? ' is-hidden' : ''}`}
                      style={{ '--dot-color': expr.color }}
                      title={ui('클릭: 표시 토글 · 우클릭: 색상 변경')}
                      disabled={readOnly}
                      onClick={() => updateExpressions(list => list.map(e => (e.id === expr.id ? { ...e, visible: e.visible === false } : e)))}
                      onContextMenu={e => { e.preventDefault(); if (!readOnly) cycleColor(expr.id); }}
                    />
                    <input
                      id={`${fieldId}-expr-${expr.id}`}
                      name={`graph-expr-${expr.id}`}
                      data-expr-id={expr.id}
                      className="graph-expr-input"
                      spellCheck={false}
                      readOnly={readOnly}
                      placeholder={ui(mode === '3d' ? 'z = sin(x)*cos(y)' : 'y = sin(x), f\'(x), {x<0:-x, x^2}')}
                      value={expr.latex}
                      onFocus={e => { setActiveExprId(expr.id); activeInputRef.current = e.currentTarget; }}
                      onChange={e => {
                        const val = e.target.value;
                        updateExpressions(list => list.map(it => (it.id === expr.id ? { ...it, latex: val } : it)), false);
                      }}
                      onBlur={() => { if (liveExprs && !readOnly) commit({ graphExpressions: liveExprs }); }}
                      onPaste={e => pasteRows(e, idx)}
                      maxLength={1000}
                      autoComplete="off"
                      autoCapitalize="off"
                      autoCorrect="off"
                      onKeyDown={e => editRow(e, idx)}
                    />
                    {!readOnly && (
                      <button
                        type="button"
                        className="graph-expr-del"
                        aria-label={ui('수식 삭제')}
                        onClick={() => {
                          if (playingSliderId === expr.id) setPlayingSliderId(null);
                          updateExpressions(list => list.filter(it => it.id !== expr.id));
                        }}
                      >×</button>
                    )}
                  </div>

                  {entry.readout && !entry.error && (
                    <div className="graph-expr-readout">= {entry.readout}</div>
                  )}
                  {entry.error && (
                    <div className="graph-expr-error" role="alert">{entry.error}</div>
                  )}

                  {entry.isSlider && !readOnly && (
                    <div className="graph-slider-row">
                      <button
                        type="button"
                        className="graph-slider-play"
                        title={ui(playingSliderId === expr.id ? '일시정지' : '애니메이션 재생')}
                        onClick={() => {
                          if (playingSliderId === expr.id) {
                            setPlayingSliderId(null);
                            if (liveExprs) commit({ graphExpressions: liveExprs });
                          } else {
                            setPlayingSliderId(expr.id);
                          }
                        }}
                      >
                        <Icon name={playingSliderId === expr.id ? 'pause' : 'play'} size={10} />
                      </button>
                      <span className="graph-slider-bound">{sliderRange.min}</span>
                      <input
                        id={`${fieldId}-slider-${expr.id}`}
                        name={`graph-slider-${expr.id}`}
                        type="range"
                        min={sliderRange.min}
                        max={sliderRange.max}
                        step={sliderRange.step || 0.05}
                        value={Math.max(sliderRange.min, Math.min(sliderRange.max, entry.sliderValue))}
                        aria-label={`${entry.sliderName} ${ui('슬라이더')}`}
                        onChange={e => {
                          const v = Number(e.target.value);
                          updateExpressions(list => list.map(it => (it.id === expr.id ? { ...it, latex: `${entry.sliderName} = ${v}` } : it)), false);
                        }}
                        onPointerUp={() => { if (liveExprs) commit({ graphExpressions: liveExprs }); }}
                      />
                      <span className="graph-slider-bound">{sliderRange.max}</span>
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {!readOnly && (
            <div className="graph-keypad" aria-label={ui('수학 기호 입력')}>
              {KEYPAD_BUTTONS.map(btn => (
                <button
                  key={btn.label}
                  type="button"
                  title={ui(btn.title)}
                  onMouseDown={e => e.preventDefault()}
                  onClick={() => insertSymbol(btn)}
                >
                  {btn.label}
                </button>
              ))}
            </div>
          )}

          <footer className="graph-dock-footer">
            <label>
              <input
                id={`${fieldId}-axes`}
                name="graph-show-axes"
                type="checkbox"
                disabled={readOnly}
                checked={view.showAxes}
                onChange={e => updateView({ showAxes: e.target.checked })}
              />
              <span>{ui('축')}</span>
            </label>
            <label>
              <input
                id={`${fieldId}-grid`}
                name="graph-show-grid"
                type="checkbox"
                disabled={readOnly}
                checked={view.showGrid}
                onChange={e => updateView({ showGrid: e.target.checked })}
              />
              <span>{ui('격자')}</span>
            </label>
            <label>
              <input
                id={`${fieldId}-fade`}
                name="graph-edge-fade"
                type="checkbox"
                disabled={readOnly}
                checked={view.edgeFade}
                onChange={e => updateView({ edgeFade: e.target.checked })}
              />
              <span>{ui('경계 페이드')}</span>
            </label>
            {mode === '2d' ? (
              <label>
                <input
                  id={`${fieldId}-polar`}
                  name="graph-polar-grid"
                  type="checkbox"
                  disabled={readOnly}
                  checked={view.polarGrid}
                  onChange={e => updateView({ polarGrid: e.target.checked })}
                />
                <span>{ui('극좌표')}</span>
              </label>
            ) : (
              <label>
                <input
                  id={`${fieldId}-wire`}
                  name="graph-wireframe"
                  type="checkbox"
                  disabled={readOnly}
                  checked={view.wireframe3d}
                  onChange={e => updateView({ wireframe3d: e.target.checked })}
                />
                <span>{ui('와이어')}</span>
              </label>
            )}
          </footer>
        </section>
        )}
        </GraphPanel>
      )}
    </div>
  );
}
