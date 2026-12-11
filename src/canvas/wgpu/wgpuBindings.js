import initWasm, { WgpuCanvasRenderer } from './pkg/agora_wgpu_renderer.js';
import { hasHardwareWebGPU } from './webgpuSupport.js';
import wasmUrl from './pkg/agora_wgpu_renderer_bg.wasm?url';

let wasmReadyPromise = null;

export function ensureWgpuWasm() {
  if (!wasmReadyPromise) {
    wasmReadyPromise = initWasm({ module_or_path: wasmUrl }).catch(err => {
      wasmReadyPromise = null;
      throw err;
    });
  }
  return wasmReadyPromise;
}

export async function createDirectWgpuRenderer(canvas, width, height, preferWebgl = false) {
  const [webgpu] = await Promise.all([preferWebgl ? false : hasHardwareWebGPU(), ensureWgpuWasm()]);
  return WgpuCanvasRenderer.create(canvas, Math.max(1, Math.round(width)), Math.max(1, Math.round(height)), !webgpu);
}
