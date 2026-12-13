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

test('the loading screen waits for every capturable object, or the view on a huge canvas', async () => {
  const { ENTRY_MAX_OBJECTS, entryTargets } = await import('../src/canvas/gpuObjects/entryCapture.js');
  const items = { a: table('a'), b: table('b'), s: shape, 'portfolio-settings': { kind: 'portfolio', title: 'p' } };
  assert.deepEqual(entryTargets(items, () => 'view').map(entry => entry.id), ['a', 'b']);
  const many = Object.fromEntries(Array.from({ length: ENTRY_MAX_OBJECTS + 1 }, (_, i) => [`t${i}`, table(`t${i}`)]));
  assert.equal(entryTargets(many, () => 'view'), 'view');
});

test('objects in view without any capture show their DOM until the new capture is on screen', async () => {
  const { waitingForCapture } = await import('../src/canvas/gpuObjects/entryCapture.js');
  const store = createGpuObjectStore(), a = table('a'), b = table('b'), c = table('c');
  const snapshot = { image: {}, top: 0, width: 10, height: 10, pad: 0, rotation: 0, bytes: 10 };
  const entries = [{ id: 'a', item: a }, { id: 'b', item: b }, { id: 'c', item: c }, { id: 's', item: shape }];
  store.set('b', { item: b, snapshot, offscreen: true });
  assert.deepEqual(waitingForCapture(entries, { store }), ['a', 'c']);
  assert.deepEqual(waitingForCapture(entries, { store, limit: 1 }), ['a']);
  // a is captured in place: it stays DOM until the GPU frame with it is presented.
  store.set('a', { item: a, snapshot });
  assert.deepEqual(waitingForCapture(entries, { store, previous: new Set(['a', 'c']) }), ['a', 'c']);
  assert.deepEqual(waitingForCapture(entries, { store }), ['c']);
  store.setPhase('a', 'gpu');
  assert.deepEqual(waitingForCapture(entries, { store, previous: new Set(['a', 'c']) }), ['c']);
  // A changed object keeps its last picture until recaptured: no DOM for it.
  store.keepStale = true; store.invalidate('b');
  assert.deepEqual(waitingForCapture([{ id: 'b', item: table('b changed') }], { store }), []);
});
