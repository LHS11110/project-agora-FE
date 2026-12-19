import test from 'node:test';
import assert from 'node:assert/strict';
import { canvasToolCategories } from '../src/canvas/canvasToolCatalog.js';
import { buildCreatedObject } from '../src/canvas/objectCreation.js';
import { planManifest } from '../src/canvas/asCode/manifest.js';
import { canUseGpuObject, showsConnectedImages } from '../src/canvas/gpuObjects/gpuObjectStore.js';
import {
  addOrder, arrangePlacer, assemblyProblem, assemblyRoute, beltEnds, claimOrder, clearPlaced, createPlacerIndex, layoutSlots, openOrders, placedContents,
  removeOrder, requestRevision, shipProduct, submitProduct,
} from '../src/canvas/assembly/assemblyModel.js';
import { createAssemblyController } from '../src/canvas/assembly/assemblyController.js';
import { beltDirections, createTransitPlayer, transitPoint } from '../src/canvas/assembly/transitPlayer.js';
import { buildOperation } from '../mcp/agentCanvas.mjs';

const shape = (role, extra = {}) => ({ kind: 'shape', shapeType: 'rectangle', runtimeRole: role, permission: 'default', ...extra });
const edge = (from, to) => ({ kind: 'connector', from, to, permission: 'default' });
// Assembler at the left, a belt to its right, a placer further right: px = normalized × (1600, 1000).
const line = () => ({
  asm: shape('assembler', { assemblyLanguage: 'python', assemblyOrders: [], x: 0.05, y: 0.1, width: 0.2, height: 0.3 }),
  belt: shape('conveyor', { conveyorSpeed: 400, x: 0.3, y: 0.5, width: 0.25, height: 0.04 }),
  place: shape('placer', { layoutMode: 'grid', layoutColumns: 2, layoutGap: 20, layoutFit: true, x: 0.6, y: 0.1, width: 0.4, height: 0.4 }),
  c1: edge('asm', 'belt'), c2: edge('place', 'belt'),
});
const order = (items, task = 'sum a list', id = 'o1') => ({ ...items, asm: addOrder(items.asm, task, { now: 1, id }) });

test('the automation tools create assembly objects the manifest accepts', () => {
  const automation = canvasToolCategories.find(category => category.id === 'automation');
  assert.deepEqual(automation.tools.map(tool => tool.id), ['assembler', 'agent-flow', 'storage-bin', 'conveyor', 'placer']);
  for (const tool of ['assembler', 'storage-bin', 'conveyor', 'placer']) {
    const { item } = buildCreatedObject(tool, { x: 0.5, y: 0.5 }, { permission: 'default' });
    assert.equal(item.runtimeRole, tool);
    assert.doesNotThrow(() => planManifest({ version: 1, mode: 'merge', items: { [tool]: { ...item, x: 100, y: 100, width: item.width * 1600, height: item.height * 1000 } } }, {}, ['default']));
  }
  const bad = (item, pattern) => assert.throws(() => planManifest({ version: 1, items: { bad: item } }, {}, ['default']), pattern);
  bad({ ...shape('conveyor'), assemblyOrders: [] }, /조립 객체에만/);
  bad({ ...shape('placer'), layoutMode: 'stack' }, /grid, row, column/);
  bad({ ...shape('placer'), layoutColumns: 13 }, /1~12/);
  bad({ ...shape('assembler'), conveyorSpeed: 100 }, /40~1200/);
  bad({ ...shape('factory') }, /runtimeRole/);
  bad({ kind: 'text', text: 'x', assemblyProduct: { assembler: 'asm', order: 'o1', stage: 'shipped' } }, /조립 결과/);
  // The GPU draws idle automation objects from pictures.
  assert.equal(canUseGpuObject(shape('assembler')), true);
  assert.equal(canUseGpuObject(shape('placer')), true);
  assert.equal(canUseGpuObject(shape('conveyor')), true);
  assert.equal(showsConnectedImages(shape('placer')), true);
});

