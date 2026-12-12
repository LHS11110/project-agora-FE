import test from 'node:test';
import assert from 'node:assert/strict';
import { pickWarmBatch } from '../src/canvas/gpuObjects/useWarmCapture.js';

test('objects out of view are captured nearest first, skipping what cannot or need not be', () => {
  const items = {
    far: { kind: 'text', x: 0.9, y: 0.9, width: 0.01, height: 0.01 },
    near: { kind: 'text', x: 0.52, y: 0.5, width: 0.01, height: 0.01 },
    shown: { kind: 'text', x: 0.5, y: 0.5, width: 0.01, height: 0.01 },
    done: { kind: 'text', x: 0.51, y: 0.5, width: 0.01, height: 0.01 },
    ink: { kind: 'stroke', points: [{ x: 0.5, y: 0.5 }] },
  };
  const ids = pickWarmBatch(items, { isCaptured: id => id === 'done', isSkipped: () => false, inScene: id => id === 'shown', center: { x: 0.5, y: 0.5 }, limit: 5 });
  assert.deepEqual(ids, ['near', 'far']);
});
