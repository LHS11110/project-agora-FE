import test from 'node:test';
import assert from 'node:assert/strict';
import * as Automerge from '@automerge/automerge';
import {CanvasUndoHistory} from '../src/canvas/sync/CanvasUndoHistory.js';
import {makeCollaborativeItem} from '../src/canvas/collaborativeSync.js';
import {loadItemDoc} from '../src/canvas/host/hostOperations.js';
import {encodeDocument} from '../src/canvas/host/documentCache.js';
const box={kind:'shape',shapeType:'rectangle',x:0,y:0,width:.1,height:.1,permission:'default'};
test('history has no five-entry cap and restores creation, edits and deletion',()=>{
 const h=new CanvasUndoHistory();let current={};
 for(let i=0;i<12;i++){const next={...current,['b'+i]:box};h.record(current,next,['b'+i]);h.seal();current=next;}
 assert.equal(h.entries.length,12);
 for(let i=11;i>=0;i--){current=h.restore(current).items;h.pop();assert.equal(current['b'+i],undefined);}
 assert.equal(h.restore(current),null);
 const before={a:box},after={};h.record(before,after,['a']);assert.deepEqual(h.restore(after).items.a,box);
});
test('gesture combines multiple objects and drawing frames into one step',()=>{
 const h=new CanvasUndoHistory();h.begin();h.record({}, {a:box},['a'],0);h.record({a:box},{a:box,b:box},['b'],2000);h.record({a:box,b:box},{a:{...box,x:.8},b:box},['a'],4000);h.seal();
 assert.equal(h.entries.length,1);assert.equal(Object.keys(h.restore({a:{...box,x:.8},b:box}).items).length,0);
});
test('undo preserves unrelated remote edits and refuses conflicting remote edits',()=>{
 const h=new CanvasUndoHistory(),after={a:{...box,x:.2}};h.record({a:box},after,['a']);
 assert.equal(h.restore({a:{...after.a,fill:'#ff0000'},remote:box}).items.a.fill,'#ff0000');
 assert.equal(h.restore({a:{...after.a,fill:'#ff0000'},remote:box}).items.remote,box);
 assert.throws(()=>h.restore({a:{...after.a,x:.5}}),/다른 사용자/);
 assert.equal(h.entries.length,1);
});
test('text color changes are recorded by semantic marks and restored separately',()=>{
 const item=makeCollaborativeItem({kind:'text',text:'hello',permission:'default'}),doc=Automerge.change(Automerge.clone(loadItemDoc(item)),d=>Automerge.mark(d,['content'],{start:0,end:5,expand:'none'},'textColor','#ff0000'));
 const colored={...item,automerge_snapshot:encodeDocument(doc),automerge_changes:[]};
 const h=new CanvasUndoHistory();h.record({a:item},{a:colored},['a']);
 assert.equal(h.entries.length,1);const result=h.restore({a:colored});assert.deepEqual(Automerge.marks(result.documents.get('a'),['content']),[]);assert.equal('__undoColors' in result.items.a,false);
});
test('a field first touched after a remote edit retains that remote baseline',()=>{
 const h=new CanvasUndoHistory(),a={a:box},moved={a:{...box,x:.2}},remote={a:{...box,x:.2,fill:'#ff0000'}},local={a:{...remote.a,fill:'#0000ff'}};
 h.record(a,moved,['a'],0);h.record(remote,local,['a'],100);
 const result=h.restore(local).items.a;assert.equal(result.x,0);assert.equal(result.fill,'#ff0000');
});

