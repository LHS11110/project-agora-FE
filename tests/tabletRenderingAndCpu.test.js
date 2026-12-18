import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  allowDesynchronized2d,
  isAndroidPlatform,
  isConstrainedDevice,
  isTransparentBitmap,
  verifyBitmapRendererAlpha,
} from '../src/canvas/deviceProfile.js';
import WorkerGpuRenderer from '../src/canvas/wgpu/WorkerGpuRenderer.js';
import { hasHardwareWebGPU } from '../src/canvas/wgpu/webgpuSupport.js';
import { createInkStrokeRenderer } from '../src/canvas/inkStrokeRenderer.js';
import { canUseGpuObject, createGpuObjectStore, showsConnectedImages } from '../src/canvas/gpuObjects/gpuObjectStore.js';
import { handoverWaitingIds } from '../src/canvas/gpuObjects/entryCapture.js';

test('deviceProfile disables desynchronized 2D overlays on Android tablets while allowing desktop', () => {
  const galaxyTab = {
    userAgent: 'Mozilla/5.0 (Linux; Android 14; SM-X810) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  };
  const desktop = {
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36',
    deviceMemory: 16,
  };
  const coarseWin = { matchMedia: () => ({ matches: true }) };
  const fineWin = { matchMedia: () => ({ matches: false }) };

  assert.equal(isAndroidPlatform(galaxyTab), true);
  assert.equal(allowDesynchronized2d(galaxyTab), false);
  assert.equal(isConstrainedDevice(galaxyTab, fineWin), true);

  assert.equal(isAndroidPlatform({ userAgentData: { platform: 'Android' } }), true);
  assert.equal(allowDesynchronized2d({ userAgentData: { platform: 'Android' } }), false);

  assert.equal(isAndroidPlatform(desktop), false);
  assert.equal(allowDesynchronized2d(desktop), true);
  assert.equal(isConstrainedDevice(desktop, fineWin), false);
  assert.equal(isConstrainedDevice(desktop, coarseWin), true);
});

test('hasHardwareWebGPU falls back to default adapter when high-performance adapter is unavailable', async () => {
  const calls = [];
  const gpu = {
    async requestAdapter(options) {
      calls.push(options || null);
      if (options?.powerPreference === 'high-performance') return null;
      return { info: { architecture: 'adreno', isFallbackAdapter: false } };
    },
  };
  assert.equal(await hasHardwareWebGPU(gpu), true);
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[0], { powerPreference: 'high-performance' });
  assert.equal(calls[1], null);

  // Older WebGPU implementations expose requestAdapterInfo() instead of adapter.info
  const legacySoftwareGpu = {
    async requestAdapter() {
      return { async requestAdapterInfo() { return { description: 'Google SwiftShader' }; } };
    },
  };
  assert.equal(await hasHardwareWebGPU(legacySoftwareGpu), false);

  const legacyHardwareGpu = {
    async requestAdapter() {
      return { async requestAdapterInfo() { return { architecture: 'adreno-740' }; } };
    },
  };
  assert.equal(await hasHardwareWebGPU(legacyHardwareGpu), true);
});

test('isTransparentBitmap and verifyBitmapRendererAlpha reject opaque black frames and close bitmaps', () => {
  const makeProbe = rgba => () => ({
    width: 4,
    height: 4,
    getContext: () => ({
      fillStyle: '',
      fillRect() {},
      drawImage() {},
      getImageData: () => ({ data: new Uint8ClampedArray(rgba) }),
    }),
  });

  assert.equal(isTransparentBitmap({ id: 'clear' }, makeProbe([255, 255, 255, 255])), true);
  assert.equal(isTransparentBitmap({ id: 'black' }, makeProbe([0, 0, 0, 255])), false);

  let transferred = false;
  let closed = false;
  const mockDoc = rgba => ({
    createElement() {
      return {
        width: 0,
        height: 0,
        getContext(type) {
          if (type === 'bitmaprenderer') {
            return {
              transferFromImageBitmap(bm) {
                transferred = true;
                bm.close();
              },
            };
          }
          return {
            fillStyle: '',
            fillRect() {},
            drawImage() {},
            getImageData: () => ({ data: new Uint8ClampedArray(rgba) }),
          };
        },
      };
    },
  });

  const blackBitmap = { close() { closed = true; } };
  assert.equal(verifyBitmapRendererAlpha(blackBitmap, mockDoc([0, 0, 0, 255])), false);
  assert.equal(transferred, true);
  assert.equal(closed, true);

  const okBitmap = { close() {} };
  assert.equal(verifyBitmapRendererAlpha(okBitmap, mockDoc([255, 255, 255, 255])), true);
});

