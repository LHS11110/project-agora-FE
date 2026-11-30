// Placement assistant: while objects are dragged, snap the moving box to the edges and centers of
// nearby objects and to equal gaps between neighbors, and describe the guides to draw.
// Boxes are axis-aligned { minX, minY, maxX, maxY } in world pixels (normalized × CANVAS_SPACE).

export const GUIDE_SNAP_PX = 6;
export const GUIDE_CANDIDATE_LIMIT = 300;
// Positions are rounded to whole world pixels after snapping, so guides tolerate that rounding.
export const GUIDE_EPSILON_PX = 0.6;

const AXES = {
  x: { lo: 'minX', hi: 'maxX', crossLo: 'minY', crossHi: 'maxY' },
  y: { lo: 'minY', hi: 'maxY', crossLo: 'minX', crossHi: 'maxX' },
};

const lines = (box, { lo, hi }) => [box[lo], (box[lo] + box[hi]) / 2, box[hi]];
const overlapsCross = (a, b, { crossLo, crossHi }) => a[crossLo] < b[crossHi] && a[crossHi] > b[crossLo];
const shift = (box, dx, dy) => ({ minX: box.minX + dx, minY: box.minY + dy, maxX: box.maxX + dx, maxY: box.maxY + dy });

export function boxFromBounds(bounds, space) {
  return { minX: bounds.minX * space.width, minY: bounds.minY * space.height, maxX: bounds.maxX * space.width, maxY: bounds.maxY * space.height };
}

export function unionBoxes(boxes) {
  let result = null;
  for (const box of boxes) {
    if (!box) continue;
    result = result
      ? { minX: Math.min(result.minX, box.minX), minY: Math.min(result.minY, box.minY), maxX: Math.max(result.maxX, box.maxX), maxY: Math.max(result.maxY, box.maxY) }
      : { ...box };
  }
  return result;
}

/** Neighbors of `moving` in its row (x) or column (y), nearest first on each side. */
function neighbors(moving, candidates, axis, slack) {
  const { lo, hi } = axis;
  const band = candidates.filter(box => overlapsCross(box, moving, axis));
  const before = band.filter(box => box[hi] <= moving[lo] + slack).sort((a, b) => b[hi] - a[hi]);
  const after = band.filter(box => box[lo] >= moving[hi] - slack).sort((a, b) => a[lo] - b[lo]);
  // The next box beyond a neighbor, in that neighbor's own row, for "continue the spacing" patterns.
  const beyond = (anchor, side) => {
    const list = candidates.filter(box => box !== anchor && overlapsCross(box, anchor, axis)
      && (side < 0 ? box[hi] <= anchor[lo] : box[lo] >= anchor[hi]));
    return list.sort((a, b) => side < 0 ? b[hi] - a[hi] : a[lo] - b[lo])[0] || null;
  };
  return { before: before[0] || null, after: after[0] || null, beyond };
}

/** Smallest offset (or null) along one axis that aligns an edge/center or equalizes a gap. */
function axisOffset(moving, candidates, axis, threshold) {
  let best = null;
  const consider = offset => { if (Math.abs(offset) <= threshold && (best === null || Math.abs(offset) < Math.abs(best))) best = offset; };
  const own = lines(moving, axis);
  for (const box of candidates) for (const target of lines(box, axis)) for (const line of own) consider(target - line);

  const { lo, hi } = axis;
  const size = moving[hi] - moving[lo];
  const { before, after, beyond } = neighbors(moving, candidates, axis, threshold);
  if (before && after) {
    const target = (before[hi] + after[lo] - size) / 2;
    if (target >= before[hi]) consider(target - moving[lo]);
  }
  if (before) {
    const previous = beyond(before, -1);
    if (previous) { const gap = before[lo] - previous[hi]; if (gap > 0) consider(before[hi] + gap - moving[lo]); }
  }
  if (after) {
    const next = beyond(after, 1);
    if (next) { const gap = next[lo] - after[hi]; if (gap > 0) consider(after[lo] - gap - moving[hi]); }
  }
  return best;
}

