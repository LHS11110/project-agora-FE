import test from 'node:test';
import assert from 'node:assert/strict';
import SceneViewModel from '../src/canvas/SceneViewModel.js';
import { createGpuObjectStore, canUseGpuObject, gpuObjectProxy } from '../src/canvas/gpuObjects/gpuObjectStore.js';
import { changeItems, itemSnapshot } from '../src/canvas/itemSnapshots.js';
import { loadingProxy, markdownWords } from '../src/canvas/sceneRepresentation.js';

const world = { width: 1600, height: 1000 };
const none = new Set();
const text = { kind: 'text', renderMode: 'markdown', text: '**굵게** 본문', x: .1, y: .1, width: .1, height: .05 };
const capture = (store, id, item, phase = true) => store.set(id, { item, html: '', offscreen: phase, snapshot: { image: {}, pad: 24, rotation: 0, bytes: 10, width: 160, height: 50 } });
const only = (paint = none, handover = none) => ({ paint, handover });

function scene(item = text) {
  const store = createGpuObjectStore(), model = new SceneViewModel();
  store.keepStale = true;
  const state = { items: itemSnapshot({ t: item }) };
  const entries = [{ id: 't', item, bounds: { minX: .1, minY: .1, maxX: .2, maxY: .15 } }];
  state.layer = ({ dom = none, selected = none, paint = none, handover = none } = {}) => model.update(entries, state.items, world, 1, dom, selected, 0, null, 'high', store, only(paint, handover)).depthLayers[0];
  return { store, model, state };
}

test('GPU-only: an object not captured yet shows a GPU stand-in, never its DOM', () => {
  const { state, store } = scene();
  const layer = state.layer();
  assert.equal(layer.domObjects.length, 0);
  assert.equal(layer.vectors.t.kind, 'text');
  assert.equal(layer.vectors.t.text, '굵게 본문', 'its words, without markdown');
  capture(store, 't', text);
  assert.ok(state.layer().vectors.t.__snapshot, 'then its capture');
  assert.equal(state.layer().domObjects.length, 0);
});

test('GPU-only: a selected object keeps its GPU picture under an invisible DOM shell', () => {
  const { state, store, model } = scene();
  capture(store, 't', text);
  const selected = new Set(['t']);
  const layer = state.layer({ dom: selected, selected });
  assert.equal(layer.domObjects.length, 1, 'the shell carries handles and controls');
  assert.ok(layer.vectors.t.__snapshot, 'the GPU still draws it');
  assert.equal(model.showsDom('t', text), false);
  assert.equal(layer.vectors.t.__selectionOutline, undefined, 'the shell outlines it');
  const many = state.layer({ selected });
  assert.equal(many.vectors.t.__selectionOutline, true, 'without a shell the GPU outlines it');
});

test('GPU-only: a changed object keeps its last picture, stretched, until captured again', () => {
  const { state, store } = scene();
  capture(store, 't', text);
  const before = state.layer().vectors.t;
  const wider = { ...text, width: .2, text: '다른 글' };
  state.items = changeItems(state.items, { t: wider });
  store.invalidate('t');
  assert.equal(store.get('t', wider), null, 'it is not current, so it is captured again');
  const shown = state.layer().vectors.t;
  assert.equal(shown.__snapshot, before.__snapshot);
  assert.ok(Math.abs(shown.width - before.width * 2) < 1e-9);
  assert.equal(state.layer().domObjects.length, 0);
  store.remove('t');
  assert.equal(store.peek('t'), null, 'a deleted object loses it');
});

test('GPU-only: DOM shows only for what the GPU cannot draw, and after an edit until the new capture is on screen', () => {
  const { state, store, model } = scene();
  capture(store, 't', text);
  const editing = new Set(['t']);
  let layer = state.layer({ dom: editing, paint: editing });
  assert.equal(layer.domObjects.length, 1);
  assert.equal(layer.vectors.t, undefined);
  assert.equal(model.showsDom('t', text), true);
  const edited = { ...text, text: '고친 글' };
  state.items = changeItems(state.items, { t: edited });
  store.invalidate('t');
  const handover = new Set(['t']);
  layer = state.layer({ dom: handover, handover });
  assert.equal(layer.domObjects.length, 1, 'its DOM, not the stale picture');
  assert.equal(model.showsDom('t', edited), true);
  capture(store, 't', edited, false);
  layer = state.layer({ dom: handover, handover });
  assert.ok(layer.vectors.t.__snapshot, 'the new capture goes to the GPU');
  assert.equal(model.showsDom('t', edited), true, 'both, until presented');
  store.confirm('t', layer.vectors.t.__snapshot);
  assert.equal(model.showsDom('t', edited), false);
  assert.equal(state.layer({ dom: handover, handover }).domObjects.length, 1, 'as a shell until the page drops it');
  assert.equal(state.layer().domObjects.length, 0);
  store.clear();
});

test('GPU-only: an object used as DOM and left unchanged shows its DOM, never a stand-in, until the GPU has it again', () => {
  const { state, store, model } = scene();
  capture(store, 't', text);
  const used = new Set(['t']);
  store.setPhase('t', 'dom');
  state.layer({ dom: used, paint: used });
  const layer = state.layer({ dom: used, handover: used });
  assert.equal(model.showsDom('t', text), true);
  assert.equal(layer.domObjects.length, 1);
  store.setPhase('t', 'both');
  const both = state.layer({ dom: used, handover: used });
  assert.ok(both.vectors.t.__snapshot);
  store.confirm('t', both.vectors.t.__snapshot);
  assert.equal(model.showsDom('t', text), false);
  store.clear();
});

test('GPU-only: content the GPU cannot draw stays DOM', () => {
  const video = { kind: 'link', mediaType: 'video', url: 'https://example.com/v.mp4', x: 0, y: 0, width: .1, height: .1 };
  const { state, model } = scene(video);
  assert.equal(state.layer().domObjects.length, 1);
  assert.equal(model.showsDom('t', video), true);
});

test('frames are captured; their stand-in is an outline; failures are recorded', () => {
  const frame = { kind: 'frame', title: '01', x: 0, y: 0, width: .8, height: .72 };
  assert.equal(canUseGpuObject(frame), true);
  const proxy = loadingProxy(frame, world, 1);
  assert.equal(proxy.fillOpacity, 0);
  assert.equal(proxy.strokeEnabled, true);
  const store = createGpuObjectStore();
  store.markFailed('f', frame);
  assert.equal(store.failed.get('f'), frame);
  capture(store, 'f', frame);
  assert.equal(store.failed.has('f'), false);
  store.clear();
});

test('a stale capture is stretched to the current size; a current one is not', () => {
  const entry = { width: 160, height: 50, rotation: 0, itemRotation: 0, item: text };
  assert.equal(gpuObjectProxy({ ...text, width: .2 }, entry, world).width, 160 / 1600);
  assert.equal(gpuObjectProxy({ ...text, width: .2 }, { ...entry, stale: true }, world).width, 320 / 1600);
});

test('markdown reduced to its words', () => {
  assert.equal(markdownWords('# 제목\n**굵게** _기울임_ `코드`\n- [x] 할 일\n1. [링크](https://a)'), '제목\n굵게 기울임 코드\n할 일\n링크');
});
