import { CANVAS_SPACE } from '../canvasSpace.js';

// While someone drags objects, everyone else sees them move. The broker relays only
// ephemeral messages (cursor, laser, presence), and a cursor message already goes out
// with every pointer move, so the preview rides on it as a field `m`:
//
//   { s: 7, i: ['id-a', 'id-b'], a: [310, -42.5], d: [120.5, -40] }   drag 7 begins
//   { s: 7, d: [126, -41.5] }                                         later: offset only
//   { s: 7, d: [130, -42], e: 1 }                                     released here
//   { s: 7, d: [0, 0], e: 1, c: 1 }                                   cancelled
//
// `d` is the offset from where the drag started, `a` where the first id started; both
// in world pixels (CANVAS_SPACE) to a tenth of a pixel. The ids go out in chunks small
// enough for the broker's 64 KiB relay limit, and again every LIVE_MOVE_ID_REPEAT_MS for
// anyone who joined meanwhile.
//
// The preview changes no data: the release still commits one translate operation. A
// viewer draws the first id at a + d and moves the rest with it, measured from where
// its own server copy has that id. Once the release commits there, the preview is
// empty, whichever of the relay and the commit (separate sockets) arrives first.
//
// A drag of more than LIVE_MOVE_MAX_IDS objects is sent as a vector instead: the
// selection's bounds where the drag started and the count, with the same offsets.
//
//   { s: 8, b: [100, 80, 1500, 920], n: 1000000, d: [12, -3] }
//
// Viewers draw that box moving and an arrow from where it started (MoveVectorOverlay);
// the objects arrive with the commit. `b` and `n` go with every id round (smaller drags
// carry them too) so a viewer can always draw where the drag is.

export const LIVE_MOVE_ID_REPEAT_MS = 2000;
export const LIVE_MOVE_ID_CHUNK = 1000;
export const LIVE_MOVE_MAX_IDS = 10000;
// A viewer drops a preview whose drag stopped reporting (the dragger left or lost the
// connection), and a released one whose commit never arrived.
export const LIVE_MOVE_STALE_MS = 5000;
export const LIVE_MOVE_RELEASE_MS = 4000;
const MAX_COORDINATE = 1e8;

const tenth = value => Math.round(value * 10) / 10;
const validId = id => typeof id === 'string' && id.length > 0 && id.length <= 128;
const validPair = pair => Array.isArray(pair) && pair.length === 2 && pair.every(value => Number.isFinite(value) && Math.abs(value) <= MAX_COORDINATE);

/** Where translateItem() moves an item from: its position, or a stroke's first point. */
export function moveAnchor(item) {
  const point = item?.kind === 'stroke' ? item.points?.[0] : item;
  return point ? { x: Number(point.x) || 0, y: Number(point.y) || 0 } : null;
}

