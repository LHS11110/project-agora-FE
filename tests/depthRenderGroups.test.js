import test from 'node:test';
import assert from 'node:assert/strict';
import { buildDepthRenderGroups } from '../src/canvas/depthRenderGroups.js';
import { changeItems, changedItemIds, itemSnapshot } from '../src/canvas/itemSnapshots.js';

const shape = (id, depth) => ({ kind: 'shape', shapeType: 'rectangle', depth, id });
const layer = (depth, vectors = {}, extra = {}) => ({ depth, domObjects: [], vectors: itemSnapshot(vectors), inkItems: itemSnapshot({}), ...extra });
const noDom = () => false;

test('every vector-only depth shares one renderer and keeps depth order', () => {
  const layers = [-2, -1, 0, 1, 2, 3].map((d) => layer(d, { [`s${d}`]: shape(`s${d}`, d) }));
  const groups = buildDepthRenderGroups(layers, noDom, new Map());
  assert.deepEqual(groups.map((g) => g.key), ['g0']);
  assert.deepEqual(Object.keys(groups[0].vectors), ['s-2', 's-1', 's0', 's1', 's2', 's3']);
  assert.equal(groups[0].hasDepthZero, true);
});

const box = (x, size = 1) => ({ minX: x, minY: 0, maxX: x + size, maxY: 1 });
/** A depth layer from [id, item, bounds] tuples, split like the scene does. */
const placed = (depth, ...tuples) => layer(depth, Object.fromEntries(tuples.filter(([, item]) => item.kind === 'shape').map(([id, item]) => [id, item])), {
  objects: tuples, domObjects: tuples.filter(([, item]) => !['shape', 'stroke'].includes(item.kind)),
  inkItems: itemSnapshot(Object.fromEntries(tuples.filter(([, item]) => item.kind === 'stroke').map(([id, item]) => [id, item]))),
});
const note = { kind: 'note' }, ink = { kind: 'stroke' }, everyDom = () => true;

test('only objects that overlap something painted later move to another renderer', () => {
  const layers = [placed(1, ['n', note, box(0)]), placed(2, ['over', shape('over', 2), box(.5)], ['away', shape('away', 2), box(5)]),
    placed(3, ['top', shape('top', 3), box(.8)]), placed(4, ['n2', note, box(.9)])];
  const groups = buildDepthRenderGroups(layers, everyDom, new Map());
  assert.deepEqual(groups.map((g) => Object.keys(g.vectors)), [['away'], ['over', 'top']]);
  assert.deepEqual(groups.map((g) => g.domObjects.map(([id]) => id)), [['n'], ['n2']], 'DOM above a raised vector is raised with it');
  assert.equal(buildDepthRenderGroups(layers, noDom, new Map()).length, 1, 'handles over a vector never split');
});

test('hundreds of depths with separate objects stay one group', () => {
  const layers = Array.from({ length: 600 }, (_, i) => placed(i, i % 2 ? [`n${i}`, note, box(i * 2)] : [`s${i}`, shape(`s${i}`, i), box(i * 2)]));
  assert.equal(buildDepthRenderGroups(layers, everyDom, new Map()).length, 1);
});

test('ink paints after vectors, so a vector above a stroke is raised', () => {
  const groups = buildDepthRenderGroups([placed(1, ['k', ink, box(0)]), placed(2, ['a', shape('a', 2), box(0)], ['b', shape('b', 2), box(9)])], noDom, new Map());
  assert.deepEqual(groups.map((g) => [Object.keys(g.vectors), Object.keys(g.inkItems)]), [[['b'], ['k']], [['a'], []]]);
  const same = buildDepthRenderGroups([placed(0, ['a', shape('a', 0), box(0)], ['k', ink, box(0)], ['n', note, box(0)])], everyDom, new Map());
  assert.equal(same.length, 1, 'one depth is always painted vectors, ink, DOM');
});

test('a captured object keeps its place above the vectors of its own depth', () => {
  const tuples = [['card', { kind: 'table' }, box(0)], ['a', shape('a', 0), box(0)]];
  const l = { ...layer(0, { card: { ...shape('card', 0), __snapshot: 'gpu1' }, a: shape('a', 0) }), objects: tuples };
  assert.deepEqual(Object.keys(buildDepthRenderGroups([l], noDom, new Map())[0].vectors), ['a', 'card']);
});

test('array-index ids never merge across depths', () => {
  const layers = [layer(0), layer(1, { b: shape('b', 1) }), layer(2, { 7: shape('7', 2) }), layer(3, { a: shape('a', 3) })];
  const groups = buildDepthRenderGroups(layers, noDom, new Map());
  assert.deepEqual(groups.map((g) => g.depths), [[0], [1], [2], [3]]);
});

test('edits patch the merged snapshot so the renderer sees only changed ids', () => {
  const cache = new Map();
  const l1 = layer(1, { a: shape('a', 1) }), l2 = layer(2, { b: shape('b', 2) });
  const first = buildDepthRenderGroups([layer(0), l1, l2], noDom, cache)[0].vectors;
  assert.equal(buildDepthRenderGroups([layer(0), l1, l2], noDom, cache)[0].vectors, first, 'unchanged inputs reuse the snapshot');

  const l1b = { ...l1, vectors: changeItems(l1.vectors, { a: { ...shape('a', 1), fill: '#f00' } }) };
  const edited = buildDepthRenderGroups([layer(0), l1b, l2], noDom, cache)[0].vectors;
  assert.deepEqual(changedItemIds(first, edited), ['a']);
  assert.equal(edited.a.fill, '#f00');

  const l2b = { ...l2, vectors: changeItems(l2.vectors, { c: shape('c', 2) }) };
  const appended = buildDepthRenderGroups([layer(0), l1b, l2b], noDom, cache)[0].vectors;
  assert.deepEqual(Object.keys(appended), ['a', 'b', 'c']);
  assert.deepEqual(changedItemIds(edited, appended), ['c']);

  // Adding below the top depth must rebuild so the new object stays underneath.
  const l1c = { ...l1b, vectors: changeItems(l1b.vectors, { d: shape('d', 1) }) };
  const inserted = buildDepthRenderGroups([layer(0), l1c, l2b], noDom, cache)[0].vectors;
  assert.deepEqual(Object.keys(inserted), ['a', 'd', 'b', 'c']);
});

test('moving an object between merged depths restores depth order', () => {
  const cache = new Map();
  const l1 = layer(1, { a: shape('a', 1), m: shape('m', 1) }), l2 = layer(2, { b: shape('b', 2) });
  buildDepthRenderGroups([layer(0), l1, l2], noDom, cache);
  const l1b = { ...l1, vectors: changeItems(l1.vectors, null, ['m']) };
  const l2b = { ...l2, vectors: changeItems(l2.vectors, { m: shape('m', 2) }) };
  const moved = buildDepthRenderGroups([layer(0), l1b, l2b], noDom, cache)[0].vectors;
  assert.deepEqual(Object.keys(moved), ['a', 'b', 'm']);
});
