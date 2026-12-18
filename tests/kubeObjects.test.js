import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { canvasToolCategories } from '../src/canvas/canvasToolCatalog.js';
import { buildCreatedObject } from '../src/canvas/objectCreation.js';
import { exportManifest, planManifest } from '../src/canvas/asCode/manifest.js';
import { createContainerLinks } from '../src/canvas/containers/containerModel.js';
import { createKubeController } from '../src/canvas/containers/kubeController.js';
import { canUseGpuObject, showsConnectedImages } from '../src/canvas/gpuObjects/gpuObjectStore.js';
import {
  KUBE_ROLES, createKubeIndex, currentTemplate, desiredKube, isKubeChanged, isKubeMoving, kubePhase, kubePlan, kubeRequest, sharedKubeState,
} from '../src/canvas/containers/kubeModel.js';

const box = { kind: 'shape', shapeType: 'rectangle', x: 0.1, y: 0.1, width: 0.3, height: 0.3, permission: ['default'] };
const web = (extra = {}) => ({ ...box, runtimeRole: 'kube-deployment', kubeName: 'web', kubeCommand: '', kubeEnv: 'MODE=dev', kubeReplicas: 2, kubePort: 8080, ...extra });
const svc = (extra = {}) => ({ ...box, runtimeRole: 'kube-service', kubeName: 'web', kubePort: 80, kubeTargetPort: 8080, ...extra });
const img = (extra = {}) => ({ ...box, runtimeRole: 'container-image', imageSource: 'registry', imageName: 'busybox:1.37', ...extra });
const edge = (from, to) => ({ kind: 'connector', from, to });
const tick = ms => new Promise(resolve => setTimeout(resolve, ms));

test('connectors decide the image of a workload and the target of a service', () => {
  const items = { web: web(), api: web({ kubeName: 'api' }), svc: svc(), img: img(), pod: { ...box, runtimeRole: 'kube-pod', kubeName: 'job' }, other: { ...box }, a: edge('img', 'web'), b: edge('svc', 'web'), c: edge('web', 'other'), d: edge('svc', 'img'), e: edge('web', 'api') };
  const links = createContainerLinks().update(items), index = createKubeIndex(), views = index.update(items);
  assert.deepEqual(links.get('web').map(link => link.id), ['img']);
  assert.deepEqual(views.get('svc').targets, [{ id: 'web', role: 'kube-deployment', name: 'web' }]);
  assert.deepEqual(views.get('web').services, [{ id: 'svc', role: 'kube-service', name: 'web', port: 80 }]);
  assert.deepEqual(views.get('api').services, []);
  // A state that arrives, or a move, changes no view.
  assert.equal(index.update({ ...items, web: web({ x: 0.5, kubeState: { phase: 'ready' } }) }), views);
  const desired = desiredKube(items.web, links.get('web'));
  assert.deepEqual({ ...desired, revision: null }, { name: 'web', image: 'busybox:1.37', command: '', env: ['MODE=dev'], port: 8080, revision: null });
  assert.match(desired.revision, /^[a-z0-9]{1,64}$/);
  assert.deepEqual({ ...desiredKube(items.svc, [], views.get('svc')), revision: null }, { name: 'web', port: 80, targetPort: 8080, targetId: 'web', revision: null });
  assert.match(kubePlan(items.svc, [], { targets: [{ id: 'a' }, { id: 'b' }] }).issue, /하나만/);
  assert.match(kubePlan(items.api, []).issue, /이미지 객체를 연결/);
  assert.match(kubePlan(items.web, [{ item: img({ imageSource: 'dockerfile', dockerfile: 'FROM x' }) }]).issue, /레지스트리/);
  assert.match(kubePlan(svc({ kubeName: 'My App' }), [], views.get('svc')).issue, /소문자/);
});

