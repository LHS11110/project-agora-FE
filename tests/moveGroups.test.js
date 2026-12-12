import test from 'node:test';
import assert from 'node:assert/strict';
import { MoveGroups, MOVE_GROUP_SLOTS, groupOffset, overlaps, selectionBox, OUTLINE_SELECTION_LIMIT } from '../src/canvas/wgpu/moveGroups.js';
import { WgpuSceneBatcher } from '../src/canvas/wgpu/WgpuSceneBatcher.js';
import { LiveMoveSender, LiveMoveReceiver, LIVE_MOVE_MAX_IDS, moveAnchor } from '../src/canvas/sync/liveMove.js';
import { ServerCanvasSession, TRANSLATE_CHUNK_IDS } from '../src/canvas/sync/ServerCanvasSession.js';
import { itemSnapshot } from '../src/canvas/itemSnapshots.js';

const world = { width: 1600, height: 1000 };
const ids = n => Array.from({ length: n }, (_, i) => `id-${i}`);
const sprite = id => ({ id, resource: { textureHandle: { texId: 1, uvMinX: 0, uvMinY: 0, uvMaxX: 1, uvMaxY: 1 } }, descriptor: { x: 0, y: 0, centerX: 5, centerY: 5, rotation: 0 }, raster: { left: 0, top: 0, width: 10, height: 10 }, paintedBounds: { minX: 0, minY: 0, maxX: 10, maxY: 10 } });

test('a group takes a free slot, keeps it while it moves, and gives it back', () => {
  const groups = new MoveGroups(), seen = [];
  groups.subscribe(() => seen.push(groups.version));
  const a = new Set(['x']), b = new Set(['y']);
  assert.ok(groups.set('a', a, 'x', { x: .1, y: .1 }));
  assert.ok(groups.set('b', b, 'y', { x: .2, y: .2 }));
  assert.deepEqual(groups.list.map(group => group.slot), [2, 3], 'slot 1 is this user\'s drag');
  const version = groups.version;
  groups.set('a', a, 'x', { x: .3, y: .1 });
  assert.equal(groups.version, version, 'moving is not a membership change');
  assert.equal(groups.list[0].target.x, .3);
  groups.delete('a');
  assert.ok(groups.set('c', new Set(['z']), 'z', { x: 0, y: 0 }));
  assert.equal(groups.list.find(group => group.key === 'c').slot, 2);
  for (let i = 0; i < 80; i++) groups.set(`more${i}`, new Set([`m${i}`]), `m${i}`, { x: 0, y: 0 });
  assert.equal(groups.list.length, MOVE_GROUP_SLOTS - 2, 'slots 0 (still) and 1 (this user\'s drag) are not shared');
});

test('a group offset is measured from where the scene had its anchor, so the commit needs no hand-off', () => {
  const group = { target: { x: .2, y: .3 } };
  assert.deepEqual(groupOffset(group, { x: .1, y: .3 }, world), { dx: 160, dy: 0 });
  assert.deepEqual(groupOffset(group, { x: .2, y: .3 }, world), { dx: 0, dy: 0 }, 'once the items are there');
});

test('a landed group lets go only when the drawn items have the anchor at its target', () => {
  const groups = new MoveGroups();
  groups.set('g', new Set(['a']), 'a', { x: .5, y: .5 });
  groups.land('g');
  groups.settle({ a: { kind: 'shape', x: .1, y: .1 } });
  assert.ok(groups.has('g'), 'the commit is not drawn yet');
  groups.settle({ a: { kind: 'shape', x: .5, y: .5 } });
  assert.equal(groups.has('g'), false);
});

test('a committed move eases in as one group from where the objects were', () => {
  const groups = new MoveGroups(); let t = 0; const frames = [];
  const items = { a: { kind: 'shape', x: .5, y: .5 }, b: { kind: 'shape', x: .6, y: .5 } };
  assert.ok(groups.ease(['a', 'b'], .1, 0, items, { now: () => t, request: fn => frames.push(fn) }));
  const [group] = groups.list;
  assert.ok(Math.abs(group.target.x - .4) < 1e-12, 'starts where the anchor was');
  t = 90; frames.shift()();
  assert.ok(group.target.x > .4 && group.target.x < .5);
  t = 200; frames.shift()();
  assert.equal(groups.list[0].target.x, .5);
  assert.ok(groups.list[0].landing);
  groups.settle(items);
  assert.equal(groups.list.length, 0);
});

