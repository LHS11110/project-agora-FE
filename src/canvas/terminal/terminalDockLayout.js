export const MGMT_TERMINAL_STORAGE_KEY = 'frelog_canvas_mgmt_terminal_v1';
export const TERMINAL_DOCK_POSITIONS = ['bottom', 'left', 'right', 'top', 'floating'];

export const DEFAULT_TERMINAL_DOCK_LAYOUT = Object.freeze({
  dock: 'bottom',
  bottomHeight: 280,
  topHeight: 250,
  leftWidth: 420,
  rightWidth: 440,
  floating: { x: 160, y: 120, width: 640, height: 380 },
  maximized: false,
});

const MIN_PANEL_WIDTH = 280;
const MIN_PANEL_HEIGHT = 180;
const EDGE_MARGIN = 14;
const TOP_SAFE_INSET = 104;

function clamp(value, min, max) {
  const safeMax = Math.max(min, max);
  return Math.max(min, Math.min(safeMax, value));
}

export function clampDockSize(dock, value, viewport = { width: 1440, height: 900 }) {
  const vw = Math.max(320, Number(viewport?.width) || 1440);
  const vh = Math.max(360, Number(viewport?.height) || 900);
  const num = Number(value);
  if (!Number.isFinite(num)) {
    if (dock === 'bottom') return DEFAULT_TERMINAL_DOCK_LAYOUT.bottomHeight;
    if (dock === 'top') return DEFAULT_TERMINAL_DOCK_LAYOUT.topHeight;
    if (dock === 'left') return DEFAULT_TERMINAL_DOCK_LAYOUT.leftWidth;
    if (dock === 'right') return DEFAULT_TERMINAL_DOCK_LAYOUT.rightWidth;
    return DEFAULT_TERMINAL_DOCK_LAYOUT.bottomHeight;
  }
  if (dock === 'left' || dock === 'right') {
    const min = Math.min(MIN_PANEL_WIDTH, vw - EDGE_MARGIN * 2);
    const max = Math.max(min, vw - 220);
    return Math.round(clamp(num, min, max));
  }
  const min = Math.min(MIN_PANEL_HEIGHT, vh - TOP_SAFE_INSET - EDGE_MARGIN);
  const max = Math.max(min, vh - TOP_SAFE_INSET - 110);
  return Math.round(clamp(num, min, max));
}

export function clampFloatingRect(rect, viewport = { width: 1440, height: 900 }) {
  const vw = Math.max(320, Number(viewport?.width) || 1440);
  const vh = Math.max(360, Number(viewport?.height) || 900);
  const minW = Math.min(320, vw - EDGE_MARGIN * 2);
  const minH = Math.min(200, vh - TOP_SAFE_INSET - EDGE_MARGIN);
  const width = Math.round(clamp(Number(rect?.width) || DEFAULT_TERMINAL_DOCK_LAYOUT.floating.width, minW, vw - EDGE_MARGIN * 2));
  const height = Math.round(clamp(Number(rect?.height) || DEFAULT_TERMINAL_DOCK_LAYOUT.floating.height, minH, vh - EDGE_MARGIN * 2));
  const x = Math.round(clamp(Number(rect?.x) ?? DEFAULT_TERMINAL_DOCK_LAYOUT.floating.x, EDGE_MARGIN, Math.max(EDGE_MARGIN, vw - width - EDGE_MARGIN)));
  const y = Math.round(clamp(Number(rect?.y) ?? DEFAULT_TERMINAL_DOCK_LAYOUT.floating.y, EDGE_MARGIN, Math.max(EDGE_MARGIN, vh - height - EDGE_MARGIN)));
  return { x, y, width, height };
}

export function normalizeTerminalDockLayout(raw, viewport) {
  const dock = TERMINAL_DOCK_POSITIONS.includes(raw?.dock) ? raw.dock : DEFAULT_TERMINAL_DOCK_LAYOUT.dock;
  return {
    dock,
    bottomHeight: clampDockSize('bottom', raw?.bottomHeight ?? DEFAULT_TERMINAL_DOCK_LAYOUT.bottomHeight, viewport),
    topHeight: clampDockSize('top', raw?.topHeight ?? DEFAULT_TERMINAL_DOCK_LAYOUT.topHeight, viewport),
    leftWidth: clampDockSize('left', raw?.leftWidth ?? DEFAULT_TERMINAL_DOCK_LAYOUT.leftWidth, viewport),
    rightWidth: clampDockSize('right', raw?.rightWidth ?? DEFAULT_TERMINAL_DOCK_LAYOUT.rightWidth, viewport),
    floating: clampFloatingRect(raw?.floating || DEFAULT_TERMINAL_DOCK_LAYOUT.floating, viewport),
    maximized: Boolean(raw?.maximized),
  };
}

export function readTerminalDockLayout(storage = globalThis.localStorage, viewport) {
  let parsed = null;
  try {
    const raw = storage?.getItem?.(MGMT_TERMINAL_STORAGE_KEY);
    parsed = raw ? JSON.parse(raw) : null;
  } catch {
    parsed = null;
  }
  return normalizeTerminalDockLayout(parsed, viewport);
}

export function saveTerminalDockLayout(layout, storage = globalThis.localStorage) {
  try {
    storage?.setItem?.(MGMT_TERMINAL_STORAGE_KEY, JSON.stringify(normalizeTerminalDockLayout(layout)));
  } catch {
    // Ignore disabled or full storage.
  }
}

export function computeDockStyle(layout, viewport = { width: 1440, height: 900 }) {
  const normalized = normalizeTerminalDockLayout(layout, viewport);
  if (normalized.maximized) {
    return {
      left: `${EDGE_MARGIN}px`,
      right: `${EDGE_MARGIN}px`,
      top: `${EDGE_MARGIN}px`,
      bottom: `${EDGE_MARGIN}px`,
    };
  }
  if (normalized.dock === 'bottom') {
    return {
      left: `${EDGE_MARGIN}px`,
      right: `${EDGE_MARGIN}px`,
      bottom: `${EDGE_MARGIN}px`,
      height: `${normalized.bottomHeight}px`,
    };
  }
  if (normalized.dock === 'top') {
    return {
      left: `${EDGE_MARGIN}px`,
      right: `${EDGE_MARGIN}px`,
      top: `${TOP_SAFE_INSET}px`,
      height: `${normalized.topHeight}px`,
    };
  }
  if (normalized.dock === 'left') {
    return {
      left: `${EDGE_MARGIN}px`,
      top: `${TOP_SAFE_INSET}px`,
      bottom: `${EDGE_MARGIN}px`,
      width: `${normalized.leftWidth}px`,
    };
  }
  if (normalized.dock === 'right') {
    return {
      right: `${EDGE_MARGIN}px`,
      top: `${TOP_SAFE_INSET}px`,
      bottom: `${EDGE_MARGIN}px`,
      width: `${normalized.rightWidth}px`,
    };
  }
  return {
    left: `${normalized.floating.x}px`,
    top: `${normalized.floating.y}px`,
    width: `${normalized.floating.width}px`,
    height: `${normalized.floating.height}px`,
  };
}
