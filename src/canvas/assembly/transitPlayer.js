import ItemSubset from '../ItemSubset.js';
import { CANVAS_SPACE } from '../canvasSpace.js';
import { beltEnds, sizeOf } from './assemblyModel.js';

// Draws shipped products riding the belts (assemblyModel.js shipProduct). The product is
// already in its slot; its picture is shown along the route until the ride is over, by
// a GPU move group when the GPU draws objects (wgpu/moveGroups.js), or by moving its DOM.
// Every client plays the same ride from the time it started, so someone who opens the
// canvas halfway sees the rest of it.

const ease = t => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);
const activeTransit = item => {
  const transit = item?.assemblyProduct?.transit;
  return transit && Array.isArray(transit.path) && transit.path.length >= 2 ? transit : null;
};
// The same ride, also when it arrives again as another object (a commit echoed back).
const sameRide = (a, b) => a === b || Boolean(a && b && a.start === b.start && a.duration === b.duration && a.path.length === b.path.length);

/** For each belt of a ride, whether it runs from its first end to its second ('forward'). */
export function beltDirections(transit, items, world = CANVAS_SPACE) {
  const points = transit.path.map(([x, y]) => ({ x: x * world.width, y: y * world.height }));
  const nearest = point => points.reduce((best, other, index) => (Math.hypot(other.x - point.x, other.y - point.y) < Math.hypot(points[best].x - point.x, points[best].y - point.y) ? index : best), 0);
  const directions = new Map();
  for (const id of transit.via || []) {
    if (!items[id]) continue;
    const [a, b] = beltEnds(items[id]);
    directions.set(id, nearest(a) <= nearest(b) ? 'forward' : 'reverse');
  }
  return directions;
}

/** The normalized centre of a ride at `now`, and whether it is over. */
export function transitPoint(transit, now, world = CANVAS_SPACE) {
  const points = transit.path.map(([x, y]) => ({ x: x * world.width, y: y * world.height }));
  const t = Math.min(1, Math.max(0, (now - transit.start) / transit.duration));
  const lengths = points.map((point, index) => (index ? Math.hypot(point.x - points[index - 1].x, point.y - points[index - 1].y) : 0));
  const total = lengths.reduce((sum, value) => sum + value, 0);
  let left = ease(t) * total, index = 1;
  while (index < points.length - 1 && left > lengths[index]) { left -= lengths[index]; index++; }
  const a = points[index - 1], b = points[index], part = lengths[index] ? Math.min(1, left / lengths[index]) : 1;
  return { x: (a.x + (b.x - a.x) * part) / world.width, y: (a.y + (b.y - a.y) * part) / world.height, done: t >= 1 };
}

/**
 * `groups`: MoveGroups; `gpu()`: whether the GPU draws objects now; `scene()`: the element
 * holding object DOM. `update(items)` after each change of the items. `riders(ids)` hears
 * which objects need DOM now, or null: riding ones moved by their DOM (a code raster has
 * none while it rests), and the belts under a ride, whose surface runs (the GPU draws a
 * belt at rest).
 */
export function createTransitPlayer({ groups, gpu = () => false, scene = () => null, riders = () => {}, now = () => Date.now(), request = fn => requestAnimationFrame(fn), cancel = id => cancelAnimationFrame(id), world = CANVAS_SPACE }) {
  const subset = new ItemSubset(activeTransit);
  const playing = new Map();
  let frame = 0, items = {}, told = '';
  const tell = () => {
    const needed = new Set([...playing].filter(([, entry]) => !entry.grouped).map(([id]) => id));
    if (gpu()) for (const entry of playing.values()) for (const belt of entry.transit.via || []) if (items[belt]) needed.add(belt);
    const ids = [...needed].sort(), key = ids.join('|');
    if (key === told) return;
    told = key;
    riders(ids.length ? new Set(ids) : null);
  };

  const elements = id => [...(scene()?.querySelectorAll?.(`[data-item-id="${CSS.escape(id)}"]`) || [])];
  const running = (ids, on, directions) => {
    for (const id of ids || []) for (const element of elements(id)) {
      element.classList.toggle('is-conveying', on);
      if (on && directions?.has(id)) element.dataset.beltDirection = directions.get(id);
    }
  };
  function stop(id, entry) {
    playing.delete(id);
    if (entry.grouped) { groups.set(entry.key, entry.ids, id, entry.end); groups.land(entry.key); }
    for (const element of elements(id)) element.style.translate = '';
    // A belt that still carries another product keeps running.
    const busy = new Set([...playing.values()].flatMap(other => other.transit.via || []));
    running((entry.transit.via || []).filter(belt => !busy.has(belt)), false);
  }
  function step() {
    frame = 0;
    const time = now();
    for (const [id, entry] of playing) {
      const item = items[id];
      if (!item) { stop(id, entry); continue; }
      const point = transitPoint(entry.transit, time, world), size = sizeOf(item);
      const target = { x: point.x - size.width / 2, y: point.y - size.height / 2 };
      entry.end = { x: Number(item.x) || 0, y: Number(item.y) || 0 };
      if (point.done) { stop(id, entry); continue; }
      if (gpu() && groups.set(entry.key, entry.ids, id, target)) entry.grouped = true;
      else if (entry.grouped) { groups.delete(entry.key); entry.grouped = false; }
      // Its DOM (shown when the GPU does not draw it, or a shell over the picture) goes along.
      if (!entry.grouped) {
        const translate = `${(target.x - entry.end.x) * world.width}px ${(target.y - entry.end.y) * world.height}px`;
        for (const element of elements(id)) element.style.translate = translate;
      }
      entry.directions ||= beltDirections(entry.transit, items, world);
      running(entry.transit.via, true, entry.directions);
    }
    if (playing.size) frame = request(step);
    tell();
  }

  return {
    update(next) {
      items = next || {};
      const time = now();
      const current = new Map(subset.update(items));
      for (const [id, entry] of playing) if (!sameRide(current.get(id)?.assemblyProduct?.transit, entry.source)) stop(id, entry);
      for (const [id, item] of current) {
        const transit = item.assemblyProduct.transit;
        if (playing.has(id) || time >= transit.start + transit.duration) continue;
        // A ride whose clock is far ahead of this one's still plays, from its start.
        const start = transit.start > time + 1000 ? { ...transit, start: time } : transit;
        playing.set(id, { key: `transit:${id}`, ids: new Set([id]), transit: start, source: transit, grouped: false, end: null });
      }
      if (playing.size && !frame) frame = request(step);
      // Not drawn by a move group: shown by DOM from now on (step() moves it from its first frame).
      if (!gpu()) tell();
    },
    /** Shows `id` at the start of its ride before the commit that moves it is drawn. */
    hold(id, item) {
      const transit = activeTransit(item);
      if (!transit || !gpu()) return;
      const point = transitPoint(transit, transit.start, world), size = sizeOf(item), ids = new Set([String(id)]);
      if (groups.set(`transit:${id}`, ids, String(id), { x: point.x - size.width / 2, y: point.y - size.height / 2 })) {
        playing.set(String(id), { key: `transit:${id}`, ids, transit, source: transit, grouped: true, end: { x: item.x, y: item.y } });
        if (!frame) frame = request(step);
      }
    },
    isPlaying: id => playing.has(String(id)),
    dispose() {
      if (frame) cancel(frame);
      frame = 0;
      for (const [id, entry] of [...playing]) stop(id, entry);
      tell();
    },
  };
}
