import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildTopology, createNetworkIndex, networkPhase, parseAclRules, parseLbPorts, sharedNetworkState, validateSwitchCidr,
} from '../src/canvas/containers/networkModel.js';
import { createContainerController } from '../src/canvas/containers/containerController.js';
import { canUseGpuObject, showsConnectedImages } from '../src/canvas/gpuObjects/gpuObjectStore.js';
import { exportManifest, planManifest } from '../src/canvas/asCode/manifest.js';
import { buildCreatedObject } from '../src/canvas/objectCreation.js';
import { canvasToolCategories } from '../src/canvas/canvasToolCatalog.js';
import { itemSnapshot, changeItems } from '../src/canvas/itemSnapshots.js';

const box = { kind: 'shape', shapeType: 'rectangle', x: .1, y: .1, width: .2, height: .2, permission: 'default' };
const container = (name = '', extra = {}) => ({ ...box, runtimeRole: 'container', containerName: name, containerCommand: '', containerEnv: '', ...extra });
const image = () => ({ ...box, runtimeRole: 'container-image', imageSource: 'registry', imageName: 'alpine', dockerfile: '' });
const sw = (extra = {}) => ({ ...box, runtimeRole: 'network-switch', networkName: '', networkCidr: '', ...extra });
const router = (extra = {}) => ({ ...box, runtimeRole: 'network-router', networkName: '', routerNat: true, ...extra });
const lb = (extra = {}) => ({ ...box, runtimeRole: 'network-lb', networkName: 'front', lbAlgorithm: 'round-robin', lbPorts: 'tcp 80 8080', lbHealth: true, ...extra });
const acl = (extra = {}) => ({ ...box, runtimeRole: 'network-acl', networkName: '', aclDefault: 'allow', aclRules: 'deny in tcp any 22', ...extra });
let edgeId = 0;
const edge = (from, to) => [`e${++edgeId}`, { kind: 'connector', from, to }];
const build = items => buildTopology(Object.entries(items));

test('connectors become switch ports, backends and filtered links', () => {
  const items = Object.fromEntries([
    ['a', sw({ networkName: 'lan', networkCidr: '192.168.50.0/24' })], ['b', sw()], ['r', router()], ['web1', container('web-one')],
    ['web2', container('web-two')], ['client', container('client')], ['front', lb()], ['guard', acl()], ['img', image()], ['note', { kind: 'note' }],
    edge('web1', 'a'), edge('a', 'web2'), edge('r', 'a'), edge('b', 'r'), edge('front', 'a'), edge('front', 'web1'), edge('web2', 'front'),
    edge('client', 'guard'), edge('guard', 'b'), edge('img', 'web1'), edge('note', 'a'), edge('web1', 'web2'),
  ]);
  const { topology, views, issues } = build(items);
  assert.deepEqual(topology.switches, [{ id: 'a', name: 'lan', cidr: '192.168.50.0/24' }, { id: 'b', name: '', cidr: '' }]);
  assert.deepEqual(topology.routers, [{ id: 'r', name: '', nat: true }]);
  assert.deepEqual(topology.balancers, [{ id: 'front', name: 'front', algorithm: 'round-robin', health: true, ports: [{ protocol: 'tcp', port: 80, target: 8080 }], backends: ['web1', 'web2'] }]);
  assert.deepEqual(topology.acls, [{ id: 'guard', name: '', default: 'allow', rules: [{ action: 'deny', direction: 'in', protocol: 'tcp', cidr: null, ports: [22, 22] }] }]);
  assert.deepEqual(topology.containers.map(entry => entry.id), ['client', 'web1', 'web2']);
  assert.deepEqual(topology.links, [
    { node: 'client', switch: 'b', acl: 'guard' }, { node: 'front', switch: 'a', acl: null }, { node: 'r', switch: 'a', acl: null },
    { node: 'r', switch: 'b', acl: null }, { node: 'web1', switch: 'a', acl: null }, { node: 'web2', switch: 'a', acl: null },
  ]);
  assert.equal(issues.size, 0, JSON.stringify([...issues]));
  assert.deepEqual(views.get('a').ports.map(port => port.id), ['front', 'r', 'web1', 'web2']);
  assert.deepEqual(views.get('guard').between.map(peer => peer.id), ['b', 'client']);
  assert.deepEqual(views.get('client').switches, [{ id: 'b', role: 'network-switch', name: '스위치', acl: 'guard' }]);
  assert.deepEqual(views.get('web2').balancers.map(peer => peer.id), ['front']);
  assert.equal(views.has('img'), false);
});