/** The dragging side: what the next cursor message should carry, if anything. */
export class LiveMoveSender {
  constructor({ world = CANVAS_SPACE, now = () => performance.now() } = {}) {
    Object.assign(this, { world, now });
    this.seq = 0; this.active = null; this.onChange = null; this.canSee = null;
  }
  /** `anchor`: where ids[0] starts (normalized, as moveAnchor() gives it). `bounds`:
   * the moving objects' normalized box, for a drag too large to send by id. */
  begin(ids, anchor, bounds = null) {
    const vector = ids.length > LIVE_MOVE_MAX_IDS;
    const unique = vector ? [] : [...new Set(ids.map(String))].filter(validId);
    const box = bounds && [bounds.minX, bounds.minY, bounds.maxX, bounds.maxY].every(Number.isFinite)
      ? [tenth(bounds.minX * this.world.width), tenth(bounds.minY * this.world.height), tenth(bounds.maxX * this.world.width), tenth(bounds.maxY * this.world.height)] : null;
    if ((!unique.length && !(vector && box)) || !anchor || !Number.isFinite(anchor.x) || !Number.isFinite(anchor.y)) { this.active = null; return; }
    this.seq = (this.seq % 65535) + 1;
    this.active = { s: this.seq, ids: unique, all: ids, count: ids.length, box, anchor: [tenth(anchor.x * this.world.width), tenth(anchor.y * this.world.height)],
      dx: 0, dy: 0, chunk: 0, idsAt: -Infinity, dirty: false, ended: false, cancelled: false };
  }
  update(dx, dy) {
    const move = this.active;
    if (!move || move.ended || !Number.isFinite(dx) || !Number.isFinite(dy)) return;
    if (move.dx === dx && move.dy === dy) return;
    move.dx = dx; move.dy = dy; move.dirty = true;
    this.onChange?.(false);
  }
  /** Released at (dx, dy), or cancelled: the objects stay where they started. */
  end(dx = this.active?.dx, dy = this.active?.dy, cancelled = false) {
    const move = this.active;
    if (!move || move.ended) return;
    // Nobody was told about a drag that never moved.
    if (move.idsAt === -Infinity && !move.dirty) { this.active = null; return; }
    Object.assign(move, cancelled ? { dx: 0, dy: 0 } : { dx: Number(dx) || 0, dy: Number(dy) || 0 }, { ended: true, cancelled, dirty: true });
    this.onChange?.(true);
  }
  /** Every moving id, also those of a drag sent as a vector. */
  get ids() { return this.active?.all || []; }
  get sequence() { return this.active?.s ?? 0; }
  /** The `m` field for the message being sent now, or null. Nothing changes until commit(). */
  peek(at = this.now()) {
    const move = this.active;
    if (!move || !move.dirty) return null;
    const m = { s: move.s, d: [tenth(move.dx * this.world.width), tenth(move.dy * this.world.height)] };
    if (!move.ended && (move.chunk > 0 || at - move.idsAt >= LIVE_MOVE_ID_REPEAT_MS)) {
      if (move.ids.length) m.i = move.ids.slice(move.chunk * LIVE_MOVE_ID_CHUNK, (move.chunk + 1) * LIVE_MOVE_ID_CHUNK);
      if (move.chunk === 0) { m.a = move.anchor; if (move.box) { m.b = move.box; m.n = move.count; } }
    }
    if (move.ended) { m.e = 1; if (move.cancelled) m.c = 1; }
    return m;
  }
  /** `m` from peek() reached the broker. */
  commit(m, at = this.now()) {
    const move = this.active;
    if (!m || !move || m.s !== move.s) return;
    if (m.e) { this.active = null; return; }
    if (m.i) {
      move.chunk += 1;
      if (move.chunk * LIVE_MOVE_ID_CHUNK >= move.ids.length) { move.chunk = 0; move.idsAt = at; }
    } else if (m.a) move.idsAt = at;
    // Ids still to send go out with the next message, even if the pointer rests.
    move.dirty = move.chunk > 0;
    if (move.dirty) this.onChange?.(false);
  }
}

/**
 * The viewing side: one preview per dragging peer. What is shown eases toward the
 * latest report, so 30 Hz reports draw as smooth motion.
 */