test('WorkerGpuRenderer tries WebGPU first, retries WebGL2 only if bitmaprenderer probe is opaque, and keeps canvas unbound on failure', async () => {
  const prevWorker = globalThis.Worker;
  const prevDocument = globalThis.document;
  WorkerGpuRenderer.resetSharedWorker();

  const initMessages = [];
  let probeForBackend = () => [255, 255, 255, 255];
  let currentProbe = [255, 255, 255, 255];
  globalThis.Worker = class {
    postMessage(msg) {
      initMessages.push(msg);
      if (msg.type === 'init') {
        const backend = msg.preferWebgl ? 'webgl' : 'webgpu';
        currentProbe = probeForBackend(backend);
        queueMicrotask(() => this.onmessage?.({
          data: {
            type: 'ready',
            backend,
            adapter: 'Test GPU',
            contextAttributes: { alpha: true },
            probeBitmap: { close() {} },
          },
        }));
      }
    }
    terminate() {}
  };
  globalThis.document = {
    createElement() {
      return {
        width: 0,
        height: 0,
        getContext(type) {
          if (type === 'bitmaprenderer') return { transferFromImageBitmap(bm) { bm.close(); } };
          return {
            fillStyle: '',
            fillRect() {},
            drawImage() {},
            getImageData: () => ({ data: new Uint8ClampedArray(currentProbe) }),
          };
        },
      };
    },
  };

  try {
    // 1. Both WebGPU and WebGL2 opaque -> rejects and leaves caller canvas unbound
    probeForBackend = () => [0, 0, 0, 255];
    let callerContextCalls = 0;
    const opaqueCanvas = {
      style: {},
      getContext() { callerContextCalls++; return {}; },
    };
    await assert.rejects(() => WorkerGpuRenderer.create(opaqueCanvas, 100, 80, false), /GPU_BITMAP_RENDERER_OPAQUE/);
    assert.equal(callerContextCalls, 0, 'caller canvas stays unbound so direct fallback can use it');
    assert.deepEqual(initMessages.map(m => m.preferWebgl), [false, true], 'tries WebGPU first, then retries WebGL2');

    // 2. WebGPU opaque, WebGL2 transparent -> falls back automatically to WebGL2 worker
    WorkerGpuRenderer.resetSharedWorker();
    initMessages.length = 0;
    probeForBackend = backend => (backend === 'webgpu' ? [0, 0, 0, 255] : [255, 255, 255, 255]);
    const fallbackCanvas = {
      style: {},
      getContext(type, opts) {
        if (type === 'bitmaprenderer') return { canvas: fallbackCanvas, opts, transferFromImageBitmap() {} };
        return null;
      },
    };
    const fallbackRenderer = await WorkerGpuRenderer.create(fallbackCanvas, 100, 80, false);
    assert.equal(fallbackRenderer.backend_kind(), 'webgl');
    assert.deepEqual(initMessages.map(m => m.preferWebgl), [false, true]);
    fallbackRenderer.destroy();

    // 3. WebGPU transparent -> uses WebGPU directly with explicit { alpha: true }
    WorkerGpuRenderer.resetSharedWorker();
    initMessages.length = 0;
    probeForBackend = () => [255, 255, 255, 255];
    let receivedOpts = null;
    const goodCanvas = {
      style: {},
      getContext(type, opts) {
        if (type === 'bitmaprenderer') {
          receivedOpts = opts;
          return { canvas: goodCanvas, transferFromImageBitmap() {} };
        }
        return null;
      },
    };
    const renderer = await WorkerGpuRenderer.create(goodCanvas, 100, 80, false);
    assert.equal(renderer.backend_kind(), 'webgpu');
    assert.deepEqual(receivedOpts, { alpha: true });
    assert.deepEqual(initMessages.map(m => m.preferWebgl), [false]);
    renderer.destroy();
  } finally {
    WorkerGpuRenderer.resetSharedWorker();
    globalThis.Worker = prevWorker;
    globalThis.document = prevDocument;
  }
});

