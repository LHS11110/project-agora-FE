import test from 'node:test';
import assert from 'node:assert/strict';
import { connectorGeometry } from '../src/components/connectorGeometry.js';
import { connectorDraft } from '../src/canvas/connectors/connectorDraft.js';
import { decodeWaypoints, encodeWaypoints, validWaypoints, waypointFromPointer, MAX_WAYPOINTS } from '../src/canvas/connectors/waypoints.js';
import { planManifest } from '../src/canvas/asCode/manifest.js';
import { writeObjectStylePatch } from '../src/canvas/styling/objectStyleModel.js';
import { createCanvasMcpEngine } from '../src/canvas/mcp/canvasMcpEngine.js';
import { exportManifest } from '../src/canvas/asCode/manifest.js';

const world = { width: 1600, height: 1000 };
const box = (x, y, width = 0.1, height = 0.1) => ({ kind: 'shape', shapeType: 'rectangle', x, y, width, height, permission: ['default'] });
const near = (a, b, eps = 1e-6) => Math.abs(a - b) < eps;
const samePoint = (a, b, eps = 1e-6) => near(a.x, b.x, eps) && near(a.y, b.y, eps);
// Two boxes far apart; the clicked path dips below and comes back up.
const items = { a: box(0.05, 0.1), b: box(0.75, 0.1) };
const clicks = [{ x: 0.3, y: 0.6 }, { x: 0.5, y: 0.7 }, { x: 0.65, y: 0.4 }];
const routed = extra => ({ kind: 'connector', from: 'a', to: 'b', strokeWidth: 2, waypoints: encodeWaypoints(items.a, items.b, clicks), ...extra });

test('waypoints are kept where they were clicked and travel with their objects', () => {
  const stored = encodeWaypoints(items.a, items.b, clicks);
  assert.ok(validWaypoints(stored));
  assert.ok(stored.every(point => point.t >= 0 && point.t <= 1));
  decodeWaypoints({ from: 'a', to: 'b', waypoints: stored }, items).forEach((point, index) => assert.ok(samePoint(point, clicks[index])));
  // Both objects moved together: the whole path moves with them.
  const moved = { a: { ...items.a, x: items.a.x + 0.1, y: items.a.y + 0.2 }, b: { ...items.b, x: items.b.x + 0.1, y: items.b.y + 0.2 } };
  decodeWaypoints({ from: 'a', to: 'b', waypoints: stored }, moved).forEach((point, index) => assert.ok(samePoint(point, { x: clicks[index].x + 0.1, y: clicks[index].y + 0.2 })));
  // Only the end object moved: a point near it follows it more than one near the start.
  const endMoved = { ...items, b: { ...items.b, y: items.b.y + 0.2 } };
  const shifted = decodeWaypoints({ from: 'a', to: 'b', waypoints: stored }, endMoved).map((point, index) => point.y - clicks[index].y);
  assert.ok(shifted[0] < shifted[2] && shifted[0] > 0 && shifted[2] < 0.2 + 1e-9);
  // Dragging one handle moves only that point.
  const patch = waypointFromPointer({ from: 'a', to: 'b', waypoints: stored }, items, { x: 0.5, y: 0.9 }, 1);
  const after = decodeWaypoints({ from: 'a', to: 'b', waypoints: patch.waypoints }, items);
  assert.ok(samePoint(after[1], { x: 0.5, y: 0.9 }) && samePoint(after[0], clicks[0]) && samePoint(after[2], clicks[2]));
  assert.deepEqual(waypointFromPointer({ from: 'a', to: 'b', waypoints: stored }, items, { x: 0, y: 0 }, 7), {});
  // Bad shapes are refused.
  for (const bad of [[], [{ t: 2, x: 0, y: 0 }], [{ t: 0.5, x: 0 }], [{ t: 0.5, x: 0, y: 0, z: 1 }], Array.from({ length: MAX_WAYPOINTS + 1 }, () => ({ t: 0.5, x: 0, y: 0 }))]) assert.equal(validWaypoints(bad), false);
});

