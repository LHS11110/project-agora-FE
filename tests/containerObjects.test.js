import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  connectedImageIds, createContainerLinks, imageReference, parseEnv, sharedContainerState, sharedImageState,
  containerPhase, validateImage, stripAnsi,
} from '../src/canvas/containers/containerModel.js';
import { createContainerController } from '../src/canvas/containers/containerController.js';
import { canUseGpuObject, changesContainerLinks, showsConnectedImages } from '../src/canvas/gpuObjects/gpuObjectStore.js';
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
  assert.equal(changesContainerLinks({ kind: 'connector' }), true);
  assert.equal(changesContainerLinks(image()), true);
  assert.equal(changesContainerLinks({ kind: 'text' }), false);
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
