import test from 'node:test';
import assert from 'node:assert/strict';
import SceneViewModel from '../src/canvas/SceneViewModel.js';
import WorkerGpuRenderer from '../src/canvas/wgpu/WorkerGpuRenderer.js';
import { MoveGroups } from '../src/canvas/wgpu/moveGroups.js';
import { createGpuObjectStore } from '../src/canvas/gpuObjects/gpuObjectStore.js';
import { createLiveContentRegistry } from '../src/canvas/content/LiveContentContext.js';
import { createTransitPlayer } from '../src/canvas/assembly/transitPlayer.js';
import { createConnectorLabelStore, isLabelKey, labelBox, labelPicture, spriteOwner } from '../src/canvas/connectors/connectorLabels.js';
import { hasNoAssets, isStaticHtml, pageBackground, staticHtmlDocument } from '../src/canvas/content/staticHtml.js';
import { keepable } from '../src/canvas/gpuObjects/captureCache.js';
import { rasterDescriptor } from '../src/canvas/rasterObjectCache.js';
import { buildDepthRenderGroups } from '../src/canvas/depthRenderGroups.js';
import { WarmCandidates } from '../src/canvas/gpuObjects/useWarmCapture.js';
import { BOX_CREATION_TOOLS, buildCreatedObject } from '../src/canvas/objectCreation.js';
import { hasCustomShapeRole } from '../src/canvas/shapeRole.js';
import { isVectorItem } from '../src/canvas/vectorHitTest.js';
import { itemSnapshot, changeItems } from '../src/canvas/itemSnapshots.js';

const world = { width: 1600, height: 1000 };
const box = (x, y) => ({ kind: 'shape', shapeType: 'rectangle', x, y, width: .1, height: .1 });
const picture = { image: {}, width: 80, height: 20, pad: 16, top: 0 };

test('a connector label is DOM until its picture is on screen, then part of the line', () => {
  const labels = createConnectorLabelStore(), gpu = createGpuObjectStore(), scene = new SceneViewModel();
  let items = itemSnapshot({ a: box(.1, .1), b: box(.5, .1), c: { kind: 'connector', from: 'a', to: 'b', label: 'calls' } });
  const only = { paint: new Set(), handover: new Set(), exact: true, labels }, none = new Set();
  const entries = () => Object.entries(items).map(([id, item]) => ({ id, item, bounds: { minX: 0, minY: 0, maxX: 1, maxY: 1 } }));
  let shown = entries();
  const layer = () => scene.update(shown, items, world, 1, none, none, 0, null, 'high', gpu, only).depthLayers[0];
  const domIds = () => layer().domObjects.map(([id]) => id);
  assert.deepEqual(domIds(), ['c']);
  const [[content]] = labels.missing([items.c]);
  labels.set(content, picture, ['c']);
  const sprite = () => layer().labels['c#label'], key = sprite().__snapshot;
  assert.ok(isLabelKey(key) && labelPicture(key) === picture);
  assert.deepEqual(domIds(), ['c'], 'both until the GPU frame is on screen');
  labels.confirm('c#label', key);
  assert.deepEqual(domIds(), []);
  assert.equal(labels.missing([items.c]).size, 0);
  // Moving it or an end keeps the picture; another text needs another one.
  items = changeItems(items, { c: { ...items.c, bend: .3 } }); shown = entries();
  assert.equal(sprite().__snapshot, key);
  items = changeItems(items, { c: { ...items.c, label: 'reads' } }); shown = entries();
  assert.deepEqual(domIds(), ['c']);
  assert.equal(sprite(), undefined);
  labels.clear();
  assert.equal(labelPicture(key), null);
  // One that cannot be captured is not tried again.
  const [[other]] = labels.missing([items.c]);
  labels.fail(other);
  assert.equal(labels.missing([items.c]).size, 0);
  assert.deepEqual(domIds(), ['c']);
});

test('losing the GPU leaves nothing blank: text and code waiting for a capture are drawn without one', () => {
  const scene = new SceneViewModel(), gpu = createGpuObjectStore(), none = new Set();
  const items = itemSnapshot({ t: { kind: 'text', text: 'plain', x: .1, y: .1, width: .1, height: .1 }, c: { kind: 'code', language: 'python', code: 'print(1)', x: .3, y: .1, width: .1, height: .1 } });
  const entries = Object.entries(items).map(([id, item]) => ({ id, item, bounds: { minX: 0, minY: 0, maxX: 1, maxY: 1 } }));
  const vectors = only => Object.keys(scene.update(entries, items, world, 1, none, none, 0, null, 'high', gpu, only).depthLayers[0].vectors);
  assert.deepEqual(vectors({ paint: new Set(), handover: new Set(), exact: true }), []);
  gpu.disable();
  assert.deepEqual(vectors(null), ['t', 'c']);
});

