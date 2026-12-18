import { buildCadCamera, projectCadPoint } from './cadNavigation.js';

/**
 * Shared singleton WebGPU (WGSL) 3D Tinkercad-style CAD Renderer.
 *
 * - Acquires a single shared hardware GPUDevice across all CAD objects on the canvas.
 * - Renders 4x MSAA + depth24plus premultiplied transparent 3D frames via dedicated WGSL shaders:
 *     1. WORKPLANE_WGSL : Tinkercad sky-blue analytical anti-aliased mm grid & X/Y origin axes
 *     2. CAD_SOLID_WGSL : 3-point studio CAD lighting + ground contact AO + selection highlight
 *     3. CAD_HOLE_WGSL  : Tinkercad translucent diagonal-striped Hole shader
 *     4. CAD_LINE_WGSL  : Depth-tested anti-aliased 3D crease edges, selection boxes, rotation rings
 *     5. CAD_GIZMO_WGSL : Always-on-top Tinkercad white resize cubes & black cone lift handle
 * - GPU-blits onto target <canvas> and overlays crisp DPR dimension readouts (mm) so idle CAD
 *   objects snapshot cleanly into Canvas's unified Rust wgpu WebGPU scene with 0 DOM.
 * - Falls back to Canvas 2D software painter ONLY when the host runtime lacks navigator.gpu.
 */

// ---------- WGSL Shaders ----------

export const WORKPLANE_WGSL = /* wgsl */ `
struct CadUniforms {
  mvp: mat4x4<f32>,
  cameraPos: vec4<f32>,
  resolution: vec2<f32>,
  dpr: f32,
  workplaneZ: f32,
  gridHalfSize: f32,
  isDark: f32,
  showGrid: f32,
  _pad: f32,
};
@group(0) @binding(0) var<uniform> u: CadUniforms;

struct VertOut {
  @builtin(position) pos: vec4<f32>,
  @location(0) worldXY: vec2<f32>,
};

@vertex
fn vs_main(@location(0) pos: vec3<f32>) -> VertOut {
  var out: VertOut;
  out.pos = u.mvp * vec4<f32>(pos, 1.0);
  out.worldXY = pos.xy;
  return out;
}

@fragment
fn fs_main(in: VertOut) -> @location(0) vec4<f32> {
  let halfSize = max(10.0, u.gridHalfSize);
  let coord = in.worldXY;
  let fw = max(fwidth(coord), vec2<f32>(0.001));

  // Classic Tinkercad sky-blue Workplane surface
  let baseLight = vec3<f32>(0.82, 0.91, 0.99);
  let baseDark  = vec3<f32>(0.13, 0.21, 0.31);
  let baseCol = mix(baseLight, baseDark, u.isDark);

  var col = baseCol;
  var alpha = mix(0.84, 0.78, u.isDark);

  if (u.showGrid > 0.5) {
    // 1mm minor grid & 10mm major grid with analytical AA
    let minorGrid = abs(fract(coord / 2.0 - 0.5) - 0.5) / (fw / 2.0);
    let minorLine = 1.0 - min(min(minorGrid.x, minorGrid.y), 1.0);

    let majorGrid = abs(fract(coord / 10.0 - 0.5) - 0.5) / (fw / 10.0);
    let majorLine = 1.0 - min(min(majorGrid.x, majorGrid.y), 1.0);

    let minorTint = mix(vec3<f32>(0.58, 0.75, 0.92), vec3<f32>(0.22, 0.34, 0.48), u.isDark);
    let majorTint = mix(vec3<f32>(0.36, 0.60, 0.85), vec3<f32>(0.32, 0.50, 0.70), u.isDark);
    col = mix(col, minorTint, minorLine * 0.42);
    col = mix(col, majorTint, majorLine * 0.72);

    // X (red) and Y (green) origin axes
    let xAxis = 1.0 - smoothstep(0.0, fw.y * 1.4, abs(coord.y));
    let yAxis = 1.0 - smoothstep(0.0, fw.x * 1.4, abs(coord.x));
    col = mix(col, vec3<f32>(0.88, 0.32, 0.28), xAxis * 0.65);
    col = mix(col, vec3<f32>(0.18, 0.68, 0.44), yAxis * 0.65);
  }

  // Crisp Tinkercad workplane border rim
  let edgeDist = halfSize - max(abs(coord.x), abs(coord.y));
  let border = 1.0 - smoothstep(0.0, max(fw.x, fw.y) * 2.2, edgeDist);
  let borderCol = mix(vec3<f32>(0.24, 0.52, 0.84), vec3<f32>(0.36, 0.64, 0.92), u.isDark);
  col = mix(col, borderCol, border * 0.88);
  alpha = mix(alpha, 0.96, border);

  return vec4<f32>(col * alpha, alpha);
}
`;

