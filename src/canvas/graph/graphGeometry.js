import { compileCurve } from './graphCompute.js';
/**
 * 2D & 3D mathematical geometry sampler and mesh builder for the WebGPU graph renderer.
 *
 * 2D: Explicit curves (y=f(x), x=g(y)) with discontinuity detection & list broadcasting,
 *     polar curves, parametric curves, Marching Squares implicit contours & inequality fills,
 *     definite integral shaded areas, and plotted points.
 * 3D: Explicit surfaces z=f(x,y), parametric surfaces (x(u,v), y(u,v), z(u,v)),
 *     watertight Marching Tetrahedra implicit surfaces F(x,y,z)=0 with gradient normals,
 *     3D parametric space curves, and 3D points.
 */

import { evalAst, isPointValue } from './mathEngine.js';

export function parseHexColor(hex, fallback = [0.49, 0.36, 0.9]) {
  if (typeof hex !== 'string') return fallback;
  let clean = hex.trim().replace(/^#/, '');
  if (clean.length === 3) clean = clean[0] + clean[0] + clean[1] + clean[1] + clean[2] + clean[2];
  if (clean.length < 6 || !/^[0-9a-f]+$/i.test(clean.slice(0, 6))) return fallback;
  return [
    parseInt(clean.slice(0, 2), 16) / 255,
    parseInt(clean.slice(2, 4), 16) / 255,
    parseInt(clean.slice(4, 6), 16) / 255,
  ];
}

export function niceTickStep(span, targetTicks = 6) {
  if (!Number.isFinite(span) || span <= 0) return 1;
  const raw = span / Math.max(2, targetTicks);
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const norm = raw / mag;
  if (norm < 1.5) return mag;
  if (norm < 3.5) return 2 * mag;
  if (norm < 7.5) return 5 * mag;
  return 10 * mag;
}

export function formatTickNumber(v) {
  if (Math.abs(v) < 1e-10) return '0';
  if (Math.abs(v) >= 1e5 || Math.abs(v) < 1e-3) return v.toExponential(1);
  return Number(v.toPrecision(4)).toString();
}

function dashCodeFor(style) {
  if (style === 'dashed') return 1;
  if (style === 'dotted') return 2;
  return 0;
}

function evalScalarOrArray(ast, env, scope) {
  try {
    return evalAst(ast, env, scope);
  } catch {
    return NaN;
  }
}

function evalRestriction(restr, env, scope) {
  if (!restr) return true;
  try {
    const v = evalAst(restr, env, scope);
    if (Array.isArray(v)) return v.map(Boolean);
    return Boolean(v);
  } catch {
    return false;
  }
}

function toArrayValues(val) {
  if (Array.isArray(val)) return val;
  return [val];
}

function extractPointsFromValue(val, out) {
  if (isPointValue(val)) {
    out.push(val.coords);
  } else if (Array.isArray(val)) {
    for (const item of val) extractPointsFromValue(item, out);
  }
}

// ---------- 2D Geometry Sampling ----------

export function buildGraphGeometry2D(compiled, view, pixelWidth = 520, pixelHeight = 400, isDark = false, accelerate = false) {
  const gpuCurves = [];
  const { xMin, xMax, yMin, yMax } = view;
  const xSpan = Math.max(1e-9, xMax - xMin);
  const ySpan = Math.max(1e-9, yMax - yMin);
  const toNdcX = x => ((x - xMin) / xSpan) * 2 - 1;
  const toNdcY = y => ((y - yMin) / ySpan) * 2 - 1;

  const gridSegs = [];
  const fillTris = [];
  const curveSegs = [];
  const points = [];
  const labels = [];
  const hitCurves = [];

  const pushSeg = (target, x1, y1, x2, y2, rgb, alpha, width, dash = 0) => {
    target.push(x1, y1, x2, y2, rgb[0], rgb[1], rgb[2], alpha, width, dash);
  };

  // 1. Gridlines & Axes (subtle, clean, frameless!)
  const gridColor = isDark ? [0.72, 0.76, 0.88] : [0.35, 0.39, 0.5];
  const axisColor = isDark ? [0.85, 0.88, 0.96] : [0.16, 0.19, 0.27];
  const stepX = niceTickStep(xSpan, Math.max(4, Math.round(pixelWidth / 90)));
  const stepY = niceTickStep(ySpan, Math.max(4, Math.round(pixelHeight / 80)));

  if (view.showGrid) {
    if (view.polarGrid) {
      const maxR = Math.hypot(Math.max(Math.abs(xMin), Math.abs(xMax)), Math.max(Math.abs(yMin), Math.abs(yMax)));
      const rStep = niceTickStep(maxR, 5);
      for (let r = rStep; r <= maxR + rStep * 0.5; r += rStep) {
        const segs = 64;
        for (let i = 0; i < segs; i++) {
          const a0 = (i / segs) * Math.PI * 2;
          const a1 = ((i + 1) / segs) * Math.PI * 2;
          pushSeg(gridSegs, toNdcX(r * Math.cos(a0)), toNdcY(r * Math.sin(a0)), toNdcX(r * Math.cos(a1)), toNdcY(r * Math.sin(a1)), gridColor, isDark ? 0.16 : 0.14, 1.0, 0);
        }
      }
      for (let k = 0; k < 12; k++) {
        const ang = (k / 12) * Math.PI * 2;
        pushSeg(gridSegs, toNdcX(0), toNdcY(0), toNdcX(maxR * Math.cos(ang)), toNdcY(maxR * Math.sin(ang)), gridColor, isDark ? 0.14 : 0.12, 1.0, 0);
      }
    } else {
      const startX = Math.ceil(xMin / stepX) * stepX;
      for (let x = startX; x <= xMax + stepX * 0.001; x += stepX) {
        if (Math.abs(x) < stepX * 1e-4) continue;
        const nx = toNdcX(x);
        pushSeg(gridSegs, nx, -1, nx, 1, gridColor, isDark ? 0.15 : 0.13, 1.0, 0);
      }
      const startY = Math.ceil(yMin / stepY) * stepY;
      for (let y = startY; y <= yMax + stepY * 0.001; y += stepY) {
        if (Math.abs(y) < stepY * 1e-4) continue;
        const ny = toNdcY(y);
        pushSeg(gridSegs, -1, ny, 1, ny, gridColor, isDark ? 0.15 : 0.13, 1.0, 0);
      }
    }
  }

  const axisYVisible = yMin <= 0 && yMax >= 0;
  const axisXVisible = xMin <= 0 && xMax >= 0;
  const xAxisNdcY = axisYVisible ? toNdcY(0) : -0.92;
  const yAxisNdcX = axisXVisible ? toNdcX(0) : -0.92;

  if (view.showAxes) {
    if (axisYVisible) {
      pushSeg(gridSegs, -1, xAxisNdcY, 1, xAxisNdcY, axisColor, isDark ? 0.65 : 0.58, 1.5, 0);
    }
    if (axisXVisible) {
      pushSeg(gridSegs, yAxisNdcX, -1, yAxisNdcX, 1, axisColor, isDark ? 0.65 : 0.58, 1.5, 0);
    }
  }

  if (view.showLabels) {
    const startX = Math.ceil(xMin / stepX) * stepX;
    for (let x = startX; x <= xMax + stepX * 0.001; x += stepX) {
      if (Math.abs(x) < stepX * 1e-4) continue;
      const nx = toNdcX(x);
      if (nx < -0.9 || nx > 0.9) continue;
      labels.push({
        text: formatTickNumber(x),
        xNorm: (nx + 1) * 0.5,
        yNorm: Math.min(0.94, Math.max(0.06, (1 - xAxisNdcY) * 0.5 + 0.032)),
        align: 'center',
        baseline: 'top',
      });
    }
    const startY = Math.ceil(yMin / stepY) * stepY;
    for (let y = startY; y <= yMax + stepY * 0.001; y += stepY) {
      if (Math.abs(y) < stepY * 1e-4) continue;
      const ny = toNdcY(y);
      if (ny < -0.88 || ny > 0.88) continue;
      labels.push({
        text: formatTickNumber(y),
        xNorm: Math.min(0.94, Math.max(0.08, (yAxisNdcX + 1) * 0.5 - 0.018)),
        yNorm: (1 - ny) * 0.5,
        align: 'right',
        baseline: 'middle',
      });
    }
    if (axisXVisible && axisYVisible) {
      labels.push({
        text: '0',
        xNorm: Math.max(0.04, (yAxisNdcX + 1) * 0.5 - 0.015),
        yNorm: Math.min(0.95, (1 - xAxisNdcY) * 0.5 + 0.025),
        align: 'right',
        baseline: 'top',
      });
    }
    if (view.showAxes) {
      if (axisYVisible) {
        labels.push({ text: 'x', xNorm: 0.96, yNorm: Math.max(0.06, (1 - xAxisNdcY) * 0.5 - 0.028), align: 'right', baseline: 'bottom', isAxis: true });
      }
      if (axisXVisible) {
        labels.push({ text: 'y', xNorm: Math.min(0.95, (yAxisNdcX + 1) * 0.5 + 0.022), yNorm: 0.045, align: 'left', baseline: 'top', isAxis: true });
      }
    }
  }

  // 2. Plot Expressions
  const { env, plotEntries } = compiled;
  const sampleCount = Math.max(240, Math.min(680, Math.round(pixelWidth * 1.1)));

  for (const entry of plotEntries) {
    const rgb = parseHexColor(entry.item.color);
    const width = Number(entry.item.lineWidth) || 2.4;
    const dash = dashCodeFor(entry.item.style);
    const fillAlpha = Math.max(0.08, Math.min(0.45, Number(entry.item.opacity) || 0.22));

    const code = accelerate && Math.abs(xMin) * 1e-6 < xSpan / sampleCount
      && Math.abs(yMin) * 1e-6 < ySpan / sampleCount && compileCurve(entry, env);
    if (code) {
      const flipped = entry.plotKind === 'explicit_x';
      gpuCurves.push({ code, rgb, width, dash, flipped });
      hitCurves.push({ id: entry.id, color: entry.item.color,
        sample: (x, y) => flipped ? [evalScalarOrArray(entry.ast, env, { y }), y]
          : [x, evalScalarOrArray(entry.ast, env, { x })] });
      continue;
    }

    if (entry.plotKind === 'explicit_y') {
      const branches = new Map();
      const jumpLimit = ySpan * 0.72;
      const scope = Object.create(null);

      for (let i = 0; i <= sampleCount; i++) {
        const x = xMin + (i / sampleCount) * xSpan;
        scope.x = x;
        const ok = evalRestriction(entry.restriction, env, scope);
        const raw = evalScalarOrArray(entry.ast, env, scope);
        const vals = toArrayValues(raw);
        const okArr = Array.isArray(ok) ? ok : null;

        for (let b = 0; b < vals.length; b++) {
          let list = branches.get(b);
          if (!list) { list = []; branches.set(b, list); }
          const allowed = okArr ? Boolean(okArr[b]) : Boolean(ok);
          const y = allowed && typeof vals[b] === 'number' && Number.isFinite(vals[b]) ? vals[b] : NaN;
          list.push(x, y);
        }
      }

      for (const coords of branches.values()) {
        const tracePts = [];
        for (let i = 2; i < coords.length; i += 2) {
          const x0 = coords[i - 2], y0 = coords[i - 1];
          const x1 = coords[i], y1 = coords[i + 1];
          if (!Number.isFinite(y0) || !Number.isFinite(y1)) continue;
          const dy = Math.abs(y1 - y0);
          if (dy > jumpLimit) {
            // Check midpoint: if midpoint does not bridge smoothly, treat as vertical asymptote/step discontinuity!
            scope.x = 0.5 * (x0 + x1);
            const midRaw = evalScalarOrArray(entry.ast, env, scope);
            const midVal = Array.isArray(midRaw) ? midRaw[0] : midRaw;
            if (!Number.isFinite(midVal) || Math.abs(midVal - 0.5 * (y0 + y1)) > dy * 0.35) {
              continue;
            }
          }
          // Skip segments completely far outside vertical view
          if ((y0 < yMin - ySpan * 2 && y1 < yMin - ySpan * 2) || (y0 > yMax + ySpan * 2 && y1 > yMax + ySpan * 2)) continue;
          pushSeg(curveSegs, toNdcX(x0), toNdcY(y0), toNdcX(x1), toNdcY(y1), rgb, 0.96, width, dash);
          if (i % 4 === 0) tracePts.push(x1, y1);
        }
        if (tracePts.length) hitCurves.push({ id: entry.id, color: entry.item.color, coords: tracePts });
      }
    } else if (entry.plotKind === 'explicit_x') {
      const branches = new Map();
      const jumpLimit = xSpan * 0.72;
      const scope = Object.create(null);

      for (let i = 0; i <= sampleCount; i++) {
        const y = yMin + (i / sampleCount) * ySpan;
        scope.y = y;
        const ok = evalRestriction(entry.restriction, env, scope);
        const raw = evalScalarOrArray(entry.ast, env, scope);
        const vals = toArrayValues(raw);
        const okArr = Array.isArray(ok) ? ok : null;
        for (let b = 0; b < vals.length; b++) {
          let list = branches.get(b);
          if (!list) { list = []; branches.set(b, list); }
          const allowed = okArr ? Boolean(okArr[b]) : Boolean(ok);
          const x = allowed && typeof vals[b] === 'number' && Number.isFinite(vals[b]) ? vals[b] : NaN;
          list.push(x, y);
        }
      }

      for (const coords of branches.values()) {
        for (let i = 2; i < coords.length; i += 2) {
          const x0 = coords[i - 2], y0 = coords[i - 1];
          const x1 = coords[i], y1 = coords[i + 1];
          if (!Number.isFinite(x0) || !Number.isFinite(x1) || Math.abs(x1 - x0) > jumpLimit) continue;
          pushSeg(curveSegs, toNdcX(x0), toNdcY(y0), toNdcX(x1), toNdcY(y1), rgb, 0.96, width, dash);
        }
      }
    } else if (entry.plotKind === 'polar') {
      const [tMin, tMax] = entry.item.domain || [0, Math.PI * 2];
      const steps = 420;
      const branches = new Map();
      const scope = Object.create(null);
      for (let i = 0; i <= steps; i++) {
        const th = tMin + (i / steps) * (tMax - tMin);
        scope.theta = th;
        const ok = evalRestriction(entry.restriction, env, scope);
        const vals = toArrayValues(evalScalarOrArray(entry.ast, env, scope));
        for (let b = 0; b < vals.length; b++) {
          let list = branches.get(b);
          if (!list) { list = []; branches.set(b, list); }
          const r = (Array.isArray(ok) ? ok[b] : ok) && typeof vals[b] === 'number' && Number.isFinite(vals[b]) ? vals[b] : NaN;
          list.push(r * Math.cos(th), r * Math.sin(th));
        }
      }
      for (const coords of branches.values()) {
        for (let i = 2; i < coords.length; i += 2) {
          const x0 = coords[i - 2], y0 = coords[i - 1], x1 = coords[i], y1 = coords[i + 1];
          if (!Number.isFinite(x0) || !Number.isFinite(y0) || !Number.isFinite(x1) || !Number.isFinite(y1)) continue;
          pushSeg(curveSegs, toNdcX(x0), toNdcY(y0), toNdcX(x1), toNdcY(y1), rgb, 0.96, width, dash);
        }
      }
    } else if (entry.plotKind === 'parametric_2d') {
      const [tMin, tMax] = entry.item.domain || [0, Math.PI * 2];
      const steps = 380;
      const branches = new Map();
      const scope = Object.create(null);
      for (let i = 0; i <= steps; i++) {
        const t = tMin + (i / steps) * (tMax - tMin);
        scope.t = t;
        const ok = evalRestriction(entry.restriction, env, scope);
        const xs = toArrayValues(evalScalarOrArray(entry.xAst, env, scope));
        const ys = toArrayValues(evalScalarOrArray(entry.yAst, env, scope));
        const count = Math.max(xs.length, ys.length);
        for (let b = 0; b < count; b++) {
          let list = branches.get(b);
          if (!list) { list = []; branches.set(b, list); }
          const xv = xs[Math.min(b, xs.length - 1)];
          const yv = ys[Math.min(b, ys.length - 1)];
          const allowed = Array.isArray(ok) ? ok[b] : ok;
          if (allowed && typeof xv === 'number' && typeof yv === 'number' && Number.isFinite(xv) && Number.isFinite(yv)) {
            list.push(xv, yv);
          } else {
            list.push(NaN, NaN);
          }
        }
      }
      for (const coords of branches.values()) {
        for (let i = 2; i < coords.length; i += 2) {
          const x0 = coords[i - 2], y0 = coords[i - 1], x1 = coords[i], y1 = coords[i + 1];
          if (!Number.isFinite(x0) || !Number.isFinite(y0) || !Number.isFinite(x1) || !Number.isFinite(y1)) continue;
          pushSeg(curveSegs, toNdcX(x0), toNdcY(y0), toNdcX(x1), toNdcY(y1), rgb, 0.96, width, dash);
        }
      }
    } else if (entry.plotKind === 'integral_area') {
      const a = Math.min(entry.a, entry.b);
      const b = Math.max(entry.a, entry.b);
      const steps = 160;
      const scope = Object.create(null);
      let prevX = NaN, prevY = NaN;
      const ny0 = toNdcY(0);
      for (let i = 0; i <= steps; i++) {
        const x = a + (i / steps) * (b - a);
        scope.x = x;
        const raw = evalScalarOrArray(entry.ast, env, scope);
        const y = typeof raw === 'number' && Number.isFinite(raw) ? raw : NaN;
        if (Number.isFinite(prevY) && Number.isFinite(y)) {
          const nx0 = toNdcX(prevX), ny1 = toNdcY(prevY);
          const nx1 = toNdcX(x), ny2 = toNdcY(y);
          // Quad strip between y=0 and curve
          fillTris.push(
            nx0, ny0, rgb[0], rgb[1], rgb[2], fillAlpha,
            nx1, ny0, rgb[0], rgb[1], rgb[2], fillAlpha,
            nx1, ny2, rgb[0], rgb[1], rgb[2], fillAlpha,
            nx0, ny0, rgb[0], rgb[1], rgb[2], fillAlpha,
            nx1, ny2, rgb[0], rgb[1], rgb[2], fillAlpha,
            nx0, ny1, rgb[0], rgb[1], rgb[2], fillAlpha,
          );
          pushSeg(curveSegs, nx0, ny1, nx1, ny2, rgb, 0.92, Math.max(1.8, width), dash);
        }
        prevX = x;
        prevY = y;
      }
      // Vertical bound edges at a and b
      for (const boundX of [a, b]) {
        scope.x = boundX;
        const raw = evalScalarOrArray(entry.ast, env, scope);
        if (typeof raw === 'number' && Number.isFinite(raw)) {
          pushSeg(curveSegs, toNdcX(boundX), ny0, toNdcX(boundX), toNdcY(raw), rgb, 0.72, 1.4, 1);
        }
      }
    } else if (entry.plotKind === 'implicit_2d' || entry.plotKind === 'inequality_2d') {
      sampleImplicitOrInequality2D(entry, env, view, toNdcX, toNdcY, rgb, width, dash, fillAlpha, curveSegs, fillTris);
    } else if (entry.plotKind === 'points_value') {
      const pts = [];
      extractPointsFromValue(entry.value, pts);
      for (const coords of pts) {
        if (coords.length >= 2 && Number.isFinite(coords[0]) && Number.isFinite(coords[1])) {
          points.push(toNdcX(coords[0]), toNdcY(coords[1]), rgb[0], rgb[1], rgb[2], 1.0, Math.max(4.5, width * 2.1));
        }
      }
    }
  }

  return {
    mode: '2d',
    gpuCurves, sampleCount,
    fallback: gpuCurves.length ? () => buildGraphGeometry2D(compiled, view, pixelWidth, pixelHeight, isDark) : null,
    gridSegments: new Float32Array(gridSegs),
    fillTriangles: new Float32Array(fillTris),
    curveSegments: new Float32Array(curveSegs),
    points: new Float32Array(points),
    labels,
    hitCurves,
  };
}

function sampleImplicitOrInequality2D(entry, env, view, toNdcX, toNdcY, rgb, width, dash, fillAlpha, curveSegs, fillTris) {
  const { xMin, xMax, yMin, yMax } = view;
  const xSpan = xMax - xMin;
  const ySpan = yMax - yMin;
  const gx = 84;
  const gy = 68;
  const isIneq = entry.plotKind === 'inequality_2d';
  const scope = Object.create(null);

  const evalField = (x, y) => {
    scope.x = x;
    scope.y = y;
    if (entry.restriction && !evalRestriction(entry.restriction, env, scope)) return { val: NaN, inside: false };
    if (!isIneq) {
      const r = evalScalarOrArray(entry.ast, env, scope);
      const val = Array.isArray(r) ? r[0] : r;
      return { val: typeof val === 'number' ? val : NaN, inside: false };
    }
    const vals = entry.parts.map(p => {
      const r = evalScalarOrArray(p, env, scope);
      return Array.isArray(r) ? r[0] : r;
    });
    if (vals.some(v => typeof v !== 'number' || !Number.isFinite(v))) return { val: NaN, inside: false };
    let inside = true;
    let signedDist = -Infinity;
    for (let k = 0; k < entry.ops.length; k++) {
      const op = entry.ops[k];
      const a = vals[k], b = vals[k + 1];
      let d;
      if (op === '<' || op === '<=') {
        if (!(op === '<' ? a < b : a <= b)) inside = false;
        d = a - b; // <= 0 when inside
      } else {
        if (!(op === '>' ? a > b : a >= b)) inside = false;
        d = b - a; // <= 0 when inside
      }
      if (d > signedDist) signedDist = d;
    }
    return { val: signedDist, inside };
  };

  const vals = new Float64Array((gx + 1) * (gy + 1));
  const insideMask = new Uint8Array((gx + 1) * (gy + 1));
  for (let j = 0; j <= gy; j++) {
    const y = yMin + (j / gy) * ySpan;
    for (let i = 0; i <= gx; i++) {
      const x = xMin + (i / gx) * xSpan;
      const res = evalField(x, y);
      const idx = j * (gx + 1) + i;
      vals[idx] = res.val;
      insideMask[idx] = res.inside ? 1 : 0;
    }
  }

  const strictBorder = isIneq && entry.ops.some(op => op === '<' || op === '>');
  const borderDash = strictBorder ? 1 : dash;
  const lerp = (a, b, va, vb) => {
    const d = vb - va;
    if (Math.abs(d) < 1e-12) return 0.5 * (a + b);
    const t = Math.max(0, Math.min(1, -va / d));
    return a + t * (b - a);
  };

  for (let j = 0; j < gy; j++) {
    const y0 = yMin + (j / gy) * ySpan;
    const y1 = yMin + ((j + 1) / gy) * ySpan;
    const ny0 = toNdcY(y0), ny1 = toNdcY(y1);
    for (let i = 0; i < gx; i++) {
      const x0 = xMin + (i / gx) * xSpan;
      const x1 = xMin + ((i + 1) / gx) * xSpan;
      const nx0 = toNdcX(x0), nx1 = toNdcX(x1);

      const i00 = j * (gx + 1) + i;
      const i10 = i00 + 1;
      const i11 = i00 + (gx + 1) + 1;
      const i01 = i00 + (gx + 1);

      const v00 = vals[i00], v10 = vals[i10], v11 = vals[i11], v01 = vals[i01];
      if (!Number.isFinite(v00) || !Number.isFinite(v10) || !Number.isFinite(v11) || !Number.isFinite(v01)) continue;

      // Inequality shaded region fill
      if (isIneq) {
        const c = insideMask[i00] + insideMask[i10] + insideMask[i11] + insideMask[i01];
        if (c >= 3) {
          fillTris.push(
            nx0, ny0, rgb[0], rgb[1], rgb[2], fillAlpha,
            nx1, ny0, rgb[0], rgb[1], rgb[2], fillAlpha,
            nx1, ny1, rgb[0], rgb[1], rgb[2], fillAlpha,
            nx0, ny0, rgb[0], rgb[1], rgb[2], fillAlpha,
            nx1, ny1, rgb[0], rgb[1], rgb[2], fillAlpha,
            nx0, ny1, rgb[0], rgb[1], rgb[2], fillAlpha,
          );
        }
      }

      // Marching Squares zero-contour extraction
      const pts = [];
      if ((v00 <= 0) !== (v10 <= 0)) pts.push([lerp(nx0, nx1, v00, v10), ny0]);
      if ((v10 <= 0) !== (v11 <= 0)) pts.push([nx1, lerp(ny0, ny1, v10, v11)]);
      if ((v11 <= 0) !== (v01 <= 0)) pts.push([lerp(nx1, nx0, v11, v01), ny1]);
      if ((v01 <= 0) !== (v00 <= 0)) pts.push([nx0, lerp(ny1, ny0, v01, v00)]);

      if (pts.length === 2) {
        curveSegs.push(pts[0][0], pts[0][1], pts[1][0], pts[1][1], rgb[0], rgb[1], rgb[2], 0.96, width, borderDash);
      } else if (pts.length === 4) {
        curveSegs.push(pts[0][0], pts[0][1], pts[1][0], pts[1][1], rgb[0], rgb[1], rgb[2], 0.96, width, borderDash);
        curveSegs.push(pts[2][0], pts[2][1], pts[3][0], pts[3][1], rgb[0], rgb[1], rgb[2], 0.96, width, borderDash);
      }
    }
  }
}

// ---------- 3D Geometry Sampling (Explicit, Parametric, Watertight Marching Tetrahedra) ----------

// 6 tetrahedra decomposing the unit cube [0..7]
const CUBE_TETS = [
  [0, 5, 1, 6],
  [0, 1, 2, 6],
  [0, 2, 3, 6],
  [0, 3, 7, 6],
  [0, 7, 4, 6],
  [0, 4, 5, 6],
];

const CUBE_CORNERS = [
  [0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0],
  [0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1],
];

function tintByHeight(baseRgb, zNorm) {
  // Blend gently along height (-1..1) for crisp 3D depth perception while preserving expression color
  const t = Math.max(0, Math.min(1, (zNorm + 1) * 0.5));
  const boost = 0.78 + t * 0.38;
  return [
    Math.min(1, baseRgb[0] * boost + (1 - baseRgb[0]) * t * 0.16),
    Math.min(1, baseRgb[1] * boost + (1 - baseRgb[1]) * t * 0.12),
    Math.min(1, baseRgb[2] * boost + (1 - baseRgb[2]) * (1 - t) * 0.14),
  ];
}

export function buildGraphGeometry3D(compiled, view, isDark = false) {
  const { xMin, xMax, yMin, yMax, zMin, zMax } = view;
  const xSpan = Math.max(1e-6, xMax - xMin);
  const ySpan = Math.max(1e-6, yMax - yMin);
  const zSpan = Math.max(1e-6, zMax - zMin);
  const xMid = 0.5 * (xMin + xMax);
  const yMid = 0.5 * (yMin + yMax);
  const zMid = 0.5 * (zMin + zMax);

  // Map math (x, y, z) into normalized 3D box [-1, 1]^3 (with Y up in render space = math Z!)
  // Wait: let's keep standard math Z-up in geometry (x, y, z) and orient our camera Z-up so formulas match textbooks!
  const nx = x => ((x - xMid) / (xSpan * 0.5));
  const ny = y => ((y - yMid) / (ySpan * 0.5));
  const nz = z => ((z - zMid) / (zSpan * 0.5));

  const surfaces = [];
  const lines3d = [];
  const points3d = [];
  const axisLabels3d = [];

  const pushLine3D = (x1, y1, z1, x2, y2, z2, rgb, alpha, width) => {
    lines3d.push(x1, y1, z1, x2, y2, z2, rgb[0], rgb[1], rgb[2], alpha, width);
  };

  // 1. 3D Floor Grid & Colored XYZ Axes (floating cleanly with no box walls!)
  const gridColor = isDark ? [0.68, 0.72, 0.86] : [0.36, 0.4, 0.52];
  const zFloor = zMin <= 0 && zMax >= 0 ? nz(0) : -1;
  if (view.showGrid) {
    const gridN = 8;
    for (let i = 0; i <= gridN; i++) {
      const t = -1 + (i / gridN) * 2;
      const isCenter = i === gridN / 2;
      const alpha = isCenter ? (isDark ? 0.28 : 0.24) : (isDark ? 0.14 : 0.13);
      pushLine3D(t, -1, zFloor, t, 1, zFloor, gridColor, alpha, 1.0);
      pushLine3D(-1, t, zFloor, 1, t, zFloor, gridColor, alpha, 1.0);
    }
  }

  if (view.showAxes) {
    const ox = xMin <= 0 && xMax >= 0 ? nx(0) : 0;
    const oy = yMin <= 0 && yMax >= 0 ? ny(0) : 0;
    const oz = zMin <= 0 && zMax >= 0 ? nz(0) : 0;
    const xCol = [0.88, 0.34, 0.34];
    const yCol = [0.22, 0.68, 0.44];
    const zCol = [0.46, 0.38, 0.92];
    pushLine3D(-1.08, oy, oz, 1.14, oy, oz, xCol, 0.85, 2.0);
    pushLine3D(ox, -1.08, oz, ox, 1.14, oz, yCol, 0.85, 2.0);
    pushLine3D(ox, oy, -1.08, ox, oy, 1.14, zCol, 0.85, 2.0);

    if (view.showLabels) {
      axisLabels3d.push(
        { text: `x (${formatTickNumber(xMax)})`, x: 1.22, y: oy, z: oz, color: '#e05757' },
        { text: `y (${formatTickNumber(yMax)})`, x: ox, y: 1.22, z: oz, color: '#38ad70' },
        { text: `z (${formatTickNumber(zMax)})`, x: ox, y: oy, z: 1.22, color: '#7561eb' },
      );
    }
  }

  const quality = view.surfaceQuality || 'balanced';
  const gridRes = quality === 'high' ? 68 : quality === 'fast' ? 34 : 50;
  const voxelRes = quality === 'high' ? 28 : quality === 'fast' ? 18 : 24;
  const { env, plotEntries } = compiled;

  for (const entry of plotEntries) {
    const baseRgb = parseHexColor(entry.item.color);
    const opacity = Math.max(0.15, Math.min(1, Number(entry.item.opacity) || 0.88));
    const width = Number(entry.item.lineWidth) || 2.6;
    const wantWire = view.wireframe3d || entry.item.style === 'wireframe';

    if (entry.plotKind === 'explicit_z') {
      buildExplicitSurface3D(entry, env, view, gridRes, nx, ny, nz, baseRgb, opacity, wantWire, surfaces, lines3d);
    } else if (entry.plotKind === 'parametric_surface_3d') {
      buildParametricSurface3D(entry, env, gridRes, nx, ny, nz, baseRgb, opacity, wantWire, surfaces, lines3d);
    } else if (entry.plotKind === 'implicit_3d') {
      buildImplicitSurface3D(entry, env, view, voxelRes, nx, ny, nz, baseRgb, opacity, wantWire, surfaces, lines3d);
    } else if (entry.plotKind === 'parametric_curve_3d') {
      const [tMin, tMax] = entry.item.domain || [0, Math.PI * 2];
      const steps = 320;
      const scope = Object.create(null);
      let prev = null;
      for (let i = 0; i <= steps; i++) {
        const t = tMin + (i / steps) * (tMax - tMin);
        scope.t = t;
        if (entry.restriction && !evalRestriction(entry.restriction, env, scope)) { prev = null; continue; }
        const xv = evalScalarOrArray(entry.xAst, env, scope);
        const yv = evalScalarOrArray(entry.yAst, env, scope);
        const zv = evalScalarOrArray(entry.zAst, env, scope);
        if (typeof xv === 'number' && typeof yv === 'number' && typeof zv === 'number' && Number.isFinite(xv) && Number.isFinite(yv) && Number.isFinite(zv)) {
          const cur = [nx(xv), ny(yv), nz(zv)];
          if (prev) pushLine3D(prev[0], prev[1], prev[2], cur[0], cur[1], cur[2], baseRgb, 0.98, width);
          prev = cur;
        } else {
          prev = null;
        }
      }
    } else if (entry.plotKind === 'points_value') {
      const pts = [];
      extractPointsFromValue(entry.value, pts);
      for (const coords of pts) {
        if (coords.length >= 3 && Number.isFinite(coords[0]) && Number.isFinite(coords[1]) && Number.isFinite(coords[2])) {
          points3d.push({ x: nx(coords[0]), y: ny(coords[1]), z: nz(coords[2]), r: baseRgb[0], g: baseRgb[1], b: baseRgb[2], a: 1, radius: Math.max(5, width * 2) });
        }
      }
    }
  }

  return {
    mode: '3d',
    surfaces,
    lines3d: new Float32Array(lines3d),
    points3d,
    axisLabels3d,
  };
}

function buildExplicitSurface3D(entry, env, view, res, nx, ny, nz, baseRgb, opacity, wantWire, surfaces, lines3d) {
  const { xMin, xMax, yMin, yMax, zMin, zMax } = view;
  const xSpan = xMax - xMin;
  const ySpan = yMax - yMin;
  const zSpan = zMax - zMin;
  const scope = Object.create(null);

  // Sample first point to detect array broadcasting branch count
  scope.x = 0.5 * (xMin + xMax);
  scope.y = 0.5 * (yMin + yMax);
  const probe = evalScalarOrArray(entry.ast, env, scope);
  const branchCount = Array.isArray(probe) ? Math.min(probe.length, 6) : 1;

  for (let b = 0; b < branchCount; b++) {
    const zGrid = new Float64Array((res + 1) * (res + 1));
    for (let j = 0; j <= res; j++) {
      const y = yMin + (j / res) * ySpan;
      scope.y = y;
      for (let i = 0; i <= res; i++) {
        const x = xMin + (i / res) * xSpan;
        scope.x = x;
        const ok = evalRestriction(entry.restriction, env, scope);
        const allowed = Array.isArray(ok) ? Boolean(ok[b]) : Boolean(ok);
        if (!allowed) { zGrid[j * (res + 1) + i] = NaN; continue; }
        const raw = evalScalarOrArray(entry.ast, env, scope);
        const v = Array.isArray(raw) ? raw[b] : raw;
        zGrid[j * (res + 1) + i] = (typeof v === 'number' && Number.isFinite(v)) ? v : NaN;
      }
    }

    // Vertex format (12 floats): pos(3), normal(3), uv(2), rgba(4)
    const verts = new Float32Array((res + 1) * (res + 1) * 12);
    const indices = [];
    const stride = res + 1;

    for (let j = 0; j <= res; j++) {
      const vFrac = j / res;
      const y = yMin + vFrac * ySpan;
      const yn = ny(y);
      for (let i = 0; i <= res; i++) {
        const uFrac = i / res;
        const x = xMin + uFrac * xSpan;
        const xn = nx(x);
        const idx = j * stride + i;
        const z = zGrid[idx];
        const zn = Number.isFinite(z) ? Math.max(-1.6, Math.min(1.6, nz(z))) : NaN;

        // Smooth central-difference normal in normalized space
        const zL = i > 0 ? zGrid[idx - 1] : z;
        const zR = i < res ? zGrid[idx + 1] : z;
        const zD = j > 0 ? zGrid[idx - stride] : z;
        const zU = j < res ? zGrid[idx + stride] : z;
        const dxN = (i > 0 && i < res ? 2 : 1) * (2 / res);
        const dyN = (j > 0 && j < res ? 2 : 1) * (2 / res);
        const dzdx = (Number.isFinite(zR) && Number.isFinite(zL)) ? (nz(zR) - nz(zL)) / dxN : 0;
        const dzdy = (Number.isFinite(zU) && Number.isFinite(zD)) ? (nz(zU) - nz(zD)) / dyN : 0;
        let nnx = -dzdx, nny = -dzdy, nnz = 1;
        const nLen = Math.hypot(nnx, nny, nnz) || 1;
        nnx /= nLen; nny /= nLen; nnz /= nLen;

        const c = tintByHeight(baseRgb, Number.isFinite(zn) ? zn : 0);
        const off = idx * 12;
        verts[off] = xn;
        verts[off + 1] = yn;
        verts[off + 2] = Number.isFinite(zn) ? zn : 0;
        verts[off + 3] = nnx;
        verts[off + 4] = nny;
        verts[off + 5] = nnz;
        verts[off + 6] = uFrac * 10;
        verts[off + 7] = vFrac * 10;
        verts[off + 8] = c[0];
        verts[off + 9] = c[1];
        verts[off + 10] = c[2];
        verts[off + 11] = opacity;
      }
    }

    const maxJump = zSpan * 0.9;
    for (let j = 0; j < res; j++) {
      for (let i = 0; i < res; i++) {
        const a = j * stride + i;
        const bIdx = a + 1;
        const c = a + stride;
        const d = c + 1;
        const za = zGrid[a], zb = zGrid[bIdx], zc = zGrid[c], zd = zGrid[d];
        if (!Number.isFinite(za) || !Number.isFinite(zb) || !Number.isFinite(zc) || !Number.isFinite(zd)) continue;
        const zLo = Math.min(za, zb, zc, zd);
        const zHi = Math.max(za, zb, zc, zd);
        if (zHi - zLo > maxJump) continue;
        if (zLo > zMax + zSpan * 0.6 || zHi < zMin - zSpan * 0.6) continue;
        indices.push(a, bIdx, d, a, d, c);

        if (wantWire && (i % 2 === 0 || j % 2 === 0)) {
          const oa = a * 12, ob = bIdx * 12, oc = c * 12;
          if (j % 2 === 0) lines3d.push(verts[oa], verts[oa + 1], verts[oa + 2], verts[ob], verts[ob + 1], verts[ob + 2], baseRgb[0], baseRgb[1], baseRgb[2], 0.5, 1.0);
          if (i % 2 === 0) lines3d.push(verts[oa], verts[oa + 1], verts[oa + 2], verts[oc], verts[oc + 1], verts[oc + 2], baseRgb[0], baseRgb[1], baseRgb[2], 0.5, 1.0);
        }
      }
    }

    if (indices.length > 0) {
      surfaces.push({ vertices: verts, indices: new Uint32Array(indices), opacity });
    }
  }
}

function buildParametricSurface3D(entry, env, res, nx, ny, nz, baseRgb, opacity, wantWire, surfaces, lines3d) {
  const [uMin, uMax] = entry.item.domain || [0, Math.PI * 2];
  const vMin = uMin, vMax = uMax;
  const grid = Math.min(res, 48);
  const stride = grid + 1;
  const pts = new Float64Array(stride * stride * 3);
  const valid = new Uint8Array(stride * stride);
  const scope = Object.create(null);

  for (let j = 0; j <= grid; j++) {
    scope.v = vMin + (j / grid) * (vMax - vMin);
    for (let i = 0; i <= grid; i++) {
      scope.u = uMin + (i / grid) * (uMax - uMin);
      const idx = j * stride + i;
      if (entry.restriction && !evalRestriction(entry.restriction, env, scope)) continue;
      const xv = evalScalarOrArray(entry.xAst, env, scope);
      const yv = evalScalarOrArray(entry.yAst, env, scope);
      const zv = evalScalarOrArray(entry.zAst, env, scope);
      if (typeof xv === 'number' && typeof yv === 'number' && typeof zv === 'number' && Number.isFinite(xv) && Number.isFinite(yv) && Number.isFinite(zv)) {
        pts[idx * 3] = nx(xv);
        pts[idx * 3 + 1] = ny(yv);
        pts[idx * 3 + 2] = nz(zv);
        valid[idx] = 1;
      }
    }
  }

  const verts = new Float32Array(stride * stride * 12);
  for (let j = 0; j <= grid; j++) {
    for (let i = 0; i <= grid; i++) {
      const idx = j * stride + i;
      const px = pts[idx * 3], py = pts[idx * 3 + 1], pz = pts[idx * 3 + 2];
      const iL = Math.max(0, i - 1), iR = Math.min(grid, i + 1);
      const jD = Math.max(0, j - 1), jU = Math.min(grid, j + 1);
      const a = (j * stride + iL) * 3, b = (j * stride + iR) * 3;
      const c = (jD * stride + i) * 3, d = (jU * stride + i) * 3;
      const ux = pts[b] - pts[a], uy = pts[b + 1] - pts[a + 1], uz = pts[b + 2] - pts[a + 2];
      const vx = pts[d] - pts[c], vy = pts[d + 1] - pts[c + 1], vz = pts[d + 2] - pts[c + 2];
      let nnx = uy * vz - uz * vy;
      let nny = uz * vx - ux * vz;
      let nnz = ux * vy - uy * vx;
      const nLen = Math.hypot(nnx, nny, nnz) || 1;
      nnx /= nLen; nny /= nLen; nnz /= nLen;

      const col = tintByHeight(baseRgb, pz);
      const off = idx * 12;
      verts[off] = px; verts[off + 1] = py; verts[off + 2] = pz;
      verts[off + 3] = nnx; verts[off + 4] = nny; verts[off + 5] = nnz;
      verts[off + 6] = (i / grid) * 10; verts[off + 7] = (j / grid) * 10;
      verts[off + 8] = col[0]; verts[off + 9] = col[1]; verts[off + 10] = col[2]; verts[off + 11] = opacity;
    }
  }

  const indices = [];
  for (let j = 0; j < grid; j++) {
    for (let i = 0; i < grid; i++) {
      const a = j * stride + i, b = a + 1, c = a + stride, d = c + 1;
      if (valid[a] && valid[b] && valid[c] && valid[d]) {
        indices.push(a, b, d, a, d, c);
        if (wantWire && (i % 2 === 0 || j % 2 === 0)) {
          const oa = a * 12, ob = b * 12, oc = c * 12;
          if (j % 2 === 0) lines3d.push(verts[oa], verts[oa + 1], verts[oa + 2], verts[ob], verts[ob + 1], verts[ob + 2], baseRgb[0], baseRgb[1], baseRgb[2], 0.45, 1.0);
          if (i % 2 === 0) lines3d.push(verts[oa], verts[oa + 1], verts[oa + 2], verts[oc], verts[oc + 1], verts[oc + 2], baseRgb[0], baseRgb[1], baseRgb[2], 0.45, 1.0);
        }
      }
    }
  }
  if (indices.length > 0) surfaces.push({ vertices: verts, indices: new Uint32Array(indices), opacity });
}

function buildImplicitSurface3D(entry, env, view, res, nx, ny, nz, baseRgb, opacity, wantWire, surfaces, lines3d) {
  const { xMin, xMax, yMin, yMax, zMin, zMax } = view;
  const xSpan = xMax - xMin, ySpan = yMax - yMin, zSpan = zMax - zMin;
  const s = res + 1;
  const field = new Float64Array(s * s * s);
  const scope = Object.create(null);

  const fIdx = (i, j, k) => (k * s + j) * s + i;

  for (let k = 0; k <= res; k++) {
    scope.z = zMin + (k / res) * zSpan;
    for (let j = 0; j <= res; j++) {
      scope.y = yMin + (j / res) * ySpan;
      for (let i = 0; i <= res; i++) {
        scope.x = xMin + (i / res) * xSpan;
        if (entry.restriction && !evalRestriction(entry.restriction, env, scope)) {
          field[fIdx(i, j, k)] = NaN;
          continue;
        }
        const raw = evalScalarOrArray(entry.ast, env, scope);
        const val = Array.isArray(raw) ? raw[0] : raw;
        field[fIdx(i, j, k)] = typeof val === 'number' && Number.isFinite(val) ? val : NaN;
      }
    }
  }

  // Smooth gradient normal from voxel field
  const gradAt = (px, py, pz) => {
    const gx = Math.max(0, Math.min(res - 1, Math.floor((px + 1) * 0.5 * res)));
    const gy = Math.max(0, Math.min(res - 1, Math.floor((py + 1) * 0.5 * res)));
    const gz = Math.max(0, Math.min(res - 1, Math.floor((pz + 1) * 0.5 * res)));
    const i0 = Math.max(0, gx - 1), i1 = Math.min(res, gx + 1);
    const j0 = Math.max(0, gy - 1), j1 = Math.min(res, gy + 1);
    const k0 = Math.max(0, gz - 1), k1 = Math.min(res, gz + 1);
    const dx = field[fIdx(i1, gy, gz)] - field[fIdx(i0, gy, gz)];
    const dy = field[fIdx(gx, j1, gz)] - field[fIdx(gx, j0, gz)];
    const dz = field[fIdx(gx, gy, k1)] - field[fIdx(gx, gy, k0)];
    if (!Number.isFinite(dx) || !Number.isFinite(dy) || !Number.isFinite(dz)) return [0, 0, 1];
    const len = Math.hypot(dx, dy, dz) || 1;
    return [dx / len, dy / len, dz / len];
  };

  const verts = [];
  const indices = [];
  let vertCount = 0;

  const interp = (pA, pB, vA, vB) => {
    const d = vB - vA;
    const t = Math.abs(d) < 1e-12 ? 0.5 : Math.max(0, Math.min(1, -vA / d));
    return [
      pA[0] + t * (pB[0] - pA[0]),
      pA[1] + t * (pB[1] - pA[1]),
      pA[2] + t * (pB[2] - pA[2]),
    ];
  };

  const pushTri = (p0, p1, p2) => {
    const pts = [p0, p1, p2];
    for (const p of pts) {
      const n = gradAt(p[0], p[1], p[2]);
      const c = tintByHeight(baseRgb, p[2]);
      verts.push(p[0], p[1], p[2], n[0], n[1], n[2], (p[0] + 1) * 5, (p[1] + 1) * 5, c[0], c[1], c[2], opacity);
      indices.push(vertCount++);
    }
    if (wantWire) {
      lines3d.push(p0[0], p0[1], p0[2], p1[0], p1[1], p1[2], baseRgb[0], baseRgb[1], baseRgb[2], 0.35, 1.0);
      lines3d.push(p1[0], p1[1], p1[2], p2[0], p2[1], p2[2], baseRgb[0], baseRgb[1], baseRgb[2], 0.35, 1.0);
    }
  };

  const cornerPos = new Array(8);
  const cornerVal = new Float64Array(8);

  for (let k = 0; k < res; k++) {
    for (let j = 0; j < res; j++) {
      for (let i = 0; i < res; i++) {
        let allValid = true;
        let allPos = true, allNeg = true;
        for (let c = 0; c < 8; c++) {
          const [ci, cj, ck] = CUBE_CORNERS[c];
          const val = field[fIdx(i + ci, j + cj, k + ck)];
          if (!Number.isFinite(val)) { allValid = false; break; }
          cornerVal[c] = val;
          if (val <= 0) allPos = false;
          if (val > 0) allNeg = false;
          cornerPos[c] = [
            -1 + ((i + ci) / res) * 2,
            -1 + ((j + cj) / res) * 2,
            -1 + ((k + ck) / res) * 2,
          ];
        }
        if (!allValid || allPos || allNeg) continue;

        // Decompose cell into 6 watertight tetrahedra
        for (let t = 0; t < 6; t++) {
          const tet = CUBE_TETS[t];
          const inside = [];
          const outside = [];
          for (let m = 0; m < 4; m++) {
            const ci = tet[m];
            if (cornerVal[ci] <= 0) inside.push(ci);
            else outside.push(ci);
          }
          if (inside.length === 0 || inside.length === 4) continue;
          if (inside.length === 1) {
            const a = inside[0];
            const [b, c, d] = outside;
            pushTri(
              interp(cornerPos[a], cornerPos[b], cornerVal[a], cornerVal[b]),
              interp(cornerPos[a], cornerPos[c], cornerVal[a], cornerVal[c]),
              interp(cornerPos[a], cornerPos[d], cornerVal[a], cornerVal[d]),
            );
          } else if (inside.length === 3) {
            const a = outside[0];
            const [b, c, d] = inside;
            pushTri(
              interp(cornerPos[a], cornerPos[b], cornerVal[a], cornerVal[b]),
              interp(cornerPos[a], cornerPos[d], cornerVal[a], cornerVal[d]),
              interp(cornerPos[a], cornerPos[c], cornerVal[a], cornerVal[c]),
            );
          } else {
            // 2 inside, 2 outside -> quad split into 2 triangles
            const [a, b] = inside;
            const [c, d] = outside;
            const p0 = interp(cornerPos[a], cornerPos[c], cornerVal[a], cornerVal[c]);
            const p1 = interp(cornerPos[a], cornerPos[d], cornerVal[a], cornerVal[d]);
            const p2 = interp(cornerPos[b], cornerPos[c], cornerVal[b], cornerVal[c]);
            const p3 = interp(cornerPos[b], cornerPos[d], cornerVal[b], cornerVal[d]);
            pushTri(p0, p1, p3);
            pushTri(p0, p3, p2);
          }
        }
      }
    }
  }

  if (indices.length > 0) {
    surfaces.push({ vertices: new Float32Array(verts), indices: new Uint32Array(indices), opacity });
  }
}