test('the curve goes through every waypoint in order and stays smooth where it turns', () => {
  const geometry = connectorGeometry(routed(), items, world.width, world.height);
  assert.ok(geometry);
  const pixels = clicks.map(point => ({ x: point.x * world.width, y: point.y * world.height }));
  assert.deepEqual(geometry.controlHandles.map(point => [Math.round(point.x), Math.round(point.y)]), pixels.map(point => [Math.round(point.x), Math.round(point.y)]));
  assert.equal(geometry.waypointHandles, true);
  const path = geometry.controlSourcePoints;
  let last = -1;
  for (const point of pixels) {
    const index = path.findIndex(candidate => samePoint(candidate, point, 0.01));
    assert.ok(index > last, `passes ${point.x},${point.y} after the previous one`);
    last = index;
  }
  // The line leaves the start box towards the first waypoint and arrives at the end box from the last.
  assert.ok(path[0].y > (items.a.y + items.a.height / 2) * world.height, 'starts heading down to the first point');
  // Smooth: no sharp corner at a waypoint (the turn between neighbouring samples is small).
  for (const point of pixels) {
    const index = path.findIndex(candidate => samePoint(candidate, point, 0.01));
    const before = path[index - 1], after = path[index + 1];
    const angle = Math.atan2(after.y - point.y, after.x - point.x) - Math.atan2(point.y - before.y, point.x - before.x);
    const turn = Math.abs(Math.atan2(Math.sin(angle), Math.cos(angle)));
    assert.ok(turn < 0.35, `turn at waypoint is ${turn}`);
  }
  // The route is the person's, not the obstacle router's, even with an object in the way.
  const blocked = connectorGeometry(routed(), { ...items, wall: box(0.35, 0.5, 0.1, 0.3) }, world.width, world.height);
  assert.equal(blocked.routed, false);
});

test('straight and right-angle styles join the waypoints with lines', () => {
  const styled = routing => routed(writeObjectStylePatch({ kind: 'connector' }, current => ({ ...current, connector: { ...current.connector, routing } })));
  const straight = connectorGeometry(styled('straight'), items, world.width, world.height);
  assert.equal(straight.controlSourcePoints.length, clicks.length + 2);
  const ortho = connectorGeometry(styled('orthogonal'), items, world.width, world.height).controlSourcePoints;
  for (let index = 1; index < ortho.length; index++) {
    const a = ortho[index - 1], b = ortho[index];
    assert.ok(near(a.x, b.x, 0.5) || near(a.y, b.y, 0.5) || index === 1 || index === ortho.length - 1, 'segments run along an axis between waypoints');
  }
});

test('connecting with clicked points creates them; MCP and canvas code accept them', async () => {
  const draft = connectorDraft('a', 'b', items, world, { waypoints: clicks });
  assert.deepEqual(draft.waypoints, encodeWaypoints(items.a, items.b, clicks));
  assert.equal('waypoints' in connectorDraft('a', 'b', items, world), false);

  const plan = planManifest({ version: 1, mode: 'merge', items: { link: { kind: 'connector', from: 'a', to: 'b', waypoints: draft.waypoints } }, remove: [] }, items, 'default');
  assert.equal(plan.creates.length, 1);
  assert.throws(() => planManifest({ version: 1, mode: 'merge', items: { link: { kind: 'connector', from: 'a', to: 'b', waypoints: [{ t: 3, x: 0, y: 0 }] } }, remove: [] }, items, 'default'), /waypoints/);
  assert.throws(() => planManifest({ version: 1, mode: 'merge', items: { c: { ...box(0, 0), waypoints: draft.waypoints } }, remove: [] }, items, 'default'), /waypoints/);

  let current = structuredClone(items);
  const engine = createCanvasMcpEngine(() => ({
    canvasId: '1', canvasName: 'x', connection: 'connected', editable: true, watching: false,
    capabilities: { groups: ['default'], write_groups: ['default'], execute_groups: ['default'], is_admin: true },
    getItems: () => current,
    canvasCodeApi: {
      read: () => exportManifest(current), plan: source => planManifest(source, current, 'default'),
      apply: preview => { for (const { id, item } of preview.creates) current = { ...current, [id]: item }; return { created: preview.creates.length, updated: 0, deleted: 0, status: 'queued' }; },
    },
  }));
  await engine.callTool('canvas_connect_objects', { id: 'mcp', from: 'a', to: 'b', waypoints: clicks.map(point => ({ x: point.x * 1600, y: point.y * 1000 })) });
  decodeWaypoints(current.mcp, current).forEach((point, index) => assert.ok(samePoint(point, clicks[index], 1e-5)));
  await assert.rejects(engine.callTool('canvas_connect_objects', { from: 'a', to: 'b', waypoints: [{ x: 'left' }] }), /waypoints/);
});