export const CAD_SOLID_WGSL = /* wgsl */ `
struct CadUniforms {
  mvp: mat4x4<f32>,
  cameraPos: vec4<f32>,
  resolution: vec2<f32>,
  dpr: f32,
  workplaneZ: f32,
  gridHalfSize: f32,
  isDark: f32,
  showGrid: f32,
  _pad: f32,
};
@group(0) @binding(0) var<uniform> u: CadUniforms;

struct VertOut {
  @builtin(position) pos: vec4<f32>,
  @location(0) worldPos: vec3<f32>,
  @location(1) normal: vec3<f32>,
  @location(2) color: vec4<f32>,
};

@vertex
fn vs_main(
  @location(0) pos: vec3<f32>,
  @location(1) normal: vec3<f32>,
  @location(2) color: vec4<f32>,
) -> VertOut {
  var out: VertOut;
  out.pos = u.mvp * vec4<f32>(pos, 1.0);
  out.worldPos = pos;
  out.normal = normal;
  out.color = color;
  return out;
}

@fragment
fn fs_main(in: VertOut, @builtin(front_facing) frontFacing: bool) -> @location(0) vec4<f32> {
  var N = normalize(in.normal);
  if (!frontFacing) { N = -N; }
  let V = normalize(u.cameraPos.xyz - in.worldPos);

  // 3-point CAD studio lighting (key + sky fill + rim)
  let L1 = normalize(vec3<f32>(0.55, -0.45, 0.78));
  let L2 = normalize(vec3<f32>(-0.68, 0.52, 0.42));
  let H1 = normalize(L1 + V);

  let diff1 = max(dot(N, L1), 0.0);
  let diff2 = max(dot(N, L2), 0.0) * 0.34;
  let hemi = 0.28 + 0.14 * (N.z * 0.5 + 0.5);
  let spec = pow(max(dot(N, H1), 0.0), 42.0) * 0.24;
  let rim = pow(1.0 - max(dot(N, V), 0.0), 3.2) * 0.12;

  // Subtle workplane contact ambient occlusion near z = workplaneZ
  let heightAbove = max(0.0, in.worldPos.z - u.workplaneZ);
  let ao = mix(0.84, 1.0, smoothstep(0.0, 4.0, heightAbove));

  // Selected shapes pack a subtle flag in color.a > 1.5 (see renderer)
  let selectedBoost = select(0.0, 1.0, in.color.a > 1.5);
  let baseRgb = in.color.rgb;
  var lit = baseRgb * (hemi + 0.60 * diff1 + diff2) * ao + vec3<f32>(spec + rim);
  if (selectedBoost > 0.5) {
    let selRim = pow(1.0 - max(dot(N, V), 0.0), 2.0);
    lit = mix(lit, vec3<f32>(0.32, 0.74, 1.0), selRim * 0.36 + 0.05);
  }
  lit = clamp(lit, vec3<f32>(0.0), vec3<f32>(1.0));
  return vec4<f32>(lit, 1.0);
}
`;

export const CAD_HOLE_WGSL = /* wgsl */ `
struct CadUniforms {
  mvp: mat4x4<f32>,
  cameraPos: vec4<f32>,
  resolution: vec2<f32>,
  dpr: f32,
  workplaneZ: f32,
  gridHalfSize: f32,
  isDark: f32,
  showGrid: f32,
  _pad: f32,
};
@group(0) @binding(0) var<uniform> u: CadUniforms;

struct VertOut {
  @builtin(position) pos: vec4<f32>,
  @location(0) worldPos: vec3<f32>,
  @location(1) normal: vec3<f32>,
  @location(2) color: vec4<f32>,
};

@vertex
fn vs_main(
  @location(0) pos: vec3<f32>,
  @location(1) normal: vec3<f32>,
  @location(2) color: vec4<f32>,
) -> VertOut {
  var out: VertOut;
  out.pos = u.mvp * vec4<f32>(pos, 1.0);
  out.worldPos = pos;
  out.normal = normal;
  out.color = color;
  return out;
}

@fragment
fn fs_main(in: VertOut, @builtin(front_facing) frontFacing: bool) -> @location(0) vec4<f32> {
  var N = normalize(in.normal);
  if (!frontFacing) { N = -N; }
  let L1 = normalize(vec3<f32>(0.55, -0.45, 0.78));
  let shade = 0.55 + 0.45 * max(dot(N, L1), 0.0);

  // Tinkercad's unmistakable translucent diagonal hatch stripes for Hole shapes
  let stripe = fract((in.pos.x + in.pos.y) / (9.0 * u.dpr));
  let band = select(0.0, 1.0, stripe < 0.45);
  let col = mix(vec3<f32>(0.42, 0.47, 0.55), vec3<f32>(0.76, 0.80, 0.86), band) * shade;
  let alpha = mix(0.28, 0.56, band);
  return vec4<f32>(col * alpha, alpha);
}
`;

export const CAD_LINE_WGSL = /* wgsl */ `
struct CadUniforms {
  mvp: mat4x4<f32>,
  cameraPos: vec4<f32>,
  resolution: vec2<f32>,
  dpr: f32,
  workplaneZ: f32,
  gridHalfSize: f32,
  isDark: f32,
  showGrid: f32,
  _pad: f32,
};
@group(0) @binding(0) var<uniform> u: CadUniforms;

struct VertOut {
  @builtin(position) pos: vec4<f32>,
  @location(0) color: vec4<f32>,
  @location(1) across: f32,
  @location(2) halfW: f32,
};

@vertex
fn vs_main(
  @builtin(vertex_index) vid: u32,
  @location(0) p0: vec3<f32>,
  @location(1) p1: vec3<f32>,
  @location(2) color: vec4<f32>,
  @location(3) width: f32,
) -> VertOut {
  var corners = array<vec2<f32>, 6>(
    vec2<f32>(0.0, -1.0), vec2<f32>(1.0, -1.0), vec2<f32>(1.0, 1.0),
    vec2<f32>(0.0, -1.0), vec2<f32>(1.0, 1.0),  vec2<f32>(0.0, 1.0),
  );
  let c = corners[vid];
  let c0 = u.mvp * vec4<f32>(p0, 1.0);
  let c1 = u.mvp * vec4<f32>(p1, 1.0);
  let ndc0 = c0.xy / max(abs(c0.w), 0.0001);
  let ndc1 = c1.xy / max(abs(c1.w), 0.0001);

  let s0 = (ndc0 * 0.5 + 0.5) * u.resolution;
  let s1 = (ndc1 * 0.5 + 0.5) * u.resolution;
  let delta = s1 - s0;
  let dir = delta / max(length(delta), 0.0001);
  let norm = vec2<f32>(-dir.y, dir.x);
  let halfW = max(0.5, width * u.dpr * 0.5);
  let pad = halfW + 1.0;

  let clipBase = mix(c0, c1, c.x);
  let offsetNdc = (norm * c.y * pad) / u.resolution * 2.0;

  var out: VertOut;
  // Slight depth bias towards camera so crease edges sit cleanly on faces
  out.pos = vec4<f32>(clipBase.xy + offsetNdc * clipBase.w, max(0.0, clipBase.z - 0.0004 * clipBase.w), clipBase.w);
  out.color = color;
  out.across = c.y * pad;
  out.halfW = halfW;
  return out;
}

@fragment
fn fs_main(in: VertOut) -> @location(0) vec4<f32> {
  let cov = 1.0 - smoothstep(in.halfW - 0.75, in.halfW + 0.75, abs(in.across));
  if (cov <= 0.002) { discard; }
  let a = in.color.a * cov;
  return vec4<f32>(in.color.rgb * a, a);
}
`;

