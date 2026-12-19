import test from 'node:test';
import assert from 'node:assert/strict';
import { AUTH_REFRESH_FIRST_MS, AUTH_REFRESH_LEAD_MS, AUTH_REFRESH_RETRY_MS, createSocketAuthRefresh } from '../src/canvas/socketAuthRefresh.js';

function harness({ fetchToken = async () => 'fresh', current = true } = {}) {
  const timers = new Map();
  let nextId = 1;
  const sent = [];
  const state = { current };
  const refresh = createSocketAuthRefresh({
    fetchToken,
    sendAll: message => sent.push(message),
    isCurrent: () => state.current,
    setTimer: (fn, ms) => { const id = nextId++; timers.set(id, { fn, ms }); return id; },
    clearTimer: id => timers.delete(id),
  });
  const pending = () => [...timers.values()].map(timer => timer.ms);
  const fire = async () => {
    const [[id, timer]] = timers;
    timers.delete(id);
    await timer.fn();
  };
  return { refresh, sent, state, pending, fire };
}

test('renews before the five-minute broker cap and reschedules from the reply', async () => {
  const h = harness();
  h.refresh.start();
  assert.deepEqual(h.pending(), [AUTH_REFRESH_FIRST_MS]);
  await h.fire();
  assert.deepEqual(h.sent, [{ type: 'auth_refresh', token: 'fresh' }]);
  assert.deepEqual(h.pending(), []);
  assert.equal(h.refresh.handle({ type: 'auth_refreshed', expires_in_ms: 300000 }), true);
  assert.deepEqual(h.pending(), [300000 - AUTH_REFRESH_LEAD_MS]);
});

test('a second reply replaces the pending renewal instead of stacking timers', () => {
  const h = harness();
  h.refresh.handle({ type: 'auth_refreshed', expires_in_ms: 300000 });
  h.refresh.handle({ type: 'auth_refreshed', expires_in_ms: 300000 });
  assert.equal(h.pending().length, 1);
});

test('rejection and missing tokens fall back to the broker expiry reconnect', async () => {
  const h = harness({ fetchToken: async () => null });
  h.refresh.start();
  await h.fire();
  assert.deepEqual(h.sent, []);
  assert.deepEqual(h.pending(), []);
  assert.equal(h.refresh.handle({ type: 'auth_refresh_rejected' }), true);
  assert.deepEqual(h.pending(), []);
  assert.equal(h.refresh.handle({ type: 'canvas_watermark' }), false);
});

test('a failed token request retries shortly while the socket is still current', async () => {
  const h = harness({ fetchToken: async () => { throw new Error('offline'); } });
  h.refresh.start();
  await h.fire();
  assert.deepEqual(h.pending(), [AUTH_REFRESH_RETRY_MS]);
  h.state.current = false;
  await h.fire();
  assert.deepEqual(h.pending(), []);
});

test('a replaced or stopped socket never sends a refresh', async () => {
  let resolve;
  const h = harness({ fetchToken: () => new Promise(done => { resolve = done; }) });
  h.refresh.start();
  const running = h.fire();
  h.refresh.stop();
  resolve('late');
  await running;
  assert.deepEqual(h.sent, []);
  h.refresh.handle({ type: 'auth_refreshed', expires_in_ms: 300000 });
  assert.deepEqual(h.pending(), []);
});

test('longer tokens are renewed further ahead because hidden tabs run timers late', () => {
  const h = harness();
  h.refresh.handle({ type: 'auth_refreshed', expires_in_ms: 3600000 });
  assert.deepEqual(h.pending(), [3600000 - 300000]);
});
