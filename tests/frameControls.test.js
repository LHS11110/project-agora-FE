import test from 'node:test';
import assert from 'node:assert/strict';
import { createFrameStore, frameRoles, hasFrameControls, newFrame, nextFrameId, validFrame } from '../src/canvas/portfolio/frameModel.js';
import { createFrameControls, entriesInFrame } from '../src/canvas/portfolio/frameControl.js';
import { exportManifest } from '../src/canvas/asCode/manifest.js';
import { keepable } from '../src/canvas/gpuObjects/captureCache.js';
import { isPressable } from '../src/canvas/gpuObjects/gpuObjectStore.js';
import { hitTestVector } from '../src/canvas/vectorHitTest.js';
import CanvasSpatialBTree from '../src/components/CanvasSpatialBTree.js';

const WORLD = { width: 1000, height: 1000 };
const frame = (roles, changes = {}) => ({ ...newFrame(), x: 0, y: 0, width: .5, height: .5, ...(roles ? { frameRoles: roles } : {}), ...changes });
const container = (x, status, changes = {}) => ({ kind: 'shape', runtimeRole: 'container', containerName: `c${x}`, x, y: .1, width: .05, height: .05, ...(status ? { containerState: { status } } : {}), ...changes });

function setup(initial, { fail = new Set(), ...options } = {}) {
  let items = initial;
  const index = new CanvasSpatialBTree(items, WORLD), calls = [], changed = [], told = [];
  let running = 0, most = 0;
  const work = (name, status) => async id => {
    calls.push(`${name} ${id}`); running++; most = Math.max(most, running);
    await new Promise(resolve => setTimeout(resolve, 2));
    running--;
    if (fail.has(id)) throw new Error('boom');
    set({ [id]: { ...items[id], containerState: { status } } });
  };
  const controls = createFrameControls({
    getItems: () => items, query: area => index.query(area), onChange: id => changed.push(id), notify: text => told.push(text),
    controller: { poll: async () => { calls.push('poll'); }, start: work('start', 'running'), stop: work('stop', 'exited') },
    setLocked: (ids, locked) => { calls.push(`lock ${ids} ${locked}`); set(Object.fromEntries(ids.map(id => [id, { ...items[id], locked }]))); },
    setHidden: (ids, hidden) => { calls.push(`hide ${ids} ${hidden}`); },
    ...options,
  });
  const set = changes => { items = { ...items, ...changes }; index.update(items, WORLD, 0, null); controls.update(items); };
  controls.update(items);
  return { controls, calls, changed, told, set, get items() { return items; }, get most() { return most; } };
}

test('a frame says what it does; one that does not is a slide', () => {
  assert.deepEqual(frameRoles(newFrame()), ['presentation']);
  assert.deepEqual(frameRoles(frame([])), []);
  assert.deepEqual(frameRoles({ kind: 'shape', frameRoles: ['containers'] }), []);
  assert.equal(hasFrameControls(newFrame()), false);
  assert.ok(hasFrameControls(frame(['containers'])));
  for (const roles of [[], ['containers', 'objects'], ['presentation']]) assert.ok(validFrame(frame(roles)));
  for (const roles of [null, 'containers', ['root'], ['objects', 'objects']]) assert.equal(validFrame({ ...newFrame(), frameRoles: roles }), false);
  assert.deepEqual(exportManifest({ f: frame(['containers']) }).items.f.frameRoles, ['containers']);
});

test('only presentation frames are pages, while every frame keeps its members', () => {
  const store = createFrameStore();
  const items = { a: frame(), b: frame(['containers']), c: frame(['presentation', 'objects']), m: { kind: 'shape', frameId: 'b' }, ab: { kind: 'connector', from: 'a', to: 'b' }, ac: { kind: 'connector', from: 'a', to: 'c', frameLinkPriority: 5 } };
  store.update(items);
  assert.deepEqual(store.getPages().map(page => page.id), ['a', 'c']);
  assert.deepEqual(store.getSnapshot().find(page => page.id === 'b').objectIds, ['m']);
  assert.equal(store.getPages()[0].nextFrameId, 'c');
  assert.equal(nextFrameId('a', items), 'c');
  const pages = store.getPages();
  store.update({ ...items, m: { ...items.m, x: 1 } }, ['m']);
  assert.equal(store.getPages(), pages);
  store.update({ ...items, b: frame(['presentation']) }, ['b']);
  assert.equal(store.getPages().length, 3);
});

test('the range of a frame is the objects whose centre is inside it', () => {
  const items = { f: frame(['objects']), inside: container(.1), edge: container(.49), over: container(.46), portfolio: { kind: 'portfolio', x: .1, y: .1, width: .1, height: .1 } };
  const index = new CanvasSpatialBTree(items, WORLD);
  assert.deepEqual(entriesInFrame('f', items.f, area => index.query(area)).map(entry => entry.id).sort(), ['inside', 'over']);
});

