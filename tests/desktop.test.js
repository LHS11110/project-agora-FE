import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DESKTOP_QUALITY_PRESETS,
  DESKTOP_ROLE,
  DESKTOP_SCALE_MODES,
  clampVncLevel,
  filterPeerCursors,
  formatBytesCompact,
  formatNetRate,
  getQualityPreset,
  getScaleMode,
  isDesktopObject,
  matchQualityPresetId,
  metricTone,
  newDesktopObject,
  normalizeCursorPoint,
  normalizeDesktopMode,
  normalizeDesktopSessionId,
  parseDesktopResolution,
  readDesktopPreferences,
  saveDesktopPreferences,
  validDesktopItem,
} from '../src/canvas/desktop/desktopModel.js';
import { buildCreatedObject, isBoxCreationTool } from '../src/canvas/objectCreation.js';
import { canUseGpuObject, editsOnSingleSelect, isPressable } from '../src/canvas/gpuObjects/gpuObjectStore.js';
import { exportManifest, planManifest } from '../src/canvas/asCode/manifest.js';
import {
  keysymFromKeyboardEvent,
  parseH264Frame,
} from '../src/canvas/desktop/H264Player.js';

test('desktop model defaults to private lightweight session and normalizes inputs', () => {
  const item = newDesktopObject();
  assert.equal(item.kind, 'shape');
  assert.equal(item.runtimeRole, DESKTOP_ROLE);
  assert.equal(item.desktopMode, 'private');
  assert.equal(item.desktopSession, 'main');
  assert.equal(item.desktopResolution, '1280x720');
  assert.equal(isDesktopObject(item), true);
  assert.equal(validDesktopItem(item), true);

  assert.equal(normalizeDesktopMode('shared'), 'shared');
  assert.equal(normalizeDesktopMode('invalid'), 'private');
  assert.equal(normalizeDesktopSessionId(' team room / 01 '), 'team-room-01');
  assert.equal(normalizeDesktopSessionId(''), 'main');
  assert.deepEqual(parseDesktopResolution('1920x1080'), { id: '1920x1080', label: '1920×1080', width: 1920, height: 1080 });
  assert.equal(parseDesktopResolution('unknown').id, '1280x720');
});

test('desktop canvas object creation, WebGPU eligibility, and manifest validation', () => {
  assert.equal(isBoxCreationTool('desktop'), true);

  const created = buildCreatedObject('desktop', { x: 0.5, y: 0.5 }, {
    permission: 'default',
    desktopMode: 'shared',
    desktopSession: 'review',
    desktopResolution: '1600x900',
  });
  assert.ok(created.item);
  assert.equal(created.item.runtimeRole, 'desktop');
  assert.equal(created.item.desktopMode, 'shared');
  assert.equal(created.item.desktopSession, 'review');
  assert.equal(created.item.desktopResolution, '1600x900');

  // Must stay WebGPU-eligible (0 DOM at rest) and interactive on single select / press.
  assert.equal(canUseGpuObject(created.item), true);
  assert.equal(editsOnSingleSelect(created.item), true);
  assert.equal(isPressable(created.item), true);

  // Round-trip through exportManifest -> planManifest cleanly.
  const exported = exportManifest({ desk1: created.item });
  assert.doesNotThrow(() => planManifest(exported, {}, 'default'));

  // Reject invalid desktop config or desktop fields placed on another role.
  assert.throws(() => planManifest({
    version: 1,
    items: {
      badMode: { ...exported.items.desk1, desktopMode: 'broadcast' },
    },
  }, {}, 'default'), /원격 데스크톱/);

  assert.throws(() => planManifest({
    version: 1,
    items: {
      badSession: { ...exported.items.desk1, desktopSession: '../escape' },
    },
  }, {}, 'default'), /원격 데스크톱/);

  assert.throws(() => planManifest({
    version: 1,
    items: {
      wrongRole: {
        kind: 'shape',
        shapeType: 'rectangle',
        runtimeRole: 'terminal',
        desktopMode: 'shared',
        x: 100,
        y: 100,
        width: 400,
        height: 300,
      },
    },
  }, {}, 'default'), /원격 데스크톱/);
});