/** Guides for a box that is already in place: shared lines and equal gaps. */
export function describeGuides(box, candidates, epsilon) {
  const alignments = [];
  for (const [name, axis] of Object.entries(AXES)) {
    const merged = new Map();
    const own = lines(box, axis);
    for (const other of candidates) {
      for (const target of lines(other, axis)) {
        if (!own.some(line => Math.abs(line - target) <= epsilon)) continue;
        const key = Math.round(target / Math.max(epsilon, 1e-6));
        const span = merged.get(key) || { axis: name, position: target, start: box[axis.crossLo], end: box[axis.crossHi] };
        span.start = Math.min(span.start, other[axis.crossLo]);
        span.end = Math.max(span.end, other[axis.crossHi]);
        merged.set(key, span);
      }
    }
    alignments.push(...merged.values());
  }

  const gaps = [];
  for (const [name, axis] of Object.entries(AXES)) {
    const { lo, hi, crossLo, crossHi } = axis;
    const { before, after, beyond } = neighbors(box, candidates, axis, epsilon);
    const segment = (a, b) => ({ axis: name, start: a[hi], end: b[lo], cross: (Math.max(a[crossLo], b[crossLo]) + Math.min(a[crossHi], b[crossHi])) / 2 });
    const same = (a, b) => a > epsilon && Math.abs(a - b) <= epsilon;
    const gapBefore = before ? box[lo] - before[hi] : null;
    const gapAfter = after ? after[lo] - box[hi] : null;
    const found = [];
    if (before && after && same(gapBefore, gapAfter)) found.push(segment(before, box), segment(box, after));
    const previous = before && beyond(before, -1);
    if (previous && same(gapBefore, before[lo] - previous[hi])) found.push(segment(previous, before), segment(before, box));
    const next = after && beyond(after, 1);
    if (next && same(gapAfter, next[lo] - after[hi])) found.push(segment(box, after), segment(after, next));
    const seen = new Set();
    for (const gap of found) { const key = `${gap.start}:${gap.end}`; if (!seen.has(key)) { seen.add(key); gaps.push(gap); } }
  }
  return { alignments, gaps };
}

/**
 * Resolves a drag: `moving` is the dragged box at its unsnapped position. Returns the extra
 * offset to apply (world px) and the guides for the snapped position.
 */
export function resolveAlignment(moving, candidates, threshold) {
  if (!moving || !candidates.length || !(threshold > 0)) return { dx: 0, dy: 0, alignments: [], gaps: [] };
  const dx = axisOffset(moving, candidates, AXES.x, threshold) ?? 0;
  const dy = axisOffset(moving, candidates, AXES.y, threshold) ?? 0;
  const snapped = shift(moving, dx, dy);
  return { dx, dy, ...describeGuides(snapped, candidates, Math.max(threshold / 10, GUIDE_EPSILON_PX)) };
}

/** Keeps the nearest candidates so a crowded canvas stays cheap per pointer move. */
export function nearestCandidates(moving, boxes, limit = GUIDE_CANDIDATE_LIMIT) {
  if (boxes.length <= limit) return boxes;
  const cx = (moving.minX + moving.maxX) / 2, cy = (moving.minY + moving.maxY) / 2;
  const distance = box => Math.hypot((box.minX + box.maxX) / 2 - cx, (box.minY + box.maxY) / 2 - cy);
  return boxes.map(box => [distance(box), box]).sort((a, b) => a[0] - b[0]).slice(0, limit).map(([, box]) => box);
}

/** Tiny external store so only the overlay re-renders while guides change during a drag. */
export function createGuideStore() {
  const empty = { alignments: [], gaps: [], scale: 1 };
  let state = empty;
  const listeners = new Set();
  return {
    getSnapshot: () => state,
    subscribe: listener => { listeners.add(listener); return () => listeners.delete(listener); },
    set(next) {
      if (!next.alignments.length && !next.gaps.length && state === empty) return;
      state = next.alignments.length || next.gaps.length ? next : empty;
      listeners.forEach(listener => listener());
    },
    clear() { if (state !== empty) { state = empty; listeners.forEach(listener => listener()); } },
  };
}
