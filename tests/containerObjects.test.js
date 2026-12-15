import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  connectedImageIds, createContainerLinks, imageReference, parseEnv, sharedContainerState, sharedImageState,
  containerPhase, validateImage, stripAnsi,
} from '../src/canvas/containers/containerModel.js';
import { createContainerController } from '../src/canvas/containers/containerController.js';
import { canUseGpuObject, sameSurroundings, showsConnectedImages } from '../src/canvas/gpuObjects/gpuObjectStore.js';
import { exportManifest, planManifest } from '../src/canvas/asCode/manifest.js';
import { changeItems, itemSnapshot } from '../src/canvas/itemSnapshots.js';

const box = { kind: 'shape', shapeType: 'rectangle', x: .1, y: .1, width: .2, height: .2, permission: 'default' };
const container = (extra = {}) => ({ ...box, runtimeRole: 'container', containerName: '', containerCommand: '', containerEnv: '', ...extra });
const image = (extra = {}) => ({ ...box, runtimeRole: 'container-image', imageSource: 'registry', imageName: 'python:3.12', dockerfile: '', ...extra });

test('images connect to containers in either direction, and nothing else does', () => {
  const items = {
    box: container(), py: image(), node: image({ imageName: 'node:22' }), note: { kind: 'note' },
    a: { kind: 'connector', from: 'py', to: 'box' }, b: { kind: 'connector', from: 'box', to: 'node' },
    c: { kind: 'connector', from: 'note', to: 'box' }, d: { kind: 'connector', from: 'py', to: 'node' },
  };
  assert.deepEqual(connectedImageIds(items, 'box'), ['node', 'py']);
  assert.deepEqual(connectedImageIds(items, 'py'), []);
});

test('the link index answers from deltas and keeps its identity while links are unchanged', () => {
  const index = createContainerLinks();
  const first = itemSnapshot({ box: container(), py: image(), edge: { kind: 'connector', from: 'py', to: 'box' }, text: { kind: 'text', text: 'a' } });
  const links = index.update(first);
  assert.deepEqual(links.get('box').map(link => link.id), ['py']);
  const edited = changeItems(first, { text: { kind: 'text', text: 'b' } });
  assert.equal(index.update(edited), links, 'unrelated edits keep the same map');
  assert.equal(index.update(changeItems(edited, {}, ['edge'])).get('box'), undefined);
});

test('a Dockerfile image has the same content address as in the VM', async () => {
  const dockerfile = 'FROM alpine:3.20\nRUN apk add jq\n';
  const expected = 'localhost/agora-dockerfile:' + createHash('sha256').update(dockerfile).digest('hex').slice(0, 40);
  assert.equal(await imageReference(image({ imageSource: 'dockerfile', dockerfile })), expected);
  assert.equal(await imageReference(image({ imageName: ' redis:7 ' })), 'redis:7');
  assert.match(validateImage(image({ imageSource: 'dockerfile', dockerfile: 'RUN true' })), /FROM/);
  assert.match(validateImage(image({ imageName: 'a b' })), /형식/);
  assert.equal(validateImage(image()), '');
});

test('environment lines are KEY=VALUE and limited', () => {
  assert.deepEqual(parseEnv('# comment\nMODE=dev\n\nURL=http://x?a=b\n'), ['MODE=dev', 'URL=http://x?a=b']);
  for (const bad of ['1A=x', 'NOVALUE', 'A=1\nA=2', Array.from({ length: 33 }, (_, i) => `K${i}=v`).join('\n')]) assert.throws(() => parseEnv(bad));
});

test('VM status becomes a small shared state and a readable phase', () => {
  assert.deepEqual(sharedContainerState({ status: 'running', image: 'docker.io/library/python:3.12', exitCode: 0, job: { status: 'done' } }), { status: 'running', image: 'docker.io/library/python:3.12' });
  assert.deepEqual(sharedContainerState({ status: 'missing', job: { status: 'pulling', log: 'x' } }), { status: 'missing', job: 'pulling' });
  assert.deepEqual(sharedContainerState(null, 'stopped'), { status: 'vm-stopped' });
  assert.deepEqual(sharedImageState({ status: 'ready', size: 10, job: { status: 'error', error: 'old' } }), { status: 'ready', size: 10 });
  assert.deepEqual(sharedImageState(null, 'stopped', { status: 'ready', size: 4 }), { status: 'ready', size: 4 });
  assert.equal(containerPhase(null, false), 'empty');
  assert.equal(containerPhase(null, true), 'ready');
  assert.equal(containerPhase({ status: 'exited', job: 'building' }, true), 'building');
  assert.equal(stripAnsi('\x1b[31mred\x1b[0m\r\nok\r'), 'red\r\nok');
});

