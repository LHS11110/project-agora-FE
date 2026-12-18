import { createId } from '../canvasIds.js';

export const CAD_ROLE = 'cad-3d';
export const MAX_CAD_SHAPES = 96;
export const MAX_CAD_GROUP_DEPTH = 6;
export const CAD_SNAP_STEPS = [0.1, 0.25, 0.5, 1, 2, 5];

export const CAD_COLORS = [
  '#e84c3d', // Tinkercad Red
  '#f39c12', // Orange
  '#f1c40f', // Yellow
  '#2ecc71', // Green
  '#1abc9c', // Teal
  '#3498db', // Blue
  '#7c5ce6', // Purple
  '#e84393', // Pink
  '#95a5a6', // Cool Gray
  '#34495e', // Slate
  '#ecf0f1', // Off-White
  '#d35400', // Terracotta
];

export const CAD_SHAPE_CATALOG = [
  { type: 'box', label: '상자', defaultColor: '#e84c3d', size: [20, 20, 20], params: { bevel: 0 } },
  { type: 'cylinder', label: '원기둥', defaultColor: '#f39c12', size: [20, 20, 20], params: { sides: 24 } },
  { type: 'sphere', label: '구', defaultColor: '#3498db', size: [20, 20, 20], params: { sides: 20 } },
  { type: 'cone', label: '원뿔', defaultColor: '#7c5ce6', size: [20, 20, 20], params: { sides: 24, topRadius: 0 } },
  { type: 'roof', label: '지붕', defaultColor: '#2ecc71', size: [20, 20, 12], params: {} },
  { type: 'wedge', label: '쐐기', defaultColor: '#1abc9c', size: [20, 20, 20], params: {} },
  { type: 'pyramid', label: '피라미드', defaultColor: '#f1c40f', size: [20, 20, 20], params: { sides: 4 } },
  { type: 'torus', label: '토러스', defaultColor: '#e84393', size: [26, 26, 8], params: { sides: 24, tube: 0.26 } },
  { type: 'half-sphere', label: '반구', defaultColor: '#2ecc71', size: [20, 20, 10], params: { sides: 20 } },
  { type: 'polygon', label: '다각기둥', defaultColor: '#3498db', size: [22, 22, 16], params: { sides: 6 } },
  { type: 'tube', label: '튜브', defaultColor: '#f39c12', size: [24, 24, 14], params: { sides: 24, wall: 0.25 } },
  { type: 'star', label: '별', defaultColor: '#f1c40f', size: [24, 24, 8], params: { points: 5, innerRatio: 0.45 } },
];

export const CAD_SHAPE_TYPES = new Set(CAD_SHAPE_CATALOG.map(s => s.type));
export const CAD_CATALOG_BY_TYPE = Object.fromEntries(CAD_SHAPE_CATALOG.map(s => [s.type, s]));

export const DEFAULT_CAD_VIEW = Object.freeze({
  yaw: -0.78,
  pitch: 0.56,
  distance: 145,
  target: [0, 0, 10],
  ortho: false,
  gridSize: 200,
  snapGrid: 1,
  showGrid: true,
  workplaneZ: 0,
});