export class LiveMoveReceiver {
  /** `position(id)`: the normalized moveAnchor() of the server copy of `id`, or null. */
  constructor({ world = CANVAS_SPACE, now = () => performance.now(), position = () => null } = {}) {
    Object.assign(this, { world, now, position });
    this.peers = new Map();
  }
  /** Returns true when what should be shown may have changed. */
  receive(peer, m) {
    const peerId = peer?.peer_id;
    if (!peerId || !m || typeof m !== 'object' || !Number.isSafeInteger(m.s) || !validPair(m.d)) return false;
    let move = this.peers.get(peerId);
    if (!move || move.s !== m.s) {
      // A new drag. Its first reports may be missed (this viewer joined late): wait for ids.
      move = { s: m.s, anchorId: null, start: null, ids: new Set(), list: null, target: null, shown: null, ended: false, at: 0, box: null, count: 0 };
      this.peers.set(peerId, move);
    }
    move.at = this.now();
    if (m.c) { this.peers.delete(peerId); return true; }
    if (Array.isArray(m.b) && m.b.length === 4 && validPair(m.b.slice(0, 2)) && validPair(m.b.slice(2)) && validPair(m.a)) {
      move.box = { minX: m.b[0] / this.world.width, minY: m.b[1] / this.world.height, maxX: m.b[2] / this.world.width, maxY: m.b[3] / this.world.height };
      move.count = Number.isSafeInteger(m.n) && m.n > 0 ? m.n : 0;
      if (!move.start) move.start = { x: m.a[0] / this.world.width, y: m.a[1] / this.world.height };
    }
    if (Array.isArray(m.i)) {
      if (validPair(m.a) && validId(m.i[0])) { move.anchorId = m.i[0]; move.start = { x: m.a[0] / this.world.width, y: m.a[1] / this.world.height }; }
      // A new set (not the same one grown) when ids arrive: a renderer that tagged the
      // old one sees that it changed.
      let added = null;
      for (const id of m.i) {
        if (move.ids.size + (added?.length || 0) >= LIVE_MOVE_MAX_IDS) break;
        if (validId(id) && !move.ids.has(id)) (added ||= []).push(id);
      }
      if (added) { move.ids = new Set([...move.ids, ...added]); move.list = null; }
    }
    if (m.e) move.ended = true;
    if (!move.start) return false;
    move.target = { x: move.start.x + m.d[0] / this.world.width, y: move.start.y + m.d[1] / this.world.height };
    // The first position drawn for a drag is shown as is, and so is the release, which
    // is where the commit puts the objects; positions between are eased toward.
    if (!move.shown || move.ended) move.shown = { ...move.target };
    return true;
  }
  drop(peerId) { return this.peers.delete(peerId); }
  /** Ids some preview currently moves. */
  movingIds() {
    let ids = null;
    for (const move of this.peers.values()) if (move.shown && move.ids.size) for (const id of move.ids) (ids ||= new Set()).add(id);
    return ids;
  }
  /** Advances easing and expiry. */
  step(at = this.now()) {
    let changed = false, animating = false;
    const px = this.world.width, py = this.world.height;
    for (const [peerId, move] of this.peers) {
      if (at - move.at > (move.ended ? LIVE_MOVE_RELEASE_MS : LIVE_MOVE_STALE_MS)) { this.peers.delete(peerId); changed = true; continue; }
      if (!move.target) continue;
      const ex = move.target.x - move.shown.x, ey = move.target.y - move.shown.y;
      if (ex || ey) {
        // Within a quarter of a world pixel: arrive. Otherwise close 60% of the gap a frame.
        if (Math.abs(ex * px) < .25 && Math.abs(ey * py) < .25) move.shown = { ...move.target };
        else { move.shown = { x: move.shown.x + ex * .6, y: move.shown.y + ey * .6 }; animating = true; }
        changed = true;
      } else if (move.ended) {
        // Released and shown at rest: done once the server copy is there too.
        const at = this.position(move.anchorId);
        if (!at || (Math.abs((at.x - move.target.x) * px) < .5 && Math.abs((at.y - move.target.y) * py) < .5)) { this.peers.delete(peerId); changed = true; }
      }
    }
    return { changed, animating };
  }
  /** Moves shown by id: `{ key, ids, anchorId, target }` for the GPU (moveGroups.js). */
  groups() {
    const out = [];
    for (const [peerId, move] of this.peers) if (move.shown && move.ids.size && move.anchorId) out.push({ key: `live:${peerId}`, ids: move.ids, anchorId: move.anchorId, target: move.shown });
    return out;
  }
  /** Where each drag is, for drawing it as a vector: its starting box moved by the shown offset. */
  vectors() {
    const out = [];
    for (const [peerId, move] of this.peers) {
      if (!move.shown || !move.start || !move.box) continue;
      out.push({ peerId, box: move.box, count: move.count, byId: move.ids.size > 0, dx: move.shown.x - move.start.x, dy: move.shown.y - move.start.y, ended: move.ended });
    }
    return out;
  }
  /** Translate operations for what is shown now: display only, never submitted.
   * Only where the GPU does not show drags (`gpu`): there, groups() does. */
  operations() {
    if (this.gpu) return [];
    const out = [];
    for (const move of this.peers.values()) {
      if (!move.shown || !move.ids.size) continue;
      const at = this.position(move.anchorId);
      if (!at) continue;
      const dx = move.shown.x - at.x, dy = move.shown.y - at.y;
      if (Math.abs(dx * this.world.width) < .05 && Math.abs(dy * this.world.height) < .05) continue;
      move.list ||= [...move.ids];
      out.push({ action: 'translate', ids: move.list, dx, dy, live: true });
    }
    return out;
  }
  get size() { return this.peers.size; }
}
