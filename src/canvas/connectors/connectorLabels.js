import { objectFontStyle } from '../objectSize.js';

// Names on connectors, drawn by the GPU with the line they belong to.
//
// A label is ordinary DOM (plain text, markdown or a formula: ConnectorLabel.jsx), so it is
// captured once (ConnectorLabelCapture.jsx) and that picture is a sprite of its own at the
// middle of the route, over the objects of its depth (SceneViewModel.placeLabels). Its look
// depends on what it says and how it is styled, never on where it is: moving an end only
// moves the sprite, and connectors that say the same share one picture.
//
// Until its picture is there, or if it cannot be captured, a label is DOM over the line.

const MAX_PICTURES = 1000, CONFIRM_TIMEOUT_MS = 5000;
const PREFIX = 'label', SPRITE = '#label';
/** The connector a sprite of this id belongs to (itself, if it is no label): they move together. */
export const spriteOwner = id => (typeof id === 'string' && id.endsWith(SPRITE) ? id.slice(0, -SPRITE.length) : id);
let nextKey = 1;
const pictures = new Map();
/** The captured label `key` names, for the rasterizer. */
export const labelPicture = key => pictures.get(key) || null;
/** Whether a key reported by the vector layer names a label (not a captured object). */
export const isLabelKey = key => typeof key === 'string' && key.startsWith(PREFIX);

const contents = new WeakMap();
/** What `item`'s label looks like, as a key, or null without one. */
export function labelContent(item) {
  if (item?.kind !== 'connector' || !item.label) return null;
  let key = contents.get(item);
  if (key === undefined) contents.set(item, key = JSON.stringify([item.label, item.labelMode || 'markdown', item.objectStyle || null, objectFontStyle(item)]));
  return key;
}

/** Middle of a connector's drawn line, where its label is centred. */
export function connectorMidpoint(points) {
  let total = 0;
  for (let i = 1; i < points.length; i++) total += Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
  let remaining = total / 2;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i], length = Math.hypot(b.x - a.x, b.y - a.y);
    if (length && remaining <= length) return { x: a.x + (b.x - a.x) * remaining / length, y: a.y + (b.y - a.y) * remaining / length };
    remaining -= length;
  }
  return points[0];
}

/** World-pixel box the label `key` paints on a connector drawn along `geometry`, or null. */
export function labelBox(key, geometry) {
  const picture = key ? labelPicture(key) : null;
  if (!picture || !geometry?.curvePoints?.length) return null;
  const { width, height, pad } = picture, at = connectorMidpoint(geometry.curvePoints);
  const left = at.x - width / 2, top = at.y - height / 2;
  return { picture, left, top, minX: left - pad, minY: top - pad, maxX: left + width + pad, maxY: top + height + pad };
}

export function createConnectorLabelStore() {
  const placed = new WeakMap();
  const listeners = new Set(), entries = new Map(), failed = new Set(), timers = new Map();
  let version = 0, handover = new Map();
  const emit = () => { version++; for (const listener of listeners) listener(); };
  const drop = content => { pictures.delete(entries.get(content)?.key); entries.delete(content); };
  const release = id => { clearTimeout(timers.get(id)); timers.delete(id); return handover.delete(id); };
  return {
    subscribe: listener => { listeners.add(listener); return () => listeners.delete(listener); },
    getSnapshot: () => version,
    /** The picture of `item`'s label, or null while there is none. */
    get(item) { const content = labelContent(item); return content ? entries.get(content) || null : null; },
    /** Whether `item`'s label shows as DOM: not captured, or its picture is not on screen yet. */
    showsDom(id, item) { const entry = this.get(item); return !entry || handover.get(String(id)) === entry.key; },
    /** The scene sprite of connector `id`'s label along `geometry`, or null while it has none. */
    place(id, item, geometry, world) {
      const key = this.get(item)?.key, box = labelBox(key, geometry);
      if (!box) return null;
      // Whole pixels: a picture of text between two of them is blurred.
      const x = Math.round(box.left) / world.width, y = Math.round(box.top) / world.height, last = placed.get(item);
      if (last && last.item.__snapshot === key && last.item.x === x && last.item.y === y) return last;
      const sprite = { id: `${id}${SPRITE}`, item: { kind: 'shape', shapeType: 'rectangle', __snapshot: key, x, y, width: box.picture.width / world.width, height: box.picture.height / world.height,
        rotation: 0, depth: item.depth, opacity: item.opacity, strokeEnabled: false, shadowEnabled: false } };
      placed.set(item, sprite);
      return sprite;
    },
    /** Labels among `items` (an iterable) still to be captured: content -> an item with it. */
    missing(items) {
      const wanted = new Map();
      for (const item of items) { const content = labelContent(item); if (content && !entries.has(content) && !failed.has(content)) wanted.set(content, item); }
      return wanted;
    },
    /** `shown`: connectors whose label is DOM now; it stays until the GPU has drawn the picture. */
    set(content, snapshot, shown = []) {
      drop(content);
      const key = `${PREFIX}${nextKey++}`;
      pictures.set(key, snapshot); entries.set(content, { key });
      while (entries.size > MAX_PICTURES) drop(entries.keys().next().value);
      for (const id of shown.map(String)) {
        release(id); handover.set(id, key);
        const timer = setTimeout(() => { if (release(id)) emit(); }, CONFIRM_TIMEOUT_MS);
        timer?.unref?.(); timers.set(id, timer);
      }
      emit();
    },
    /** It cannot be captured as it is: it stays DOM. */
    fail(content) { failed.add(content); emit(); },
    /** A GPU frame with the label `key` on connector `id` is on screen. */
    confirm(id, key) { id = spriteOwner(String(id)); if (handover.get(id) === key && release(id)) emit(); },
    /** Another theme, language or font: every label is captured again. */
    clear() {
      if (!entries.size && !failed.size) return;
      for (const content of [...entries.keys()]) drop(content);
      for (const id of [...handover.keys()]) release(id);
      failed.clear(); emit();
    },
  };
}
