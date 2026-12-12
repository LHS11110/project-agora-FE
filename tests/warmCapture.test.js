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

test('capture candidates are kept with the items, not found by scanning every object each poll', async () => {
  const { WarmCandidates } = await import('../src/canvas/gpuObjects/useWarmCapture.js');
  const { itemSnapshot, changeItems } = await import('../src/canvas/itemSnapshots.js');
  const note = i => ({ kind: 'note', text: `n${i}`, x: i / 100, y: 0, width: .01, height: .01 });
  let items = itemSnapshot(Object.fromEntries(Array.from({ length: 50 }, (_, i) => [`n${i}`, note(i)])));
  const done = new Set(), captured = id => done.has(id), candidates = new WarmCandidates();
  assert.equal(candidates.update(items, captured).size, 50);
  for (let i = 0; i < 48; i++) done.add(`n${i}`);
  assert.deepEqual([...candidates.update(items, captured).keys()], ['n48', 'n49']);
  items = changeItems(items, { n3: { ...note(3), text: 'changed' } }); done.delete('n3');
  assert.deepEqual([...candidates.update(items, captured).keys()].sort(), ['n3', 'n48', 'n49']);
  done.clear();
  assert.equal(candidates.update(items, captured, 1).size, 50, 'a cleared store makes everything a candidate again');
});
