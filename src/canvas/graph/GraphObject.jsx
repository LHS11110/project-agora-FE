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
import './graph-object.css';

const stop = event => event.stopPropagation();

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
 * When selected, exposes interactive pan/orbit, point tracing, and a floating Desmos
 * expression/slider dock.
 */
export default function GraphObject({ id, item, selected = false, readOnly = false, onChange }) {
  useUiLocale();
  const fieldId = useId();
  const rootRef = useRef(null);
  const canvasRef = useRef(null);
  const activeInputRef = useRef(null);
  const dragViewRef = useRef(null);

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
  const [activeExprId, setActiveExprId] = useState(() => persistedExprs[0]?.id || '');
  const [playingSliderId, setPlayingSliderId] = useState(null);
  const [hoverTrace, setHoverTrace] = useState(null);
  const [rendererBackend, setRendererBackend] = useState('webgpu');
  const [boxSize, setBoxSize] = useState({ width: 480, height: 360 });

  const view = liveView || persistedView;
  const expressions = liveExprs || persistedExprs;

  // Keep local state clean when deselected or when remote edits arrive
  useEffect(() => {
    if (!selected) {
      setLiveView(null);
      setLiveExprs(null);
      setPlayingSliderId(null);
      setHoverTrace(null);
    }
  }, [selected]);

  useEffect(() => {
    setLiveExprs(null);
  }, [persistedExprs]);

  useEffect(() => {
    setLiveView(null);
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
  const plot = useDeferredValue(compiled);
  const geometry = useMemo(() => {
    if (mode === '3d') return buildGraphGeometry3D(plot, view, isDark);
    return buildGraphGeometry2D(plot, view, boxSize.width, boxSize.height, isDark, Boolean(globalThis.navigator?.gpu));
  }, [plot, mode, view, boxSize.width, boxSize.height, isDark]);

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

    renderGraphToCanvas(geometry, canvas, view, { dpr, isDark, hoverPoint: hoverPt, isCancelled: () => cancelled }).then(backend => {
      if (!cancelled && backend !== 'none') setRendererBackend(backend);
    });
    return () => { cancelled = true; };
  }, [geometry, view, boxSize.width, boxSize.height, isDark, hoverTrace]);

  const commit = useCallback(patch => {
    if (readOnly || !onChange) return;
    onChange(id, patch);
  }, [id, onChange, readOnly]);

  const updateExpressions = useCallback((updater, persist = true) => {
    const next = (typeof updater === 'function' ? updater(expressions) : updater)
      .slice(0, MAX_GRAPH_EXPRESSIONS)
      .map((e, i) => normalizeGraphExpression(e, i));
    setLiveExprs(next);
    if (persist) commit({ graphExpressions: next });
  }, [expressions, commit]);

  const updateView = useCallback((patch, persist = true) => {
    const next = normalizeGraphView({ ...view, ...patch });
    setLiveView(next);
    if (persist) commit({ graphView: next });
  }, [view, commit]);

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

  // Surface pointer interaction (selected): 3D orbit drag, 2D Shift+drag pan, 2D hover point trace
  const handleSurfacePointerDown = event => {
    if (!selected || event.button !== 0) return;
    if (mode === '3d' || event.shiftKey) {
      event.stopPropagation();
      event.currentTarget.setPointerCapture?.(event.pointerId);
      dragViewRef.current = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        startView: { ...view },
        moved: false,
      };
    }
  };

  const handleSurfacePointerMove = event => {
    if (dragViewRef.current && dragViewRef.current.pointerId === event.pointerId) {
      event.stopPropagation();
      const dx = event.clientX - dragViewRef.current.startX;
      const dy = event.clientY - dragViewRef.current.startY;
      if (Math.hypot(dx, dy) > 2) dragViewRef.current.moved = true;
      const sv = dragViewRef.current.startView;
      if (mode === '3d') {
        updateView({
          yaw: sv.yaw - dx * 0.01,
          pitch: Math.max(-1.45, Math.min(1.45, sv.pitch + dy * 0.01)),
        }, false);
      } else {
        const xSpan = sv.xMax - sv.xMin;
        const ySpan = sv.yMax - sv.yMin;
        const shiftX = -(dx / Math.max(1, boxSize.width)) * xSpan;
        const shiftY = (dy / Math.max(1, boxSize.height)) * ySpan;
        updateView({
          xMin: sv.xMin + shiftX,
          xMax: sv.xMax + shiftX,
          yMin: sv.yMin + shiftY,
          yMax: sv.yMax + shiftY,
        }, false);
      }
      return;
    }

    // Hover point trace along 2D curves while selected
    if (selected && mode === '2d' && geometry.hitCurves?.length) {
      const rect = event.currentTarget.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const u = (event.clientX - rect.left) / rect.width;
      const v = (event.clientY - rect.top) / rect.height;
      const mx = view.xMin + u * (view.xMax - view.xMin);
      const my = view.yMax - v * (view.yMax - view.yMin);
      const xScale = rect.width / Math.max(1e-9, view.xMax - view.xMin);
      const yScale = rect.height / Math.max(1e-9, view.yMax - view.yMin);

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
    const moved = dragViewRef.current.moved;
    dragViewRef.current = null;
    if (moved && liveView && !readOnly) {
      commit({ graphView: liveView });
    }
  };

  const zoomGraph = factor => {
    if (mode === '3d') {
      updateView({ distance: Math.max(5, Math.min(40, view.distance * factor)) }, true);
    } else {
      const cx = 0.5 * (view.xMin + view.xMax);
      const cy = 0.5 * (view.yMin + view.yMax);
      const hx = Math.max(0.05, (view.xMax - view.xMin) * 0.5 * factor);
      const hy = Math.max(0.05, (view.yMax - view.yMin) * 0.5 * factor);
      updateView({ xMin: cx - hx, xMax: cx + hx, yMin: cy - hy, yMax: cy + hy }, true);
    }
  };

  const resetGraphView = () => {
    updateView({
      ...DEFAULT_GRAPH_VIEW,
      ...(mode === '3d' ? { xMin: -5, xMax: 5, yMin: -5, yMax: 5, zMin: -3.5, zMax: 3.5 } : {}),
    }, true);
  };

  const applyPreset = presetId => {
    const preset = GRAPH_PRESETS.find(p => p.id === presetId);
    if (!preset) return;
    const nextExprs = preset.expressions.map((e, i) => normalizeGraphExpression({ ...e, id: createId() }, i));
    const nextView = normalizeGraphView({ ...view, ...preset.view });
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
    const input = Array.from(rootRef.current.querySelectorAll('.graph-expr-input'))
      .find(el => el.dataset.exprId === target.id);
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
      className={`graph-object-surface${selected ? ' is-selected' : ''}${mode === '3d' ? ' is-3d' : ''}`}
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

      {/* Compact Floating Toolbar (only visible when selected!) */}
      {selected && (
        <div
          className="graph-floating-bar"
          data-object-action="graph"
          onPointerDown={stop}
          onDoubleClick={stop}
          onKeyDown={stop}
        >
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
            title={ui('수식 편집기 토글')}
            onClick={() => setDockOpen(v => !v)}
          >
            <Icon name="math" size={12} />
            <span>{ui('수식')}</span>
          </button>
          <span className="graph-backend-pill" title={ui(mode === '3d' ? '드래그로 3D 회전' : 'Shift+드래그로 좌표 이동')}>
            {rendererBackend === 'webgpu' ? 'WebGPU' : '2D'}
          </span>
        </div>
      )}

      {/* Floating Desmos-style Expression & Slider Dock (only mounted when selected!) */}
      {selected && dockOpen && (
        <aside
          className="graph-editor-dock"
          data-object-action="graph"
          aria-label={ui('수식 그래프 편집기')}
          onPointerDown={stop}
          onDoubleClick={stop}
          onKeyDown={stop}
          onWheel={stop}
        >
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
        </aside>
      )}
    </div>
  );
}