export const CAD_PRESETS = [
  {
    id: 'keychain',
    label: '네임택 키링 (CSG 홀)',
    view: { yaw: -0.78, pitch: 0.54, distance: 125, target: [0, 0, 8], ortho: false },
    shapes: () => [
      {
        id: createId(),
        type: 'group',
        name: '키링 베이스',
        mode: 'solid',
        color: '#3498db',
        multicolor: false,
        pos: [0, 0, 0],
        size: [56, 24, 6],
        rot: [0, 0, 0],
        children: [
          {
            id: createId(),
            type: 'box',
            name: '몸체',
            mode: 'solid',
            color: '#3498db',
            pos: [0, 0, 0],
            size: [56, 24, 6],
            rot: [0, 0, 0],
            params: { bevel: 1.5 },
          },
          {
            id: createId(),
            type: 'cylinder',
            name: '고리 구멍',
            mode: 'hole',
            color: '#95a5a6',
            pos: [-20, 0, -2],
            size: [9, 9, 12],
            rot: [0, 0, 0],
            params: { sides: 20 },
          },
        ],
      },
      {
        id: createId(),
        type: 'star',
        name: '별 장식',
        mode: 'solid',
        color: '#f1c40f',
        pos: [10, 0, 6],
        size: [16, 16, 4],
        rot: [0, 0, 0],
        params: { points: 5, innerRatio: 0.45 },
      },
      {
        id: createId(),
        type: 'torus',
        name: '키링 링',
        mode: 'solid',
        color: '#e84c3d',
        pos: [-29, 0, 1],
        size: [16, 16, 4],
        rot: [0, 0, 0],
        params: { sides: 20, tube: 0.24 },
      },
    ],
  },
  {
    id: 'house',
    label: '미니 하우스 (CSG)',
    view: { yaw: -0.72, pitch: 0.48, distance: 135, target: [0, 0, 14], ortho: false },
    shapes: () => [
      {
        id: createId(),
        type: 'group',
        name: '집 본체',
        mode: 'solid',
        color: '#ecf0f1',
        multicolor: false,
        pos: [0, 0, 0],
        size: [36, 30, 22],
        rot: [0, 0, 0],
        children: [
          { id: createId(), type: 'box', name: '외벽', mode: 'solid', color: '#ecf0f1', pos: [0, 0, 0], size: [36, 30, 22], rot: [0, 0, 0], params: { bevel: 0.6 } },
          { id: createId(), type: 'box', name: '출입구 구멍', mode: 'hole', color: '#95a5a6', pos: [0, -14, 0], size: [10, 8, 14], rot: [0, 0, 0], params: { bevel: 0 } },
          { id: createId(), type: 'box', name: '창문 구멍', mode: 'hole', color: '#95a5a6', pos: [17, 0, 8], size: [8, 10, 8], rot: [0, 0, 0], params: { bevel: 0 } },
        ],
      },
      { id: createId(), type: 'roof', name: '지붕', mode: 'solid', color: '#e84c3d', pos: [0, 0, 22], size: [40, 34, 15], rot: [0, 0, 0], params: {} },
      { id: createId(), type: 'box', name: '굴뚝', mode: 'solid', color: '#d35400', pos: [10, 7, 26], size: [6, 6, 12], rot: [0, 0, 0], params: { bevel: 0.4 } },
    ],
  },
  {
    id: 'gear-ring',
    label: '기계 브래킷 (CSG)',
    view: { yaw: -0.82, pitch: 0.58, distance: 130, target: [0, 0, 10], ortho: false },
    shapes: () => [
      {
        id: createId(),
        type: 'group',
        name: '플랜지 링',
        mode: 'solid',
        color: '#1abc9c',
        multicolor: false,
        pos: [0, 0, 0],
        size: [44, 44, 12],
        rot: [0, 0, 0],
        children: [
          { id: createId(), type: 'polygon', name: '육각 몸체', mode: 'solid', color: '#1abc9c', pos: [0, 0, 0], size: [44, 44, 12], rot: [0, 0, 0], params: { sides: 6 } },
          { id: createId(), type: 'cylinder', name: '중심 축 구멍', mode: 'hole', color: '#95a5a6', pos: [0, 0, -2], size: [20, 20, 16], rot: [0, 0, 0], params: { sides: 24 } },
        ],
      },
      { id: createId(), type: 'cylinder', name: '볼트 1', mode: 'solid', color: '#f39c12', pos: [16, 0, 12], size: [6, 6, 6], rot: [0, 0, 0], params: { sides: 16 } },
      { id: createId(), type: 'cylinder', name: '볼트 2', mode: 'solid', color: '#f39c12', pos: [-16, 0, 12], size: [6, 6, 6], rot: [0, 0, 0], params: { sides: 16 } },
    ],
  },
  {
    id: 'blank',
    label: '빈 작업평면',
    view: { yaw: -0.78, pitch: 0.56, distance: 145, target: [0, 0, 8], ortho: false },
    shapes: () => [],
  },
];

export const isCadObject = item => item?.kind === 'shape' && item.runtimeRole === CAD_ROLE;

