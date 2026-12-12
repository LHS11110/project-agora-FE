import test from 'node:test';
import assert from 'node:assert/strict';
import { LiveMoveSender, LiveMoveReceiver, LIVE_MOVE_ID_CHUNK, LIVE_MOVE_ID_REPEAT_MS, LIVE_MOVE_STALE_MS, LIVE_MOVE_RELEASE_MS, moveAnchor } from '../src/canvas/sync/liveMove.js';
import { ServerCanvasSession } from '../src/canvas/sync/ServerCanvasSession.js';
import CanvasBrokerPeers from '../src/components/CanvasBrokerPeers.js';

const world = { width: 1600, height: 1000 };
const ids = n => Array.from({ length: n }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`);
function clock() { let t = 0; return { now: () => t, set: v => { t = v; } }; }

test('a drag sends its ids once and then only a two-number offset', () => {
  const time = clock(), sender = new LiveMoveSender({ world, now: time.now });
  const moving = ids(25);
  sender.begin(moving, { x: 0.1, y: -0.2 });
  assert.equal(sender.peek(), null, 'nothing to say before the pointer moves');
  sender.update(10 / 1600, 5 / 1000);
  const first = sender.peek(0);
  assert.deepEqual(first.i, moving);
  assert.deepEqual(first.a, [160, -200]);
  assert.deepEqual(first.d, [10, 5]);
  sender.commit(first, 0);
  const sizes = [];
  for (let k = 1; k <= 30; k++) {
    time.set(k * 33); sender.update(k * 7.25 / 1600, -k / 1000);
    const m = sender.peek(); sender.commit(m); sizes.push(JSON.stringify(m).length);
    assert.equal(m.i, undefined); assert.equal(m.a, undefined);
  }
  assert.ok(Math.max(...sizes) <= 30, `offset-only messages stay tiny (${Math.max(...sizes)} bytes)`);
  // Ids again after the repeat interval, for anyone who joined meanwhile.
  time.set(LIVE_MOVE_ID_REPEAT_MS + 10); sender.update(1, 1);
  assert.equal(sender.peek().i.length, 25);
});

test('large selections go out in chunks that fit the broker relay limit', () => {
  const sender = new LiveMoveSender({ world, now: () => 0 });
  const moving = ids(2500);
  sender.begin(moving, { x: 0, y: 0 });
  sender.update(0.01, 0.01);
  const sent = [];
  for (let k = 0; k < 4; k++) { const m = sender.peek(k); if (!m) break; assert.ok(JSON.stringify(m).length < 64 * 1024); sent.push(m); sender.commit(m, k); }
  assert.equal(sent.length, 3);
  assert.deepEqual(sent.flatMap(m => m.i), moving);
  assert.ok(sent[0].a && !sent[1].a);
  assert.equal(sent[0].i.length, LIVE_MOVE_ID_CHUNK);
});

test('a release is sent at once; a press without movement sends nothing', () => {
  const sender = new LiveMoveSender({ world, now: () => 0 });
  const urgent = [];
  sender.onChange = flag => urgent.push(flag);
  sender.begin(['a'], { x: 0, y: 0 });
  sender.end(0, 0);
  assert.equal(sender.peek(), null);
  assert.deepEqual(urgent, []);
  sender.begin(['a'], { x: 0, y: 0 });
  sender.update(0.1, 0); sender.commit(sender.peek());
  sender.end(0.2, 0);
  assert.equal(urgent.at(-1), true);
  const m = sender.peek();
  assert.deepEqual([m.e, m.d, m.c], [1, [320, 0], undefined]);
  sender.commit(m);
  assert.equal(sender.peek(), null);
  sender.begin(['a'], { x: 0, y: 0 }); sender.update(0.1, 0); sender.commit(sender.peek());
  sender.end(0.1, 0, true);
  assert.deepEqual(sender.peek().c, 1);
});

function viewer(items) {
  const time = clock();
  const receiver = new LiveMoveReceiver({ world, now: time.now, position: id => moveAnchor(items.current[id]) });
  return { time, receiver };
}

test('a viewer draws the drag from the absolute start, so the commit never doubles it', () => {
  const items = { current: { a: { kind: 'shape', x: 0.1, y: 0.1 }, b: { kind: 'shape', x: 0.3, y: 0.1 } } };
  const { time, receiver } = viewer(items);
  const peer = { peer_id: 'p', user_id: 2 };
  assert.ok(receiver.receive(peer, { s: 1, i: ['a', 'b'], a: [160, 100], d: [16, 10] }));
  let [op] = receiver.operations();
  assert.deepEqual(op.ids, ['a', 'b']);
  assert.ok(Math.abs(op.dx - 0.01) < 1e-9 && Math.abs(op.dy - 0.01) < 1e-9);
  // Later reports are eased toward.
  receiver.receive(peer, { s: 1, d: [160, 10] });
  receiver.step(16); [op] = receiver.operations();
  assert.ok(op.dx > 0.01 && op.dx < 0.1);
  for (let t = 32; t < 400; t += 16) receiver.step(t);
  [op] = receiver.operations();
  assert.ok(Math.abs(op.dx - 0.1) < 1e-4);
  // Released; the commit lands before or after the release message: either way no double offset.
  items.current = { a: { kind: 'shape', x: 0.2, y: 0.11 }, b: { kind: 'shape', x: 0.4, y: 0.11 } };
  assert.deepEqual(receiver.operations(), []);
  receiver.receive(peer, { s: 1, d: [160, 10], e: 1 });
  time.set(500); receiver.step(500);
  assert.equal(receiver.size, 0, 'released and committed: preview gone');
});

test('a viewer that joined late waits for ids; stale and cancelled drags disappear', () => {
  const items = { current: { a: { kind: 'shape', x: 0, y: 0 } } };
  const { time, receiver } = viewer(items);
  const peer = { peer_id: 'p' };
  receiver.receive(peer, { s: 4, d: [10, 10] });
  assert.deepEqual(receiver.operations(), []);
  receiver.receive(peer, { s: 4, i: ['a'], a: [0, 0], d: [12, 10] });
  assert.equal(receiver.operations().length, 1);
  time.set(LIVE_MOVE_STALE_MS + 1); receiver.step();
  assert.equal(receiver.size, 0);
  receiver.receive(peer, { s: 5, i: ['a'], a: [0, 0], d: [12, 10] });
  receiver.receive(peer, { s: 5, d: [0, 0], e: 1, c: 1 });
  assert.equal(receiver.size, 0);
  receiver.receive(peer, { s: 6, i: ['a'], a: [0, 0], d: [12, 10], e: 1 });
  time.set(LIVE_MOVE_STALE_MS + 1 + LIVE_MOVE_RELEASE_MS + 1); receiver.step();
  assert.equal(receiver.size, 0, 'a release whose commit never came is dropped');
  for (const bad of [null, {}, { s: 1, d: [1] }, { s: 1, d: [NaN, 0] }, { s: 1.5, d: [0, 0] }, { s: 1, d: [1e12, 0] }]) assert.equal(receiver.receive(peer, bad), false);
});

test('strokes move by their first point, as translateItem does', () => {
  assert.deepEqual(moveAnchor({ kind: 'stroke', points: [{ x: 0.5, y: 0.25 }, { x: 1, y: 1 }] }), { x: 0.5, y: 0.25 });
  assert.equal(moveAnchor(null), null);
});

test('the session shows other people\'s drags without submitting them', () => {
  const items = { current: {} };
  const receiver = new LiveMoveReceiver({ world, position: id => moveAnchor(session.items[id]) });
  const published = [], sent = [];
  const session = new ServerCanvasSession({ live: receiver, available: () => true, send: m => { sent.push(m); return true; }, publish: (committed, touched) => published.push(touched), status: () => {}, receipt: () => {}, reject: () => {} });
  session.seed({ a: { kind: 'shape', x: 0.1, y: 0.1, permission: ['default'] } }, { sync_protocol: 2, revision: 1, accepted_count: 0 });
  receiver.receive({ peer_id: 'p' }, { s: 1, i: ['a'], a: [160, 100], d: [80, 0] });
  assert.equal(session.viewOperations.length, 1);
  assert.equal(session.viewOperations[0].live, true);
  assert.equal(session.pendingOperations.length, 0);
  session.tick();
  assert.ok(!sent.some(m => m.type === 'canvas_ops'), 'a live preview is never sent to the server');
  void items;
});

test('peers see the drag only if they may see every moving object', () => {
  const frames = [], moves = [], cursors = [];
  const broker = new CanvasBrokerPeers({ sendSignal: frame => { frames.push(frame); return true; }, onMove: (peer, m) => moves.push([peer.peer_id, m]), onCursor: (peer, c) => cursors.push(c) });
  broker.setInitialPeers('self', [{ peer_id: 'a', groups: ['x'] }, { peer_id: 'b', groups: ['y'] }]);
  broker.sendCursor({ type: 'cursor', x: 1, y: 2, m: { s: 1, d: [1, 1] } }, peer => peer.groups.includes('x'));
  assert.deepEqual(frames.map(f => [f.peer_ids, Boolean(f.payload.m)]), [[['a'], true], [['b'], false]]);
  broker.handleRelay({ peer: { peer_id: 'a' }, payload: frames[0].payload });
  broker.handleRelay({ peer: { peer_id: 'a' }, payload: { type: 'cursor', m: { s: 1, d: [2, 2], e: 1 } } });
  assert.equal(moves.length, 2);
  assert.equal(cursors.length, 1, 'a move-only message does not move the cursor');
});

test('a release is drawn where the commit puts the objects, without easing', () => {
  const items = { current: { a: { kind: 'shape', x: 0, y: 0 } } };
  const { receiver } = viewer(items);
  const peer = { peer_id: 'p' };
  receiver.receive(peer, { s: 1, i: ['a'], a: [0, 0], d: [10, 0] });
  receiver.receive(peer, { s: 1, d: [100, 0] });
  receiver.step(16);
  receiver.receive(peer, { s: 1, d: [160, 0], e: 1 });
  const [op] = receiver.operations();
  assert.ok(Math.abs(op.dx - 0.1) < 1e-9);
  assert.deepEqual([...receiver.movingIds()], ['a']);
});

test('a commit for objects a live drag shows does not animate them from their start again', () => {
  const receiver = new LiveMoveReceiver({ world, position: id => moveAnchor(session.items[id]) });
  const motions = [];
  const session = new ServerCanvasSession({ live: receiver, available: () => true, send: () => true, publish: (committed, touched, motion) => motions.push(motion), status: () => {}, receipt: () => {}, reject: () => {} });
  session.seed({ a: { kind: 'shape', x: 0, y: 0 }, b: { kind: 'shape', x: 0.5, y: 0 } }, { sync_protocol: 2, revision: 1, accepted_count: 0 });
  receiver.receive({ peer_id: 'p' }, { s: 1, i: ['a'], a: [0, 0], d: [160, 0], e: 1 });
  session.receiveServer({ type: 'canvas_commit', revision: 2, client_id: 'other', author_id: 9, request_count: 1, changes: [], translations: [{ ids: ['a', 'b'], dx: 0.1, dy: 0 }] });
  assert.deepEqual(motions.at(-1).ids, ['b']);
  assert.ok(Math.abs(session.items.a.x - 0.1) < 1e-9);
  assert.deepEqual(receiver.operations(), []);
});
