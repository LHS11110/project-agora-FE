import test from 'node:test';
import assert from 'node:assert/strict';
import { connectorGeometry } from '../src/components/connectorGeometry.js';
import { connectorGeometryBounds, objectBounds } from '../src/components/CanvasSpatialBTree.js';
import { rasterDescriptor } from '../src/canvas/rasterObjectCache.js';
import { drawVectorItems } from '../src/canvas/drawVectorItems.js';

const world = { width: 1600, height: 1000 };
const box = (x, y, width = .1, height = .1) => ({ kind: 'shape', shapeType: 'rectangle', x, y, width, height });
// A detour around a wall, with fields that rendering copies leave out (label, frameLinkPriority).
const items = { a: box(0, 0), b: box(.4, 0), wall: box(.2, -.06, .08, .22) };
const link = { kind: 'connector', from: 'a', to: 'b', strokeWidth: 2, label: '', labelMode: 'plain', frameLinkPriority: 0, color: '#ff0000' };
items.link = link;

function recorder() {
  const points = [];
  const graphics = new Proxy({}, { get: (_, name) => (...args) => { if (name === 'moveTo' || name === 'lineTo') points.push([args[0], args[1]]); return graphics; } });
  return { graphics, points };
}

test('a rasterized connector keeps the route its key was made from', () => {
  const route = connectorGeometry(link, items, world.width, world.height);
  assert.equal(route.routed, true);
  const descriptor = rasterDescriptor('link', link, world, items, 'r');
  assert.equal(descriptor.geometry, route);
  // The copy that is drawn has a different shape from the original, so it must not route on its own.
  assert.notDeepEqual(Object.keys(descriptor.local).sort(), Object.keys(link).sort());
});

test('drawing uses the given route instead of routing the copy again', () => {
  const given = { points: [{ x: 11, y: 22 }, { x: 33, y: 44 }], heads: [] };
  const { graphics, points } = recorder();
  drawVectorItems(graphics, { link: { ...link } }, world.width, world.height, null, items, { link: given });
  assert.ok(points.length > 0);
  for (const [x, y] of points) assert.ok(x >= 11 && x <= 33 && y >= 22 && y <= 44, `${x},${y} lies on the given route`);
});

test('bounds from a computed route match the connector bounds used for indexing', () => {
  const route = connectorGeometry(link, items, world.width, world.height);
  const fromRoute = connectorGeometryBounds(link, route, world.width, world.height);
  const indexed = objectBounds(link, items, world.width, world.height);
  for (const key of ['minX', 'minY', 'maxX', 'maxY']) assert.ok(Math.abs(fromRoute[key] - indexed[key]) < 1e-9, key);
  assert.equal(connectorGeometryBounds(link, null, world.width, world.height), null);
});
