import assert from 'node:assert/strict';
import test from 'node:test';
import { connectorDraft } from '../src/canvas/connectors/connectorDraft.js';

const world = { width: 1600, height: 1000 };
const style = { visualStyle: 'handdrawn', color: '#123456', strokeWidth: 3, headSize: 20, startHead: 'circle', endHead: 'triangle' };
const card = (x, shapeType = 'rectangle') => ({ kind: 'shape', shapeType, x, y: .1, width: .1, height: .1 });

test('a connector is drafted in the chosen style', () => {
  assert.deepEqual(connectorDraft('a', 'b', { a: card(.1), b: card(.5) }, world, style),
    { kind: 'connector', bend: 0, from: 'a', to: 'b', ...style });
});

test('a logic wire starts and ends at ports and has no heads', () => {
  const draft = connectorDraft('a', 'b', { a: card(.1, 'logic-and'), b: card(.5, 'logic-or') }, world, style);
  assert.ok(draft.fromPort && draft.toPort);
  assert.equal(draft.startHead, 'none');
  assert.equal(draft.endHead, 'none');
});