test('impossible cables are reported on both objects and never sent', () => {
  const items = Object.fromEntries([
    ['a', sw()], ['b', sw({ networkCidr: '8.8.8.0/24' })], ['r', router()], ['c', container()], ['lone', acl()], ['x', lb({ lbPorts: '' })],
    edge('a', 'b'), edge('c', 'r'), edge('lone', 'a'),
  ]);
  const { topology, issues } = build(items);
  assert.match(issues.get('a').join(), /라우터를 두세요/);
  assert.match(issues.get('b').join(), /사설 IPv4/);
  assert.equal(topology.switches.find(entry => entry.id === 'b').cidr, '', 'an invalid subnet falls back to automatic');
  assert.match(issues.get('c').join(), /스위치를 거쳐/);
  assert.match(issues.get('lone').join(), /ACL은 스위치 하나와/);
  assert.match(issues.get('x').join(), /포트를 하나 이상/);
  assert.deepEqual(topology.links, []);
});

test('ACL rules and load balancer ports are parsed line by line', () => {
  const { rules, errors } = parseAclRules('# comment\nallow in tcp 10.0.0.0/8 80-90\ndeny OUT icmp\nallow both any any\ndeny in udp 53\nbogus\nallow in icmp 22\nallow in tcp 9-1');
  assert.deepEqual(rules, [
    { action: 'allow', direction: 'in', protocol: 'tcp', cidr: '10.0.0.0/8', ports: [80, 90] },
    { action: 'deny', direction: 'out', protocol: 'icmp', cidr: null, ports: null },
    { action: 'allow', direction: 'both', protocol: 'any', cidr: null, ports: null },
    { action: 'deny', direction: 'in', protocol: 'udp', cidr: null, ports: [53, 53] },
  ]);
  assert.deepEqual(errors.map(error => error.split(':')[0]), ['6', '7', '8']);
  assert.deepEqual(parseLbPorts('tcp 80 8080\nudp 53\n443:8443\ntcp 80 81\nfoo').ports, [
    { protocol: 'tcp', port: 80, target: 8080 }, { protocol: 'udp', port: 53, target: 53 }, { protocol: 'tcp', port: 443, target: 8443 },
  ]);
  assert.equal(parseLbPorts('tcp 80 8080\ntcp 80 81\nfoo').errors.length, 2);
  assert.equal(validateSwitchCidr(''), '');
  assert.equal(validateSwitchCidr('10.1.2.0/24'), '');
  assert.match(validateSwitchCidr('10.1.2.1/24'), /네트워크 주소/);
  assert.match(validateSwitchCidr('10.89.0.0/24'), /10\.89/);
  assert.match(validateSwitchCidr('10.0.0.0/8'), /\/16~\/29/);
});

test('the network index keeps its result and each view while nothing network-related changes', () => {
  const index = createNetworkIndex();
  const first = itemSnapshot(Object.fromEntries([['a', sw()], ['c', container('one')], ['other', container('two')], edge('c', 'a'), ['t', { kind: 'text', text: 'x' }]]));
  const one = index.update(first);
  assert.equal(index.update(changeItems(first, { t: { kind: 'text', text: 'y' } })), one);
  const renamed = index.update(changeItems(first, { a: sw({ networkName: 'lan' }) }));
  assert.notEqual(renamed, one);
  assert.notEqual(renamed.key, one.key);
  assert.equal(renamed.views.get('c').switches[0].name, 'lan');
});