test('an order goes from waiting through coding and review back to revision', () => {
  let items = order(line());
  assert.throws(() => addOrder(items.asm, '   '), /설명/);
  assert.deepEqual(openOrders(items, 'asm').map(entry => [entry.order, entry.status, entry.language]), [['o1', 'waiting', 'python']]);
  items = { ...items, ...claimOrder(items, 'asm', 'o1', { agent: 'agent', now: 2 }) };
  assert.equal(items.asm.assemblyOrders[0].status, 'coding');
  assert.throws(() => removeOrder(items.asm, 'o1'), /코딩 중/);
  const submitted = submitProduct(items, 'asm', 'o1', { code: 'print(sum([1, 2]))', filename: '../sum.py' }, { productId: 'p1', now: 3 });
  items = { ...items, ...submitted };
  const product = items.p1;
  assert.equal(product.kind, 'text');
  assert.equal(product.renderMode, 'code');
  assert.equal(product.filename, 'sum.py');
  assert.equal(product.permission, 'default');
  assert.deepEqual(product.assemblyProduct, { assembler: 'asm', order: 'o1', stage: 'review' });
  // Beside the assembler, at its top.
  assert.ok(product.x > items.asm.x + items.asm.width && product.y === items.asm.y);
  assert.deepEqual([items.asm.assemblyOrders[0].status, items.asm.assemblyOrders[0].productId, items.asm.assemblyOrders[0].round], ['review', 'p1', 1]);
  assert.equal(items.asm.assemblyOrders[0].agent, undefined);
  assert.equal(assemblyProblem(items.asm), '');
  assert.equal(assemblyProblem(items.p1), '');
  assert.deepEqual(openOrders(items, 'asm'), []);
  assert.throws(() => submitProduct(items, 'asm', 'o1', { code: 'x' }, { productId: 'p2' }), /검증 중/);

  items = { ...items, ...requestRevision(items, 'asm', 'o1', 'use a function', { now: 4 }) };
  assert.equal(items.p1.assemblyProduct.stage, 'revise');
  const [open] = openOrders(items, 'asm');
  assert.deepEqual([open.status, open.feedback, open.productId, open.currentCode], ['revise', 'use a function', 'p1', 'print(sum([1, 2]))']);
  // A revision updates the same object where it is.
  items = { ...items, p1: { ...items.p1, x: 0.4 } };
  items = { ...items, ...submitProduct(items, 'asm', 'o1', { code: 'def total(xs):\n    return sum(xs)\n' }, { productId: 'ignored', now: 5 }) };
  assert.equal(items.ignored, undefined);
  assert.equal(items.p1.x, 0.4);
  assert.match(items.p1.text, /def total/);
  assert.equal(items.p1.assemblyProduct.stage, 'review');
  assert.equal(items.asm.assemblyOrders[0].round, 2);
  // Products waiting to be checked stack under one another.
  items = order(items, 'second', 'o2');
  items = { ...items, ...submitProduct(items, 'asm', 'o2', { code: 'pass' }, { productId: 'p2' }) };
  assert.ok(items.p2.y > items.asm.y);
});

test('connectors decide the route, in either direction, to the nearest placer', () => {
  const items = line();
  assert.deepEqual(assemblyRoute(items, 'asm'), { conveyors: ['belt'], placer: 'place' });
  // A chain of belts with a branch to another object, and no placer: followed as a chain.
  const chain = { ...items, belt2: shape('conveyor', { x: 0.3, y: 0.7, width: 0.25, height: 0.04 }), note: { kind: 'note', text: 'x', x: 0, y: 0 }, c2: edge('belt', 'belt2'), c3: edge('belt2', 'note') };
  assert.deepEqual(assemblyRoute(chain, 'asm'), { conveyors: ['belt', 'belt2'], placer: null });
  assert.deepEqual(assemblyRoute({ asm: items.asm }, 'asm'), { conveyors: [], placer: null });
  // An upright belt runs along its height; a turned one along its turned length.
  const [top, bottom] = beltEnds(shape('conveyor', { x: 0, y: 0, width: 0.025, height: 0.4 }));
  assert.ok(Math.abs(top.x - bottom.x) < 1e-6 && bottom.y - top.y > 399);
  const [left, right] = beltEnds(shape('conveyor', { x: 0, y: 0, width: 0.25, height: 0.04, rotation: 90 }));
  assert.ok(Math.abs(left.x - right.x) < 1e-6 && Math.abs(right.y - left.y - 400) < 1e-6);
});

