import RBush from 'rbush';
import { changeItems, changedItemIds, itemCount, itemSnapshot } from './itemSnapshots.js';
import { hasCustomShapeRole } from './shapeRole.js';

// Each depth layer used to mount its own vector renderer. A canvas with many
// reordered objects has one depth per object (a 26-slide deck has 600), so it
// mounted hundreds of renderers, each with several canvases, and only a few of
// them got a GPU slot.
//
// Stacking only matters where objects overlap. Within one group the paint order
// is fixed: vectors, captured objects and connector labels (in depth order), then ink,
// then DOM.
// An object joins the lowest group that still paints it above everything it
// covers, so nearly all of a canvas is one group, and only a vector lying over,
// say, a video needs a second one.

const EMPTY = itemSnapshot({});
const canonicalIndex = (id) => String(Number(id) >>> 0) === id && Number(id) < 4294967295;
const numericIdCache = new WeakMap();

// Snapshot key order puts array-index ids first, which would break depth order
// once depths are merged; such layers stay on their own.
function hasIndexIds(snapshot, previous = null) {
  if (!snapshot) return false;
  let known = numericIdCache.get(snapshot);
  // An edit only adds the ids it changed.
  if (known === undefined && previous && numericIdCache.get(previous) === false) {
    const changed = changedItemIds(previous, snapshot);
    if (changed) numericIdCache.set(snapshot, known = changed.some(canonicalIndex));
  }
  if (known === undefined) {
    known = Object.keys(snapshot).some(canonicalIndex);
    numericIdCache.set(snapshot, known);
  }
  return known;
}

const isEmpty = (snapshot) => !snapshot || itemCount(snapshot) === 0;

const VECTOR_KINDS = new Set(['shape', 'stroke', 'connector']);
const VECTOR = 0, INK = 1, DOM = 3;
const unbounded = { minX: -Infinity, minY: -Infinity, maxX: Infinity, maxY: Infinity };

/** The part of `source` whose ids are (or are not) in `ids`, kept derived from the
 * previous result so renderers refresh only what changed. */
function subset(cache, key, source, ids, inside) {
  const previous = cache.get(key), signature = [...ids].sort().join('\0');
  if (previous && previous.source === source && previous.signature === signature) return previous.merged;
  const keeps = id => ids.has(id) === inside;
  let merged = null;
  const changed = previous && previous.signature === signature ? changedItemIds(previous.source, source) : null;
  if (changed) {
    const changes = new Map();
    for (const id of changed) if (keeps(id)) changes.set(id, source[id] ?? null);
    merged = changeItems(previous.merged, changes);
  } else merged = itemSnapshot(Object.fromEntries(Object.entries(source).filter(([id]) => keeps(id))));
  cache.set(key, { source, signature, merged });
  return merged;
}

/**
 * @param {Array<{depth:number, objects:Array, domObjects:Array, vectors:object, inkItems:object}>} depthLayers sorted by depth
 * @param {(id:string, item:object) => boolean} persistentDom whether an object's DOM is what the viewer sees, rather than handles over a vector
 * @param {Map} cache merged-snapshot cache owned by the caller (one per scene)
 */
export function buildDepthRenderGroups(depthLayers, persistentDom, cache) {
  const live = new Set();
  const indexed = (depth, kind, snapshot) => {
    const key = `ids:${depth}:${kind}`, result = hasIndexIds(snapshot, cache.get(key));
    live.add(key);
    cache.set(key, snapshot);
    return result;
  };
  const groups = depthLayers.filter(layer => [indexed(layer.depth, 'v', layer.vectors), indexed(layer.depth, 'i', layer.inkItems)].some(Boolean)).length
    ? groupByDepth(depthLayers, persistentDom) : groupByOverlap(depthLayers, persistentDom, cache, live);
  const result = groups.map(({ key, depths, hasDepthZero, vectors, ink, dom }) => {
    live.add(key); live.add(`${key}:ink`); live.add(`${key}:dom`);
    const previous = cache.get(`${key}:dom`);
    const domObjects = previous && previous.length === dom.length && previous.every((tuple, i) => tuple === dom[i]) ? previous : dom;
    cache.set(`${key}:dom`, domObjects);
    const vectorCount = [...vectors, ...ink].filter(source => !isEmpty(source)).length;
    return { key, depths, hasDepthZero, vectorCount, domObjects, inkItems: mergeVectors(`${key}:ink`, ink, cache), vectors: mergeVectors(key, vectors, cache) };
  });
  for (const key of cache.keys()) if (!live.has(key)) cache.delete(key);
  return result;
}

