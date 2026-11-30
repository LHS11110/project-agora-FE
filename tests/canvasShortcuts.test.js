import test from 'node:test';
import assert from 'node:assert/strict';
import { RECENT_LIMIT, clearRecent, forgetCanvas, parseShortcuts, recordVisit, shortcutsKey, toggleFavorite } from '../src/state/canvasShortcuts.js';

const empty = { favorites: [], recent: [] };

test('favorites toggle by canvas id and newest favorites come first', () => {
  let state = toggleFavorite(empty, 3);
  state = toggleFavorite(state, '7');
  assert.deepEqual(state.favorites, ['7', '3']);
  assert.deepEqual(toggleFavorite(state, 7).favorites, ['3']);
});

test('visits move the canvas to the front, dedupe, and keep a bounded history', () => {
  let state = empty;
  for (let id = 1; id <= RECENT_LIMIT + 3; id += 1) state = recordVisit(state, id, id * 1000);
  state = recordVisit(state, 5, 999999);
  assert.equal(state.recent.length, RECENT_LIMIT);
  assert.deepEqual(state.recent[0], { id: '5', at: 999999 });
  assert.equal(state.recent.filter(entry => entry.id === '5').length, 1);
  assert.deepEqual(clearRecent(state).recent, []);
});

test('forgetting a deleted canvas removes it from favorites and history', () => {
  const state = recordVisit(toggleFavorite(empty, 4), 4, 1);
  assert.deepEqual(forgetCanvas(state, '4'), empty);
});

test('stored values are sanitized and corrupt storage falls back to empty', () => {
  assert.deepEqual(parseShortcuts('not json'), empty);
  assert.deepEqual(parseShortcuts('null'), empty);
  const parsed = parseShortcuts(JSON.stringify({ favorites: [1, '1', '', 2], recent: [{ id: 1, at: 1 }, { id: 2, at: 5 }, { id: 1, at: 9 }, { id: 3 }, null] }));
  assert.deepEqual(parsed.favorites, ['1', '2']);
  assert.deepEqual(parsed.recent, [{ id: '1', at: 9 }, { id: '2', at: 5 }]);
  assert.notEqual(shortcutsKey(1), shortcutsKey(2));
});