test('multi-cursor coordinate normalization and self/out-of-bounds filtering', () => {
  const rect = { left: 100, top: 50, width: 1000, height: 500 };
  assert.deepEqual(normalizeCursorPoint(350, 300, rect), { x: 0.25, y: 0.5 });
  assert.equal(normalizeCursorPoint(50, 300, rect), null);
  assert.equal(normalizeCursorPoint(1200, 300, rect), null);

  const peers = filterPeerCursors([
    { id: 'self', nickname: 'Me', x: 0.2, y: 0.3 },
    { id: 'p1', nickname: 'Alice', x: 0.4, y: 0.5 },
    { id: 'p2', nickname: 'Bob', x: -1, y: -1 },
    { id: 'p3', nickname: 'Carol', x: 0.85, y: 0.92 },
    { id: 'p4', nickname: 'Out', x: 1.5, y: 0.1 },
  ], 'self');
  assert.deepEqual(peers.map(p => p.id), ['p1', 'p3']);
});

test('desktop quality presets, clamping, scale modes, and local preference persistence', () => {
  assert.equal(DESKTOP_QUALITY_PRESETS.length, 4);
  assert.equal(DESKTOP_SCALE_MODES.length, 3);
  assert.equal(clampVncLevel(-3), 0);
  assert.equal(clampVncLevel(14), 9);
  assert.equal(clampVncLevel('7.4'), 7);
  assert.equal(clampVncLevel(NaN, 5), 5);
  assert.equal(matchQualityPresetId(8, 1), 'high');
  assert.equal(matchQualityPresetId(7, 3), 'custom');
  assert.equal(getQualityPreset('lossless').qualityLevel, 9);
  assert.equal(getScaleMode('auto').resizeSession, true);

  const mem = new Map();
  const storage = {
    getItem: k => mem.get(k) ?? null,
    setItem: (k, v) => mem.set(k, String(v)),
  };
  assert.deepEqual(readDesktopPreferences(storage), {
    qualityPreset: 'balanced',
    qualityLevel: 6,
    compressionLevel: 1,
    scaleMode: 'fit',
    transport: 'auto',
    bitrateKbps: 5000,
  });
  const saved = saveDesktopPreferences({ qualityLevel: 9, compressionLevel: 0, scaleMode: 'actual' }, storage);
  assert.equal(saved.qualityPreset, 'lossless');
  assert.deepEqual(readDesktopPreferences(storage), saved);

  const custom = saveDesktopPreferences({ qualityLevel: 5, compressionLevel: 4, scaleMode: 'invalid' }, storage);
  assert.equal(custom.qualityPreset, 'custom');
  assert.equal(custom.scaleMode, 'fit');
});

test('H.264 WebCodecs frame parser and X11 keysym mapping', () => {
  const payload = new Uint8Array([0, 0, 0, 1, 0x65, 0x88, 0x84]);
  const buf = new ArrayBuffer(13 + payload.length);
  const view = new DataView(buf);
  view.setUint8(0, 1); // keyframe
  view.setUint32(1, 1280, false);
  view.setUint32(5, 720, false);
  view.setUint32(9, 12345, false);
  new Uint8Array(buf, 13).set(payload);

  const parsed = parseH264Frame(buf);
  assert.ok(parsed);
  assert.equal(parsed.isKeyframe, true);
  assert.equal(parsed.width, 1280);
  assert.equal(parsed.height, 720);
  assert.equal(parsed.timestampMs, 12345);
  assert.deepEqual(Array.from(parsed.data), Array.from(payload));
  assert.equal(parseH264Frame(new ArrayBuffer(8)), null);

  assert.equal(keysymFromKeyboardEvent({ key: 'a' }), 0x61);
  assert.equal(keysymFromKeyboardEvent({ key: 'Enter' }), 0xff0d);
  assert.equal(keysymFromKeyboardEvent({ key: 'ArrowUp' }), 0xff52);
  assert.equal(keysymFromKeyboardEvent({ key: '한' }), 0x01000000 | '한'.codePointAt(0));
  assert.equal(keysymFromKeyboardEvent({ key: 'Unidentified' }), 0);
});

test('desktop telemetry formatting and threshold tone helpers', () => {
  assert.equal(formatBytesCompact(512), '512B');
  assert.equal(formatBytesCompact(2048), '2K');
  assert.equal(formatBytesCompact(5 * 1024 ** 2), '5M');
  assert.equal(formatBytesCompact(2.5 * 1024 ** 3), '2.5G');
  assert.equal(formatNetRate(0), '0B/s');
  assert.equal(formatNetRate(15360), '15KB/s');
  assert.equal(formatNetRate(2.25 * 1024 ** 2), '2.3MB/s');
  assert.equal(metricTone(20), 'ok');
  assert.equal(metricTone(70), 'warn');
  assert.equal(metricTone(91), 'hot');
});