test('VM summaries become small shared states and phases', () => {
  const summary = {
    applied: true, issues: { a: ['서브넷 겹침'] },
    switches: { a: { subnet: '10.88.1.0/24', ports: [{ node: 'c', ip: '10.88.1.10' }] } },
    routers: { r: { interfaces: [{ switch: 'a', ip: '10.88.1.1' }], nat: true, routes: 2 } },
    balancers: { lb: { vips: ['10.88.1.11'], backends: [{ id: 'c', ip: '10.88.1.10', healthy: false }] } },
    acls: { g: { node: 'c', switch: 'a', interface: 'n1234' } },
    containers: { c: { networks: [{ switch: 'a', ip: '10.88.1.10' }], gateway: '10.88.1.1' } },
  };
  assert.deepEqual(sharedNetworkState(summary, 'a', 'network-switch'), { applied: true, issues: ['서브넷 겹침'], subnet: '10.88.1.0/24', ports: [{ node: 'c', ip: '10.88.1.10' }] });
  assert.deepEqual(sharedNetworkState(summary, 'lb', 'network-lb').backends, [{ id: 'c', ip: '10.88.1.10', healthy: false }]);
  assert.deepEqual(sharedNetworkState(summary, 'g', 'network-acl'), { applied: true, node: 'c', switch: 'a' });
  assert.deepEqual(sharedNetworkState(summary, 'c', 'container'), { applied: true, networks: [{ switch: 'a', ip: '10.88.1.10' }], gateway: '10.88.1.1' });
  assert.equal(sharedNetworkState(summary, 'nobody', 'container'), null);
  assert.deepEqual(sharedNetworkState(summary, 'x', 'network-router', 'stopped'), { vm: 'stopped' });
  assert.equal(networkPhase(null, null), 'pending');
  assert.equal(networkPhase({ applied: true }, { issues: [] }), 'active');
  assert.equal(networkPhase({ applied: true }, { issues: ['x'] }), 'issue');
  assert.equal(networkPhase({ vm: 'stopped' }, null), 'vm-stopped');
});

function harness(items, reply = () => ({}), basis = 7) {
  const requests = [], saved = [];
  const index = createNetworkIndex();
  const controller = createContainerController({
    getItems: () => items,
    request: async body => { requests.push(body); return reply(body); },
    saveState: (id, field, state) => { saved.push([id, field, state]); items[id] = { ...items[id] }; if (state) items[id][field] = state; else delete items[id][field]; return true; },
    visible: () => true,
    getNetwork: () => index.update({ ...items }),
    getBasis: () => basis,
  });
  return { controller, requests, saved };
}

test('a network drawn while the page was hidden, or refused once, is sent later', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const items = Object.fromEntries([['c', container('web')], ['s', sw()], edge('s', 'c')]), index = createNetworkIndex(), sent = [];
  let hidden = true, broken = false;
  const controller = createContainerController({
    getItems: () => items, saveState: () => true, visible: () => !hidden, getNetwork: () => index.update({ ...items }), getBasis: () => 1,
    request: async body => { if (body.operation !== 'network_apply') return {}; sent.push(body.topology); if (broken) throw new Error('잠시 실패'); return { applied: true }; },
  });
  const pass = async ms => { for (let left = ms; left > 0; left -= 100) { t.mock.timers.tick(100); for (let i = 0; i < 12; i++) await Promise.resolve(); } };
  controller.resume(); controller.networkChanged();
  await pass(2000);
  assert.equal(sent.length, 0);
  hidden = false; broken = true; controller.refresh({ now: true });
  await pass(5000);
  assert.equal(sent.length, 1, 'sent once visible, and not over and over while it fails');
  assert.equal(controller.networkError, '잠시 실패');
  broken = false;
  await pass(130_000);
  assert.equal(sent.length, 2, 'sent again, then left alone');
  assert.equal(controller.networkError, '');
  controller.dispose();
});

test('a drawing over the limits leaves out what refers to dropped objects', () => {
  const entries = [['sw', sw()]];
  for (let i = 0; i < 140; i++) { const id = `c${String(i).padStart(3, '0')}`; entries.push([id, container(id)], edge(id, 'sw')); }
  const { topology, issues } = buildTopology(entries);
  const known = new Set(topology.containers.map(node => node.id));
  assert.equal(known.size, 128);
  assert.ok(topology.links.length === 128 && topology.links.every(link => known.has(link.node)));
  assert.ok(issues.get('*'));
});

