import test from 'node:test';
import assert from 'node:assert/strict';
import { ENTRY_MAX_MS, entryCaptureProgress, entryReady } from '../src/canvas/gpuObjects/entryCapture.js';
import { createGpuObjectStore } from '../src/canvas/gpuObjects/gpuObjectStore.js';

const table = (title, extra = {}) => ({ kind: 'table', title, x: .1, y: .1, width: .1, height: .05, ...extra });
const shape = { kind: 'shape', shapeType: 'rectangle', x: .1, y: .1, width: .1, height: .1, fill: '#ff0000' };

test('only capturable objects in view count, and a failed or refused capture counts as done', () => {
  const store = createGpuObjectStore();
  const a = table('a'), b = table('b'), c = table('c'), d = table('d'), hidden = table('hidden');
  const entries = [{ id: 'a', item: a }, { id: 'b', item: b }, { id: 'c', item: c }, { id: 'd', item: d },
    { id: 'shape', item: shape }, { id: 'dom', item: table('dom') }, { id: 'hidden', item: hidden }];
  const options = { store, keepDom: new Set(['dom']), omit: item => item === hidden };
  assert.deepEqual(entryCaptureProgress(entries, options), { total: 4, done: 0 });
  store.refused.set('b', b);
  store.failed.set('c', c);
  store.failed.set('d', table('d before it changed'));
  assert.deepEqual(entryCaptureProgress(entries, options), { total: 4, done: 2 });
});

test('the canvas opens when its view is captured, or after waiting long enough', () => {
  assert.equal(entryReady({ editable: false, gpuOnly: true, progress: { total: 0, done: 0 }, waitedMs: 0 }), false);
  assert.equal(entryReady({ editable: true, gpuOnly: false, progress: null, waitedMs: 0 }), true);
  assert.equal(entryReady({ editable: true, gpuOnly: true, progress: { total: 3, done: 2 }, waitedMs: 100 }), false);
  assert.equal(entryReady({ editable: true, gpuOnly: true, progress: { total: 3, done: 3 }, waitedMs: 100 }), true);
  assert.equal(entryReady({ editable: true, gpuOnly: true, progress: { total: 3, done: 0 }, waitedMs: ENTRY_MAX_MS }), true);
});