test('only a change of settings or connection asks to be applied again', () => {
  const links = [{ id: 'img', item: img() }], revision = kubePlan(web(), links).revision, state = { phase: 'ready', revision };
  assert.equal(isKubeChanged(state, kubePlan(web({ kubeReplicas: 7, x: 0.9 }), links)), false);
  for (const changed of [web({ kubeEnv: 'MODE=prod' }), web({ kubePort: 81 }), web({ kubeCommand: 'ls' })]) assert.equal(isKubeChanged(state, kubePlan(changed, links)), true);
  assert.equal(isKubeChanged(state, kubePlan(web(), [{ id: 'img', item: img({ imageName: 'busybox:1.36' }) }])), true);
  assert.equal(isKubeChanged(null, { revision }), false);
});

test('a request carries the version it is based on', () => {
  assert.deepEqual(kubeRequest('a', 'apply', { version: '' }, { replicas: 1 }), { objectId: 'a', operation: 'apply', version: '', replicas: 1 });
  assert.deepEqual(kubeRequest('a', 'logs', null, { pod: 'p' }), { objectId: 'a', operation: 'logs', pod: 'p' });
  assert.throws(() => kubeRequest('a', 'scale', { version: '' }, { replicas: 1 }));
  assert.throws(() => kubeRequest('a', 'apply', { version: 'x', phase: 'deleting' }));
});

test('the mirrored state says what is wrong and stays small', () => {
  const pod = (name, phase, extra = {}) => ({ name, phase, ready: phase === 'running', restarts: 0, image: 'x', ...extra });
  const state = sharedKubeState({ phase: 'progressing', version: 'u.3', name: 'workload-1', desired: 2, ready: 1, pods: [pod('a', 'running', { template: 'old', started: '2026-01-01' }), pod('b', 'waiting', { reason: 'CrashLoopBackOff', message: 'x'.repeat(900), template: 'new', started: '2026-01-02' })] });
  assert.equal(state.version, undefined);
  assert.equal(state.pods[1].message.length, 240);
  assert.equal(kubePhase(web({ kubeState: state })), 'failing');
  assert.equal(kubePhase(web()), 'missing');
  assert.equal(kubePhase(svc({ kubeState: { phase: 'progressing' } })), 'no-endpoints');
  assert.equal(currentTemplate(state.pods), 'new');
  assert.equal(isKubeMoving(state), true);
  assert.equal(isKubeMoving({ phase: 'ready', pods: [pod('a', 'running')] }), false);
  assert.equal(sharedKubeState({ phase: 'missing', pods: [] }), null);
  const full = sharedKubeState({ phase: 'ready', pods: Array.from({ length: 40 }, (_, i) => pod('p'.repeat(60) + i, 'waiting', { reason: 'r', message: 'm'.repeat(300), ip: '10.0.0.1', node: 'n', image: 'i'.repeat(300), started: 'x', template: 'y' })) });
  assert.ok(JSON.stringify(full).length < 16384);
});

test('tools create valid objects and settings stay on their own role', () => {
  assert.deepEqual(canvasToolCategories.find(category => category.id === 'kubernetes').tools.map(tool => tool.id), KUBE_ROLES);
  for (const tool of KUBE_ROLES) {
    const { item } = buildCreatedObject(tool, { x: 0.5, y: 0.5 }, { permission: 'default' });
    assert.equal(item.runtimeRole, tool);
    assert.equal(canUseGpuObject(item), true);
    assert.equal(showsConnectedImages(item), true);
    assert.doesNotThrow(() => planManifest(exportManifest({ a: item }), {}));
  }
  const manifest = exportManifest({ a: web() }), plan = item => planManifest({ ...manifest, items: { a: item } }, {});
  plan(web({ kubeState: { phase: 'ready', pods: [] } }));
  for (const bad of [web({ kubeTargetPort: 1 }), web({ kubeReplicas: 13 }), web({ kubePort: '80' }), svc({ kubeCommand: 'x' }), { ...box, kubeName: 'x' }, img({ kubeState: {} }), web({ kubeName: 'x'.repeat(81) })]) assert.throws(() => plan(bad));
});

test('the realtime server accepts the same roles and fields', { skip: !exists('../../project-agora-BE/cpp/include/service/CanvasBrokerOperations.hpp') }, () => {
  const header = readFileSync(new URL('../../project-agora-BE/cpp/include/service/CanvasBrokerOperations.hpp', import.meta.url), 'utf8');
  for (const name of [...KUBE_ROLES, 'kubeName', 'kubeCommand', 'kubeEnv', 'kubeReplicas', 'kubePort', 'kubeTargetPort', 'kubeState']) assert.ok(header.includes(`"${name}"`), name);
});
function exists(path) { try { readFileSync(new URL(path, import.meta.url)); return true; } catch { return false; } }

