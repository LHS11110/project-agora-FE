/**
 * Moving around in a graph: which part of the coordinates it shows (`graphView`),
 * changed by dragging and zooming. Distances are in pixels of the object's own box.
 */
const FOV = (38 * Math.PI) / 180, LIMIT = 1e6, MIN_SPAN = 1e-4, MIN_RELATIVE_SPAN = 1e-4;
const AXES = [['xMin', 'xMax'], ['yMin', 'yMax'], ['zMin', 'zMax']];
const finite = (value, fallback) => (Number.isFinite(Number(value)) && value != null ? Number(value) : fallback);
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

/** The 3D camera: it looks at the middle of the box that holds the visible coordinates. */
export function graphCamera(view) {
  return {
    fov: FOV,
    yaw: finite(view?.yaw, 0.72),
    pitch: clamp(finite(view?.pitch, 0.56), -1.48, 1.48),
    distance: clamp(finite(view?.distance, 15) * 0.28, 3.2, 40),
  };
}

// Moves one axis by a share of its visible range, keeping the range.
function shifted(view, [low, high], share) {
  const span = view[high] - view[low];
  const start = clamp(view[low] + share * span, -LIMIT, LIMIT - span);
  return { [low]: start, [high]: start + span };
}

/** The view after the content was dragged by (dx, dy). */
export function panGraphView(view, mode, dx, dy, width, height) {
  if (mode !== '3d') {
    return { ...view, ...shifted(view, AXES[0], -dx / Math.max(1, width)), ...shifted(view, AXES[1], dy / Math.max(1, height)) };
  }
  // The box spans -1..1 on each axis. Sideways follows the pointer; up and down moves along
  // the ground, or along z when the ground is seen edge-on.
  const { fov, yaw, pitch, distance } = graphCamera(view);
  const unit = (2 * distance * Math.tan(fov / 2)) / Math.max(1, height);
  const side = dx * unit, up = -dy * unit, tilt = Math.sin(pitch);
  const edgeOn = Math.abs(tilt) < 0.2, away = edgeOn ? 0 : up / tilt;
  const move = [-Math.sin(yaw) * side - Math.cos(yaw) * away, Math.cos(yaw) * side - Math.sin(yaw) * away, edgeOn ? up / Math.cos(pitch) : 0];
  return Object.assign({ ...view }, ...AXES.map((axis, index) => shifted(view, axis, -move[index] / 2)));
}

export const orbitGraphView = (view, dx, dy) => {
  const turn = Math.PI * 2, yaw = (graphCamera(view).yaw - dx * 0.01) % turn;
  return { ...view, yaw, pitch: clamp(graphCamera(view).pitch + dy * 0.01, -1.45, 1.45) };
};

/**
 * The view showing `factor` times as much (below 1: closer). `at`: the point that stays
 * where it is, as shares of the box from its top left (2D; 3D keeps its middle).
 */
export function zoomGraphView(view, mode, factor, at = null) {
  if (!Number.isFinite(factor) || factor <= 0) return view;
  const axes = mode === '3d' ? AXES : AXES.slice(0, 2);
  const keep = mode === '3d' || !at ? [0.5, 0.5, 0.5] : [clamp(at.u, 0, 1), 1 - clamp(at.v, 0, 1)];
  // One factor for every axis: limits must not distort the graph.
  let scale = factor;
  for (const [low, high] of axes) {
    const span = view[high] - view[low], middle = Math.abs(view[high] + view[low]) / 2;
    if (factor < 1) scale = Math.max(scale, Math.min(1, Math.max(MIN_SPAN, middle * MIN_RELATIVE_SPAN) / span));
    else scale = Math.min(scale, Math.max(1, LIMIT / span));
  }
  const next = { ...view };
  axes.forEach(([low, high], index) => {
    const span = view[high] - view[low], point = view[low] + keep[index] * span, size = span * scale;
    const start = clamp(point - keep[index] * size, -LIMIT, LIMIT - size);
    next[low] = start; next[high] = start + size;
  });
  return next;
}

export function wheelZoomFactor(event) {
  const pixels = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 240 : 1);
  return Math.exp(clamp(pixels, -240, 240) * 0.0015);
}

/**
 * Where `event` is inside `element`, in the element's own pixels: the canvas may be
 * zoomed and the object turned by `rotation` degrees.
 */
export function pointInGraph(event, element, rotation = 0) {
  const rect = element.getBoundingClientRect(), width = element.offsetWidth || 1, height = element.offsetHeight || 1;
  const angle = ((Number(rotation) || 0) * Math.PI) / 180, cos = Math.cos(angle), sin = Math.sin(angle);
  const scale = rect.width / (width * Math.abs(cos) + height * Math.abs(sin)) || 1;
  const x = (event.clientX - rect.left - rect.width / 2) / scale, y = (event.clientY - rect.top - rect.height / 2) / scale;
  return { x: x * cos + y * sin + width / 2, y: y * cos - x * sin + height / 2, width, height };
}

/**
 * Where the editor goes: beside the graph where there is room, else over its edge, always
 * inside `area`. All are rectangles on the screen; `size` is the editor's.
 */
export function placeGraphPanel(graph, size, area, gap = 12) {
  const right = graph.right + gap, left = graph.left - gap - size.width;
  const x = right + size.width <= area.right ? right : left >= area.left ? left : Math.max(area.left, area.right - size.width);
  return { left: Math.round(x), top: Math.round(Math.max(area.top, Math.min(graph.top, area.bottom - size.height))) };
}
