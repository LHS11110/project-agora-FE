export const GRAPH_ROLE = 'graph';
export const MAX_GRAPH_EXPRESSIONS = 32;

// Desmos-inspired high-contrast mathematical curve & surface palette
export const GRAPH_COLORS = [
  '#7c5ce6', // FreLog violet
  '#2d70b3', // Desmos blue
  '#c74440', // Desmos crimson
  '#388c46', // Desmos emerald
  '#fa7e19', // Desmos orange
  '#0f9d9a', // Teal
  '#d63384', // Magenta
  '#6042a6', // Deep indigo
];

export const DEFAULT_GRAPH_VIEW = Object.freeze({
  xMin: -6.5,
  xMax: 6.5,
  yMin: -4.8,
  yMax: 4.8,
  zMin: -4,
  zMax: 4,
  yaw: 0.72,
  pitch: 0.56,
  distance: 15,
  showAxes: true,
  showGrid: true,
  showLabels: true,
  polarGrid: false,
  edgeFade: true,
  wireframe3d: false,
  surfaceQuality: 'balanced',
});

export const GRAPH_PRESETS = [
  {
    id: 'calculus-2d',
    label: '미분·적분 곡선 (2D)',
    mode: '2d',
    view: { xMin: -5.5, xMax: 5.5, yMin: -4, yMax: 4 },
    expressions: [
      { id: 'e1', latex: 'f(x) = sin(x) + 0.35 * cos(2x)', color: '#7c5ce6', visible: true, lineWidth: 2.6, style: 'solid' },
      { id: 'e2', latex: "y = f'(x)", color: '#2d70b3', visible: true, lineWidth: 2.0, style: 'dashed' },
      { id: 'e3', latex: 'int(f(t), t, 0, pi)', color: '#388c46', visible: true, lineWidth: 2.0, opacity: 0.28, style: 'solid' },
    ],
  },
  {
    id: 'piecewise-array-2d',
    label: '조건부·배열 함수 (2D)',
    mode: '2d',
    view: { xMin: -6, xMax: 6, yMin: -4.5, yMax: 4.5 },
    expressions: [
      { id: 'e1', latex: 'k = [-1.5, -0.5, 0.5, 1.5]', color: '#2d70b3', visible: true, lineWidth: 2.0, style: 'solid' },
      { id: 'e2', latex: 'y = {x < 0: sin(x + k), x <= 3: 0.3 * x^2 + k, 2.7 + k}', color: '#7c5ce6', visible: true, lineWidth: 2.3, style: 'solid' },
      { id: 'e3', latex: '[(t, 0.3 * t^2) for t = [0...3]]', color: '#c74440', visible: true, lineWidth: 2.5, style: 'solid' },
    ],
  },
  {
    id: 'implicit-polar-2d',
    label: '음함수·부등식·극좌표 (2D)',
    mode: '2d',
    view: { xMin: -5, xMax: 5, yMin: -4, yMax: 4 },
    expressions: [
      { id: 'e1', latex: 'x^2 + y^2 <= 6', color: '#7c5ce6', visible: true, lineWidth: 2.0, opacity: 0.2, style: 'solid' },
      { id: 'e2', latex: 'r = 2.2 + cos(5 * theta)', color: '#c74440', visible: true, lineWidth: 2.4, style: 'solid' },
      { id: 'e3', latex: '(x^2 + y^2 - 1)^3 = x^2 * y^3', color: '#fa7e19', visible: true, lineWidth: 2.2, style: 'solid' },
    ],
  },
  {
    id: 'wave-3d',
    label: '3D 파동 곡면',
    mode: '3d',
    view: { xMin: -5, xMax: 5, yMin: -5, yMax: 5, zMin: -3, zMax: 3, yaw: 0.72, pitch: 0.56, distance: 15 },
    expressions: [
      { id: 'e1', latex: 'a = 1.4', color: '#2d70b3', visible: true, slider: { min: 0.4, max: 3, step: 0.1 } },
      { id: 'e2', latex: 'z = a * sin(sqrt(x^2 + y^2)) / (0.6 + 0.25 * sqrt(x^2 + y^2))', color: '#7c5ce6', visible: true, opacity: 0.9, style: 'solid' },
    ],
  },
  {
    id: 'torus-3d',
    label: '3D 음함수 토러스 + 공간곡선',
    mode: '3d',
    view: { xMin: -4, xMax: 4, yMin: -4, yMax: 4, zMin: -3, zMax: 3, yaw: 0.65, pitch: 0.52, distance: 13 },
    expressions: [
      { id: 'e1', latex: '(sqrt(x^2 + y^2) - 2.1)^2 + z^2 = 0.55', color: '#2d70b3', visible: true, opacity: 0.88, style: 'solid' },
      { id: 'e2', latex: '(2.1 * cos(t), 2.1 * sin(t), 0.9 * sin(3 * t))', color: '#fa7e19', visible: true, lineWidth: 3.0, style: 'solid', domain: [0, 6.2832] },
    ],
  },
  {
    id: 'parametric-3d',
    label: '3D 조건부·편미분 곡면',
    mode: '3d',
    view: { xMin: -4, xMax: 4, yMin: -4, yMax: 4, zMin: -3, zMax: 3, yaw: 0.82, pitch: 0.48, distance: 14 },
    expressions: [
      { id: 'e1', latex: 'f(x, y) = 0.25 * (x^2 - y^2) * exp(-0.08 * (x^2 + y^2))', color: '#7c5ce6', visible: true, opacity: 0.85, style: 'solid' },
      { id: 'e2', latex: 'z = {x^2 + y^2 <= 12: f(x, y)}', color: '#7c5ce6', visible: true, opacity: 0.88, style: 'solid' },
      { id: 'e3', latex: 'z = d/dx(f(x, y)) - 1.6', color: '#0f9d9a', visible: true, opacity: 0.72, style: 'solid' },
    ],
  },
];