test('a label goes over live DOM of its depth, in the first renderer when nothing is under it', () => {
  const label = { kind: 'shape', __snapshot: 'label1', x: .1, y: .1, width: .05, height: .02 };
  const timer = { kind: 'shape', runtimeRole: 'timer' }, bounds = { minX: .1, minY: .1, maxX: .2, maxY: .2 };
  const layer = { depth: 0, objects: [['t', timer, bounds]], domObjects: [['t', timer, bounds]], vectors: itemSnapshot({}), inkItems: itemSnapshot({}), labels: itemSnapshot({ 'c#label': label }) };
  assert.deepEqual(buildDepthRenderGroups([layer], () => true, new Map()).map(group => Object.keys(group.vectors)), [[], ['c#label']]);
  assert.deepEqual(buildDepthRenderGroups([layer], () => false, new Map()).map(group => Object.keys(group.vectors)), [['c#label']]);
});

test('a picture that is outdated by something else is taken again, though the object is the same', () => {
  const gpu = createGpuObjectStore(), candidates = new WarmCandidates(); gpu.keepStale = true;
  const items = itemSnapshot({ h: { kind: 'text', contentMode: 'code', language: 'html', text: '<p>a</p>', x: 0, y: 0, width: .1, height: .1 } });
  const captured = (id, item) => Boolean(gpu.get(id, item)) || gpu.failed.get(id) === item;
  const pending = () => [...candidates.update(items, captured, gpu.epoch, gpu.outdated).keys()];
  const picture = () => gpu.set('h', { item: items.h, snapshot: { width: 1, height: 1, rotation: 0, bytes: 1 }, html: '', offscreen: true });
  assert.deepEqual(pending(), ['h']);
  picture(); assert.deepEqual(pending(), []);
  gpu.invalidate('h'); assert.deepEqual(pending(), ['h']);
  gpu.markFailed('h', items.h); assert.deepEqual(pending(), [], 'it stays DOM as it is now');
  gpu.invalidate('h'); assert.deepEqual(pending(), ['h'], 'until what it shows changes again');
  picture(); assert.deepEqual(pending(), []);
});

test('what a tool creates is either a plain vector or a role of its own, for every part of the renderer', () => {
  // A role missing from shapeRole.js is drawn twice: as a bare rectangle and as its content.
  for (const tool of BOX_CREATION_TOOLS) {
    const { item } = buildCreatedObject(tool, { x: 0, y: 0 }, { user: { id: 1 }, userGroupTemplate: { id: 'g', name: 'g' } });
    if (item?.kind === 'shape') assert.equal(hasCustomShapeRole(item), !isVectorItem(item), tool);
  }
});

test('a label is centred on the middle of the line and moves with it', () => {
  const labels = createConnectorLabelStore(), item = { kind: 'connector', from: 'a', to: 'b', label: 'x' };
  labels.set([...labels.missing([item]).keys()][0], picture);
  const key = labels.get(item).key;
  const at = labelBox(key, { curvePoints: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }] });
  assert.deepEqual([at.left, at.top, at.minX, at.maxY], [60, -10, 44, 26]);
  assert.equal(labelBox('label-gone', { curvePoints: [{ x: 0, y: 0 }] }), null);
  const line = { curvePoints: [{ x: 0, y: 0 }, { x: 101, y: 0 }] }, sprite = labels.place('c', item, line, world);
  assert.equal(sprite.item.x * world.width, 11, 'on a whole pixel');
  assert.equal(labels.place('c', item, line, world), sprite, 'the same sprite while nothing moves');
  assert.equal(spriteOwner(sprite.id), 'c'); assert.equal(spriteOwner('note'), 'note'); assert.equal(spriteOwner(7), 7);
  const items = { a: box(.1, .1), b: box(.5, .1) }, plain = rasterDescriptor('c', item, world, items);
  // What scales or turns a connector does so about the middle of its box, not the world's corner.
  assert.ok(plain.centerX > 400 && plain.centerX < 720 && plain.x === 0);
});