test('the batcher tags group members once; their number does not matter afterwards', () => {
  let words = null, counts = null;
  const renderer = { update_scene: (w, _ids, _starts, c) => { words = w.slice(); counts = c.slice(); } };
  const records = [sprite('a'), sprite('b'), sprite('c'), { id: 'ink', mesh: 9, paintedBounds: { minX: 0, minY: 0, maxX: 1, maxY: 1 } }, sprite('h')];
  new WgpuSceneBatcher().sync(renderer, records, { ids: new Set(['a']), dx: 0, dy: 0, gpuOffset: true }, null, { groups: [{ slot: 5, ids: new Set(['b', 'ink']) }], hidden: new Set(['h']) });
  const tint = i => words[i * 12 + 11] >>> 24;
  assert.deepEqual([tint(0), tint(1), tint(2)], [1, 5, 0]);
  assert.equal(words.length / 12, 3, 'hidden records are not drawn');
  assert.equal(counts.at(-1), 1 + 5, 'an ink mesh carries its group in its batch count');
});

test('membership checks are cached per id set and collection', () => {
  const many = new Set(ids(100000)), records = new Map([['id-99999', {}]]);
  assert.equal(overlaps(many, records), true);
  const t0 = performance.now();
  for (let i = 0; i < 1000; i++) overlaps(many, records);
  assert.ok(performance.now() - t0 < 50, 'cached');
  assert.equal(overlaps(new Set(['q']), itemSnapshot({ r: { kind: 'shape' } })), false);
});

test('a drag of more objects than are sent by id goes out as a vector', () => {
  const sender = new LiveMoveSender({ world, now: () => 0 });
  const all = ids(LIVE_MOVE_MAX_IDS + 1);
  sender.begin(all, { x: .1, y: .1 }, { minX: .05, minY: .05, maxX: .9, maxY: .8 });
  sender.update(.01, .02);
  const first = sender.peek(0);
  assert.equal(first.i, undefined);
  assert.deepEqual(first.b, [80, 50, 1440, 800]);
  assert.equal(first.n, all.length);
  assert.ok(JSON.stringify(first).length < 120, 'a million ids cost what one does');
  sender.commit(first, 0); sender.update(.02, .02);
  const next = sender.peek(10);
  assert.deepEqual(Object.keys(next).sort(), ['d', 's']);
  assert.equal(sender.ids.length, all.length, 'permission checks still see every id');
  const receiver = new LiveMoveReceiver({ world, now: () => 0 });
  receiver.receive({ peer_id: 'p' }, first);
  const [vector] = receiver.vectors();
  assert.deepEqual([vector.count, vector.byId, Math.round(vector.dx * 1600), Math.round(vector.dy * 1000)], [all.length, false, 16, 20]);
  assert.deepEqual(receiver.groups(), [], 'nothing to move by id');
});

test('a viewer with a GPU shows drags as groups, never as item operations', () => {
  const items = { a: { kind: 'shape', x: .1, y: .1 }, b: { kind: 'shape', x: .2, y: .1 } };
  const receiver = new LiveMoveReceiver({ world, now: () => 0, position: id => moveAnchor(items[id]) });
  receiver.gpu = true;
  receiver.receive({ peer_id: 'p' }, { s: 1, i: ['a'], a: [160, 100], d: [16, 0] });
  const before = receiver.groups()[0].ids;
  receiver.receive({ peer_id: 'p' }, { s: 1, i: ['b'], d: [32, 0] });
  const [group] = receiver.groups();
  assert.notEqual(group.ids, before, 'more ids: a new set, so a renderer tags them');
  assert.deepEqual([...group.ids], ['a', 'b']);
  assert.equal(group.anchorId, 'a');
  assert.deepEqual(receiver.operations(), []);
});

test('a very large move is committed in translate operations of bounded size', () => {
  const sent = [];
  const session = new ServerCanvasSession({ available: () => true, send: m => { sent.push(m); return true; }, reject: () => {}, status: () => {}, publish: () => {} });
  session.seed({}, { sync_protocol: 2, revision: 0, accepted_count: 0 });
  const all = ids(TRANSLATE_CHUNK_IDS * 2 + 5);
  session.beginMove(all); session.previewMove(.1, 0, false);
  assert.ok(session.finishMove());
  const parts = [...(session.flight?.operations || []), ...session.queue];
  assert.deepEqual(parts.map(op => op.ids.length), [TRANSLATE_CHUNK_IDS, TRANSLATE_CHUNK_IDS, 5]);
  assert.ok(parts.every(op => op.dx === .1));
});

test('large selections are boxed from the spatial index', () => {
  const index = { entries: new Map([['a', { bounds: { minX: .1, minY: .2, maxX: .3, maxY: .4 } }], ['b', { bounds: { minX: .5, minY: .1, maxX: .6, maxY: .2 } }]]) };
  assert.deepEqual(selectionBox(['a', 'b', 'missing'], index), { minX: .1, minY: .1, maxX: .6, maxY: .4 });
  assert.ok(OUTLINE_SELECTION_LIMIT >= 64);
});