export const isGraphObject = item => item?.kind === 'shape' && item.runtimeRole === GRAPH_ROLE;

export function normalizeGraphView(view) {
  const src = view && typeof view === 'object' ? view : {};
  const num = (key, fallback, min = -1e6, max = 1e6) => {
    const v = Number(src[key]);
    return Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : fallback;
  };
  let xMin = num('xMin', DEFAULT_GRAPH_VIEW.xMin);
  let xMax = num('xMax', DEFAULT_GRAPH_VIEW.xMax);
  if (xMax <= xMin + 1e-6) { xMin = DEFAULT_GRAPH_VIEW.xMin; xMax = DEFAULT_GRAPH_VIEW.xMax; }
  let yMin = num('yMin', DEFAULT_GRAPH_VIEW.yMin);
  let yMax = num('yMax', DEFAULT_GRAPH_VIEW.yMax);
  if (yMax <= yMin + 1e-6) { yMin = DEFAULT_GRAPH_VIEW.yMin; yMax = DEFAULT_GRAPH_VIEW.yMax; }
  let zMin = num('zMin', DEFAULT_GRAPH_VIEW.zMin);
  let zMax = num('zMax', DEFAULT_GRAPH_VIEW.zMax);
  if (zMax <= zMin + 1e-6) { zMin = DEFAULT_GRAPH_VIEW.zMin; zMax = DEFAULT_GRAPH_VIEW.zMax; }
  return {
    xMin,
    xMax,
    yMin,
    yMax,
    zMin,
    zMax,
    yaw: num('yaw', DEFAULT_GRAPH_VIEW.yaw, -100, 100),
    pitch: num('pitch', DEFAULT_GRAPH_VIEW.pitch, -1.52, 1.52),
    distance: num('distance', DEFAULT_GRAPH_VIEW.distance, 3, 80),
    showAxes: src.showAxes !== false,
    showGrid: src.showGrid !== false,
    showLabels: src.showLabels !== false,
    polarGrid: src.polarGrid === true,
    edgeFade: src.edgeFade !== false,
    wireframe3d: src.wireframe3d === true,
    surfaceQuality: ['fast', 'balanced', 'high'].includes(src.surfaceQuality) ? src.surfaceQuality : 'balanced',
  };
}