test('approving a product sends it along the belt into the next slot of the placer', () => {
  let items = order(line());
  items = { ...items, ...submitProduct(items, 'asm', 'o1', { code: 'print(1)' }, { productId: 'p1' }) };
  const changes = shipProduct(items, 'asm', 'o1', { now: 1000 });
  items = { ...items, ...changes };
  const { p1, asm } = items;
  assert.equal(asm.assemblyOrders[0].status, 'placed');
  assert.equal(p1.assemblyProduct.stage, 'placed');
  // First slot: the placer's left padding and header, a cell half its inner width.
  const slot = layoutSlots(items.place, [{ width: 0.26, height: 0.1 }]).slots[0];
  assert.deepEqual([p1.x, p1.y], [slot.x, slot.y]);
  assert.ok(Math.abs(p1.width - (640 - 32 - 20) / 2 / 1600) < 1e-9);
  assert.deepEqual(placedContents(items, 'place'), ['p1']);
  // The ride: from where it waited, along the belt from its nearer end, to the slot.
  const { transit } = p1.assemblyProduct;
  assert.equal(transit.start, 1000);
  assert.deepEqual(transit.via, ['belt']);
  const [a, b] = beltEnds(items.belt);
  assert.deepEqual(transit.path[1], [Number((a.x / 1600).toFixed(6)), Number((a.y / 1000).toFixed(6))]);
  assert.deepEqual(transit.path[2], [Number((b.x / 1600).toFixed(6)), Number((b.y / 1000).toFixed(6))]);
  assert.ok(transit.duration >= 800 && transit.duration <= 30000);
  assert.equal(assemblyProblem(p1), '');
  assert.throws(() => shipProduct(items, 'asm', 'o1'), /검증 대기/);
  assert.equal(clearPlaced(items.asm).assemblyOrders.length, 0);

  // A second one goes to the next cell; a third starts a row, and the placer grows to hold it.
  for (const [id, product] of [['o2', 'p2'], ['o3', 'p3']]) {
    items = order(items, id, id);
    items = { ...items, ...submitProduct(items, 'asm', id, { code: 'x = 1\n'.repeat(12) }, { productId: product }) };
    items = { ...items, ...shipProduct(items, 'asm', id, { now: 2000 }) };
  }
  assert.ok(items.p2.x > items.p1.x && items.p2.y === items.p1.y);
  assert.ok(items.p3.x === items.p1.x && items.p3.y > items.p1.y);
  assert.ok(items.place.height > 0.4);
  assert.deepEqual(placedContents(items, 'place'), ['p1', 'p2', 'p3']);
  // Without a belt or placer there is nowhere to go.
  const lonely = order({ asm: items.asm }, 'alone', 'o9');
  const waiting = { ...lonely, ...submitProduct(lonely, 'asm', 'o9', { code: 'x' }, { productId: 'q' }) };
  assert.throws(() => shipProduct(waiting, 'asm', 'o9'), /연결하세요/);
  assert.throws(() => addOrder(items.asm, 'again', { id: 'o1' }), /주문/);
});

test('a placer lays out what it holds as a grid, a row or a column', () => {
  const placer = shape('placer', { x: 0, y: 0, width: 0.5, height: 0.3, layoutGap: 0, layoutColumns: 2, layoutFit: false });
  const sizes = [{ width: 0.1, height: 0.1 }, { width: 0.1, height: 0.2 }, { width: 0.1, height: 0.1 }];
  const grid = layoutSlots(placer, sizes);
  assert.deepEqual(grid.slots.map(slot => [Math.round(slot.x * 1600), Math.round(slot.y * 1000)]), [[16, 40], [400, 40], [16, 240]]);
  assert.ok(grid.height > 0.3);
  const row = layoutSlots({ ...placer, layoutMode: 'row' }, sizes);
  assert.deepEqual(row.slots.map(slot => Math.round(slot.x * 1600)), [16, 176, 336]);
  assert.ok(row.width > 0.5 - 1e-9);
  const column = layoutSlots({ ...placer, layoutMode: 'column', layoutFit: true }, sizes);
  assert.deepEqual(column.slots.map(slot => Math.round(slot.y * 1000)), [40, 140, 340]);
  assert.ok(column.slots.every(slot => Math.round(slot.width * 1600) === 800 - 32));
  // Rearranging moves what was dropped in by hand into its slot; a frame around it is not held.
  const items = {
    place: { ...placer, layoutFit: false },
    a: { kind: 'note', text: 'a', x: 0.3, y: 0.15, width: 0.05, height: 0.05 },
    b: { kind: 'note', text: 'b', x: 0.02, y: 0.12, width: 0.05, height: 0.05 },
    around: { kind: 'frame', x: -0.1, y: -0.1, width: 1, height: 1 },
    outside: { kind: 'note', text: 'c', x: 0.9, y: 0.9, width: 0.05, height: 0.05 },
  };
  assert.deepEqual(placedContents(items, 'place'), ['b', 'a']);
  const arranged = arrangePlacer(items, 'place');
  assert.deepEqual(Object.keys(arranged).sort(), ['a', 'b']);
  assert.equal(Math.round(arranged.b.x * 1600), 16);
  assert.equal(Math.round(arranged.a.x * 1600), 400);
  // The count index answers from the spatial index and keeps its map while nothing changes.
  const index = createPlacerIndex(), query = () => Object.entries(items).map(([id, item]) => ({ id, item }));
  const views = index.update(items, query);
  assert.equal(views.get('place').count, 2);
  assert.equal(index.update({ ...items }, query), views);
});

