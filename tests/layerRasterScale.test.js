import test from 'node:test';
import assert from 'node:assert/strict';
import { needsLayerReraster } from '../src/canvas/layerRasterScale.js';

test('zooming out by half re-rasterizes during the gesture', () => {
  assert.equal(needsLayerReraster(1, 0.6, false), false);
  assert.equal(needsLayerReraster(1, 0.5, false), true);
  assert.equal(needsLayerReraster(1, 0.1, false), true);
});

test('zooming in waits for the camera to settle', () => {
  assert.equal(needsLayerReraster(0.1, 1, false), false);
  assert.equal(needsLayerReraster(0.1, 1, true), true);
});

test('settled scale within tolerance keeps the current raster', () => {
  assert.equal(needsLayerReraster(1, 1, true), false);
  assert.equal(needsLayerReraster(1, 1.2, true), false);
  assert.equal(needsLayerReraster(1, 0.85, true), false);
  assert.equal(needsLayerReraster(1, 0.7, true), true);
});

test('invalid scales never trigger a reraster', () => {
  for (const [a, b] of [[0, 1], [1, 0], [NaN, 1], [1, Infinity], [undefined, 1]]) assert.equal(needsLayerReraster(a, b, true), false);
});