export function normalizeGraphExpression(expr, index = 0) {
  const src = expr && typeof expr === 'object' ? expr : {};
  const id = typeof src.id === 'string' && src.id.trim() ? src.id.trim().slice(0, 64) : `e${index + 1}`;
  const color = typeof src.color === 'string' && /^#[0-9a-f]{3,8}$/i.test(src.color)
    ? src.color
    : GRAPH_COLORS[index % GRAPH_COLORS.length];
  const out = {
    id,
    latex: typeof src.latex === 'string' ? src.latex.slice(0, 1000) : '',
    color,
    visible: src.visible !== false,
    lineWidth: Number.isFinite(Number(src.lineWidth)) ? Math.max(0.5, Math.min(12, Number(src.lineWidth))) : 2.4,
    opacity: Number.isFinite(Number(src.opacity)) ? Math.max(0, Math.min(1, Number(src.opacity))) : 0.88,
    style: ['solid', 'dashed', 'dotted', 'wireframe'].includes(src.style) ? src.style : 'solid',
  };
  if (Array.isArray(src.domain) && src.domain.length === 2 && Number.isFinite(Number(src.domain[0])) && Number.isFinite(Number(src.domain[1]))) {
    out.domain = [Number(src.domain[0]), Number(src.domain[1])];
  }
  if (src.slider && typeof src.slider === 'object' && Number.isFinite(Number(src.slider.min)) && Number.isFinite(Number(src.slider.max))) {
    out.slider = {
      min: Number(src.slider.min),
      max: Number(src.slider.max),
      step: Number.isFinite(Number(src.slider.step)) && Number(src.slider.step) >= 0 ? Number(src.slider.step) : 0.1,
    };
  }
  return out;
}

export function newGraphObject(mode = '2d') {
  const preset = mode === '3d' ? GRAPH_PRESETS[3] : GRAPH_PRESETS[0];
  return {
    graphMode: preset.mode,
    graphExpressions: preset.expressions.map((e, i) => normalizeGraphExpression(e, i)),
    graphView: normalizeGraphView(preset.view),
    shadowEnabled: false,
  };
}

export function validGraphItem(item) {
  if (!item || item.kind !== 'shape' || item.runtimeRole !== GRAPH_ROLE) return false;
  if (item.graphMode != null && !['2d', '3d'].includes(item.graphMode)) return false;
  if (item.graphExpressions != null) {
    if (!Array.isArray(item.graphExpressions) || item.graphExpressions.length > MAX_GRAPH_EXPRESSIONS) return false;
    if (JSON.stringify(item.graphExpressions).length > 65536) return false;
    const allowed = new Set(['id', 'latex', 'color', 'visible', 'lineWidth', 'opacity', 'style', 'domain', 'slider']);
    for (const entry of item.graphExpressions) {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return false;
      for (const k of Object.keys(entry)) if (!allowed.has(k)) return false;
      if (typeof entry.id !== 'string' || !entry.id || entry.id.length > 64) return false;
      if (typeof entry.latex !== 'string' || entry.latex.length > 1000) return false;
      if (entry.color != null && (typeof entry.color !== 'string' || entry.color.length > 32)) return false;
      if (entry.visible != null && typeof entry.visible !== 'boolean') return false;
      if (entry.lineWidth != null && (!Number.isFinite(entry.lineWidth) || entry.lineWidth < 0.5 || entry.lineWidth > 12)) return false;
      if (entry.opacity != null && (!Number.isFinite(entry.opacity) || entry.opacity < 0 || entry.opacity > 1)) return false;
      if (entry.style != null && !['solid', 'dashed', 'dotted', 'wireframe'].includes(entry.style)) return false;
      if (entry.domain != null) {
        if (!Array.isArray(entry.domain) || entry.domain.length !== 2 || !Number.isFinite(entry.domain[0]) || !Number.isFinite(entry.domain[1])) return false;
      }
      if (entry.slider != null) {
        if (typeof entry.slider !== 'object' || Array.isArray(entry.slider) || !Number.isFinite(entry.slider.min) || !Number.isFinite(entry.slider.max)) return false;
        if (entry.slider.step != null && (!Number.isFinite(entry.slider.step) || entry.slider.step < 0)) return false;
      }
    }
  }
  if (item.graphView != null) {
    if (typeof item.graphView !== 'object' || Array.isArray(item.graphView)) return false;
    if (JSON.stringify(item.graphView).length > 2048) return false;
    const nums = new Set(['xMin', 'xMax', 'yMin', 'yMax', 'zMin', 'zMax', 'yaw', 'pitch', 'distance']);
    const bools = new Set(['showAxes', 'showGrid', 'showLabels', 'polarGrid', 'edgeFade', 'wireframe3d']);
    for (const [k, v] of Object.entries(item.graphView)) {
      if (nums.has(k)) { if (typeof v !== 'number' || !Number.isFinite(v)) return false; }
      else if (bools.has(k)) { if (typeof v !== 'boolean') return false; }
      else if (k === 'surfaceQuality') { if (!['fast', 'balanced', 'high'].includes(v)) return false; }
      else return false;
    }
  }
  return true;
}
