import { moveAnchor } from '../sync/liveMove.js';

// Objects that move together are drawn moving by the GPU, not by changing them.
//
// Each group is a set of ids, one of them its anchor, and where that anchor is shown
// now (`target`, normalized world coordinates). The renderer tags the group's objects
// once (WgpuSceneBatcher) and from then on moves them all with one uniform write per
// frame (set_group_offset), however many there are. Nothing else on the page changes
// while they move: no item, no React render, no re-rasterization.
//
// The offset drawn is `target` minus where the anchor was when the layer last sent its
// scene to the GPU. So a group needs no care when the move is committed: the commit
// moves the items, the next scene has them there, and the same target now means a
// zero offset. Until that scene is on the GPU, the old one is still offset.
//
// Sources: someone else's drag (useServerCanvas live moves), a committed move easing
// in (`ease`), and this user's drag, which stays on the layer's own path (group 1).

export const MOVE_GROUP_SLOTS = 64;
const FIRST_SHARED_SLOT = 2;

export class MoveGroups {
  constructor() {
    this.groups = new Map(); this.listeners = new Set(); this.version = 0; this.frame = 0;
  }
  /** Shows `ids` moved so that `anchorId` is at `target`. False when no slot is free. */
  set(key, ids, anchorId, target) {
    if (!ids?.size || anchorId == null || !target) { this.delete(key); return false; }
    let group = this.groups.get(key);
    if (!group || group.ids !== ids || group.anchorId !== anchorId) {
      const slot = group?.slot ?? this.freeSlot();
      if (!slot) return false;
      group = { key, slot, ids, anchorId: String(anchorId), target: { x: target.x, y: target.y } };
      this.groups.set(key, group); this.version++;
    } else if (group.target.x === target.x && group.target.y === target.y) return true;
    else group.target = { x: target.x, y: target.y };
    this.emit(); return true;
  }
  /**
   * Shows `ids` posed: moved by `pose.dx, pose.dy` world pixels, scaled by `pose.scale`
   * and turned by `pose.turn` (radians, 0 if left out) about each object's centre and drawn
   * at `pose.alpha` (an animation, not a move).
   */
  pose(key, ids, pose) {
    if (!ids?.size || !pose) { this.delete(key); return false; }
    let group = this.groups.get(key);
    if (!group || group.ids !== ids) {
      const slot = group?.slot ?? this.freeSlot();
      if (!slot) return false;
      group = { key, slot, ids, anchorId: null, pose, target: pose };
      this.groups.set(key, group); this.version++;
    } else {
      const was = group.pose;
      if (was.dx === pose.dx && was.dy === pose.dy && was.scale === pose.scale && was.alpha === pose.alpha && (was.turn || 0) === (pose.turn || 0)) return true;
      group.pose = group.target = pose;
    }
    this.emit(); return true;
  }
  delete(key) { const group = this.groups.get(key); if (group) { clearTimeout(group.landingTimer); this.groups.delete(key); this.version++; this.emit(); } }
  /**
   * The move is over and committed (or abandoned): keep showing it until the page shows
   * the items where it put them (settle()), then let go. Letting go at once would draw
   * the objects back where they were for the frames until the commit is on screen.
   */
  land(key, timeoutMs = 3000) {
    const group = this.groups.get(key);
    if (!group || group.landing) return;
    group.landing = true;
    group.landingTimer = setTimeout(() => this.delete(key), timeoutMs);
    group.landingTimer?.unref?.();
  }
  /** Lets go of landed groups whose anchor `items` (what the page draws) has at the
   * target, within half a world pixel (drags are reported to a tenth of one). */
  settle(items, world = { width: 1600, height: 1000 }) {
    for (const group of [...this.groups.values()]) {
      if (!group.landing) continue;
      const at = moveAnchor(items?.[group.anchorId]);
      if (!at || (Math.abs(at.x - group.target.x) * world.width < .5 && Math.abs(at.y - group.target.y) * world.height < .5)) this.delete(group.key);
    }
  }
  has(key) { return this.groups.has(key); }
  freeSlot() {
    const used = new Set([...this.groups.values()].map(group => group.slot));
    for (let slot = FIRST_SHARED_SLOT; slot < MOVE_GROUP_SLOTS; slot++) if (!used.has(slot)) return slot;
    return 0;
  }
  get list() { return [...this.groups.values()]; }
  /** Ids some group shows moved. */
  movingIds() {
    let ids = null;
    for (const group of this.groups.values()) for (const id of group.ids) (ids ||= new Set()).add(id);
    return ids;
  }
  subscribe(listener) { this.listeners.add(listener); return () => this.listeners.delete(listener); }
  emit() { this.frame++; for (const listener of this.listeners) listener(); }
  /**
   * A committed move of `ids` by (dx, dy) eases in from where they were: the anchor
   * starts at its old place and arrives at the new one. `items`: the items after the
   * commit. Returns false (shown at once) when no slot is free.
   */
  ease(ids, dx, dy, items, { duration = 180, now = () => performance.now(), request = fn => requestAnimationFrame(fn) } = {}) {
    const set = ids instanceof Set ? ids : new Set(ids);
    let anchorId = null, end = null;
    for (const id of set) { end = moveAnchor(items?.[id]); if (end) { anchorId = id; break; } }
    if (!end || (!dx && !dy)) return false;
    const key = `ease:${++this.eased}`, began = now();
    const at = t => ({ x: end.x - dx * (1 - t), y: end.y - dy * (1 - t) });
    if (!this.set(key, set, anchorId, at(0))) return false;
    const tick = () => {
      if (!this.groups.has(key)) return;
      const t = Math.min(1, (now() - began) / duration), eased = 1 - (1 - t) ** 3;
      if (t >= 1) { this.set(key, set, anchorId, end); this.land(key); return; }
      this.set(key, set, anchorId, at(eased)); request(tick);
    };
    request(tick);
    return true;
  }
  eased = 0;
}