test('starting a frame starts only what is stopped inside it, the first alone', async () => {
  const s = setup({ f: frame(['containers']), a: container(.1, 'running'), b: container(.15), c: container(.2, 'exited'), d: container(.25), e: container(.3), g: container(.35), busy: container(.4, 'missing', { containerState: { status: 'missing', job: 'pulling' } }), out: container(.8) });
  assert.deepEqual([s.controls.getView('f').running, s.controls.getView('f').total, s.controls.getView('f').busy], [1, 7, 1]);
  const seen = [];
  s.controls.subscribe(() => { const { batch } = s.controls.getView('f'); if (batch) seen.push(`${batch.done}/${batch.total}`); });
  const done = s.controls.containers('f', 'start');
  assert.equal(await s.controls.containers('f', 'stop'), null, 'one batch at a time');
  assert.deepEqual(await done, { total: 5, failed: [] });
  assert.equal(s.calls[0], 'poll');
  assert.deepEqual(s.calls.slice(1).sort(), ['start b', 'start c', 'start d', 'start e', 'start g']);
  assert.ok(s.most <= 3);
  assert.equal(seen.at(-1), '5/5');
  assert.equal(s.controls.getView('f').running, 6);
  assert.equal(s.controls.getView('f').batch, null);
});

test('a container that fails, or may not be run, does not hold up the others', async () => {
  const s = setup({ f: frame(['containers']), a: container(.1), b: container(.2), c: container(.3) }, { fail: new Set(['a']), canExecute: item => item.containerName !== 'c0.3' });
  const { failed } = await s.controls.containers('f', 'start');
  assert.deepEqual(failed.map(entry => entry.id).sort(), ['a', 'c']);
  assert.deepEqual(s.calls, ['poll', 'start a', 'start b']);
  assert.match(s.controls.getView('f').message, /boom/);
  assert.equal(s.told.length, 1);
});

test('stopping ends running and starting containers; restarting only running ones', async () => {
  const items = { f: frame(['containers']), a: container(.1, 'running'), b: container(.2, 'missing', { containerState: { status: 'missing', job: 'starting' } }), c: container(.3, 'exited') };
  const restart = setup(items); await restart.controls.containers('f', 'restart');
  assert.deepEqual(restart.calls, ['poll', 'stop a', 'start a']);
  const stop = setup(items); await stop.controls.containers('f', 'stop');
  assert.deepEqual(stop.calls.slice(1).sort(), ['stop a', 'stop b']);
  const none = setup({ f: items.f }); assert.equal((await none.controls.containers('f', 'start')).total, 0);
  assert.equal(none.told.length, 1);
});

test('object state changes what may be changed and tells what it left', () => {
  const text = (x, changes) => ({ kind: 'text', text: 't', x, y: .1, width: .05, height: .05, ...changes });
  const s = setup({ f: frame(['objects']), a: text(.1), b: text(.2, { locked: true }), c: text(.3, { mine: false }) }, { canWrite: item => item.mine !== false });
  assert.deepEqual(s.controls.getView('f').objects, { total: 3, locked: 1, hidden: 0 });
  assert.deepEqual(s.controls.objects('f', 'hide'), { changed: 1, skipped: 2 });
  assert.deepEqual(s.controls.objects('f', 'lock'), { changed: 1, skipped: 1 });
  assert.deepEqual(s.controls.objects('f', 'unlock'), { changed: 2, skipped: 0 });
  assert.deepEqual(s.calls, ['hide a true', 'lock a true', 'lock a,b false']);
  assert.throws(() => setup({ f: frame() }).controls.objects('f', 'lock'));
});

test('a view changes only when what it shows does, and frames without controls have none', () => {
  const s = setup({ f: frame(['containers']), plain: frame(), a: container(.1, 'running') });
  const view = s.controls.getView('f'), changed = s.changed.length;
  s.set({ a: container(.12, 'running', { containerName: 'c0.1' }) });
  assert.equal(s.controls.getView('f'), view);
  assert.equal(s.changed.length, changed);
  s.set({ a: container(.8, 'running') });
  assert.equal(s.controls.getView('f').total, 0);
  assert.deepEqual([...new Set(s.changed)], ['f']);
  s.set({ f: frame() });
  assert.equal(s.controls.getView('f').total, 0);
});

test('the bar of a GPU-drawn frame takes the pointer, the rest of the inside does not', () => {
  const at = (item, x, y) => hitTestVector(new CanvasSpatialBTree({ f: item }, WORLD), { x, y }, WORLD, 1, new Map(), 1, () => ({ width: 500, height: 500 }))?.id;
  assert.equal(at(frame(['containers']), .2, .025), 'f');
  assert.equal(at(frame(), .2, .025), undefined);
  assert.equal(at(frame(['containers']), .2, .2), undefined);
  assert.ok(isPressable(frame(['objects'])) && !isPressable(frame()));
  assert.ok(keepable(frame(['containers'])) && keepable(frame()));
});