test('GPU-only handover keeps uncaptured static objects at 0 DOM and includes paas-app in GPU roles', () => {
  const paas = { kind: 'shape', shapeType: 'rectangle', runtimeRole: 'paas-app', x: .1, y: .1, width: .2, height: .2 };
  const note = { kind: 'note', text: 'hello', x: .2, y: .2, width: .15, height: .15 };
  const table = { kind: 'table', columns: ['A'], rows: [['1']], x: .3, y: .3, width: .2, height: .2 };
  assert.equal(canUseGpuObject(paas), true, 'paas-app renders on GPU when idle');
  assert.equal(showsConnectedImages(paas), true, 'paas-app tracks connected image updates');

  const store = createGpuObjectStore();
  store.keepStale = true;
  const entries = [{ id: 'p', item: paas }, { id: 'n', item: note }, { id: 't', item: table }];

  // Uncaptured objects stay 0-DOM (WebGPU draws loadingProxy while offscreen capture runs)
  assert.deepEqual(handoverWaitingIds(entries, { store, previous: new Set() }), []);

  // Captured object returned from DOM editing/selection stays in handover until GPU confirms
  const snap = { image: {}, top: 0, width: 100, height: 100, pad: 16, rotation: 0, bytes: 10 };
  store.set('n', { item: note, snapshot: snap, offscreen: true });
  assert.deepEqual(handoverWaitingIds(entries, { store, previous: new Set() }), []);
  store.setPhase('n', 'dom');
  assert.deepEqual(handoverWaitingIds(entries, { store, previous: new Set() }), ['n']);
  store.setPhase('n', 'both');
  assert.deepEqual(handoverWaitingIds(entries, { store, previous: new Set(['n']) }), ['n']);
  store.setPhase('n', 'gpu');
  assert.deepEqual(handoverWaitingIds(entries, { store, previous: new Set(['n']) }), []);

  // Live connected-state update on paas-app triggers DOM handover until recaptured
  store.set('p', { item: paas, snapshot: snap, offscreen: true });
  assert.deepEqual(handoverWaitingIds(entries, { store, previous: new Set() }), []);
  store.invalidate('p');
  assert.deepEqual(handoverWaitingIds(entries, { store, previous: new Set() }), ['p']);
  store.clear();
});

test('createInkStrokeRenderer never enables desynchronized on saved surface or Android live surface', () => {
  const prevDocument = globalThis.document;
  const prevNavigator = globalThis.navigator;
  const calls = [];
  globalThis.document = {
    createElement() {
      const el = {
        className: '',
        width: 0,
        height: 0,
        style: {},
        getContext(type, opts) {
          calls.push({ className: el.className, type, opts });
          return { setTransform() {}, clearRect() {}, drawImage() {} };
        },
        remove() {},
      };
      return el;
    },
  };
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { userAgent: 'Mozilla/5.0 (Linux; Android 14; SM-X910) Chrome/131.0.0.0' },
  });
  const host = { appendChild() {}, insertBefore() {} };
  try {
    const ink = createInkStrokeRenderer(host, null);
    ink.destroy();
    const saved = calls.find(c => c.className === 'ink-saved-surface');
    const live = calls.find(c => c.className === 'ink-live-surface');
    assert.equal(saved.opts?.desynchronized, undefined);
    assert.equal(live.opts?.desynchronized, undefined);
    assert.equal(saved.opts?.alpha, true);
    assert.equal(live.opts?.alpha, true);
  } finally {
    globalThis.document = prevDocument;
    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: prevNavigator });
  }
});
