// Points a connector must pass through, in order, chosen by clicking empty space while
// connecting (connector field `waypoints`). Each one is kept relative to its two objects:
// `t` is where it lies along the line between their centres (0 at the start, 1 at the
// end) and `x`/`y` its offset from that spot, in normalized canvas units. So the line goes
// through the clicked points as drawn, follows when both objects move together, and a
// point near one object follows that object more than the other.
export const MAX_WAYPOINTS = 32;

const round = value => Math.round(value * 1e6) / 1e6;

/** The centre a waypoint is measured from: the object's own fields, the same on every client. */
export function waypointAnchor(item) {
  if (item?.kind === 'stroke' && Array.isArray(item.points) && item.points.length) {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const point of item.points) {
      minX = Math.min(minX, Number(point.x) || 0); maxX = Math.max(maxX, Number(point.x) || 0);
      minY = Math.min(minY, Number(point.y) || 0); maxY = Math.max(maxY, Number(point.y) || 0);
    }
    return { x: (minX + maxX) / 2, y: (minY + maxY) / 2 };
  }
  return { x: (Number(item?.x) || 0) + (Number(item?.width) || 0) / 2, y: (Number(item?.y) || 0) + (Number(item?.height) || 0) / 2 };
}

export function validWaypoints(value) {
  return Array.isArray(value) && value.length >= 1 && value.length <= MAX_WAYPOINTS
    && value.every(point => point && typeof point === 'object' && !Array.isArray(point) && Object.keys(point).length === 3
      && [point.t, point.x, point.y].every(Number.isFinite) && point.t >= 0 && point.t <= 1 && Math.abs(point.x) <= 100 && Math.abs(point.y) <= 100);
}

/** Stores normalized canvas points (in order) for a connector from `fromItem` to `toItem`. */
export function encodeWaypoints(fromItem, toItem, points) {
  const a = waypointAnchor(fromItem), b = waypointAnchor(toItem);
  const dx = b.x - a.x, dy = b.y - a.y, length = dx * dx + dy * dy;
  return points.slice(0, MAX_WAYPOINTS).map(point => {
    const t = length > 1e-12 ? Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / length)) : 0.5;
    return { t: round(t), x: round(point.x - (a.x + dx * t)), y: round(point.y - (a.y + dy * t)) };
  });
}

/** Normalized canvas points of a connector's waypoints, or null when it has none. */
export function decodeWaypoints(item, items) {
  if (!validWaypoints(item?.waypoints)) return null;
  const fromItem = items?.[item.from], toItem = items?.[item.to];
  if (!fromItem || !toItem) return null;
  const a = waypointAnchor(fromItem), b = waypointAnchor(toItem);
  return item.waypoints.map(({ t, x, y }) => ({ x: a.x + (b.x - a.x) * t + x, y: a.y + (b.y - a.y) * t + y }));
}

/** The patch that moves waypoint `index` to `point` (normalized). */
export function waypointFromPointer(item, items, point, index) {
  const points = decodeWaypoints(item, items);
  if (!points || !Number.isInteger(index) || index < 0 || index >= points.length) return {};
  points[index] = { x: point.x, y: point.y };
  return { waypoints: encodeWaypoints(items[item.from], items[item.to], points) };
}

/**
 * The points between two attachment points: a smooth curve through the waypoints, straight
 * segments, or right angles, after the connector's routing style. `sampleCurve` draws a curve
 * through its knots (controlPoints.js sampleControlCurve).
 */
export function waypointPath(start, waypoints, end, routing, sampleCurve) {
  const knots = [start, ...waypoints, end];
  if (routing === 'straight') return knots;
  if (routing === 'orthogonal') {
    const points = [knots[0]];
    for (let index = 1; index < knots.length; index++) {
      const a = points.at(-1), b = knots[index];
      // Alternate the first leg's axis, starting along the longer one.
      if (Math.abs(a.x - b.x) > 0.5 && Math.abs(a.y - b.y) > 0.5) points.push(Math.abs(b.x - a.x) >= Math.abs(b.y - a.y) ? { x: b.x, y: a.y } : { x: a.x, y: b.y });
      points.push(b);
    }
    return points;
  }
  return sampleCurve(knots);
}