test('old stroke versions are stored packed, restore exactly, and still undo after many later actions', async () => {
  const { CanvasUndoHistory, packStrokeSnapshot, unpackStrokeSnapshot } = await import('../src/canvas/sync/CanvasUndoHistory.js');
  const { itemSnapshot, changeItems } = await import('../src/canvas/itemSnapshots.js');
  const stroke = (dx, withPressure) => ({ kind: 'stroke', brush: 'pen', strokeWidth: 3, color: '#123', points: Array.from({ length: 40 }, (_, i) => withPressure
    ? { x: i / 100 + dx, y: -0 + i * 1e-17, pressure: i % 2 ? .25 : 1 } : { x: i / 100 + dx, y: i / 7 }) });
  for (const withPressure of [true, false]) {
    const original = stroke(.1, withPressure), packed = packStrokeSnapshot(original);
    assert.equal(packed.points, undefined);
    assert.equal(packStrokeSnapshot(original), packed, 'shared snapshots share one packed copy');
    assert.deepEqual(unpackStrokeSnapshot(packed), original);
    assert.ok(Object.is(unpackStrokeSnapshot(packed).points[0].y, original.points[0].y));
  }
  const odd = { ...stroke(0, true) }; odd.points = odd.points.map((p, i) => i === 3 ? { ...p, extra: 1 } : p);
  assert.equal(packStrokeSnapshot(odd), odd, 'unexpected point shapes are kept as-is');

  const history = new CanvasUndoHistory();
  let items = itemSnapshot({ s: stroke(0, true) });
  // Move the stroke, then make many unrelated changes so the move entry is old.
  let next = changeItems(items, { s: stroke(.2, true) }); history.record(items, next, ['s'], 0); history.seal(); items = next;
  for (let i = 0; i < 20; i++) { next = changeItems(items, { ['n' + i]: { kind: 'shape', x: i, y: 0 } }); history.record(items, next, ['n' + i], (i + 1) * 1000); history.seal(); items = next; }
  const moveEntry = history.entries[0].changes.get('s');
  assert.equal(moveEntry.before.points, undefined, 'pre-move version is packed');
  assert.equal(moveEntry.after, items.s, 'version still on the canvas stays shared, not copied');
  for (let i = 19; i >= 0; i--) { const restored = history.restore(items); items = restored.items; history.pop(restored); }
  const restored = history.restore(items);
  assert.deepEqual(restored.items.s, stroke(0, true), 'undo of the old move restores exact points');
  history.pop(restored);
  assert.equal(history.entries.length, 0);
});

test('history caps at 1000 entries, strips ephemeral runtime blobs, and prunes rejected server ops', async () => {
  const { MAX_UNDO_HISTORY } = await import('../src/canvas/sync/CanvasUndoHistory.js');
  const { pointsAppend } = await import('../src/canvas/sync/itemDelta.js');
  assert.equal(MAX_UNDO_HISTORY, 1000);

  const history = new CanvasUndoHistory();
  let current = {};
  for (let i = 0; i < 1005; i++) {
    const id = `s${i}`;
    const next = { ...current, [id]: { ...box, x: i / 2000, runtimeResults: { huge: 'x'.repeat(32) }, containerState: { status: 'running' } } };
    history.record(current, next, [id], i);
    history.seal();
    current = next;
  }
  assert.equal(history.entries.length, 1000);
  const newest = history.entries.at(-1).changes.get('s1004');
  assert.equal('runtimeResults' in newest.after, false);
  assert.equal('containerState' in newest.after, false);
  assert.equal(history.entries[0].changes.has('s5'), true, 'oldest 5 entries (s0..s4) were trimmed');

  // Prune rejected creation op so subsequent undo never deadlocks.
  const withoutLast = { ...current };
  delete withoutLast.s1004;
  assert.equal(history.pruneRejected(withoutLast, ['s1004']), 1);
  assert.equal(history.entries.length, 999);
  const prevUndo = history.restore(withoutLast);
  assert.equal(prevUndo.ids[0], 's1003');

  // pointsAppend keeps existing contract: value-equal copies append 0 points; shorter erases return null.
  const pts = [{ x: 0, y: 0 }, { x: 1, y: 1 }];
  assert.deepEqual(pointsAppend(pts, [...pts]).points, []);
  assert.equal(pointsAppend(pts, [pts[0]]), null);
  assert.equal(pointsAppend(pts, [...pts, { x: 2, y: 2 }]).points.length, 1);
});
