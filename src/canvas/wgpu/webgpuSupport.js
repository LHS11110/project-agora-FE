/** Whether WebGPU can drive this canvas on real hardware. A canvas accepts one
 * context type for life, so this is settled before wgpu touches the surface:
 * failing over to WebGL after a WebGPU attempt would find the canvas in use. */
export async function hasHardwareWebGPU(gpu = globalThis.navigator?.gpu) {
  try {
    const adapter = await gpu?.requestAdapter({ powerPreference: 'high-performance' })
      || await gpu?.requestAdapter();
    if (!adapter) return false;
    const info = adapter.info || (typeof adapter.requestAdapterInfo === 'function' ? await adapter.requestAdapterInfo() : null) || {};
    if (info.isFallbackAdapter ?? adapter.isFallbackAdapter) return false;
    return !/swiftshader|llvmpipe|softpipe|software/i.test(`${info.architecture || ''} ${info.device || ''} ${info.description || ''}`);
  } catch { return false; }
}
