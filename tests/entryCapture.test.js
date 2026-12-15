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

test('the canvas opens once kept captures were looked up, without waiting for new ones', () => {
  const missing = { total: 3, done: 2 };
  assert.equal(entryReady({ editable: false, gpuOnly: true, progress: { total: 0, done: 0 }, restored: true, waitedMs: 0 }), false);
  assert.equal(entryReady({ editable: true, gpuOnly: false, progress: null, waitedMs: 0 }), true);
  assert.equal(entryReady({ editable: true, gpuOnly: true, progress: missing, restored: false, waitedMs: 100 }), false);
  assert.equal(entryReady({ editable: true, gpuOnly: true, progress: missing, restored: true, waitedMs: 100 }), true);
  assert.equal(entryReady({ editable: true, gpuOnly: true, progress: { total: 3, done: 3 }, restored: false, waitedMs: 100 }), true);
  assert.equal(entryReady({ editable: true, gpuOnly: true, progress: missing, restored: false, waitedMs: ENTRY_MAX_MS }), true);
  assert.ok(ENTRY_MAX_MS <= 2000, 'looking up kept captures never keeps the canvas shut');
});

test('objects in view without any capture show their DOM until the new capture is on screen', async () => {
  const { waitingForCapture } = await import('../src/canvas/gpuObjects/entryCapture.js');
  const store = createGpuObjectStore(), a = table('a'), b = table('b'), c = table('c');
  const snapshot = { image: {}, top: 0, width: 10, height: 10, pad: 0, rotation: 0, bytes: 10 };
  const entries = [{ id: 'a', item: a }, { id: 'b', item: b }, { id: 'c', item: c }, { id: 's', item: shape }];
  store.set('b', { item: b, snapshot, offscreen: true });
  assert.deepEqual(waitingForCapture(entries, { store }), ['a', 'c']);
  assert.deepEqual(waitingForCapture(entries, { store, limit: 1 }), ['a']);
  assert.deepEqual(waitingForCapture(entries, { store, tiny: item => item === a }), ['c'], 'too small to read: no DOM');
  // a is captured in place: it stays DOM until the GPU frame with it is presented.
  store.set('a', { item: a, snapshot });
  assert.deepEqual(waitingForCapture(entries, { store, previous: new Set(['a', 'c']) }), ['a', 'c']);
  assert.deepEqual(waitingForCapture(entries, { store }), ['c']);
  store.setPhase('a', 'gpu');
  assert.deepEqual(waitingForCapture(entries, { store, previous: new Set(['a', 'c']) }), ['c']);
  // A changed object keeps its last picture until recaptured: no DOM for it.
  store.keepStale = true; store.invalidate('b');
  assert.deepEqual(waitingForCapture([{ id: 'b', item: table('b changed') }], { store }), []);
  // One set aside while the object's DOM was in use does not come back by itself.
  store.setPhase('a', 'dom');
  assert.deepEqual(waitingForCapture([{ id: 'a', item: a }], { store }), ['a']);
  store.invalidate('a');
  assert.deepEqual(waitingForCapture([{ id: 'a', item: table('a changed') }], { store }), ['a'], 'nor once the object has changed');
});

test('a container shows its DOM as soon as its capture is outdated', async () => {
  const { waitingForCapture } = await import('../src/canvas/gpuObjects/entryCapture.js');
  const store = createGpuObjectStore(), box = { kind: 'shape', shapeType: 'rectangle', runtimeRole: 'container', containerName: 'web' };
  const snapshot = { image: {}, top: 0, width: 10, height: 10, pad: 0, rotation: 0, bytes: 10 }, entries = [{ id: 'box', item: box }];
  store.keepStale = true;
  store.set('box', { item: box, snapshot, offscreen: true });
  assert.deepEqual(waitingForCapture(entries, { store }), []);
  store.invalidate('box');
  assert.deepEqual(waitingForCapture(entries, { store }), ['box']);
  store.set('box', { item: box, snapshot });
  assert.deepEqual(waitingForCapture(entries, { store, previous: new Set(['box']) }), ['box'], 'until the GPU has the new one');
  store.setPhase('box', 'gpu');
  assert.deepEqual(waitingForCapture(entries, { store, previous: new Set(['box']) }), []);
  store.clear();
});

test('the pointer meets what the GPU shows, also while it is captured again', () => {
  const store = createGpuObjectStore(), a = { ...table('a'), width: .2, height: .1 };
  store.keepStale = true;
  store.set('a', { item: a, snapshot: { image: {}, top: 0, width: 320, height: 100, pad: 0, rotation: 0, bytes: 10 }, offscreen: true });
  assert.equal(store.drawn('a', a).width, 320);
  store.invalidate('a');
  const wider = { ...a, width: .4 };
  assert.equal(store.get('a', wider), null);
  assert.deepEqual(store.drawn('a', wider), { width: 640, height: 100 });
  assert.equal(store.drawn('b', a), null);
  store.clear();
});

test('objects in view are mounted at once, those prepared around it a few at a time', async () => {
  const { MAX_WAITING_DOM, viewFirst, waitingDom } = await import('../src/canvas/gpuObjects/entryCapture.js');
  const view = {}, prepared = {}, entry = id => ({ id, item: table(id) });
  const near = [entry('a'), entry('b')], far = Array.from({ length: 1000 }, (_, i) => entry(`f${i}`));
  const areas = viewFirst({ query: area => (area === view ? near : [...far.slice(0, 5), ...near]) }, view, prepared);
  assert.deepEqual(areas.around.map(({ id }) => id), ['f0', 'f1', 'f2', 'f3', 'f4']);
  const store = createGpuObjectStore(), options = { store, previous: new Set(), moving: false };
  assert.deepEqual(waitingDom(areas, { ...options, room: 0 }), { ids: ['a', 'b'], more: true, limit: 2 });
  assert.deepEqual(waitingDom(areas, { ...options, room: 4 }), { ids: ['a', 'b', 'f0', 'f1'], more: true, limit: 4 });
  assert.equal(waitingDom(areas, { ...options, room: 20 }).more, false);
  // While the camera moves nothing is taken away.
  assert.deepEqual(waitingDom({ inView: [near[0]], around: [] }, { ...options, room: 0, previous: new Set(['b']), moving: true }).ids, ['b', 'a']);
  // It may reach what is prepared before the next render: that is mounted at once.
  assert.equal(waitingDom(areas, { ...options, room: 0, moving: true }).ids.length, 7);
  // A view full of objects is mounted up to a limit.
  const full = waitingDom({ inView: far, around: near }, { ...options, room: 0 });
  assert.equal(full.ids.length, MAX_WAITING_DOM); assert.equal(full.more, false);
});

test('a stand-in has the colours of the theme', async () => {
  const { loadingProxy } = await import('../src/canvas/sceneRepresentation.js');
  const world = { width: 1600, height: 1000 }, light = loadingProxy(table('a'), world, 1, 'light'), dark = loadingProxy(table('a'), world, 1, 'dark');
  assert.equal(dark.__previewTheme, 'dark');
  assert.notEqual(light.__previewKey, dark.__previewKey);
});