test('only pages that just show something count as static HTML', () => {
  for (const page of ['<h1>Title</h1><p style="color:red">x</p>', '<style>body{background:linear-gradient(red,blue)}</style><table><tr><td>1</td></tr></table>',
    '<img src="data:image/png;base64,AA=="><svg viewBox="0 0 1 1"><path d="M0 0L1 1"/></svg>', '<div style="background:url(data:image/png;base64,AA==)">x</div>',
    '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><!-- hover transition note --><style>/* animation: none */ p{color:#333}</style><p>hi</p>']) assert.equal(isStaticHtml(page), true, page);
  for (const page of ['', '<script>1</script>', '<b onclick=x()>a</b>', '<svg/onload=x()>', '<a href="https://x.example">a</a>', '<a name=x>a</a>', '<input>', '<button>a</button>', '<details><summary>a</summary>b</details>',
    '<img src="https://x.example/a.png">', '<img src=/api/me>', '<img srcset="a.png 1x">', '<iframe srcdoc="x"></iframe>', '<video></video>', '<meta http-equiv=refresh content=0>',
    '<style>p{animation:a 1s}</style>', '<style>p:hover{color:red}</style>', '<style>@import "a.css";</style>', '<div style="background:url( \'https://x.example/a.png\' )">', '<style>p{background:\\75rl(/a)}</style>', '<p contenteditable>a</p>']) assert.equal(isStaticHtml(page), false, page);
  assert.equal(hasNoAssets({ css: [], js: [] }), true);
  assert.equal(hasNoAssets({ css: ['p{}'], js: [] }), false);
  assert.equal(hasNoAssets({ css: [], js: [], values: { a: 1 } }), false);
  const page = staticHtmlDocument('<p>x</p>');
  assert.match(page, /default-src 'none'/); assert.match(page, /img-src data:;/);
  assert.doesNotMatch(page, /<script|https:/);
  assert.equal(keepable({ kind: 'code', language: 'html', code: '<p>x</p>' }), false);
});

test('the background of a page covers all of it, or the page stays live', () => {
  const style = over => ({ backgroundColor: 'rgba(0, 0, 0, 0)', backgroundImage: 'none', backgroundSize: 'auto', backgroundPosition: '0% 0%', backgroundRepeat: 'repeat', backgroundAttachment: 'scroll', ...over });
  const page = { documentElement: { getBoundingClientRect: () => ({ left: 0, top: 0, width: 200, height: 90 }) }, body: {} };
  const of = (html, body) => pageBackground(page, node => (node === page.body ? style(body) : style(html)));
  assert.deepEqual(of({}, {}), []);
  assert.deepEqual(of({}, { backgroundColor: 'red' }), ['background-color:red']);
  assert.deepEqual(of({ backgroundColor: 'blue' }, { backgroundColor: 'red' }), ['background-color:blue']);
  assert.ok(of({}, { backgroundImage: 'linear-gradient(red, blue)' }).includes('background-size:200px 90px'));
  assert.equal(of({}, { backgroundImage: 'linear-gradient(red, blue)', backgroundSize: 'cover' }), null);
});

test('connected terminals are never dropped to make room for other live content', () => {
  const live = createLiveContentRegistry(2);
  live.activate('t1', 'terminal:t1'); live.activate('t2', 'terminal:t2'); live.activate('t3', 'terminal:t3');
  for (const id of ['a', 'b', 'c']) live.activate(id, 'video:' + id);
  assert.deepEqual(live.getSnapshot(), ['t1', 't2', 't3', 'b', 'c']);
  live.deactivate('t2');
  assert.deepEqual(live.getSnapshot(), ['t1', 't3', 'b', 'c']);
});

test('a belt is DOM only while something rides it', () => {
  const told = [], frames = [];
  let time = 100;
  const player = createTransitPlayer({ groups: { set: () => true, land() {}, delete() {} }, gpu: () => true, riders: ids => told.push(ids && [...ids]), now: () => time, request: fn => frames.push(fn), cancel() {} });
  const belt = { kind: 'shape', runtimeRole: 'conveyor', x: 0, y: 0, width: .5, height: .1 };
  const item = { kind: 'text', text: 'x', x: .4, y: .4, width: .2, height: .2, assemblyProduct: { transit: { path: [[0, 0], [.5, .5]], via: ['belt', 'gone'], start: 100, duration: 1000 } } };
  player.update({ p: item, belt });
  assert.deepEqual(told, []);
  frames.shift()();
  assert.deepEqual(told, [['belt']]);
  time = 2000;
  frames.shift()();
  assert.deepEqual(told, [['belt'], null]);
});

test('a group turns by a value of its own, without touching the frame on screen', () => {
  const groups = new MoveGroups(), ids = new Set(['a']), pose = turn => ({ dx: 0, dy: 0, scale: 1, alpha: 1, turn });
  let emitted = 0; groups.subscribe(() => emitted++);
  groups.pose('spin', ids, pose(1)); groups.pose('spin', ids, pose(1)); groups.pose('spin', ids, pose(2));
  assert.equal(emitted, 2);
  const renderer = Object.create(WorkerGpuRenderer.prototype), sent = new Float32Array(64 * 5);
  Object.assign(renderer, { offsets: sent, sentOffsets: sent });
  renderer.set_group_turn(3, 1.5);
  assert.notEqual(renderer.offsets, sent);
  assert.equal(renderer.offsets[64 * 4 + 3], 1.5);
  assert.equal(sent[64 * 4 + 3], 0);
  renderer.set_group_turn(0, 1); renderer.set_group_turn(64, 1);
  assert.equal(renderer.offsets.filter(Boolean).length, 1);
});
