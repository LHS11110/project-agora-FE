import test from 'node:test';
import assert from 'node:assert/strict';
import SceneViewModel from '../src/canvas/SceneViewModel.js';
import InkMeshScene from '../src/canvas/wgpu/InkMeshScene.js';
import { WgpuSceneBatcher } from '../src/canvas/wgpu/WgpuSceneBatcher.js';
import { strokeMeshData } from '../src/canvas/wgpu/strokeMesh.js';
import { hasHardwareWebGPU } from '../src/canvas/wgpu/webgpuSupport.js';
import { createGpuObjectStore, canUseGpuObject } from '../src/canvas/gpuObjects/gpuObjectStore.js';
import { hitTestVector } from '../src/canvas/vectorHitTest.js';
import { changeItems, itemSnapshot } from '../src/canvas/itemSnapshots.js';

const world = { width: 1600, height: 1000 };
const note = { kind: 'note', text: 'hi', x: .1, y: .1, width: .1, height: .1 };
const capture = (store, id, item, size = { width: 160, height: 100 }) => store.set(id, { item, html: '', snapshot: { image: {}, pad: 24, rotation: 0, bytes: 10, ...size } });
const stroke = (over = {}) => ({ kind: 'stroke', brush: 'pen', color: '#112233', strokeWidth: 4, complete: true, shadowEnabled: false, points: Array.from({ length: 12 }, (_, i) => ({ x: .1 + i * .01, y: .1 + Math.sin(i) * .01 })), ...over });

test('software WebGPU adapters are rejected so the canvas can still take a WebGL context', async () => {
  const gpu = info => ({ requestAdapter: async () => info && { info } });
  assert.equal(await hasHardwareWebGPU(gpu({ architecture: 'ampere', isFallbackAdapter: false })), true);
  assert.equal(await hasHardwareWebGPU(gpu({ architecture: 'swiftshader' })), false);
  assert.equal(await hasHardwareWebGPU(gpu({ isFallbackAdapter: true })), false);
  assert.equal(await hasHardwareWebGPU(gpu(null)), false);
  assert.equal(await hasHardwareWebGPU(undefined), false);
});

test('a captured object leaves the DOM only after the GPU has presented it, and returns when used or edited', () => {
  const store = createGpuObjectStore(), scene = new SceneViewModel(), none = new Set();
  let items = itemSnapshot({ n: note });
  const entries = [{ id: 'n', item: note, bounds: { minX: .1, minY: .1, maxX: .2, maxY: .2 } }];
  const layer = (selected = none) => scene.update(entries, items, world, 1, selected, selected, 0, null, 'high', store).depthLayers[0];
  assert.equal(layer().domObjects.length, 1);
  capture(store, 'n', note);
  assert.equal(layer().domObjects.length, 1, 'both, until the frame is on screen');
  const key = layer().vectors.n.__snapshot;
  assert.ok(key);
  store.confirm('n', 'stale');
  assert.equal(layer().domObjects.length, 1);
  store.confirm('n', key);
  assert.equal(layer().domObjects.length, 0);
  assert.equal(layer().vectors.n.__snapshot, key);
  const selected = layer(new Set(['n']));
  assert.equal(selected.domObjects.length, 1);
  assert.equal(selected.vectors.n, undefined);
  items = changeItems(items, { n: { ...note, text: 'edited' } });
  assert.equal(layer().domObjects.length, 1);
  assert.equal(layer().vectors.n, undefined, 'an outdated capture is never shown');
  store.clear();
});

test('moving an object keeps its capture; changing its content or size drops it', () => {
  const store = createGpuObjectStore();
  capture(store, 'n', note);
  assert.ok(store.get('n', { ...note, x: .5, y: .5, depth: 3 }));
  assert.equal(store.get('n', { ...note, width: .2 }), null);
  assert.equal(store.get('n', { ...note, color: '#ffffff' }), null);
  store.disable();
  assert.equal(store.getSnapshot().size, 0);
  capture(store, 'n', note);
  assert.equal(store.getSnapshot().size, 0, 'nothing is captured once the GPU is lost');
});

test('objects that never hold still stay in the DOM', () => {
  assert.equal(canUseGpuObject(note), true);
  assert.equal(canUseGpuObject({ kind: 'table' }), true);
  // At rest these are pictures; the page keeps them in DOM while they run.
  for (const item of [{ kind: 'shape', runtimeRole: 'terminal' }, { kind: 'shape', runtimeRole: 'conveyor' }, { kind: 'link', mediaType: 'youtube' }, { kind: 'code', language: 'html', code: '<h1>x</h1>' }]) assert.equal(canUseGpuObject(item), true, JSON.stringify(item));
  for (const item of [{ kind: 'shape', runtimeRole: 'timer', timerDeadline: 5 }, { kind: 'code', language: 'html', code: '<script>1</script>' },
    { kind: 'link', mediaType: 'video' }, { kind: 'shape', runtimeRole: 'output', runtimeState: { running: true } },
    { kind: 'shape', shapeType: 'rectangle' }, stroke(), { kind: 'connector' }]) assert.equal(canUseGpuObject(item), false, JSON.stringify(item));
});