function harness(items, reply = () => ({})) {
  const requests = [], saved = [];
  const controller = createContainerController({
    getItems: () => items,
    request: async body => { requests.push(body); return reply(body); },
    saveState: (id, field, state) => { saved.push([id, field, state]); items[id] = { ...items[id] }; if (state) items[id][field] = state; else delete items[id][field]; return true; },
    visible: () => true,
  });
  return { controller, requests, saved };
}

test('an empty container starts only once an image object is connected', async () => {
  const items = { box: container({ containerCommand: 'sleep 60', containerEnv: 'A=1' }), py: image() };
  const { controller, requests, saved } = harness(items, () => ({ container: 'box' }));
  await assert.rejects(controller.start('box'), /연결/);
  assert.equal(requests.length, 0);
  items.edge = { kind: 'connector', from: 'py', to: 'box' };
  await controller.start('box');
  assert.deepEqual(requests[0], { objectId: 'box', operation: 'start', image: { source: 'registry', reference: 'python:3.12' }, command: 'sleep 60', env: ['A=1'], retry: true });
  assert.deepEqual(saved[0], ['box', 'containerState', { job: 'queued' }]);
  items.other = image({ imageName: 'node:22' }); items.edge2 = { kind: 'connector', from: 'box', to: 'other' };
  await assert.rejects(controller.start('box'), /하나만/);
  controller.dispose();
});

test('polling mirrors the VM into objects and keeps request failures visible', async () => {
  const items = { box: container({ containerState: { status: 'missing', job: 'error', error: 'VM busy' } }), py: image(), edge: { kind: 'connector', from: 'py', to: 'box' } };
  let status = { containers: { box: { status: 'missing' } }, images: { 'python:3.12': { status: 'missing', reference: 'docker.io/library/python:3.12' } }, vm: 'running' };
  const { controller, requests, saved } = harness(items, body => body.operation === 'status' ? status : {});
  await controller.poll();
  assert.deepEqual(requests[0], { operation: 'status', containers: ['box'], images: ['python:3.12'] });
  assert.equal(items.box.containerState.error, 'VM busy', 'a failure the VM never saw is kept');
  assert.deepEqual(items.py.imageState, { status: 'missing' });
  status = { containers: { box: { status: 'running', image: 'docker.io/library/python:3.12', job: { status: 'done' } } }, images: { 'python:3.12': { status: 'ready', size: 5 } }, vm: 'running' };
  await controller.poll();
  assert.deepEqual(items.box.containerState, { status: 'running', image: 'docker.io/library/python:3.12' });
  assert.deepEqual(items.py.imageState, { status: 'ready', size: 5 });
  const writes = saved.length;
  await controller.poll();
  assert.equal(saved.length, writes, 'unchanged state is not written again');
  status = { vm: 'stopped', containers: {}, images: {} };
  await controller.poll();
  assert.deepEqual(items.box.containerState, { status: 'vm-stopped' });
  assert.deepEqual(items.py.imageState, { status: 'ready', size: 5 });
  controller.dispose();
});

test('container objects are GPU drawn and redraw when their links change', () => {
  assert.equal(canUseGpuObject(container({ containerState: { status: 'running' } })), true);
  assert.equal(canUseGpuObject(image()), true);
  assert.equal(showsConnectedImages(container()), true);
  const index = createContainerLinks(), around = items => ({ links: index.update(items) });
  const items = { box: container(), other: container(), py: image({ x: .1 }), edge: { kind: 'connector', from: 'py', to: 'box' } };
  const before = around({ ...items, edge: undefined }), linked = around(items);
  assert.equal(sameSurroundings(before, linked, 'box'), false, 'an image was connected');
  assert.equal(sameSurroundings(before, linked, 'other'), true, 'not to this one');
  assert.equal(sameSurroundings(linked, around({ ...items, py: { ...items.py, x: .5 } }), 'box'), true, 'moving the image');
  assert.equal(sameSurroundings(linked, around({ ...items, py: { ...items.py, imageName: 'other:1' } }), 'box'), false, 'another image');
});

test('container and image objects survive canvas-as-code and reject misplaced fields', () => {
  const items = { box: container({ containerCommand: 'sleep 1', containerState: { status: 'running' } }), img: image({ imageSource: 'dockerfile', dockerfile: 'FROM alpine\n' }) };
  const manifest = exportManifest(items);
  assert.equal(manifest.items.box.containerCommand, 'sleep 1');
  assert.equal(manifest.items.img.dockerfile, 'FROM alpine\n');
  assert.doesNotThrow(() => planManifest(manifest, {}));
  for (const object of [{ ...items.box, dockerfile: 'FROM x' }, { ...items.img, containerCommand: 'x' }, { ...items.img, imageSource: 'ftp' }, { ...items.img, containerState: { status: 'running' } }]) {
    assert.throws(() => planManifest({ ...manifest, items: { x: object } }, {}));
  }
});