test('a ride is drawn along its path and lets go of the picture when it arrives', () => {
  const transit = { path: [[0, 0], [0.5, 0], [0.5, 0.5]], start: 0, duration: 1000 };
  assert.deepEqual(transitPoint(transit, 0), { x: 0, y: 0, done: false });
  const half = transitPoint(transit, 500);
  // Half the length (800 + 500 px) is 650 px along the first leg of 800.
  assert.ok(Math.abs(half.x - 650 / 1600) < 1e-9 && half.y === 0);
  assert.deepEqual(transitPoint(transit, 2000), { x: 0.5, y: 0.5, done: true });
  assert.deepEqual([...beltDirections({ path: [[0.5, 0.1], [0.1, 0.1]], via: ['b'] }, { b: shape('conveyor', { x: 0.1, y: 0.08, width: 0.4, height: 0.04 }) })], [['b', 'reverse']]);

  const calls = [], frames = [];
  let time = 100;
  const groups = { set: (key, ids, anchor, target) => { calls.push(['set', key, [...ids], target]); return true; }, land: key => calls.push(['land', key]), delete: key => calls.push(['delete', key]) };
  const player = createTransitPlayer({ groups, gpu: () => true, now: () => time, request: fn => { frames.push(fn); return frames.length; }, cancel: () => {} });
  const item = { kind: 'text', text: 'x', x: 0.4, y: 0.4, width: 0.2, height: 0.2, assemblyProduct: { assembler: 'a', order: 'o', stage: 'placed', transit: { path: [[0, 0], [0.5, 0.5]], start: 100, duration: 1000 } } };
  player.update({ p: item });
  assert.equal(player.isPlaying('p'), true);
  frames.shift()();
  const first = calls.find(call => call[0] === 'set');
  assert.deepEqual([first[1], first[2]], ['transit:p', ['p']]);
  assert.ok(Math.abs(first[3].x + 0.1) < 1e-9 && Math.abs(first[3].y + 0.1) < 1e-9);
  time = 2000;
  frames.shift()();
  assert.equal(player.isPlaying('p'), false);
  assert.deepEqual(calls.at(-1), ['land', 'transit:p']);
  // A ride that is already over plays no more.
  player.update({ p: { ...item } });
  assert.equal(player.isPlaying('p'), false);

  // Without the GPU the rider is shown by DOM for the ride (a code raster has none at rest).
  const told = [], domFrames = [];
  time = 100;
  const dom = createTransitPlayer({ groups, gpu: () => false, riders: ids => told.push(ids && [...ids]), now: () => time, request: fn => { domFrames.push(fn); return domFrames.length; }, cancel: () => {} });
  dom.update({ p: item });
  assert.deepEqual(told, [['p']]);
  domFrames.shift()();
  assert.deepEqual(told, [['p']]);
  time = 2000;
  domFrames.shift()();
  assert.deepEqual(told, [['p'], null]);
});

test('the controller commits through patchItems and tells why it refuses', () => {
  let items = order(line());
  items = { ...items, ...submitProduct(items, 'asm', 'o1', { code: 'print(1)' }, { productId: 'p1' }) };
  const commits = [], notes = [], held = [];
  const controller = createAssemblyController({
    getItems: () => items, patchItems: changes => { commits.push(changes); items = { ...items, ...changes }; return true; },
    notify: text => notes.push(text), player: { hold: id => held.push(id) }, now: () => 5,
  });
  assert.equal(controller.approve('asm', 'o1'), true);
  assert.deepEqual(Object.keys(commits[0]).sort(), ['asm', 'p1']);
  assert.deepEqual(held, ['p1']);
  assert.equal(controller.approve('asm', 'o1'), false);
  assert.match(notes[0], /검증 대기/);
  assert.equal(controller.settings('place', { layoutColumns: 99 }), false);
  assert.match(notes[1], /1~12/);
  assert.equal(controller.settings('place', { layoutColumns: 4 }), true);
  assert.equal(items.place.layoutColumns, 4);
  const locked = createAssemblyController({ getItems: () => items, patchItems: () => true, canWrite: () => false, notify: text => notes.push(text) });
  assert.equal(locked.order('asm', 'more'), false);
  assert.match(notes.at(-1), /권한/);
});