test('GPU-drawn objects take the pointer; a frame only at its border', () => {
  const items = { n: note, f: { kind: 'frame', x: 0, y: 0, width: .5, height: .5 } };
  const entries = Object.entries(items).map(([id, item]) => ({ id, item, bounds: { minX: item.x, minY: item.y, maxX: item.x + item.width, maxY: item.y + item.height } }));
  const index = { items, query: () => entries }, drawn = (id, item) => ({ width: item.width * 1600, height: item.height * 1000 });
  assert.equal(hitTestVector(index, { x: .15, y: .15 }, world, 1, new Map(), 1), null);
  assert.equal(hitTestVector(index, { x: .15, y: .15 }, world, 1, new Map(), 1, drawn).id, 'n');
  assert.equal(hitTestVector(index, { x: .4, y: .4 }, world, 1, new Map(), 1, drawn), null);
  assert.equal(hitTestVector(index, { x: .5, y: .4 }, world, 1, new Map(), 1, drawn).id, 'f');
});

test('strokes become closed contours with premultiplied color', () => {
  const data = strokeMeshData(stroke({ opacity: .5 }), 1600, 1000);
  assert.equal(data.fills.length, 3);
  assert.equal(data.fills[1] >>> 24, 128);
  assert.equal(data.fills[1] & 255, Math.round(0x11 * .5));
  assert.equal(data.lengths.reduce((a, b) => a + b, 0) * 2, data.coords.length);
  assert.ok(data.coords.every(Number.isFinite));
  assert.equal(strokeMeshData({ ...stroke(), points: [] }, 1600, 1000), null);
  for (const brush of ['ink', 'highlighter', 'spray', 'line']) assert.ok(strokeMeshData(stroke({ brush }), 1600, 1000).coords.length, brush);
});

test('mesh batches keep their place between sprites', () => {
  let batches = null;
  const sprite = id => ({ id, hidden: false, tint: null, resource: { textureHandle: { texId: 7, uvMinX: 0, uvMinY: 0, uvMaxX: 1, uvMaxY: 1 } }, descriptor: { x: 0, y: 0, centerX: 0, centerY: 0 }, raster: { left: 0, top: 0, width: 1, height: 1 } });
  new WgpuSceneBatcher().sync({ update_scene: (_, ids, starts, counts) => { batches = [[...ids], [...starts], [...counts]]; } }, [sprite('a'), { mesh: 5 }, { mesh: 6 }, sprite('b')]);
  assert.deepEqual(batches, [[7, 0x80000000, 0x80000000, 7], [0, 5, 6, 1], [1, 1, 1, 1]]);
});

test('ink stays on the 2D renderer until the GPU frame holding it is presented', () => {
  const app = { threaded: true, presentedSceneVersion: 0, uploads: [], upload_stroke(id) { this.uploads.push(id); }, remove_mesh() {} };
  const scene = new InkMeshScene({ acquire() {}, release() {} }, () => {});
  let items = itemSnapshot({ a: stroke(), b: stroke() });
  const update = (extra = {}) => scene.update({ app, items, world, budgetMs: 50, ...extra });
  assert.equal(update({ app: null }), false);
  assert.equal(scene.items2d, items, 'everything is 2D without a GPU');
  assert.equal(update(), true);
  assert.equal(scene.items2d, items);
  scene.synced(1); app.presentedSceneVersion = 1; update();
  assert.deepEqual(Object.keys(scene.items2d), []);
  assert.equal(scene.gpuOnly, 2);

  items = changeItems(items, { c: stroke() });
  assert.equal(update(), true);
  assert.deepEqual(Object.keys(scene.items2d), ['c'], 'a new stroke is visible at once');
  scene.synced(2); app.presentedSceneVersion = 2; update();
  assert.deepEqual(Object.keys(scene.items2d), []);

  items = changeItems(items, { a: { ...items.a, __selectionOutline: true } });
  update();
  assert.deepEqual(Object.keys(scene.items2d), ['a'], 'a selected stroke is drawn with its outline in 2D');
  assert.equal(scene.drawables().length, 2);
  update({ routed: new Set(['b']) });
  assert.deepEqual(Object.keys(scene.items2d).sort(), ['a', 'b'], 'so is a dragged one');
  app.onMeshesFailed([app.uploads.at(-1)]);
  assert.deepEqual(scene.waiting.has('c'), true, 'and one that could not be tessellated');
  items = changeItems(items, {}, ['a', 'b', 'c']); update();
  assert.deepEqual(Object.keys(scene.items2d), []);
});
