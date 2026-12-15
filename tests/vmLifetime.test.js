import test from 'node:test';
import assert from 'node:assert/strict';
import { fromLocalInput, lifetimeMode, localInput, runtimeSettingsApi, untilAfter } from '../src/canvas/runtime/runtimeSettings.js';
import { formatMinutes, lifetimeText } from '../src/canvas/diagnostics/vmMetrics.js';

const idle = { mode: 'idle', idleMinutes: 30, until: null, keepContainers: true };

test('only a lifetime until a time carries one', () => {
  const now = Date.UTC(2026, 11, 15, 3, 0);
  const until = lifetimeMode(idle, 'until', now);
  assert.equal(until.until, now + 3 * 3600000);
  assert.equal(lifetimeMode(until, 'until', now).until, until.until, 'a time still ahead is kept');
  assert.equal(lifetimeMode(until, 'always', now).until, null);
  assert.equal(lifetimeMode({ ...until, until: now - 1 }, 'until', now).until, now + 3 * 3600000);
});

test('the time goes through a local input unchanged to the minute', () => {
  const at = untilAfter(1);
  assert.equal(fromLocalInput(localInput(at)), at);
  assert.equal(fromLocalInput(''), null);
});

test('the lifetime is sent with the settings revision', async () => {
  const sent = [];
  await runtimeSettingsApi({ request: async body => { sent.push(body); } }).lifetime(idle, 4);
  assert.deepEqual(sent, [{ action: 'lifetime_set', lifetime: idle, revision: 4 }]);
});

test('the monitor says when the VM stops and what keeps it', () => {
  assert.equal(formatMinutes(1500), '1일 1시간');
  assert.equal(formatMinutes(0), '0분');
  assert.equal(lifetimeText(null), null);
  assert.equal(lifetimeText({ remainingSeconds: 5 }), null, 'a host from before this setting');
  assert.match(lifetimeText({ policy: idle, remainingSeconds: 1790, containers: 0 }), /30분/);
  assert.match(lifetimeText({ policy: idle, remainingSeconds: 1790, containers: 2, ideOpen: true }), /컨테이너 2개 · 열린 IDE/);
  assert.match(lifetimeText({ policy: { ...idle, mode: 'always' }, remainingSeconds: null }), /계속/);
});