export function snapValue(value, step = 1) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  const s = Number(step);
  if (!(s > 0)) return Math.round(n * 100) / 100;
  return Math.round(Math.round(n / s) * s * 1000) / 1000;
}

const clamp = (v, min, max, fallback) => {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
};

function normalizeVec3(vec, fallback, min, max) {
  const src = Array.isArray(vec) ? vec : fallback;
  return [
    clamp(src[0], min, max, fallback[0]),
    clamp(src[1], min, max, fallback[1]),
    clamp(src[2], min, max, fallback[2]),
  ];
}

function normalizeParams(type, raw = {}) {
  const base = CAD_CATALOG_BY_TYPE[type]?.params || {};
  const src = raw && typeof raw === 'object' ? raw : {};
  const out = {};
  if ('sides' in base || 'sides' in src) {
    const minSides = type === 'pyramid' || type === 'polygon' ? 3 : 8;
    const maxSides = type === 'pyramid' ? 8 : type === 'polygon' ? 12 : 48;
    out.sides = Math.round(clamp(src.sides ?? base.sides ?? 24, minSides, maxSides, base.sides ?? 24));
  }
  if ('bevel' in base || 'bevel' in src) {
    out.bevel = Math.round(clamp(src.bevel ?? base.bevel ?? 0, 0, 6, 0) * 10) / 10;
  }
  if ('topRadius' in base || 'topRadius' in src) {
    out.topRadius = Math.round(clamp(src.topRadius ?? base.topRadius ?? 0, 0, 1, 0) * 100) / 100;
  }
  if ('tube' in base || 'tube' in src) {
    out.tube = Math.round(clamp(src.tube ?? base.tube ?? 0.26, 0.08, 0.48, 0.26) * 100) / 100;
  }
  if ('wall' in base || 'wall' in src) {
    out.wall = Math.round(clamp(src.wall ?? base.wall ?? 0.25, 0.08, 0.45, 0.25) * 100) / 100;
  }
  if ('points' in base || 'points' in src) {
    out.points = Math.round(clamp(src.points ?? base.points ?? 5, 4, 10, 5));
  }
  if ('innerRatio' in base || 'innerRatio' in src) {
    out.innerRatio = Math.round(clamp(src.innerRatio ?? base.innerRatio ?? 0.45, 0.18, 0.82, 0.45) * 100) / 100;
  }
  return out;
}

export function normalizeCadShape(raw, index = 0, depth = 0) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const isGroup = src.type === 'group' && depth < MAX_CAD_GROUP_DEPTH && Array.isArray(src.children) && src.children.length > 0;
  const type = isGroup ? 'group' : (CAD_SHAPE_TYPES.has(src.type) ? src.type : 'box');
  const catalog = CAD_CATALOG_BY_TYPE[type];
  const color = typeof src.color === 'string' && /^#[0-9a-f]{6}$/i.test(src.color)
    ? src.color
    : (catalog?.defaultColor || CAD_COLORS[index % CAD_COLORS.length]);
  const base = {
    id: typeof src.id === 'string' && src.id.trim() ? src.id.slice(0, 48) : createId(),
    type,
    name: typeof src.name === 'string' && src.name.trim()
      ? src.name.trim().slice(0, 60)
      : (isGroup ? `그룹 ${index + 1}` : (catalog?.label || '도형')),
    mode: src.mode === 'hole' ? 'hole' : 'solid',
    color,
    pos: normalizeVec3(src.pos, [0, 0, 0], -250, 250),
    size: normalizeVec3(src.size, catalog?.size || [20, 20, 20], 1, 200),
    rot: normalizeVec3(src.rot, [0, 0, 0], -360, 360),
    mirror: [Boolean(src.mirror?.[0]), Boolean(src.mirror?.[1]), Boolean(src.mirror?.[2])],
    locked: Boolean(src.locked),
    hidden: Boolean(src.hidden),
  };
  if (isGroup) {
    base.multicolor = Boolean(src.multicolor);
    base.children = src.children
      .slice(0, 32)
      .map((child, ci) => normalizeCadShape(child, ci, depth + 1));
  } else {
    base.params = normalizeParams(type, src.params);
  }
  return base;
}