test('the drawn network is applied once per change, and starts carry it', async () => {
  const items = Object.fromEntries([['c', container('web')], ['img', image()], edge('img', 'c')]);
  const { controller, requests } = harness(items, body => body.operation === 'network_apply' ? { applied: true } : {});
  await controller.applyNetwork();
  assert.equal(requests.length, 0, 'a canvas that never drew a network sends nothing');
  Object.assign(items, Object.fromEntries([['a', sw()], edge('c', 'a')]));
  await controller.applyNetwork();
  assert.equal(requests[0].operation, 'network_apply');
  assert.equal(requests[0].basis, 7);
  assert.deepEqual(requests[0].topology.links, [{ node: 'c', switch: 'a', acl: null }]);
  await controller.applyNetwork();
  assert.equal(requests.length, 1, 'the same drawing is not sent twice');
  await controller.start('c');
  const start = requests.find(body => body.operation === 'start');
  assert.deepEqual(start.topology.containers, [{ id: 'c', name: 'web' }]);
  assert.equal(start.basis, 7);
  controller.dispose();
});

test('status asks for the network and mirrors it into network objects and containers', async () => {
  const items = Object.fromEntries([['a', sw()], ['c', container('web')], ['solo', container('solo')], edge('c', 'a')]);
  let reply = { vm: 'running', containers: { c: { status: 'running', network: 'isolated' }, solo: { status: 'missing' } }, images: {},
    network: { applied: true, issues: {}, switches: { a: { subnet: '10.88.1.0/24', ports: [{ node: 'c', ip: '10.88.1.10' }] } }, routers: {}, balancers: {}, acls: {}, containers: { c: { networks: [{ switch: 'a', ip: '10.88.1.10' }], gateway: null } } } };
  const { controller, requests } = harness(items, body => body.operation === 'status' ? reply : {});
  await controller.poll();
  assert.equal(requests[0].network, true);
  assert.equal(items.a.networkState.subnet, '10.88.1.0/24');
  assert.deepEqual(items.c.networkState.networks, [{ switch: 'a', ip: '10.88.1.10' }]);
  assert.equal(items.c.containerState.network, 'isolated');
  assert.equal(items.solo.networkState, undefined, 'a container outside every network gets no network state');
  reply = { vm: 'stopped', containers: {}, images: {}, network: {} };
  await controller.poll();
  assert.deepEqual(items.a.networkState, { vm: 'stopped' });
  controller.dispose();
});

test('network objects are created from tools, GPU drawn, redrawn with their links and kept by canvas-as-code', () => {
  const tools = canvasToolCategories.find(category => category.id === 'network').tools.map(tool => tool.id);
  assert.deepEqual(tools, ['network-switch', 'network-router', 'network-lb', 'network-acl']);
  const created = {};
  for (const tool of tools) {
    created[tool] = buildCreatedObject(tool, { x: .5, y: .5 }, { permission: 'default' }).item;
    const sample = { 'network-switch': sw(), 'network-router': router(), 'network-lb': lb(), 'network-acl': acl() }[tool];
    assert.equal(canUseGpuObject(sample), true, tool);
    assert.equal(showsConnectedImages(sample), true, tool);
  }
  assert.equal(created['network-router'].routerNat, true);
  assert.equal(created['network-lb'].lbAlgorithm, 'round-robin');
  assert.doesNotThrow(() => planManifest(exportManifest(created), {}));
  const objects = { s: sw({ networkCidr: '10.1.0.0/24', networkState: { applied: true } }), r: router({ routerNat: false }), l: lb(), g: acl(), c: container('x', { networkState: { networks: [] } }) };
  const manifest = exportManifest(objects);
  assert.equal(manifest.items.r.routerNat, false);
  assert.doesNotThrow(() => planManifest(manifest, {}));
  for (const object of [{ ...objects.s, aclRules: 'x' }, { ...objects.r, routerNat: 'yes' }, { ...objects.l, lbAlgorithm: 'least' }, { ...image(), networkState: {} }, { ...container(), networkName: 'x' }]) {
    assert.throws(() => planManifest({ ...manifest, items: { x: object } }, {}), undefined, JSON.stringify(object));
  }
});