/** Whether any of `ids` is in `collection` (a Map, a Set or an item snapshot), cached per pair. */
const overlapCache = new WeakMap();
export function overlaps(ids, collection, size = collection?.size ?? 0) {
  if (!ids?.size || !collection) return false;
  let byCollection = overlapCache.get(ids);
  if (!byCollection) overlapCache.set(ids, byCollection = new WeakMap());
  const cached = byCollection.get(collection);
  if (cached && cached.size === size) return cached.value;
  let value = false;
  const has = collection instanceof Map || collection instanceof Set ? id => collection.has(id) : id => collection[id] !== undefined;
  // Walk the smaller side.
  if (collection instanceof Map || collection instanceof Set) {
    if (collection.size < ids.size) { for (const id of collection.keys()) if (ids.has(id)) { value = true; break; } }
    else for (const id of ids) if (has(id)) { value = true; break; }
  } else for (const id of ids) if (has(id)) { value = true; break; }
  byCollection.set(collection, { size, value });
  return value;
}

/** World-pixel offset of `group` drawn over a scene sent with the anchor at `from`. */
export function groupOffset(group, from, world) {
  if (group?.pose) return { dx: group.pose.dx, dy: group.pose.dy };
  if (!from || !group?.target) return { dx: 0, dy: 0 };
  return { dx: (group.target.x - from.x) * world.width, dy: (group.target.y - from.y) * world.height };
}

export { moveAnchor };

/**
 * Selections larger than this are not outlined object by object (each outline is a
 * re-rasterized picture, and a selected stroke leaves the GPU for the 2D painter):
 * their box is drawn instead (MoveVectorOverlay).
 */
export const OUTLINE_SELECTION_LIMIT = 300;

/** Normalized box around `ids` from the spatial index, or null. */
export function selectionBox(ids, index) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const id of ids) {
    const bounds = index?.entries?.get(String(id))?.bounds;
    if (!bounds) continue;
    if (bounds.minX < minX) minX = bounds.minX; if (bounds.minY < minY) minY = bounds.minY;
    if (bounds.maxX > maxX) maxX = bounds.maxX; if (bounds.maxY > maxY) maxY = bounds.maxY;
  }
  return minX <= maxX ? { minX, minY, maxX, maxY } : null;
}
