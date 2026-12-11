import test from 'node:test';
import assert from 'node:assert/strict';
import { rasterPixelLimit } from '../src/canvas/rasterBudget.js';
const world = { width: 1600, height: 1000 };
const items = (count, width, height) => Array.from({ length: count }, (_, i) => [`${width}${i}`, { width: width / 1600, height: height / 1000 }]);

test('a few large objects are not starved by many small ones', () => {
  const deck = [...items(500, 60, 20), ...items(10, 1280, 720)];
  assert.ok(rasterPixelLimit(deck, world, 1, 32_000_000) >= 1280 * 720);
});
test('the whole scene stays within its budget', () => {
  const photos = items(400, 1000, 800), limit = rasterPixelLimit(photos, world, 1, 32_000_000);
  assert.ok(limit * 400 <= 32_000_000 && limit * 400 > 8_000_000);
  assert.equal(rasterPixelLimit(items(1, 4000, 4000), world, 2, 32_000_000), 2_000_000);
  assert.equal(rasterPixelLimit([], world, 1, 32_000_000), 2_000_000);
  assert.ok(rasterPixelLimit(items(200_000, 100, 100), world, 1, 32_000_000) >= 64);
});