// ---------- Gizmo & Selection Overlay Geometry Helpers ----------

function pushBoxTris(out, cx, cy, cz, half, rgb) {
  const x0 = cx - half, x1 = cx + half;
  const y0 = cy - half, y1 = cy + half;
  const z0 = cz - half, z1 = cz + half;
  const faces = [
    [[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], [0, 0, 1]],
    [[x0, y1, z0], [x1, y1, z0], [x1, y0, z0], [x0, y0, z0], [0, 0, -1]],
    [[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], [0, -1, 0]],
    [[x1, y1, z0], [x0, y1, z0], [x0, y1, z1], [x1, y1, z1], [0, 1, 0]],
    [[x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1], [1, 0, 0]],
    [[x0, y1, z0], [x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [-1, 0, 0]],
  ];
  for (const [a, b, c, d, n] of faces) {
    for (const p of [a, b, c, a, c, d]) {
      out.push(p[0], p[1], p[2], n[0], n[1], n[2], rgb[0], rgb[1], rgb[2], 1);
    }
  }
}

function pushConeTris(out, cx, cy, zBase, r, h, rgb) {
  const segs = 14;
  const apex = [cx, cy, zBase + h];
  for (let i = 0; i < segs; i++) {
    const a0 = (i / segs) * Math.PI * 2, a1 = ((i + 1) / segs) * Math.PI * 2;
    const p0 = [cx + Math.cos(a0) * r, cy + Math.sin(a0) * r, zBase];
    const p1 = [cx + Math.cos(a1) * r, cy + Math.sin(a1) * r, zBase];
    const am = (a0 + a1) * 0.5;
    const n = [Math.cos(am) * 0.85, Math.sin(am) * 0.85, 0.52];
    for (const p of [p0, p1, apex]) out.push(p[0], p[1], p[2], n[0], n[1], n[2], rgb[0], rgb[1], rgb[2], 1);
    for (const p of [[cx, cy, zBase], p1, p0]) out.push(p[0], p[1], p[2], 0, 0, -1, rgb[0], rgb[1], rgb[2], 1);
  }
}

function buildSelectionOverlay(gizmos, activeHandleId) {
  const lines = [];
  const gizmoVerts = [];
  if (!gizmos) return { lines, gizmoVerts };

  const b = gizmos.bounds;
  const cSel = [0.06, 0.58, 0.96, 0.92];
  const corners = [
    [b.minX, b.minY, b.minZ], [b.maxX, b.minY, b.minZ], [b.maxX, b.maxY, b.minZ], [b.minX, b.maxY, b.minZ],
    [b.minX, b.minY, b.maxZ], [b.maxX, b.minY, b.maxZ], [b.maxX, b.maxY, b.maxZ], [b.minX, b.maxY, b.maxZ],
  ];
  const boxEdges = [[0, 1], [1, 2], [2, 3], [3, 0], [4, 5], [5, 6], [6, 7], [7, 4], [0, 4], [1, 5], [2, 6], [3, 7]];
  for (const [i, j] of boxEdges) {
    lines.push(corners[i][0], corners[i][1], corners[i][2], corners[j][0], corners[j][1], corners[j][2], cSel[0], cSel[1], cSel[2], cSel[3], 1.5);
  }

  // Vertical lift stem
  const lift = gizmos.handles.find(h => h.id === 'lift');
  if (lift) {
    lines.push(gizmos.center[0], gizmos.center[1], gizmos.topZ, lift.pos[0], lift.pos[1], lift.pos[2], 0.14, 0.17, 0.24, 0.85, 1.4);
  }

  // Rotation arc on workplane
  const arcSegs = 28;
  const r = gizmos.rotRadius;
  const arcColor = activeHandleId === 'rotate-z' ? [0.95, 0.38, 0.22, 0.95] : [0.06, 0.58, 0.96, 0.65];
  for (let i = 0; i < arcSegs; i++) {
    const a0 = -0.65 + (i / arcSegs) * 1.3;
    const a1 = -0.65 + ((i + 1) / arcSegs) * 1.3;
    lines.push(
      gizmos.center[0] + Math.cos(a0) * r, gizmos.center[1] + Math.sin(a0) * r, gizmos.baseZ + 0.4,
      gizmos.center[0] + Math.cos(a1) * r, gizmos.center[1] + Math.sin(a1) * r, gizmos.baseZ + 0.4,
      arcColor[0], arcColor[1], arcColor[2], arcColor[3], 1.7,
    );
  }

  // 3D handle geometry
  for (const handle of gizmos.handles) {
    const active = handle.id === activeHandleId;
    const rgb = active ? [0.96, 0.32, 0.24] : handle.color;
    if (handle.kind === 'lift') {
      pushConeTris(gizmoVerts, handle.pos[0], handle.pos[1], handle.pos[2] - handle.size * 0.7, handle.size * 0.75, handle.size * 1.75, rgb);
    } else {
      pushBoxTris(gizmoVerts, handle.pos[0], handle.pos[1], handle.pos[2], handle.size * 0.52, rgb);
    }
  }
  return { lines, gizmoVerts };
}

// ---------- Singleton WebGPU Engine ----------

class CadWebGpuEngine {
  constructor() {
    this.device = null;
    this.format = null;
    this.blitMode = 'drawImage'; // 'drawImage' | 'readback'
    this.canvas = null;
    this.context = null;
    this.msaaTex = null;
    this.resolveTex = null;
    this.depthTex = null;
    this.texW = 0;
    this.texH = 0;
    this.pipelines = null;
    this.uniformBuf = null;
    this.bindGroup = null;
    this.initPromise = null;
    this.renderChain = Promise.resolve();
    this.failed = false;
  }

  async ensureReady() {
    if (this.device) return true;
    if (this.failed) return false;
    if (this.initPromise) return this.initPromise;

    this.initPromise = (async () => {
      try {
        if (typeof navigator === 'undefined' || !navigator.gpu || typeof document === 'undefined') {
          this.failed = true;
          return false;
        }
        const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' })
          || await navigator.gpu.requestAdapter();
        if (!adapter) { this.failed = true; return false; }
        const device = await adapter.requestDevice();

        // 1. Prefer zero-copy drawImage(webgpuCanvas) when supported by the compositor.
        let blitMode = 'drawImage';
        let format = navigator.gpu.getPreferredCanvasFormat();
        let canvas = document.createElement('canvas');
        canvas.width = 2;
        canvas.height = 2;
        let context = canvas.getContext('webgpu');
        if (context) {
          context.configure({
            device,
            format,
            alphaMode: 'premultiplied',
            usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC,
          });
          const probeEnc = device.createCommandEncoder();
          probeEnc.beginRenderPass({
            colorAttachments: [{
              view: context.getCurrentTexture().createView(),
              clearValue: { r: 1, g: 0, b: 0, a: 1 },
              loadOp: 'clear',
              storeOp: 'store',
            }],
          }).end();
          device.queue.submit([probeEnc.finish()]);
          const probeCanvas = document.createElement('canvas');
          probeCanvas.width = 2;
          probeCanvas.height = 2;
          const pctx = probeCanvas.getContext('2d');
          pctx?.drawImage(canvas, 0, 0);
          const px = pctx?.getImageData(0, 0, 1, 1)?.data;
          if (!px || px[0] < 200 || px[3] < 200) {
            context.unconfigure();
            context = null;
            canvas = null;
            blitMode = 'readback';
          }
        } else {
          blitMode = 'readback';
          canvas = null;
        }

        // 2. If swapchain drawImage returns blank pixels (e.g. headless Vulkan adapters),
        // render with real WebGPU into an offscreen rgba8unorm GPUTexture + copyTextureToBuffer.
        if (blitMode === 'readback') {
          format = 'rgba8unorm';
          const probeTex = device.createTexture({
            size: [4, 4],
            format,
            usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC,
          });
          const readBuf = device.createBuffer({
            size: 256 * 4,
            usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
          });
          const enc = device.createCommandEncoder();
          enc.beginRenderPass({
            colorAttachments: [{
              view: probeTex.createView(),
              clearValue: { r: 1, g: 0, b: 0, a: 1 },
              loadOp: 'clear',
              storeOp: 'store',
            }],
          }).end();
          enc.copyTextureToBuffer({ texture: probeTex }, { buffer: readBuf, bytesPerRow: 256 }, [4, 4]);
          device.queue.submit([enc.finish()]);
          await readBuf.mapAsync(GPUMapMode.READ);
          const sample = new Uint8Array(readBuf.getMappedRange()).slice(0, 4);
          readBuf.unmap();
          readBuf.destroy();
          probeTex.destroy();
          if (sample[0] < 200 || sample[3] < 200) {
            device.destroy();
            this.failed = true;
            return false;
          }
        }

        device.lost.then(() => {
          this.device = null;
          this.initPromise = null;
          this.msaaTex?.destroy();
          this.resolveTex?.destroy();
          this.depthTex?.destroy();
          this.msaaTex = null;
          this.resolveTex = null;
          this.depthTex = null;
        });

        const premulBlend = {
          color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
          alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
        };

        const bgl = device.createBindGroupLayout({
          entries: [{ binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } }],
        });
        const layout = device.createPipelineLayout({ bindGroupLayouts: [bgl] });

        const uniformBuf = device.createBuffer({
          size: 112, // mat4 (64) + vec4 (16) + 8 floats (32) = 112 bytes
          usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
        });
        const bindGroup = device.createBindGroup({
          layout: bgl,
          entries: [{ binding: 0, resource: { buffer: uniformBuf } }],
        });

        const wpMod = device.createShaderModule({ code: WORKPLANE_WGSL });
        const solidMod = device.createShaderModule({ code: CAD_SOLID_WGSL });
        const holeMod = device.createShaderModule({ code: CAD_HOLE_WGSL });
        const lineMod = device.createShaderModule({ code: CAD_LINE_WGSL });

        const meshLayout = [{
          arrayStride: 40,
          attributes: [
            { shaderLocation: 0, offset: 0, format: 'float32x3' },
            { shaderLocation: 1, offset: 12, format: 'float32x3' },
            { shaderLocation: 2, offset: 24, format: 'float32x4' },
          ],
        }];

        const workplane = device.createRenderPipeline({
          layout,
          vertex: {
            module: wpMod,
            entryPoint: 'vs_main',
            buffers: [{ arrayStride: 12, attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x3' }] }],
          },
          fragment: { module: wpMod, entryPoint: 'fs_main', targets: [{ format, blend: premulBlend }] },
          primitive: { topology: 'triangle-list', cullMode: 'none' },
          depthStencil: { format: 'depth24plus', depthWriteEnabled: true, depthCompare: 'less-equal' },
          multisample: { count: 4 },
        });

        const solid = device.createRenderPipeline({
          layout,
          vertex: { module: solidMod, entryPoint: 'vs_main', buffers: meshLayout },
          fragment: { module: solidMod, entryPoint: 'fs_main', targets: [{ format, blend: premulBlend }] },
          primitive: { topology: 'triangle-list', cullMode: 'none' },
          depthStencil: { format: 'depth24plus', depthWriteEnabled: true, depthCompare: 'less-equal' },
          multisample: { count: 4 },
        });

        const hole = device.createRenderPipeline({
          layout,
          vertex: { module: holeMod, entryPoint: 'vs_main', buffers: meshLayout },
          fragment: { module: holeMod, entryPoint: 'fs_main', targets: [{ format, blend: premulBlend }] },
          primitive: { topology: 'triangle-list', cullMode: 'none' },
          depthStencil: { format: 'depth24plus', depthWriteEnabled: false, depthCompare: 'less-equal' },
          multisample: { count: 4 },
        });

        const line = device.createRenderPipeline({
          layout,
          vertex: {
            module: lineMod,
            entryPoint: 'vs_main',
            buffers: [{
              arrayStride: 44,
              stepMode: 'instance',
              attributes: [
                { shaderLocation: 0, offset: 0, format: 'float32x3' },
                { shaderLocation: 1, offset: 12, format: 'float32x3' },
                { shaderLocation: 2, offset: 24, format: 'float32x4' },
                { shaderLocation: 3, offset: 40, format: 'float32' },
              ],
            }],
          },
          fragment: { module: lineMod, entryPoint: 'fs_main', targets: [{ format, blend: premulBlend }] },
          primitive: { topology: 'triangle-list' },
          depthStencil: { format: 'depth24plus', depthWriteEnabled: false, depthCompare: 'less-equal' },
          multisample: { count: 4 },
        });

        const gizmo = device.createRenderPipeline({
          layout,
          vertex: { module: solidMod, entryPoint: 'vs_main', buffers: meshLayout },
          fragment: { module: solidMod, entryPoint: 'fs_main', targets: [{ format, blend: premulBlend }] },
          primitive: { topology: 'triangle-list', cullMode: 'none' },
          depthStencil: { format: 'depth24plus', depthWriteEnabled: false, depthCompare: 'always' },
          multisample: { count: 4 },
        });

        this.device = device;
        this.format = format;
        this.blitMode = blitMode;
        this.canvas = canvas;
        this.context = context;
        this.uniformBuf = uniformBuf;
        this.bindGroup = bindGroup;
        this.pipelines = { workplane, solid, hole, line, gizmo };
        return true;
      } catch {
        this.failed = true;
        return false;
      }
    })();
    return this.initPromise;
  }

  ensureTextures(w, h) {
    if (this.texW === w && this.texH === h && this.msaaTex && this.depthTex && (this.blitMode !== 'readback' || this.resolveTex)) return;
    this.msaaTex?.destroy();
    this.resolveTex?.destroy();
    this.depthTex?.destroy();
    if (this.canvas) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    this.texW = w;
    this.texH = h;
    this.msaaTex = this.device.createTexture({
      size: [w, h],
      sampleCount: 4,
      format: this.format,
      usage: GPUTextureUsage.RENDER_ATTACHMENT,
    });
    this.resolveTex = this.blitMode === 'readback'
      ? this.device.createTexture({
        size: [w, h],
        format: this.format,
        usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC,
      })
      : null;
    this.depthTex = this.device.createTexture({
      size: [w, h],
      sampleCount: 4,
      format: 'depth24plus',
      usage: GPUTextureUsage.RENDER_ATTACHMENT,
    });
  }

  upload(typedArray) {
    const byteLen = Math.max(16, Math.ceil(typedArray.byteLength / 4) * 4);
    const buf = this.device.createBuffer({
      size: byteLen,
      usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
    });
    this.device.queue.writeBuffer(buf, 0, typedArray.buffer, typedArray.byteOffset, typedArray.byteLength);
    return buf;
  }

  render(evaluated, targetCanvas, view, options = {}) {
    if (this.blitMode === 'drawImage') {
      this.executeRender(evaluated, targetCanvas, view, options);
      return Promise.resolve();
    }
    // Serialize async GPU readbacks so concurrent CAD instances never race on shared attachments.
    const next = this.renderChain.then(() => (
      options.isCancelled?.() ? undefined : this.executeRender(evaluated, targetCanvas, view, options)
    ));
    this.renderChain = next.catch(() => {});
    return next;
  }

  async executeRender(evaluated, targetCanvas, view, options = {}) {
    const { dpr = 1, isDark = false, selectedIds = [], gizmos = null, activeHandleId = null } = options;
    const w = Math.max(2, targetCanvas.width);
    const h = Math.max(2, targetCanvas.height);
    this.ensureTextures(w, h);

    const camera = buildCadCamera(view, w / h);
    const halfGrid = (camera.view.gridSize || 200) * 0.5;
    const wpZ = camera.view.workplaneZ || 0;

    const uData = new Float32Array(28);
    uData.set(camera.mvp, 0);
    uData.set([camera.eye[0], camera.eye[1], camera.eye[2], 1], 16);
    uData.set([w, h, dpr, wpZ, halfGrid, isDark ? 1 : 0, camera.view.showGrid ? 1 : 0, 0], 20);
    this.device.queue.writeBuffer(this.uniformBuf, 0, uData);

    const selSet = new Set(selectedIds);
    const tempBufs = [];

    const encoder = this.device.createCommandEncoder();
    const resolveTarget = this.blitMode === 'readback'
      ? this.resolveTex.createView()
      : this.context.getCurrentTexture().createView();
    const pass = encoder.beginRenderPass({
      colorAttachments: [{
        view: this.msaaTex.createView(),
        resolveTarget,
        clearValue: { r: 0, g: 0, b: 0, a: 0 },
        loadOp: 'clear',
        storeOp: 'discard',
      }],
      depthStencilAttachment: {
        view: this.depthTex.createView(),
        depthClearValue: 1.0,
        depthLoadOp: 'clear',
        depthStoreOp: 'discard',
      },
    });

    // 1. Tinkercad Workplane quad
    const wpQuad = new Float32Array([
      -halfGrid, -halfGrid, wpZ - 0.04,
      halfGrid, -halfGrid, wpZ - 0.04,
      halfGrid, halfGrid, wpZ - 0.04,
      -halfGrid, -halfGrid, wpZ - 0.04,
      halfGrid, halfGrid, wpZ - 0.04,
      -halfGrid, halfGrid, wpZ - 0.04,
    ]);
    const wpBuf = this.upload(wpQuad);
    tempBufs.push(wpBuf);
    pass.setPipeline(this.pipelines.workplane);
    pass.setBindGroup(0, this.bindGroup);
    pass.setVertexBuffer(0, wpBuf);
    pass.draw(6);

    // 2. Lit Solid Meshes
    const solidChunks = [];
    const holeChunks = [];
    const allLines = [];
    for (const item of evaluated.items || []) {
      if (!item.triangleCount) continue;
      if (item.edges?.length) {
        for (let i = 0; i < item.edges.length; i++) allLines.push(item.edges[i]);
      }
      if (item.isHole) {
        holeChunks.push(item.vertices);
      } else if (selSet.has(item.id)) {
        // Tag alpha > 1.5 so CAD_SOLID_WGSL adds the crisp selection rim glow
        const tagged = new Float32Array(item.vertices);
        for (let i = 9; i < tagged.length; i += 10) tagged[i] = 2.0;
        solidChunks.push(tagged);
      } else {
        solidChunks.push(item.vertices);
      }
    }

    if (solidChunks.length) {
      pass.setPipeline(this.pipelines.solid);
      pass.setBindGroup(0, this.bindGroup);
      for (const verts of solidChunks) {
        const buf = this.upload(verts);
        tempBufs.push(buf);
        pass.setVertexBuffer(0, buf);
        pass.draw(verts.length / 10);
      }
    }

    // 3. Striped Translucent Hole Meshes
    if (holeChunks.length) {
      pass.setPipeline(this.pipelines.hole);
      pass.setBindGroup(0, this.bindGroup);
      for (const verts of holeChunks) {
        const buf = this.upload(verts);
        tempBufs.push(buf);
        pass.setVertexBuffer(0, buf);
        pass.draw(verts.length / 10);
      }
    }

    // 4. Crease Edges + Selection Box + Rotation Arc
    const overlay = buildSelectionOverlay(gizmos, activeHandleId);
    if (overlay.lines.length) {
      for (let i = 0; i < overlay.lines.length; i++) allLines.push(overlay.lines[i]);
    }
    if (allLines.length >= 11) {
      const lineBuf = this.upload(new Float32Array(allLines));
      tempBufs.push(lineBuf);
      pass.setPipeline(this.pipelines.line);
      pass.setBindGroup(0, this.bindGroup);
      pass.setVertexBuffer(0, lineBuf);
      pass.draw(6, allLines.length / 11);
    }

    // 5. Always-on-top Tinkercad 3D Gizmos
    if (overlay.gizmoVerts.length >= 10) {
      const gBuf = this.upload(new Float32Array(overlay.gizmoVerts));
      tempBufs.push(gBuf);
      pass.setPipeline(this.pipelines.gizmo);
      pass.setBindGroup(0, this.bindGroup);
      pass.setVertexBuffer(0, gBuf);
      pass.draw(overlay.gizmoVerts.length / 10);
    }

    pass.end();
    let readBuf = null;
    let bytesPerRow = 0;
    if (this.blitMode === 'readback') {
      bytesPerRow = Math.ceil((w * 4) / 256) * 256;
      readBuf = this.device.createBuffer({
        size: bytesPerRow * h,
        usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
      });
      encoder.copyTextureToBuffer({ texture: this.resolveTex }, { buffer: readBuf, bytesPerRow }, [w, h]);
    }
    this.device.queue.submit([encoder.finish()]);
    for (const buf of tempBufs) buf.destroy();

    const ctx = targetCanvas.getContext('2d');
    if (readBuf) {
      try {
        await readBuf.mapAsync(GPUMapMode.READ);
        if (!options.isCancelled?.() && ctx && targetCanvas.width === w && targetCanvas.height === h) {
          const src = new Uint8Array(readBuf.getMappedRange());
          const img = ctx.createImageData(w, h);
          const dst = img.data;
          const rowBytes = w * 4;
          for (let y = 0; y < h; y++) {
            const sOff = y * bytesPerRow;
            const dOff = y * rowBytes;
            for (let x = 0; x < rowBytes; x += 4) {
              const a = src[sOff + x + 3];
              if (a === 255) {
                dst[dOff + x] = src[sOff + x];
                dst[dOff + x + 1] = src[sOff + x + 1];
                dst[dOff + x + 2] = src[sOff + x + 2];
                dst[dOff + x + 3] = 255;
              } else if (a > 0) {
                const inv = 255 / a;
                dst[dOff + x] = Math.min(255, Math.round(src[sOff + x] * inv));
                dst[dOff + x + 1] = Math.min(255, Math.round(src[sOff + x + 1] * inv));
                dst[dOff + x + 2] = Math.min(255, Math.round(src[sOff + x + 2] * inv));
                dst[dOff + x + 3] = a;
              }
            }
          }
          ctx.putImageData(img, 0, 0);
          drawDimensionReadouts(ctx, gizmos, camera.mvp, w, h, dpr, isDark);
        }
      } finally {
        try { readBuf.unmap(); } catch { /* ignore */ }
        readBuf.destroy();
      }
      return;
    }

    if (ctx) {
      ctx.clearRect(0, 0, w, h);
      ctx.drawImage(this.canvas, 0, 0, w, h);
      drawDimensionReadouts(ctx, gizmos, camera.mvp, w, h, dpr, isDark);
    }
  }
}

const sharedCadEngine = new CadWebGpuEngine();

// ---------- Crisp DPR Dimension Callouts (mm) ----------

function drawDimensionReadouts(ctx, gizmos, mvp, w, h, dpr, isDark) {
  if (!gizmos?.bounds) return;
  const b = gizmos.bounds;
  const bw = Math.round((b.maxX - b.minX) * 10) / 10;
  const bd = Math.round((b.maxY - b.minY) * 10) / 10;
  const bh = Math.round((b.maxZ - b.minZ) * 10) / 10;
  const labels = [
    { text: `${bw} mm`, pos: [(b.minX + b.maxX) * 0.5, b.minY - 3, b.minZ] },
    { text: `${bd} mm`, pos: [b.maxX + 3, (b.minY + b.maxY) * 0.5, b.minZ] },
    { text: `${bh} mm`, pos: [b.maxX + 3, b.maxY + 2, (b.minZ + b.maxZ) * 0.5] },
  ];
  ctx.save();
  ctx.font = `700 ${Math.round(10 * dpr)}px ui-monospace, SFMono-Regular, Menlo, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (const label of labels) {
    const p = projectCadPoint(mvp, label.pos[0], label.pos[1], label.pos[2]);
    if (!p) continue;
    const sx = (p.nx * 0.5 + 0.5) * w;
    const sy = (0.5 - p.ny * 0.5) * h;
    if (sx < 24 || sx > w - 24 || sy < 14 || sy > h - 14) continue;
    const tw = ctx.measureText(label.text).width + 10 * dpr;
    const th = 16 * dpr;
    ctx.fillStyle = isDark ? 'rgba(20, 25, 36, 0.86)' : 'rgba(255, 255, 255, 0.90)';
    ctx.strokeStyle = 'rgba(15, 148, 245, 0.65)';
    ctx.lineWidth = Math.max(1, dpr);
    ctx.beginPath();
    ctx.roundRect(sx - tw / 2, sy - th / 2, tw, th, 4 * dpr);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = isDark ? '#eef3ff' : '#1b2738';
    ctx.fillText(label.text, sx, sy + 0.5 * dpr);
  }
  ctx.restore();
}

// ---------- Software Canvas2D Fallback (only if navigator.gpu is absent) ----------

function renderCadFallback(evaluated, targetCanvas, view, options = {}) {
  const ctx = targetCanvas.getContext('2d');
  if (!ctx) return;
  const { dpr = 1, isDark = false, selectedIds = [], gizmos = null, activeHandleId = null } = options;
  const w = targetCanvas.width, h = targetCanvas.height;
  ctx.clearRect(0, 0, w, h);

  const camera = buildCadCamera(view, w / Math.max(1, h));
  const mvp = camera.mvp;
  const eye = camera.eye;
  const half = (camera.view.gridSize || 200) * 0.5;
  const wpZ = camera.view.workplaneZ || 0;
  const sx = nx => (nx * 0.5 + 0.5) * w;
  const sy = ny => (0.5 - ny * 0.5) * h;

  // 1. Tinkercad sky-blue Workplane
  const wpCorners = [[-half, -half, wpZ], [half, -half, wpZ], [half, half, wpZ], [-half, half, wpZ]]
    .map(([x, y, z]) => projectCadPoint(mvp, x, y, z));
  if (wpCorners.every(Boolean)) {
    ctx.beginPath();
    ctx.moveTo(sx(wpCorners[0].nx), sy(wpCorners[0].ny));
    for (let i = 1; i < 4; i++) ctx.lineTo(sx(wpCorners[i].nx), sy(wpCorners[i].ny));
    ctx.closePath();
    ctx.fillStyle = isDark ? 'rgba(33, 53, 79, 0.78)' : 'rgba(209, 232, 253, 0.84)';
    ctx.fill();
    ctx.strokeStyle = isDark ? 'rgba(92, 164, 235, 0.85)' : 'rgba(61, 132, 214, 0.85)';
    ctx.lineWidth = 1.5 * dpr;
    ctx.stroke();
  }

  if (camera.view.showGrid) {
    const step = 10;
    ctx.lineWidth = 0.9 * dpr;
    for (let g = -half; g <= half; g += step) {
      const isAxis = g === 0;
      const a = projectCadPoint(mvp, g, -half, wpZ), b = projectCadPoint(mvp, g, half, wpZ);
      if (a && b) {
        ctx.strokeStyle = isAxis ? 'rgba(46, 174, 112, 0.65)' : (isDark ? 'rgba(82, 128, 178, 0.45)' : 'rgba(92, 152, 216, 0.48)');
        ctx.beginPath(); ctx.moveTo(sx(a.nx), sy(a.ny)); ctx.lineTo(sx(b.nx), sy(b.ny)); ctx.stroke();
      }
      const c = projectCadPoint(mvp, -half, g, wpZ), d = projectCadPoint(mvp, half, g, wpZ);
      if (c && d) {
        ctx.strokeStyle = isAxis ? 'rgba(224, 82, 72, 0.65)' : (isDark ? 'rgba(82, 128, 178, 0.45)' : 'rgba(92, 152, 216, 0.48)');
        ctx.beginPath(); ctx.moveTo(sx(c.nx), sy(c.ny)); ctx.lineTo(sx(d.nx), sy(d.ny)); ctx.stroke();
      }
    }
  }

  // 2. Painter-sorted triangles
  const selSet = new Set(selectedIds);
  const tris = [];
  for (const item of evaluated.items || []) {
    const v = item.vertices;
    const isSel = selSet.has(item.id);
    for (let i = 0; i < v.length; i += 30) {
      const p0 = projectCadPoint(mvp, v[i], v[i + 1], v[i + 2]);
      const p1 = projectCadPoint(mvp, v[i + 10], v[i + 11], v[i + 12]);
      const p2 = projectCadPoint(mvp, v[i + 20], v[i + 21], v[i + 22]);
      if (!p0 || !p1 || !p2) continue;
      let nx = (v[i + 3] + v[i + 13] + v[i + 23]) / 3;
      let ny = (v[i + 4] + v[i + 14] + v[i + 24]) / 3;
      let nz = (v[i + 5] + v[i + 15] + v[i + 25]) / 3;
      const vx = eye[0] - v[i], vy = eye[1] - v[i + 1], vz = eye[2] - v[i + 2];
      if (nx * vx + ny * vy + nz * vz < 0) { nx = -nx; ny = -ny; nz = -nz; }
      const shade = 0.36 + 0.64 * Math.max(0, nx * 0.55 - ny * 0.45 + nz * 0.78);
      const r = Math.min(255, Math.round((v[i + 6] * shade + (isSel ? 0.08 : 0)) * 255));
      const g = Math.min(255, Math.round((v[i + 7] * shade + (isSel ? 0.14 : 0)) * 255));
      const bl = Math.min(255, Math.round((v[i + 8] * shade + (isSel ? 0.22 : 0)) * 255));
      tris.push({
        depth: (p0.nz + p1.nz + p2.nz) / 3,
        x0: sx(p0.nx), y0: sy(p0.ny),
        x1: sx(p1.nx), y1: sy(p1.ny),
        x2: sx(p2.nx), y2: sy(p2.ny),
        fill: item.isHole ? `rgba(145,158,176,0.42)` : `rgb(${r},${g},${bl})`,
        hole: item.isHole,
      });
    }
  }
  tris.sort((a, b) => b.depth - a.depth);
  for (const t of tris) {
    ctx.beginPath();
    ctx.moveTo(t.x0, t.y0);
    ctx.lineTo(t.x1, t.y1);
    ctx.lineTo(t.x2, t.y2);
    ctx.closePath();
    ctx.fillStyle = t.fill;
    ctx.fill();
    if (t.hole) {
      ctx.strokeStyle = 'rgba(70, 84, 104, 0.35)';
      ctx.lineWidth = 0.7 * dpr;
      ctx.stroke();
    }
  }

  // 3. Overlay lines & gizmos
  const overlay = buildSelectionOverlay(gizmos, activeHandleId);
  for (let i = 0; i < overlay.lines.length; i += 11) {
    const a = projectCadPoint(mvp, overlay.lines[i], overlay.lines[i + 1], overlay.lines[i + 2]);
    const b = projectCadPoint(mvp, overlay.lines[i + 3], overlay.lines[i + 4], overlay.lines[i + 5]);
    if (!a || !b) continue;
    ctx.strokeStyle = `rgba(${Math.round(overlay.lines[i + 6] * 255)},${Math.round(overlay.lines[i + 7] * 255)},${Math.round(overlay.lines[i + 8] * 255)},${overlay.lines[i + 9]})`;
    ctx.lineWidth = overlay.lines[i + 10] * dpr;
    ctx.beginPath();
    ctx.moveTo(sx(a.nx), sy(a.ny));
    ctx.lineTo(sx(b.nx), sy(b.ny));
    ctx.stroke();
  }
  if (gizmos?.handles) {
    for (const handle of gizmos.handles) {
      const p = projectCadPoint(mvp, handle.pos[0], handle.pos[1], handle.pos[2]);
      if (!p) continue;
      const hx = sx(p.nx), hy = sy(p.ny);
      const active = handle.id === activeHandleId;
      ctx.fillStyle = active ? '#f5523d' : (handle.kind === 'lift' ? '#1c212e' : handle.kind === 'rotate' ? '#0f94f5' : '#ffffff');
      ctx.strokeStyle = '#1b2738';
      ctx.lineWidth = 1.5 * dpr;
      if (handle.kind === 'lift') {
        ctx.beginPath();
        ctx.moveTo(hx, hy - 8 * dpr);
        ctx.lineTo(hx - 6 * dpr, hy + 4 * dpr);
        ctx.lineTo(hx + 6 * dpr, hy + 4 * dpr);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      } else {
        const rad = 4.5 * dpr;
        ctx.fillRect(hx - rad, hy - rad, rad * 2, rad * 2);
        ctx.strokeRect(hx - rad, hy - rad, rad * 2, rad * 2);
      }
    }
  }
  drawDimensionReadouts(ctx, gizmos, mvp, w, h, dpr, isDark);
}

/**
 * Renders the evaluated 3D CAD scene onto `targetCanvas` using WebGPU when available,
 * automatically falling back to Canvas 2D only in WebGPU-less environments.
 */
export async function renderCadToCanvas(evaluated, targetCanvas, view, options = {}) {
  if (!evaluated || !targetCanvas) return 'none';
  const ready = await sharedCadEngine.ensureReady();
  if (options.isCancelled?.()) return 'none';
  if (ready) {
    try {
      await sharedCadEngine.render(evaluated, targetCanvas, view, options);
      return 'webgpu';
    } catch {
      sharedCadEngine.failed = true;
    }
  }
  if (options.isCancelled?.()) return 'none';
  renderCadFallback(evaluated, targetCanvas, view, options);
  return 'canvas2d';
}