export function createCadShape(type = 'box', overrides = {}) {
  const safeType = CAD_SHAPE_TYPES.has(type) ? type : 'box';
  const catalog = CAD_CATALOG_BY_TYPE[safeType];
  return normalizeCadShape({
    id: createId(),
    type: safeType,
    name: catalog.label,
    mode: 'solid',
    color: catalog.defaultColor,
    pos: [0, 0, 0],
    size: [...catalog.size],
    rot: [0, 0, 0],
    params: { ...catalog.params },
    ...overrides,
  });
}

export function normalizeCadView(raw) {
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const snap = CAD_SNAP_STEPS.includes(Number(src.snapGrid)) ? Number(src.snapGrid) : DEFAULT_CAD_VIEW.snapGrid;
  return {
    yaw: clamp(src.yaw, -Math.PI * 4, Math.PI * 4, DEFAULT_CAD_VIEW.yaw),
    pitch: clamp(src.pitch, -1.52, 1.52, DEFAULT_CAD_VIEW.pitch),
    distance: clamp(src.distance, 30, 500, DEFAULT_CAD_VIEW.distance),
    target: normalizeVec3(src.target, DEFAULT_CAD_VIEW.target, -200, 200),
    ortho: Boolean(src.ortho),
    gridSize: Math.round(clamp(src.gridSize, 80, 400, DEFAULT_CAD_VIEW.gridSize)),
    snapGrid: snap,
    showGrid: src.showGrid !== false,
    workplaneZ: clamp(src.workplaneZ, -100, 100, 0),
  };
}

export function newCadObject(presetId = 'keychain') {
  const preset = CAD_PRESETS.find(p => p.id === presetId) || CAD_PRESETS[0];
  return {
    cadShapes: preset.shapes().map((s, i) => normalizeCadShape(s, i)),
    cadView: normalizeCadView(preset.view),
  };
}

function validShapeNode(shape, depth = 0) {
  if (!shape || typeof shape !== 'object' || Array.isArray(shape) || depth > MAX_CAD_GROUP_DEPTH) return false;
  if (typeof shape.id !== 'string' || !shape.id || shape.id.length > 48) return false;
  if (shape.type !== 'group' && !CAD_SHAPE_TYPES.has(shape.type)) return false;
  if (shape.mode != null && shape.mode !== 'solid' && shape.mode !== 'hole') return false;
  if (shape.color != null && (typeof shape.color !== 'string' || !/^#[0-9a-f]{6}$/i.test(shape.color))) return false;
  for (const key of ['pos', 'size', 'rot']) {
    if (shape[key] != null) {
      if (!Array.isArray(shape[key]) || shape[key].length !== 3 || shape[key].some(v => !Number.isFinite(Number(v)))) return false;
    }
  }
  if (shape.size && shape.size.some(v => Number(v) <= 0)) return false;
  if (shape.type === 'group') {
    if (!Array.isArray(shape.children) || shape.children.length === 0 || shape.children.length > 32) return false;
    return shape.children.every(child => validShapeNode(child, depth + 1));
  }
  return true;
}

export function validCadItem(item) {
  if (!item || typeof item !== 'object') return false;
  if (item.cadShapes != null) {
    if (!Array.isArray(item.cadShapes) || item.cadShapes.length > MAX_CAD_SHAPES) return false;
    if (JSON.stringify(item.cadShapes).length > 131072) return false;
    for (const shape of item.cadShapes) {
      if (!validShapeNode(shape, 0)) return false;
    }
  }
  if (item.cadView != null) {
    if (typeof item.cadView !== 'object' || Array.isArray(item.cadView)) return false;
    if (JSON.stringify(item.cadView).length > 2048) return false;
    for (const key of ['yaw', 'pitch', 'distance', 'gridSize', 'snapGrid', 'workplaneZ']) {
      if (item.cadView[key] != null && !Number.isFinite(Number(item.cadView[key]))) return false;
    }
    if (item.cadView.target != null && (!Array.isArray(item.cadView.target) || item.cadView.target.length !== 3 || item.cadView.target.some(v => !Number.isFinite(Number(v))))) return false;
  }
  return true;
}
