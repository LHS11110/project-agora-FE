import test from 'node:test';
import assert from 'node:assert/strict';
import {
  WORKSPACE_SERVICES,
  normalizeService,
  serviceFromLocation,
  serviceUrl,
} from '../src/canvas/services/workspaceServices.js';
import { buildCreatedObject, isBoxCreationTool } from '../src/canvas/objectCreation.js';
import { canUseGpuObject, isPressable } from '../src/canvas/gpuObjects/gpuObjectStore.js';
import { planManifest } from '../src/canvas/asCode/manifest.js';
import { isIdeObject } from '../src/canvas/ide/ideModel.js';

test('workspace service routing resolves all five services and keeps canvas as default', () => {
  assert.deepEqual(
    WORKSPACE_SERVICES.map(s => s.id),
    ['canvas', 'channels', 'projects', 'ide', 'desktop'],
  );

  assert.equal(normalizeService('channels'), 'channels');
  assert.equal(normalizeService('projects'), 'projects');
  assert.equal(normalizeService('ide'), 'ide');
  assert.equal(normalizeService('desktop'), 'desktop');
  assert.equal(normalizeService('unknown'), 'canvas');

  assert.equal(serviceFromLocation('/canvases/42'), 'canvas');
  assert.equal(serviceFromLocation('/canvases/42/channels'), 'channels');
  assert.equal(serviceFromLocation('/canvases/42/projects'), 'projects');
  assert.equal(serviceFromLocation('/canvases/42/ide'), 'ide');
  assert.equal(serviceFromLocation('/canvases/42/desktop'), 'desktop');
  assert.equal(serviceFromLocation('/canvases/42/invalid'), 'canvas');
  assert.equal(serviceFromLocation('/canvases/42', '?view=ide'), 'ide');
  assert.equal(serviceFromLocation('/canvases/42', '?view=desktop'), 'desktop');

  assert.equal(serviceUrl(42, 'canvas'), '/canvases/42');
  assert.equal(serviceUrl(42, 'channels'), '/canvases/42/channels');
  assert.equal(serviceUrl(42, 'projects'), '/canvases/42/projects');
  assert.equal(serviceUrl(42, 'ide'), '/canvases/42/ide');
  assert.equal(serviceUrl(42, 'desktop'), '/canvases/42/desktop');
});

test('Canvas IDE object creation, WebGPU eligibility, and manifest validation', () => {
  assert.equal(isBoxCreationTool('ide'), true);

  const created = buildCreatedObject('ide', { x: 0.5, y: 0.5 }, {
    permission: 'default',
    ideRootPath: '/src',
    ideOpenPath: '/src/app.py',
  });
  assert.ok(created.item);
  assert.equal(isIdeObject(created.item), true);
  assert.equal(created.item.kind, 'shape');
  assert.equal(created.item.runtimeRole, 'ide');
  assert.equal(created.item.ideRootPath, '/src');
  assert.equal(created.item.ideOpenPath, '/src/app.py');
  assert.deepEqual(created.item.ideOpenTabs, ['/src/app.py']);

  // Must be eligible for WebGPU GPU-object rendering & hover press wake-up.
  assert.equal(canUseGpuObject(created.item), true);
  assert.equal(isPressable(created.item), true);

  // Manifest validator accepts valid IDE items and rejects path traversal or wrong role.
  assert.doesNotThrow(() => planManifest(JSON.stringify({
    version: 1,
    items: {
      ide1: {
        ...created.item,
        x: 0.1,
        y: 0.1,
        width: 0.56,
        height: 0.42,
      },
    },
  }), {}, 'default'));

  assert.throws(() => planManifest(JSON.stringify({
    version: 1,
    items: {
      ideBadPath: {
        ...created.item,
        ideRootPath: '/../../etc',
      },
    },
  }), {}, 'default'), /ideRootPath/);

  assert.throws(() => planManifest(JSON.stringify({
    version: 1,
    items: {
      wrongRole: {
        kind: 'shape',
        shapeType: 'rectangle',
        runtimeRole: 'terminal',
        ideRootPath: '/',
        x: 0.1,
        y: 0.1,
        width: 0.4,
        height: 0.3,
      },
    },
  }), {}, 'default'), /IDE/);
});