function harness(respond) {
  const items = { web: web(), img: img(), link: edge('img', 'web') }, requests = [];
  const controller = createKubeController({
    getItems: () => items, visible: () => true, getLinks: () => createContainerLinks().update(items), getViews: () => createKubeIndex().update(items),
    saveState: (id, field, state) => { items[id] = { ...items[id], [field]: state || undefined }; },
    request: async body => { requests.push(body); return respond(body, requests); },
  });
  return { items, requests, controller };
}

test('changes to one object wait for each other and use the version the last one returned', async () => {
  let version = 0;
  const { items, requests, controller } = harness(async body => {
    if (body.operation === 'status') return { phase: 'missing', version: '' };
    await tick(5);
    return { phase: 'ready', version: `v${++version}`, desired: body.replicas, ready: body.replicas, revision: body.revision, pods: [] };
  });
  await Promise.all([controller.apply('web'), controller.scale('web', 5), controller.scale('web', 6)]);
  assert.deepEqual(requests.map(r => [r.operation, r.version, r.replicas]), [['status', undefined, undefined], ['apply', '', 2], ['scale', 'v1', 5], ['scale', 'v2', 6]]);
  assert.equal(items.web.kubeState.desired, 6);
  // Applying new settings keeps the scale.
  await controller.apply('web');
  assert.equal(requests.at(-1).replicas, 6);
  controller.dispose();
});

test('a conflict shows the present state and reports it; nothing is repeated by itself', async () => {
  const { items, requests, controller } = harness(body => {
    if (body.operation === 'status') return { phase: 'ready', version: 'new', desired: 9, ready: 9, pods: [] };
    throw Object.assign(new Error('changed'), { code: 'KUBE_002' });
  });
  await assert.rejects(controller.scale('web', 1), /changed/);
  assert.equal(items.web.kubeState.desired, 9);
  assert.equal(requests.filter(r => r.operation === 'scale').length, 1);
  controller.dispose();
});

test('a read that began before a change does not undo what the change reported', async () => {
  let release;
  const { items, controller } = harness(body => {
    if (body.operation === 'overview') return new Promise(resolve => { release = () => resolve({ configured: true, objects: { web: { phase: 'missing', version: '' } }, unlisted: [] }); });
    return body.operation === 'status' ? { phase: 'missing', version: '' } : { phase: 'progressing', version: 'v1', desired: 2, ready: 0, pods: [] };
  });
  const reading = controller.poll();
  await controller.apply('web');
  release(); await reading;
  assert.equal(items.web.kubeState.phase, 'progressing');
  controller.dispose();
});

test('without a cluster the controller says so and keeps the objects as they are', async () => {
  const { items, controller } = harness(() => ({ configured: false, objects: {}, unlisted: [] }));
  await controller.poll();
  assert.equal(controller.configured, false);
  assert.equal(items.web.kubeState, undefined);
  controller.dispose();
});

test('MCP applies a service to its connected deployment and rejects other objects', async () => {
  const { buildOperation } = await import('../mcp/agentCanvas.mjs');
  const items = { web: web(), svc: svc(), img: img(), a: edge('web', 'img'), b: edge('svc', 'web'), note: { kind: 'note' } };
  const body = async args => (await buildOperation({ items }, 'canvas_kubernetes', args, null, 'bound')).message.service.body;
  const applied = await body({ id: 'svc', operation: 'apply', version: '', targetId: 'evil' });
  assert.equal(applied.targetId, 'web');
  assert.equal(applied.passwordGrant, 'bound');
  assert.equal((await body({ id: 'web', operation: 'apply', version: '' })).image, 'busybox:1.37');
  assert.deepEqual(await body({ id: 'web', operation: 'logs', pod: 'p' }), { objectId: 'web', operation: 'logs', pod: 'p', passwordGrant: 'bound' });
  await assert.rejects(body({ id: 'note', operation: 'status' }));
});