test('agents list, claim and submit orders over MCP', async () => {
  const base = { type: 'init_items', canvas_id: 11, sync_protocol: 2, sync_user_id: 7, client_id: 'client', accepted_count: 4, groups: ['default'], member_groups: ['default'], write_groups: ['default'] };
  const items = Object.fromEntries(Object.entries(order(line())).map(([id, item]) => [id, { ...item, __broker_revision: 3 }]));
  const snapshot = { ...base, items };
  const listed = await buildOperation(snapshot, 'canvas_assembly', { operation: 'list' });
  assert.equal(listed.message, undefined);
  assert.deepEqual(listed.result.orders.map(entry => [entry.assembler, entry.order, entry.task]), [['asm', 'o1', 'sum a list']]);
  const claimed = await buildOperation(snapshot, 'canvas_assembly', { operation: 'claim', id: 'asm', order: 'o1' });
  assert.deepEqual(claimed.message.operations.map(op => [op.action, op.id, op.expected_revision]), [['patch', 'asm', 3]]);
  assert.equal(claimed.message.operations[0].patch.assemblyOrders[0].status, 'coding');
  const submitted = await buildOperation(snapshot, 'canvas_assembly', { operation: 'submit', id: 'asm', order: 'o1', code: 'print(6)', filename: 'six.py' });
  const create = submitted.message.operations.find(op => op.action === 'create');
  assert.equal(create.patch.text, 'print(6)');
  assert.equal(create.patch.assemblyProduct.stage, 'review');
  assert.equal(submitted.result.productId, create.id);
  assert.equal(submitted.message.request_count, 5);
  await assert.rejects(buildOperation(snapshot, 'canvas_assembly', { operation: 'submit', id: 'belt', order: 'o1', code: 'x' }), /Assembler/);
  await assert.rejects(buildOperation({ ...snapshot, write_groups: [] }, 'canvas_assembly', { operation: 'claim', id: 'asm', order: 'o1' }));
});

function manualLine() {
  const items = {
    bin: shape('storage-bin', { x: 0, y: 0, width: 0.25, height: 0.3 }),
    a: line().belt, b: { ...line().belt, x: 0.65 },
    cargo: { kind: 'text', x: 0.1, y: 0.1, width: 0.1, height: 0.06, text: 'cargo' },
  };
  const controller = createAssemblyController({
    getItems: () => items, patchItems: patch => Object.assign(items, patch),
    now: () => 1000, notify: message => assert.fail(message),
  });
  return { items, controller };
}

test('a stored object leaves when wired and continues when the second belt is added', () => {
  const { items, controller } = manualLine();
  controller.drop('cargo', { x: 0.15, y: 0.14 });
  assert.deepEqual(controller.members('bin'), ['cargo']);
  assert.equal(items.cargo.x, 16 / 1600);
  items.feed = edge('bin', 'a');
  controller.connected('bin', 'a');
  assert.deepEqual(items.cargo.assemblyProduct.transit.via, ['a']);
  assert.deepEqual(controller.members('bin'), []);
  items.next = edge('a', 'b');
  controller.connected('a', 'b');
  assert.deepEqual(items.cargo.assemblyProduct.transit.via, ['b']);
  assert.ok(items.cargo.x > items.b.x);
});

test('direct belt drops respect direction and stop at cycles', () => {
  const { items, controller } = manualLine();
  items.next = edge('a', 'b');
  controller.drop('cargo', { x: 0.7, y: 0.52 });
  assert.deepEqual(items.cargo.assemblyProduct.transit.via, ['b']);
  items.loop = edge('b', 'a');
  controller.drop('cargo', { x: 0.31, y: 0.52 });
  assert.deepEqual(items.cargo.assemblyProduct.transit.via, ['a', 'b']);
});

test('a delivery to a container follows its drag until removed', () => {
  const { items, controller } = manualLine();
  items.docker = shape('container', { x: 0.6, y: 0.1, width: 0.2, height: 0.3 });
  items.feed = edge('bin', 'docker');
  controller.drop('cargo', { x: 0.1, y: 0.1 });
  assert.deepEqual(controller.members('docker'), ['cargo']);
  assert.ok(items.cargo.y > 0.4);
  assert.equal(items.cargo.text, 'cargo');
  controller.drop('cargo', { x: 0.9, y: 0.9 });
  assert.deepEqual(controller.members('docker'), []);
});
