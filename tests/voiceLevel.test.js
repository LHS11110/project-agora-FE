import test from 'node:test';
import assert from 'node:assert/strict';
import {
  VOICE_HOLD_FLOOR,
  VOICE_HOLD_MS,
  VOICE_NOISE_FLOOR,
  acquireVoiceAnalyser,
  computeRms,
  releaseVoiceAnalyser,
  rmsToVoiceLevel,
  stepVoiceLevel,
} from '../src/canvas/voice/voiceLevel.js';

test('computeRms handles silence, signal amplitude, and empty input', () => {
  assert.equal(computeRms(null), 0);
  assert.equal(computeRms(new Uint8Array(0)), 0);
  assert.equal(computeRms(new Uint8Array(256).fill(128)), 0);

  const quiet = new Uint8Array(256).map((_, i) => (i % 2 === 0 ? 132 : 124));
  const loud = new Uint8Array(256).map((_, i) => (i % 2 === 0 ? 192 : 64));
  assert.ok(Math.abs(computeRms(quiet) - 4 / 128) < 1e-6);
  assert.ok(Math.abs(computeRms(loud) - 64 / 128) < 1e-6);
  assert.ok(computeRms(loud) > computeRms(quiet));
});

test('rmsToVoiceLevel gates noise floor, scales monotonically, and clamps to 1', () => {
  assert.equal(rmsToVoiceLevel(0), 0);
  assert.equal(rmsToVoiceLevel(VOICE_NOISE_FLOOR), 0);
  assert.equal(rmsToVoiceLevel(NaN), 0);

  const whisper = rmsToVoiceLevel(0.03);
  const normal = rmsToVoiceLevel(0.12);
  const loud = rmsToVoiceLevel(0.28);
  assert.ok(whisper > 0 && whisper < normal);
  assert.ok(normal < loud && loud < 1);
  assert.equal(rmsToVoiceLevel(0.9), 1);
});

test('stepVoiceLevel applies fast attack, 300ms hold tail, smooth release, and mute reset', () => {
  let state = stepVoiceLevel({}, { rms: 0.2, muted: false, now: 100 });
  assert.equal(state.speaking, true);
  assert.ok(state.level > 0.25);

  const peaked = stepVoiceLevel(state, { rms: 0.25, muted: false, now: 133 });
  assert.ok(peaked.level > state.level);

  // Brief pause within 300ms stays speaking around the hold floor.
  let held = peaked;
  for (let t = 166; t <= 350; t += 33) {
    held = stepVoiceLevel(held, { rms: 0, muted: false, now: t });
  }
  assert.equal(held.speaking, true);
  assert.ok(held.level < peaked.level && held.level >= VOICE_HOLD_FLOOR - 0.02);

  // After hold window expires, speaking turns off and decays cleanly toward 0.
  let decayed = held;
  for (let t = 450; t <= 1600; t += 50) {
    decayed = stepVoiceLevel(decayed, { rms: 0, muted: false, now: t });
  }
  assert.equal(decayed.speaking, false);
  assert.equal(decayed.level, 0);

  // Muting clears speaking and level immediately.
  const muted = stepVoiceLevel(peaked, { rms: 0.3, muted: true, now: 170 });
  assert.equal(muted.speaking, false);
  assert.equal(muted.level, 0);
  assert.equal(muted.lastVoice, 0);
});

test('acquireVoiceAnalyser and releaseVoiceAnalyser safely share a peer source without breaking gain graphs', () => {
  const createdAnalysers = [];
  const createdSources = [];
  const connected = [];
  const disconnected = [];

  const sharedSource = {
    connect(target) {
      connected.push({ from: 'shared', target });
    },
    disconnect(target) {
      if (arguments.length === 0) {
        throw new Error('argumentless disconnect on shared source would break audio playout!');
      }
      disconnected.push({ from: 'shared', target });
    },
  };

  const context = {
    createAnalyser() {
      const node = {
        fftSize: 0,
        smoothingTimeConstant: 0,
        disconnect() {
          disconnected.push({ from: 'analyser', node });
        },
      };
      createdAnalysers.push(node);
      return node;
    },
    createMediaStreamSource(stream) {
      const node = {
        stream,
        connect(target) {
          connected.push({ from: 'own', target });
        },
        disconnect(target) {
          disconnected.push({ from: 'own', target });
        },
      };
      createdSources.push(node);
      return node;
    },
  };

  const remoteStream = { id: 'remote-stream' };
  const e1 = acquireVoiceAnalyser(context, remoteStream, sharedSource);
  const e2 = acquireVoiceAnalyser(context, remoteStream, sharedSource);
  assert.equal(e1, e2);
  assert.equal(e1.refs, 2);
  assert.equal(createdSources.length, 0);
  assert.equal(createdAnalysers.length, 1);
  assert.equal(connected.length, 1);

  releaseVoiceAnalyser(e1);
  assert.equal(disconnected.length, 0);

  releaseVoiceAnalyser(e2);
  assert.deepEqual(disconnected, [
    { from: 'shared', target: e1.analyser },
    { from: 'analyser', node: e1.analyser },
  ]);

  // Self microphone stream uses createMediaStreamSource directly.
  const localStream = { id: 'local-stream' };
  const localEntry = acquireVoiceAnalyser(context, localStream);
  assert.equal(createdSources.length, 1);
  assert.equal(localEntry.ownSource, true);
  releaseVoiceAnalyser(localEntry);
  assert.equal(disconnected.length, 4);
  assert.ok(VOICE_HOLD_MS === 300);
});
