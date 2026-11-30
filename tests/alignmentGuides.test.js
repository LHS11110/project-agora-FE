import test from 'node:test';
import assert from 'node:assert/strict';
import { createGuideStore, describeGuides, nearestCandidates, resolveAlignment, unionBoxes } from '../src/canvas/alignmentGuides.js';

const box = (x, y, w, h) => ({ minX: x, minY: y, maxX: x + w, maxY: y + h });

test('snaps edges and centers within the threshold and reports the guide span', () => {
  const other = box(100, 100, 80, 40);
  const result = resolveAlignment(box(103, 300, 60, 40), [other], 6);
  assert.equal(result.dx, -3);
  assert.equal(result.dy, 0);
  const vertical = result.alignments.find(guide => guide.axis === 'x' && guide.position === 100);
  assert.ok(vertical);
  assert.deepEqual([vertical.start, vertical.end], [100, 340]);
});

test('center alignment snaps when centers are closest', () => {
  const result = resolveAlignment(box(500, 117, 50, 20), [box(100, 100, 80, 60)], 6);
  // Other center y = 130, moving center y = 127 → +3.
  assert.equal(result.dy, 3);
  assert.ok(result.alignments.some(guide => guide.axis === 'y' && guide.position === 130));
});

test('does not snap beyond the threshold', () => {
  const result = resolveAlignment(box(200, 300, 60, 40), [box(100, 100, 80, 40)], 6);
  assert.deepEqual([result.dx, result.dy, result.alignments.length], [0, 0, 0]);
});

test('centers a box between two neighbors with equal gaps', () => {
  const left = box(0, 0, 100, 50), right = box(300, 0, 100, 50);
  // Equal gaps put the 60px box at x=170; start at 173 (within 6px).
  const result = resolveAlignment(box(173, 0, 60, 50), [left, right], 6);
  assert.equal(result.dx, -3);
  const snapped = resolveAlignment(box(170, 0, 60, 50), [left, right], 6);
  const gaps = snapped.gaps.filter(gap => gap.axis === 'x');
  assert.equal(gaps.length, 2);
  assert.deepEqual(gaps.map(gap => gap.end - gap.start), [70, 70]);
});

test('continues the spacing of an existing pair', () => {
  const a = box(0, 0, 100, 50), b = box(140, 0, 100, 50); // gap 40
  const result = resolveAlignment(box(283, 0, 100, 50), [a, b], 6);
  assert.equal(result.dx, -3); // b.maxX(240) + 40 = 280
  const gaps = describeGuides(box(280, 0, 100, 50), [a, b], 0.5).gaps.filter(gap => gap.axis === 'x');
  assert.deepEqual(gaps.map(gap => [gap.start, gap.end]), [[100, 140], [240, 280]]);
});

test('boxes outside the row are not treated as spacing neighbors', () => {
  const result = describeGuides(box(170, 500, 60, 50), [box(0, 0, 100, 50), box(300, 0, 100, 50)], 0.5);
  assert.equal(result.gaps.length, 0);
});

test('helpers: union, nearest candidates, and the store only notifies on change', () => {
  assert.deepEqual(unionBoxes([box(0, 0, 10, 10), null, box(20, 5, 10, 10)]), { minX: 0, minY: 0, maxX: 30, maxY: 15 });
  const far = box(1000, 1000, 10, 10), near = box(20, 0, 10, 10);
  assert.deepEqual(nearestCandidates(box(0, 0, 10, 10), [far, near], 1), [near]);
  const store = createGuideStore();
  let calls = 0;
  store.subscribe(() => { calls += 1; });
  store.set({ alignments: [], gaps: [], scale: 1 });
  store.clear();
  assert.equal(calls, 0);
  store.set({ alignments: [{ axis: 'x', position: 1, start: 0, end: 1 }], gaps: [], scale: 1 });
  store.clear();
  assert.equal(calls, 2);
});
