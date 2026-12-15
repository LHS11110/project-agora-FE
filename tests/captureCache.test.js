import test from 'node:test';
import assert from 'node:assert/strict';
import { batchesToDrop, contentKey, keepable, restoreCaptures } from '../src/canvas/gpuObjects/captureCache.js';
import { createGpuObjectStore } from '../src/canvas/gpuObjects/gpuObjectStore.js';

test('a kept capture matches content only, not position or key order', () => {
  const a = { kind: 'text', text: 'hi', x: .1, y: .2, width: .1, height: .05, style: { color: 'red', size: 2 } };
  assert.equal(contentKey(a), contentKey({ y: .9, x: .5, rotation: 30, depth: 4, height: .05, width: .1, text: 'hi', kind: 'text', style: { size: 2, color: 'red' } }));
  assert.notEqual(contentKey(a), contentKey({ ...a, text: 'ho' }));
  assert.notEqual(contentKey(a), contentKey({ ...a, width: .2 }));
});

test('only objects drawn from themselves alone are kept', () => {
  assert.ok(keepable({ kind: 'text', text: 'a' }));
  assert.ok(keepable({ kind: 'frame' }));
  assert.ok(!keepable({ kind: 'text', runtimeRole: 'output' }));
  assert.ok(!keepable({ kind: 'link', mediaType: 'video' }));
  assert.ok(keepable({ kind: 'shape', runtimeRole: 'timer' }));
  assert.ok(keepable({ kind: 'value' }));
  assert.ok(!keepable({ kind: 'user-group' }));
  assert.ok(!keepable(null));
});

test('without IndexedDB nothing is restored', async () => {
  let batches = 0;
  await restoreCaptures('scope', { a: { kind: 'text' } }, { onBatch: () => { batches++; } });
  assert.equal(batches, 0);
});

test('restored captures are set at once and drawn by the GPU directly', () => {
  const store = createGpuObjectStore(), seen = [];
  store.subscribe(() => seen.push(store.getSnapshot().size));
  const a = { kind: 'text', text: 'a' }, b = { kind: 'text', text: 'b' };
  const snapshot = { image: {}, top: 0, width: 10, height: 10, pad: 0, rotation: 0, bytes: 10 };
  store.restore([{ id: 'a', item: a, snapshot, html: '<p>a</p>' }, { id: 'b', item: b, snapshot, html: '<p>b</p>' }]);
  assert.equal(store.restored, false, 'more batches may follow');
  assert.equal(store.get('a', a).phase, 'gpu');
  assert.equal(store.get('b', b).html, '<p>b</p>');
  return new Promise(resolve => queueMicrotask(() => { assert.deepEqual(seen, [2]); resolve(); }));
});

test('a capture kept by another build is shown but captured again', () => {
  const store = createGpuObjectStore();
  store.keepStale = true;
  const a = { kind: 'text', text: 'a' }, snapshot = { image: {}, top: 0, width: 10, height: 10, pad: 0, rotation: 0, bytes: 10 };
  store.restore([{ id: 'a', item: a, snapshot, html: '', stale: true }]);
  assert.equal(store.get('a', a), null, 'still to be captured');
  assert.equal(store.peek('a').phase, 'gpu', 'on screen meanwhile');
  store.set('a', { item: a, snapshot, html: '', offscreen: true });
  assert.ok(store.get('a', a));
  assert.ok(!store.peek('a').stale);
});

test('a restored object whose DOM is on screen hands over once the GPU has drawn it', () => {
  const store = createGpuObjectStore();
  const a = { kind: 'text', text: 'a' }, snapshot = { image: {}, top: 0, width: 10, height: 10, pad: 0, rotation: 0, bytes: 10 };
  store.restore([{ id: 'a', item: a, snapshot, html: '', offscreen: false }]);
  assert.equal(store.get('a', a).phase, 'both');
  store.confirm('a', store.get('a', a).key);
  assert.equal(store.get('a', a).phase, 'gpu');
  store.finishRestoring();
  assert.equal(store.restored, true);
  store.clear();
  assert.equal(store.restored, false);
});

test('over budget, the least recently used batches go first', () => {
  const sizes = [{ key: 'new', size: 40, used: 3 }, { key: 'old', size: 40, used: 1 }, { key: 'mid', size: 40, used: 2 }];
  assert.deepEqual(batchesToDrop(sizes, 120), []);
  assert.deepEqual(batchesToDrop(sizes, 100), ['old']);
  assert.deepEqual(batchesToDrop(sizes, 50), ['old', 'mid']);
});

test('markup is encoded in slices as it would be in one go', async () => {
  const { encodeInSlices } = await import('../src/canvas/gpuObjects/domSnapshot.js');
  for (const text of ['', 'a<b>&"한글"', `${'x'.repeat(131_071)}😀끝`, `${'+/=가'.repeat(70_000)}`]) assert.equal(await encodeInSlices(text), encodeURIComponent(text));
});