test('a poll that ends at once (no access yet) does not block later polls', async () => {
  const items = { box: container() };
  let allowed = false;
  const requests = [];
  const controller = createContainerController({ getItems: () => items, request: async body => { requests.push(body); return { vm: 'running', containers: {}, images: {} }; }, saveState: () => true, canExecute: () => allowed, visible: () => true });
  await controller.poll();
  assert.equal(requests.length, 0);
  allowed = true;
  await controller.poll();
  assert.equal(requests.length, 1, 'the second poll reaches the VM');
  controller.dispose();
});

const tick = () => new Promise(resolve => setImmediate(resolve));
const deferred = () => { let resolve, reject; const promise = new Promise((ok, no) => { resolve = ok; reject = no; }); return { promise, resolve, reject }; };

test('a status asked for before an action does not undo what the action shows', async () => {
  const items = { box: container({ containerState: { status: 'running' } }) };
  const status = deferred(), stop = deferred();
  let polls = 0;
  const { controller } = harness(items, body => body.operation === 'stop' ? stop.promise : body.operation === 'status' ? (polls++ ? { vm: 'running', containers: { box: { status: 'exited' } } } : status.promise) : {});
  const poll = controller.poll(); await tick();
  const stopping = controller.stop('box'); await tick();
  assert.equal(containerPhase(items.box.containerState, true), 'stopping');
  status.resolve({ vm: 'running', containers: { box: { status: 'running' } } }); await poll;
  assert.equal(items.box.containerState.job, 'stopping', 'the older answer is dropped');
  stop.resolve({}); await stopping;
  assert.deepEqual(items.box.containerState, { status: 'exited' });
  await controller.poll();
  assert.deepEqual(items.box.containerState, { status: 'exited' });
  controller.dispose();
});

test('the last of two overlapping actions decides what the object shows', async () => {
  const items = { box: container(), py: image(), edge: { kind: 'connector', from: 'py', to: 'box' } };
  const start = deferred();
  const { controller } = harness(items, body => body.operation === 'start' ? start.promise : {});
  const starting = controller.start('box'); await tick();
  await controller.stop('box');
  start.reject(new Error('cancelled')); await assert.rejects(starting);
  assert.deepEqual(items.box.containerState, { status: 'missing' }, 'the called-off start leaves no error');
  controller.dispose();
});

test('a stop clears an old failure, and failures expire', async () => {
  const items = { box: container({ containerState: { status: 'running', job: 'error', error: 'old', updatedAt: Date.now() } }) };
  assert.equal(containerPhase(items.box.containerState, true), 'running', 'a refused request does not hide that it runs');
  const { controller } = harness(items, body => body.operation === 'status' ? { vm: 'running', containers: { box: { status: 'running' } } } : {});
  await controller.poll(); assert.equal(items.box.containerState.error, 'old');
  items.box = container({ containerState: { ...items.box.containerState, updatedAt: Date.now() - 11 * 60_000 } });
  await controller.poll(); assert.deepEqual(items.box.containerState, { status: 'running' });
  controller.dispose();
});

test('deleting a container object stops its container, unless the deletion is undone', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let items = { box: container(), back: container(), keep: container() };
  const requests = [], pruned = () => requests.filter(body => body.operation === 'prune');
  const controller = createContainerController({ getItems: () => items, saveState: () => true, visible: () => true,
    request: async body => { requests.push(body); return { vm: 'running', containers: {}, ...(body.operation === 'status' ? { unlisted: ['orphan'] } : {}) }; } });
  controller.resume(); controller.refresh();
  const all = items; items = { keep: all.keep }; controller.refresh();
  t.mock.timers.tick(4000); assert.deepEqual(pruned(), []);
  items = { keep: all.keep, back: all.back }; controller.refresh();
  t.mock.timers.tick(1500); assert.deepEqual(pruned(), [{ operation: 'prune', containers: ['box'] }]);
  await controller.poll(); t.mock.timers.tick(5500);
  assert.deepEqual(pruned()[1], { operation: 'prune', containers: ['orphan'] }, 'one left over from an earlier visit');
  await controller.poll(); t.mock.timers.tick(5500);
  assert.equal(pruned().length, 2, 'the server is asked about each only once');
  controller.dispose();
});

test('an image changed while its status was read keeps no state of the previous one', async () => {
  const items = { py: image() }, status = deferred();
  const { controller, saved } = harness(items, () => status.promise);
  const poll = controller.poll(); await tick();
  items.py = image({ imageName: 'node:22' });
  status.resolve({ vm: 'running', images: { 'python:3.12': { status: 'ready', size: 5 } } }); await poll;
  assert.equal(saved.length, 0);
  controller.dispose();
});