function groupByOverlap(depthLayers, persistentDom, cache, live) {
  const groups = [];
  const group = level => {
    while (groups.length <= level) groups.push({ key: `g${groups.length}`, depths: [], hasDepthZero: groups.length === 0, vectors: [], ink: [], dom: [] });
    return groups[level];
  };
  // Strokes being drawn live in the first group: its renderer never unmounts.
  group(0);
  // Objects that can push later ones up: anything painted after vectors, or
  // already above the first group. Indexed only once something could be affected.
  const tree = new RBush(), queued = [];
  let obstacles = 0;
  const block = (bounds, level, rank) => {
    if (rank === VECTOR && level === 0) return;
    obstacles++;
    queued.push({ ...(bounds || unbounded), level, rank });
  };
  const levelOf = (bounds, rank) => {
    if (queued.length) { tree.load(queued.splice(0)); }
    let level = 0;
    for (const below of tree.search(bounds || unbounded)) level = Math.max(level, below.level + (below.rank > rank ? 1 : 0));
    return level;
  };
  for (const layer of depthLayers) {
    let boxes = null;
    const bounds = { get(id) { if (!boxes) { boxes = new Map(); for (const [key, , box] of layer.objects || []) boxes.set(String(key), box); } return boxes.get(id); } };
    const place = (snapshot, rank, list, tag) => {
      if (isEmpty(snapshot)) return;
      const levels = new Map();
      if (obstacles) for (const id of Object.keys(snapshot)) { const level = levelOf(bounds.get(id), rank); if (level) levels.set(id, level); }
      for (const level of [0, ...new Set(levels.values())].sort((a, b) => a - b)) {
        let part = snapshot;
        if (levels.size) {
          const ids = new Set([...levels].filter(([, value]) => (level ? value === level : true)).map(([id]) => id));
          const key = `part:${layer.depth}:${tag}:${level}`;
          live.add(key);
          part = subset(cache, key, snapshot, ids, level > 0);
        }
        if (isEmpty(part)) continue;
        const target = group(level);
        target[list].push(part);
        if (target.depths.at(-1) !== layer.depth) target.depths.push(layer.depth);
        if (rank !== VECTOR || level) for (const id of rank !== VECTOR || levels.size ? Object.keys(part) : []) block(bounds.get(id), level, rank);
      }
    };
    // At one depth: vectors, then ink, then objects that are (or were) DOM.
    const captured = new Set();
    // Unstyled vectors are never captured, and most large scenes hold nothing else.
    for (const [id, item] of layer.objects || []) if ((!VECTOR_KINDS.has(item.kind) || item.brush || hasCustomShapeRole(item)) && layer.vectors?.[id]?.__snapshot) captured.add(String(id));
    const split = captured.size > 0 && (captured.size < Object.keys(layer.vectors).length || !isEmpty(layer.inkItems));
    if (split) { live.add(`natural:${layer.depth}`); live.add(`captured:${layer.depth}`); }
    place(split ? subset(cache, `natural:${layer.depth}`, layer.vectors, captured, false) : layer.vectors, VECTOR, 'vectors', 'v');
    place(layer.inkItems, INK, 'ink', 'i');
    if (split) place(subset(cache, `captured:${layer.depth}`, layer.vectors, captured, true), VECTOR, 'vectors', 'c');
    for (const tuple of layer.domObjects) {
      const id = String(tuple[0]), real = persistentDom(id, tuple[1]), level = obstacles ? levelOf(tuple[2], DOM) : 0;
      const target = group(level);
      target.dom.push(tuple);
      if (target.depths.at(-1) !== layer.depth) target.depths.push(layer.depth);
      if (real) block(tuple[2], level, DOM);
    }
    // A connector's name stands over the objects of its depth, live DOM included.
    if (!isEmpty(layer.labels)) {
      bounds.get('');
      for (const [id, label] of Object.entries(layer.labels)) boxes.set(id, { minX: label.x, minY: label.y, maxX: label.x + label.width, maxY: label.y + label.height });
      place(layer.labels, VECTOR, 'vectors', 'l');
    }
  }
  return groups;
}

/** One group per stacking boundary, for ids whose snapshot order cannot be merged. */
function groupByDepth(depthLayers, persistentDom) {
  const groups = [];
  let run = [];
  const close = (key) => {
    if (!run.length) return;
    groups.push({ key, depths: run.map(layer => layer.depth), hasDepthZero: run.some(layer => layer.depth === 0),
      vectors: run.flatMap(layer => (isEmpty(layer.labels) ? [layer.vectors || EMPTY] : [layer.vectors || EMPTY, layer.labels])), ink: [run.at(-1).inkItems || EMPTY], dom: run.flatMap(layer => layer.domObjects) });
    run = [];
  };
  for (const layer of depthLayers) {
    const isolated = hasIndexIds(layer.vectors) || hasIndexIds(layer.inkItems);
    if (isolated) close(`d${run.at(-1)?.depth}`);
    run.push(layer);
    if (isolated || layer.depth === 0 || !isEmpty(layer.inkItems)
      || layer.domObjects.some(([id, item]) => persistentDom(String(id), item))) close(`d${layer.depth}`);
  }
  close('top');
  return groups;
}

function mergeVectors(key, sources, cache) {
  if (sources.length < 2) { cache.delete(key); return sources[0] || EMPTY; }
  const previous = cache.get(key);
  if (previous && previous.sources.length === sources.length && previous.sources.every((source, i) => source === sources[i])) {
    return previous.merged;
  }
  const merged = previous ? patchMerged(previous, sources) : null;
  const next = merged || itemSnapshot(Object.assign({}, ...sources.map((source) => Object.fromEntries(Object.entries(source)))));
  cache.set(key, { sources, merged: next });
  return next;
}

// Reuse the previous merged snapshot when the member depths are the same and
// edits only update, remove, or append at the top depth. A derived snapshot keeps
// changedItemIds() working, so the renderer refreshes only the edited objects.
function patchMerged(previous, sources) {
  if (previous.sources.length !== sources.length) return null;
  const changes = {}, removed = [];
  for (let i = 0; i < sources.length; i++) {
    const before = previous.sources[i], after = sources[i];
    if (before === after) continue;
    const ids = changedItemIds(before, after);
    if (!ids) return null;
    for (const id of ids) {
      const value = after[id];
      if (value == null) {
        if (!(id in previous.merged)) continue;
        // The id may have moved into another member depth in this same update.
        if (sources.some((source, j) => j !== i && source[id] != null)) return null;
        removed.push(id);
      } else {
        const known = id in previous.merged;
        // New ids may only append at the top depth; an id that moved between member
        // depths keeps its old slot in a patch, so rebuild to restore depth order.
        if (known ? before[id] == null : i !== sources.length - 1) return null;
        changes[id] = value;
      }
    }
  }
  return changeItems(previous.merged, changes, removed);
}
