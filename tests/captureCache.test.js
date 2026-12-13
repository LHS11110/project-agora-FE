import test from 'node:test';
import assert from 'node:assert/strict';
import { captureScope, contentKey, keepable, restoreCaptures } from '../src/canvas/gpuObjects/captureCache.js';
import { createGpuObjectStore } from '../src/canvas/gpuObjects/gpuObjectStore.js';

test('a kept capture matches content only, not position or key order', () => {
  const a = { kind: 'text', text: 'hi', x: .1, y: .2, width: .1, height: .05, style: { color: 'red', size: 2 } };
  assert.equal(contentKey(a), contentKey({ y: .9, x: .5, rotation: 30, depth: 4, height: .05, width: .1, text: 'hi', kind: 'text', style: { size: 2, color: 'red' } }));
  assert.notEqual(contentKey(a), contentKey({ ...a, text: 'ho' }));
  assert.notEqual(contentKey(a), contentKey({ ...a, width: .2 }));
  assert.notEqual(captureScope('42:light'), captureScope('42:dark'));
});

test('only objects drawn from themselves alone are kept', () => {
  assert.ok(keepable({ kind: 'text', text: 'a' }));
  assert.ok(keepable({ kind: 'frame' }));
  assert.ok(!keepable({ kind: 'text', runtimeRole: 'output' }));
  assert.ok(!keepable({ kind: 'link', mediaType: 'video' }));
  assert.ok(!keepable({ kind: 'user-group' }));
  assert.ok(!keepable(null));
});

test('without IndexedDB nothing is restored', async () => {
  assert.equal((await restoreCaptures('scope', { a: { kind: 'text' } })).size, 0);
});

test('restored captures are set at once and drawn by the GPU directly', () => {
  const store = createGpuObjectStore(), seen = [];
  store.subscribe(() => seen.push(store.getSnapshot().size));
  const a = { kind: 'text', text: 'a' }, b = { kind: 'text', text: 'b' };
  const snapshot = { image: {}, top: 0, width: 10, height: 10, pad: 0, rotation: 0, bytes: 10 };
  store.setMany([{ id: 'a', item: a, snapshot, html: '<p>a</p>' }, { id: 'b', item: b, snapshot, html: '<p>b</p>' }]);
  assert.equal(store.get('a', a).phase, 'gpu');
  assert.equal(store.get('b', b).html, '<p>b</p>');
  return new Promise(resolve => queueMicrotask(() => { assert.deepEqual(seen, [2]); resolve(); }));
});
