import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DESKTOP_ROLE,
  filterPeerCursors,
  isDesktopObject,
  newDesktopObject,
  normalizeCursorPoint,
  normalizeDesktopMode,
  normalizeDesktopSessionId,
  parseDesktopResolution,
  validDesktopItem,
} from '../src/canvas/desktop/desktopModel.js';
import { buildCreatedObject, isBoxCreationTool } from '../src/canvas/objectCreation.js';
import { canUseGpuObject, editsOnSingleSelect, isPressable } from '../src/canvas/gpuObjects/gpuObjectStore.js';
import { exportManifest, planManifest } from '../src/canvas/asCode/manifest.js';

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
