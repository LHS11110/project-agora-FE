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
import { canUseGpuObject, createGpuObjectStore, editsOnSingleSelect, showsConnectedImages } from '../src/canvas/gpuObjects/gpuObjectStore.js';
import { ENTRY_EXACT_MAX_MS, entryReady, handoverWaitingIds } from '../src/canvas/gpuObjects/entryCapture.js';
import { pickWarmBatch } from '../src/canvas/gpuObjects/useWarmCapture.js';
import SceneViewModel from '../src/canvas/SceneViewModel.js';
import fs from 'node:fs';
import { itemSnapshot } from '../src/canvas/itemSnapshots.js';
import { htmlPreviewDocument } from '../src/canvas/content/htmlPreviewDocument.js';
import { notebookHtml } from '../src/canvas/notebook/notebookData.js';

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

  // Stale unselected paas-app stays 0-DOM and recaptures seamlessly offscreen
  store.set('p', { item: paas, snapshot: snap, offscreen: true });
  assert.deepEqual(handoverWaitingIds(entries, { store, previous: new Set() }), []);
  store.invalidate('p');
  assert.deepEqual(handoverWaitingIds(entries, { store, previous: new Set() }), []);
  store.clear();
});

test('exact GPU-only mode never emits simplified previews and captures plain text, code, and logic-lab from DOM', async () => {
  const plainText = { kind: 'text', renderMode: 'plain', text: '정확한 텍스트', x: .1, y: .1, width: .2, height: .08 };
  const mdText = { kind: 'text', renderMode: 'markdown', text: '# 제목\n**굵게**', x: .35, y: .1, width: .2, height: .1 };
  const code = { kind: 'code', language: 'python', code: 'print("hello")', x: .1, y: .25, width: .25, height: .15 };
  const html = { kind: 'code', language: 'html', code: '<div>hi</div><script>1</script>', x: .4, y: .25, width: .2, height: .12 };
  const note = { kind: 'note', text: '메모', x: .1, y: .45, width: .18, height: .16 };
  const logicLab = { kind: 'shape', shapeType: 'rectangle', runtimeRole: 'logic-lab', x: .35, y: .45, width: .24, height: .2 };
  const cad = { kind: 'shape', shapeType: 'rectangle', runtimeRole: 'cad-3d', x: .62, y: .45, width: .24, height: .2 };
  const table = { kind: 'table', columns: ['A'], rows: [['1']], x: .62, y: .1, width: .2, height: .16 };
  const rect = { kind: 'shape', shapeType: 'rectangle', fill: '#336699', x: .62, y: .3, width: .1, height: .1 };
  const image = { kind: 'image', src: 'https://example.com/a.png', x: .8, y: .1, width: .12, height: .12 };

  // Plain text, code (non-HTML), note, table, logic-lab, cad-3d are all exact GPU-captured objects
  for (const item of [plainText, mdText, code, note, logicLab, cad, table]) {
    assert.equal(canUseGpuObject(item), true, JSON.stringify(item));
  }
  assert.equal(canUseGpuObject(html), false, 'live HTML iframe stays DOM');
  assert.equal(canUseGpuObject({ ...html, code: '<div>hi</div>' }), true, 'a page that only shows something is captured');
  assert.equal(canUseGpuObject(rect), false, 'plain vector shape draws natively');
  assert.equal(canUseGpuObject(image), false, 'raster image draws natively');

  // Disconnecting a previously failed uncaptured HTML object must clear store.failed and notify subscribers.
  {
    const failedStore = createGpuObjectStore();
    let notified = 0;
    const stop = failedStore.subscribe(() => { notified++; });
    failedStore.markFailed('h1', html);
    assert.equal(failedStore.failed.has('h1'), true);
    failedStore.invalidate('h1');
    await Promise.resolve();
    assert.equal(failedStore.failed.has('h1'), false);
    assert.ok(notified >= 1);
    stop();
  }

  // Strict single-object edit policy: non-direct-edit objects stay WebGPU on single click
  for (const item of [plainText, mdText, code, note, rect, image, { ...html, code: '<div>hi</div>' }, { kind: 'math', text: 'x^2' }, { kind: 'chart' }, { kind: 'user-group' }, { kind: 'frame' }, { kind: 'link', mediaType: 'link' }]) {
    assert.equal(editsOnSingleSelect(item), false, `single-select should stay WebGPU: ${JSON.stringify(item)}`);
  }
  for (const item of [table, cad, logicLab, { kind: 'shape', runtimeRole: 'graph' }, { kind: 'shape', runtimeRole: 'paas-app' }, { kind: 'question' }, { kind: 'value' }, { kind: 'project' }, { kind: 'pdf' }]) {
    assert.equal(editsOnSingleSelect(item), true, `direct editor opens on single-select: ${JSON.stringify(item)}`);
  }

  // Exact SceneViewModel: NEVER renders loadingProxy, overviewProxy, or approximate text/code previews
  const store = createGpuObjectStore();
  store.keepStale = true;
  const scene = new SceneViewModel();
  const world = { width: 1600, height: 1000 };
  const items = itemSnapshot({ plain: plainText, md: mdText, code, note, rect, image });
  const entries = Object.entries(items).map(([id, item]) => ({
    id, item, bounds: { minX: item.x, minY: item.y, maxX: item.x + item.width, maxY: item.y + item.height },
  }));
  const none = new Set();
  const exactOnly = { paint: none, handover: none, exact: true };

  // Before captures arrive (at normal scale AND extreme zoom-out where overviewProxy would normally trigger)
  for (const scale of [1, 0.02]) {
    const layer = scene.update(entries, items, world, scale, none, none, 0, null, 'high', store, exactOnly).depthLayers[0];
    assert.equal(layer.domObjects.length, 0, `0 DOM at scale ${scale}`);
    assert.equal(layer.vectors.plain, undefined, 'no approximate drawPlainText');
    assert.equal(layer.vectors.md, undefined, 'no loadingProxy/overviewProxy for markdown');
    assert.equal(layer.vectors.code, undefined, 'no approximate drawCodePreview');
    assert.equal(layer.vectors.note, undefined, 'no loadingProxy/overviewProxy for note');
    assert.equal(layer.vectors.rect, rect, 'native vector shape still renders immediately');
    assert.equal(layer.vectors.image.__imagePreview, image.src, 'native raster image still renders immediately');
  }

  // Once 1:1 DOM snapshots arrive, all capturable items render via exact __snapshot even when zoomed out
  const snap = { image: {}, top: 0, width: 320, height: 120, pad: 16, rotation: 0, bytes: 10 };
  for (const [id, item] of [['plain', plainText], ['md', mdText], ['code', code], ['note', note]]) {
    store.set(id, { item, html: '', snapshot: snap, offscreen: true });
  }
  const capturedLayer = scene.update(entries, items, world, 0.02, none, none, 0, null, 'high', store, exactOnly).depthLayers[0];
  assert.equal(capturedLayer.domObjects.length, 0);
  for (const id of ['plain', 'md', 'code', 'note']) {
    assert.ok(capturedLayer.vectors[id]?.__snapshot, `${id} renders from exact 1:1 snapshot`);
    assert.equal(capturedLayer.vectors[id]?.__overviewKind, undefined, `${id} never downgrades to overview card`);
  }

  // Exact entry wait holds overlay until in-view captures finish (up to ENTRY_EXACT_MAX_MS)
  assert.equal(entryReady({ editable: true, gpuOnly: true, progress: { total: 3, done: 1 }, restored: true, waitedMs: 100, exact: true }), false);
  assert.equal(entryReady({ editable: true, gpuOnly: true, progress: { total: 3, done: 3 }, restored: true, waitedMs: 100, exact: true }), true);
  assert.equal(entryReady({ editable: true, gpuOnly: true, progress: { total: 3, done: 1 }, restored: true, waitedMs: ENTRY_EXACT_MAX_MS, exact: true }), true);

  // Warm batch prioritizes in-view objects ahead of offscreen ones even if farther from center
  const batch = pickWarmBatch(
    {
      offscreenNear: { kind: 'note', x: .51, y: .5, width: .1, height: .1 },
      inViewEdge: { kind: 'note', x: .9, y: .9, width: .1, height: .1 },
    },
    { isCaptured: () => false, isSkipped: () => false, inScene: () => false, center: { x: .5, y: .5 }, priorityIds: new Set(['inViewEdge']) },
  );
  assert.deepEqual(batch, ['inViewEdge', 'offscreenNear']);
  store.clear();
});

test('canvas objects and sandboxed HTML/notebook previews hide native OS scrollbars and browser chrome', () => {
  const vectorCss = fs.readFileSync(new URL('../src/components/vector-layer.css', import.meta.url), 'utf8');
  assert.match(vectorCss, /\.canvas-stage \.canvas-object,\s*\.canvas-stage \.canvas-object \*\{[^}]*scrollbar-width:none!important/);
  assert.match(vectorCss, /::-webkit-scrollbar[^}]*display:none!important/);
  assert.match(vectorCss, /\.canvas-stage \.canvas-object textarea\{resize:none!important\}/);
  assert.match(vectorCss, /\.canvas-stage \.canvas-object \.monaco-editor \.scrollbar/);
  assert.match(htmlPreviewDocument('<p>hi</p>'), /scrollbar-width:none/);
  assert.match(htmlPreviewDocument('<p>hi</p>'), /::-webkit-scrollbar\{display:none/);
  assert.match(notebookHtml('<p>hi</p>'), /scrollbar-width:none/);
  assert.match(notebookHtml('<p>hi</p>'), /::-webkit-scrollbar\{display:none/);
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
