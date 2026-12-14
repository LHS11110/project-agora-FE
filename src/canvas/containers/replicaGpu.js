// One WebGPU draw per state change. Twelve hexagonal slots show aggregate
// readiness; Kubernetes does not guarantee stable pod identities during rollout.
const shader = `
@group(0) @binding(0) var<uniform> counts: vec4f;
@vertex fn vertex(@builtin(vertex_index) n: u32) -> @builtin(position) vec4f {
  let positions = array(vec2f(-1,-1),vec2f(3,-1),vec2f(-1,3));
  return vec4f(positions[n],0,1);
}
@fragment fn fragment(@builtin(position) pixel: vec4f) -> @location(0) vec4f {
  let uv = pixel.xy / vec2f(1152,192);
  let slot = floor(uv.x * 12.);
  let p = vec2f(fract(uv.x * 12.) - .5, (uv.y - .5) * 2.);
  let q = abs(p);
  let d = max(q.x, dot(q,vec2f(.5,.8660254)));
  let allocated = slot < counts.x;
  let ready = slot < counts.y;
  let pending = select(vec3f(1.,.72,.28),vec3f(1.,.4,.46),counts.w > 0.);
  let tint = select(select(vec3f(.24,.33,.44),pending,allocated),vec3f(.24,.88,.73),ready);
  var color = mix(vec3f(.048,.084,.15),vec3f(.088,.15,.24),uv.y);
  let grid = length(fract(pixel.xy/24.)-.5);
  color += .055*(1.-smoothstep(.02,.07,grid));
  if (q.y < .009 && uv.x>.04 && uv.x<.96) { color = tint*.45; }
  color = mix(color, tint, 1.-smoothstep(.342,.36,d));
  color = mix(color, vec3f(.07,.12,.19)+.12*tint,1.-smoothstep(.312,.325,d));
  if (allocated || ready) {
    let face = select(select(.66,.88,p.x>0.),1.,p.y < -q.x*.57735);
    color = mix(color,tint*face,1.-smoothstep(.166,.18,d));
  }
  if (slot < counts.z && abs(p.y-.61)<.019 && q.x<.12) { color=vec3f(.46,.68,1.); }
  return vec4f(color,1.);
}`;

export async function replicaRenderer(canvas, onLost, offscreen = false) {
  const adapter = await navigator.gpu?.requestAdapter();
  if (!adapter) throw Error('WebGPU');
  const device = await adapter.requestDevice();
  let disposed = false;

  try {
    // Headless / software adapters can render textures even without swap-chain support.
    // Both paths render the exact same WGSL pipeline. No CPU drawing is involved.
    const copy = offscreen || adapter.info?.isFallbackAdapter === true;
    const context = canvas.getContext(copy ? 'bitmaprenderer' : 'webgpu');
    if (!context) throw Error('Canvas context unavailable');
    const format = copy ? 'rgba8unorm' : navigator.gpu.getPreferredCanvasFormat();
    const module = device.createShaderModule({ code: shader });
    const pipeline = await device.createRenderPipelineAsync({
      layout: 'auto', vertex: { module, entryPoint: 'vertex' },
      fragment: { module, entryPoint: 'fragment', targets: [{ format }] },
    });
    const buffer = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    const bind = device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer } }] });
    const { width, height } = canvas;
    const size = [width, height];
    const texture = copy ? device.createTexture({ size, format,
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC }) : null;
    if (!copy) context.configure({ device, format });
    let frame = 0;
    function displayed(ready) {
      canvas.dataset.renderer = 'webgpu';
      canvas.dataset.readyReplicas = String(ready);
    }
    async function present(readback, serial, ready) {
      try {
        await readback.mapAsync(GPUMapMode.READ);
        if (disposed || serial !== frame) return;
        const pixels = new Uint8ClampedArray(readback.getMappedRange().slice(0));
        const bitmap = await createImageBitmap(new ImageData(pixels, width, height));
        if (disposed || serial !== frame) bitmap.close();
        else {
          context.transferFromImageBitmap(bitmap);
          displayed(ready);
        }
      } catch (error) {
        if (!disposed) onLost(error);
      } finally { readback.destroy(); }
    }
    device.lost.then(info => { if (!disposed) onLost(info); });
    return {
      draw({ desired = 0, ready = 0, updated = 0, phase } = {}) {
        device.queue.writeBuffer(buffer, 0, new Float32Array([desired, ready, updated, phase === 'failed' ? 1 : 0]));
        const encoder = device.createCommandEncoder();
        const pass = encoder.beginRenderPass({ colorAttachments: [{
          view: (texture ?? context.getCurrentTexture()).createView(), loadOp: 'clear', storeOp: 'store', clearValue: [0,0,0,1],
        }] });
        pass.setPipeline(pipeline);
        pass.setBindGroup(0, bind);
        pass.draw(3);
        pass.end();
        const readback = copy ? device.createBuffer({ size: width * height * 4,
          usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ }) : null;
        if (copy) encoder.copyTextureToBuffer({ texture }, { buffer: readback, bytesPerRow: width * 4 }, size);
        device.queue.submit([encoder.finish()]);
        if (copy) void present(readback, ++frame, ready);
        else displayed(ready);
      },
      dispose() { disposed = true; texture?.destroy(); buffer.destroy(); device.destroy(); },
    };
  } catch (error) { disposed = true; device.destroy(); throw error; }
}
