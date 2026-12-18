import { CURVE_WGSL, dispatchCurves } from './graphCompute.js';
import { graphCamera } from './graphNavigation.js';
/**
 * Shared singleton WebGPU (WGSL) 2D & 3D mathematical graph renderer.
 *
 * - Acquires a single hardware GPUDevice shared across all graph objects on the canvas
 *   (preventing GPU context exhaustion).
 * - Renders 4x MSAA transparent premultiplied frames with WGSL shaders:
 *     2D: SDF anti-aliased thick curves (solid/dashed/dotted), shaded inequality/integral regions,
 *         SDF points, and soft frameless edge fade.
 *     3D: depth24plus Z-buffered two-sided Blinn-Phong lit surfaces with anti-aliased UV contours,
 *         depth-tested 3D thick lines (axes, floor grid, space curves, wireframe), and 3D points.
 * - Blits GPU-accelerated onto the target <canvas> so Canvas's Rust wgpu GPU-object snapshot
 *   captures idle graphs cleanly, and draws DPR-crisp axis labels.
 * - Automatically falls back to Canvas 2D software rendering on environments without WebGPU.
 */

// ---------- WGSL Shaders ----------

export const FILL_2D_WGSL = /* wgsl */ `
struct Uniforms2D {
  resolution: vec2<f32>,
  dpr: f32,
  edgeFade: f32,
};
@group(0) @binding(0) var<uniform> u: Uniforms2D;

struct VertOut {
  @builtin(position) pos: vec4<f32>,
  @location(0) color: vec4<f32>,
  @location(1) ndc: vec2<f32>,
};

@vertex
fn vs_main(@location(0) pos: vec2<f32>, @location(1) color: vec4<f32>) -> VertOut {
  var out: VertOut;
  out.pos = vec4<f32>(pos, 0.0, 1.0);
  out.color = color;
  out.ndc = pos;
  return out;
}

@fragment
fn fs_main(in: VertOut) -> @location(0) vec4<f32> {
  var fade: f32 = 1.0;
  if (u.edgeFade > 0.5) {
    let d = max(abs(in.ndc.x), abs(in.ndc.y));
    fade = 1.0 - smoothstep(0.84, 1.0, d);
  }
  let a = in.color.a * fade;
  return vec4<f32>(in.color.rgb * a, a);
}
`;

export const LINE_2D_WGSL = /* wgsl */ `
struct Uniforms2D {
  resolution: vec2<f32>,
  dpr: f32,
  edgeFade: f32,
};
@group(0) @binding(0) var<uniform> u: Uniforms2D;

struct VertOut {
  @builtin(position) pos: vec4<f32>,
  @location(0) color: vec4<f32>,
  @location(1) local: vec2<f32>,     // x: along segment (px), y: perpendicular (px)
  @location(2) segInfo: vec3<f32>,   // x: segLen (px), y: halfWidth (px), z: dashMode
  @location(3) ndc: vec2<f32>,
};

@vertex
fn vs_main(
  @builtin(vertex_index) vid: u32,
  @location(0) p0: vec2<f32>,
  @location(1) p1: vec2<f32>,
  @location(2) color: vec4<f32>,
  @location(3) widthDash: vec2<f32>,
) -> VertOut {
  var corners = array<vec2<f32>, 6>(
    vec2<f32>(0.0, -1.0), vec2<f32>(1.0, -1.0), vec2<f32>(1.0, 1.0),
    vec2<f32>(0.0, -1.0), vec2<f32>(1.0, 1.0),  vec2<f32>(0.0, 1.0),
  );
  let c = corners[vid];
  let s0 = (p0 * 0.5 + 0.5) * u.resolution;
  let s1 = (p1 * 0.5 + 0.5) * u.resolution;
  let delta = s1 - s0;
  let segLen = max(length(delta), 0.0001);
  let dir = delta / segLen;
  let norm = vec2<f32>(-dir.y, dir.x);
  let halfW = max(0.5, widthDash.x * u.dpr * 0.5);
  let pad = halfW + 1.25;

  let along = mix(-pad, segLen + pad, c.x);
  let across = c.y * pad;
  let px = s0 + dir * along + norm * across;
  let ndc = (px / u.resolution) * 2.0 - 1.0;

  var out: VertOut;
  out.pos = vec4<f32>(ndc, 0.0, 1.0);
  out.color = color;
  out.local = vec2<f32>(along, across);
  out.segInfo = vec3<f32>(segLen, halfW, widthDash.y);
  out.ndc = ndc;
  return out;
}

@fragment
fn fs_main(in: VertOut) -> @location(0) vec4<f32> {
  let clampedX = clamp(in.local.x, 0.0, in.segInfo.x);
  let dist = length(in.local - vec2<f32>(clampedX, 0.0));
  let halfW = in.segInfo.y;
  let cov = 1.0 - smoothstep(halfW - 0.85, halfW + 0.85, dist);
  if (cov <= 0.002) { discard; }

  var dashMask: f32 = 1.0;
  if (in.segInfo.z > 0.5 && in.segInfo.z < 1.5) {
    // Dashed pattern in screen space
    let phase = fract((in.pos.x + in.pos.y) / (14.0 * u.dpr));
    dashMask = select(0.0, 1.0, phase < 0.58);
  } else if (in.segInfo.z >= 1.5) {
    let phase = fract((in.pos.x + in.pos.y) / (7.0 * u.dpr));
    dashMask = select(0.0, 1.0, phase < 0.35);
  }
  if (dashMask <= 0.01) { discard; }

  var fade: f32 = 1.0;
  if (u.edgeFade > 0.5) {
    let d = max(abs(in.ndc.x), abs(in.ndc.y));
    fade = 1.0 - smoothstep(0.84, 1.0, d);
  }
  let a = in.color.a * cov * dashMask * fade;
  return vec4<f32>(in.color.rgb * a, a);
}
`;

export const POINT_2D_WGSL = /* wgsl */ `
struct Uniforms2D {
  resolution: vec2<f32>,
  dpr: f32,
  edgeFade: f32,
};
@group(0) @binding(0) var<uniform> u: Uniforms2D;

struct VertOut {
  @builtin(position) pos: vec4<f32>,
  @location(0) color: vec4<f32>,
  @location(1) offsetPx: vec2<f32>,
  @location(2) radiusPx: f32,
};

@vertex
fn vs_main(
  @builtin(vertex_index) vid: u32,
  @location(0) center: vec2<f32>,
  @location(1) color: vec4<f32>,
  @location(2) radius: f32,
) -> VertOut {
  var corners = array<vec2<f32>, 6>(
    vec2<f32>(-1.0, -1.0), vec2<f32>(1.0, -1.0), vec2<f32>(1.0, 1.0),
    vec2<f32>(-1.0, -1.0), vec2<f32>(1.0, 1.0),  vec2<f32>(-1.0, 1.0),
  );
  let rPx = max(2.5, radius * u.dpr);
  let pad = rPx + 2.0 * u.dpr;
  let off = corners[vid] * pad;
  let sc = (center * 0.5 + 0.5) * u.resolution + off;
  let ndc = (sc / u.resolution) * 2.0 - 1.0;

  var out: VertOut;
  out.pos = vec4<f32>(ndc, 0.0, 1.0);
  out.color = color;
  out.offsetPx = off;
  out.radiusPx = rPx;
  return out;
}

@fragment
fn fs_main(in: VertOut) -> @location(0) vec4<f32> {
  let d = length(in.offsetPx);
  let r = in.radiusPx;
  let outerA = 1.0 - smoothstep(r + 0.4 * u.dpr, r + 1.5 * u.dpr, d);
  if (outerA <= 0.002) { discard; }
  let inner = 1.0 - smoothstep(r - 1.6 * u.dpr, r - 0.4 * u.dpr, d);
  let col = mix(vec3<f32>(1.0, 1.0, 1.0), in.color.rgb, inner);
  let a = in.color.a * outerA;
  return vec4<f32>(col * a, a);
}
`;

export const MESH_3D_WGSL = /* wgsl */ `
struct Uniforms3D {
  mvp: mat4x4<f32>,
  cameraPos: vec4<f32>,
  resolution: vec2<f32>,
  dpr: f32,
  edgeFade: f32,
};
@group(0) @binding(0) var<uniform> u: Uniforms3D;

struct VertOut {
  @builtin(position) pos: vec4<f32>,
  @location(0) worldPos: vec3<f32>,
  @location(1) normal: vec3<f32>,
  @location(2) uv: vec2<f32>,
  @location(3) color: vec4<f32>,
};

@vertex
fn vs_main(
  @location(0) pos: vec3<f32>,
  @location(1) normal: vec3<f32>,
  @location(2) uv: vec2<f32>,
  @location(3) color: vec4<f32>,
) -> VertOut {
  var out: VertOut;
  out.pos = u.mvp * vec4<f32>(pos, 1.0);
  out.worldPos = pos;
  out.normal = normal;
  out.uv = uv;
  out.color = color;
  return out;
}

@fragment
fn fs_main(in: VertOut) -> @location(0) vec4<f32> {
  let V = normalize(u.cameraPos.xyz - in.worldPos);
  var N = normalize(in.normal);
  if (dot(N, V) < 0.0) { N = -N; }

  let L1 = normalize(vec3<f32>(0.65, 0.45, 0.85));
  let L2 = normalize(vec3<f32>(-0.7, -0.5, 0.4));
  let H1 = normalize(L1 + V);

  let diff1 = max(dot(N, L1), 0.0);
  let diff2 = max(dot(N, L2), 0.0) * 0.35;
  let spec = pow(max(dot(N, H1), 0.0), 36.0) * 0.28;
  let rim = pow(1.0 - max(dot(N, V), 0.0), 3.0) * 0.16;

  // Anti-aliased coordinate contour grid on 3D surface
  let grid = abs(fract(in.uv - 0.5) - 0.5) / max(fwidth(in.uv), vec2<f32>(0.0001));
  let line = 1.0 - min(min(grid.x, grid.y), 1.0);
  let gridTint = line * 0.16;

  let base = in.color.rgb * (0.34 + 0.62 * diff1 + diff2) + vec3<f32>(spec + rim);
  let lit = mix(base, base * 0.62, gridTint);
  let a = in.color.a;
  return vec4<f32>(clamp(lit, vec3<f32>(0.0), vec3<f32>(1.0)) * a, a);
}
`;

export const LINE_3D_WGSL = /* wgsl */ `
struct Uniforms3D {
  mvp: mat4x4<f32>,
  cameraPos: vec4<f32>,
  resolution: vec2<f32>,
  dpr: f32,
  edgeFade: f32,
};
@group(0) @binding(0) var<uniform> u: Uniforms3D;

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
  out.pos = vec4<f32>(clipBase.xy + offsetNdc * clipBase.w, clipBase.z, clipBase.w);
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

// ---------- 3D Camera Math (Z-up right-handed perspective, column-major for WGSL) ----------

function mat4Multiply(a, b) {
  const out = new Float32Array(16);
  for (let col = 0; col < 4; col++) {
    const b0 = b[col * 4], b1 = b[col * 4 + 1], b2 = b[col * 4 + 2], b3 = b[col * 4 + 3];
    out[col * 4] = a[0] * b0 + a[4] * b1 + a[8] * b2 + a[12] * b3;
    out[col * 4 + 1] = a[1] * b0 + a[5] * b1 + a[9] * b2 + a[13] * b3;
    out[col * 4 + 2] = a[2] * b0 + a[6] * b1 + a[10] * b2 + a[14] * b3;
    out[col * 4 + 3] = a[3] * b0 + a[7] * b1 + a[11] * b2 + a[15] * b3;
  }
  return out;
}

function mat4PerspectiveZO(fovRad, aspect, near, far) {
  const f = 1 / Math.tan(fovRad * 0.5);
  const nf = 1 / (near - far);
  const out = new Float32Array(16);
  out[0] = f / Math.max(0.1, aspect);
  out[5] = f;
  out[10] = far * nf;
  out[11] = -1;
  out[14] = far * near * nf;
  return out;
}

function mat4LookAt(eye, target, up) {
  let zx = eye[0] - target[0], zy = eye[1] - target[1], zz = eye[2] - target[2];
  let zLen = Math.hypot(zx, zy, zz) || 1;
  zx /= zLen; zy /= zLen; zz /= zLen;

  let xx = up[1] * zz - up[2] * zy;
  let xy = up[2] * zx - up[0] * zz;
  let xz = up[0] * zy - up[1] * zx;
  let xLen = Math.hypot(xx, xy, xz) || 1;
  xx /= xLen; xy /= xLen; xz /= xLen;

  const yx = zy * xz - zz * xy;
  const yy = zz * xx - zx * xz;
  const yz = zx * xy - zy * xx;

  const out = new Float32Array(16);
  out[0] = xx; out[4] = xy; out[8] = xz; out[12] = -(xx * eye[0] + xy * eye[1] + xz * eye[2]);
  out[1] = yx; out[5] = yy; out[9] = yz; out[13] = -(yx * eye[0] + yy * eye[1] + yz * eye[2]);
  out[2] = zx; out[6] = zy; out[10] = zz; out[14] = -(zx * eye[0] + zy * eye[1] + zz * eye[2]);
  out[3] = 0;  out[7] = 0;  out[11] = 0;  out[15] = 1;
  return out;
}

export function buildCamera3D(view, aspect = 1.25) {
  const { fov, yaw, pitch, distance: dist } = graphCamera(view);
  const cp = Math.cos(pitch);
  const eye = [
    dist * cp * Math.cos(yaw),
    dist * cp * Math.sin(yaw),
    dist * Math.sin(pitch),
  ];
  const viewMat = mat4LookAt(eye, [0, 0, 0], [0, 0, 1]);
  const projMat = mat4PerspectiveZO(fov, aspect, 0.1, 100);
  const mvp = mat4Multiply(projMat, viewMat);
  return { mvp, eye };
}

export function projectPoint3D(mvp, x, y, z) {
  const cx = mvp[0] * x + mvp[4] * y + mvp[8] * z + mvp[12];
  const cy = mvp[1] * x + mvp[5] * y + mvp[9] * z + mvp[13];
  const cz = mvp[2] * x + mvp[6] * y + mvp[10] * z + mvp[14];
  const cw = mvp[3] * x + mvp[7] * y + mvp[11] * z + mvp[15];
  if (cw <= 0.001) return null;
  return { nx: cx / cw, ny: cy / cw, nz: cz / cw, w: cw };
}

// ---------- Singleton WebGPU Engine ----------

class GraphWebGpuEngine {
  constructor() {
    this.device = null;
    this.format = null;
    this.canvas = null;
    this.context = null;
    this.msaaTex = null;
    this.depthTex = null;
    this.texW = 0;
    this.texH = 0;
    this.pipelines = null;
    this.uniform2DBuf = null;
    this.uniform3DBuf = null;
    this.bind2D = null;
    this.bind3D = null;
    this.initPromise = null;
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
        const canvas = document.createElement('canvas');
        canvas.width = 2;
        canvas.height = 2;
        const context = canvas.getContext('webgpu');
        if (!context) { this.failed = true; return false; }

        const format = navigator.gpu.getPreferredCanvasFormat();
        context.configure({
          device,
          format,
          alphaMode: 'premultiplied',
          usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC,
        });

        // Some headless adapters accept a swap chain but drawImage receives blank pixels.
        // Probe the actual compositing path once, before selecting the GPU backend.
        const probeCanvas = document.createElement('canvas');
        probeCanvas.width = 2;
        probeCanvas.height = 2;
        const probe = probeCanvas.getContext('2d');
        const encoder = device.createCommandEncoder();
        encoder.beginRenderPass({ colorAttachments: [{
          view: context.getCurrentTexture().createView(),
          clearValue: { r: 1, g: 0, b: 0, a: 1 }, loadOp: 'clear', storeOp: 'store',
        }] }).end();
        device.queue.submit([encoder.finish()]);
        probe.drawImage(canvas, 0, 0);
        const pixel = probe.getImageData(0, 0, 1, 1).data;
        probeCanvas.width = 1;
        probeCanvas.height = 1;
        if (pixel[0] < 200 || pixel[3] < 200) {
          context.unconfigure();
          device.destroy();
          this.failed = true;
          return false;
        }

        const premulBlend = {
          color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
          alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
        };

        const bgl2D = device.createBindGroupLayout({
          entries: [{ binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } }],
        });
        const bgl3D = device.createBindGroupLayout({
          entries: [{ binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } }],
        });
        const layout2D = device.createPipelineLayout({ bindGroupLayouts: [bgl2D] });
        const layout3D = device.createPipelineLayout({ bindGroupLayouts: [bgl3D] });

        const modFill2D = device.createShaderModule({ code: FILL_2D_WGSL });
        const modLine2D = device.createShaderModule({ code: LINE_2D_WGSL });
        const modPoint2D = device.createShaderModule({ code: POINT_2D_WGSL });
        const modMesh3D = device.createShaderModule({ code: MESH_3D_WGSL });
        const modLine3D = device.createShaderModule({ code: LINE_3D_WGSL });

        const pipelines = {
          fill2D: device.createRenderPipeline({
            layout: layout2D,
            vertex: {
              module: modFill2D,
              entryPoint: 'vs_main',
              buffers: [{
                arrayStride: 24,
                attributes: [
                  { shaderLocation: 0, offset: 0, format: 'float32x2' },
                  { shaderLocation: 1, offset: 8, format: 'float32x4' },
                ],
              }],
            },
            fragment: { module: modFill2D, entryPoint: 'fs_main', targets: [{ format, blend: premulBlend }] },
            primitive: { topology: 'triangle-list' },
            multisample: { count: 4 },
          }),
          line2D: device.createRenderPipeline({
            layout: layout2D,
            vertex: {
              module: modLine2D,
              entryPoint: 'vs_main',
              buffers: [{
                arrayStride: 40,
                stepMode: 'instance',
                attributes: [
                  { shaderLocation: 0, offset: 0, format: 'float32x2' },
                  { shaderLocation: 1, offset: 8, format: 'float32x2' },
                  { shaderLocation: 2, offset: 16, format: 'float32x4' },
                  { shaderLocation: 3, offset: 32, format: 'float32x2' },
                ],
              }],
            },
            fragment: { module: modLine2D, entryPoint: 'fs_main', targets: [{ format, blend: premulBlend }] },
            primitive: { topology: 'triangle-list' },
            multisample: { count: 4 },
          }),
          point2D: device.createRenderPipeline({
            layout: layout2D,
            vertex: {
              module: modPoint2D,
              entryPoint: 'vs_main',
              buffers: [{
                arrayStride: 28,
                stepMode: 'instance',
                attributes: [
                  { shaderLocation: 0, offset: 0, format: 'float32x2' },
                  { shaderLocation: 1, offset: 8, format: 'float32x4' },
                  { shaderLocation: 2, offset: 24, format: 'float32' },
                ],
              }],
            },
            fragment: { module: modPoint2D, entryPoint: 'fs_main', targets: [{ format, blend: premulBlend }] },
            primitive: { topology: 'triangle-list' },
            multisample: { count: 4 },
          }),
          point3D: device.createRenderPipeline({
            layout: layout2D,
            vertex: {
              module: modPoint2D,
              entryPoint: 'vs_main',
              buffers: [{
                arrayStride: 28,
                stepMode: 'instance',
                attributes: [
                  { shaderLocation: 0, offset: 0, format: 'float32x2' },
                  { shaderLocation: 1, offset: 8, format: 'float32x4' },
                  { shaderLocation: 2, offset: 24, format: 'float32' },
                ],
              }],
            },
            fragment: { module: modPoint2D, entryPoint: 'fs_main', targets: [{ format, blend: premulBlend }] },
            primitive: { topology: 'triangle-list' },
            depthStencil: { format: 'depth24plus', depthWriteEnabled: false, depthCompare: 'always' },
            multisample: { count: 4 },
          }),
          mesh3D: device.createRenderPipeline({
            layout: layout3D,
            vertex: {
              module: modMesh3D,
              entryPoint: 'vs_main',
              buffers: [{
                arrayStride: 48,
                attributes: [
                  { shaderLocation: 0, offset: 0, format: 'float32x3' },
                  { shaderLocation: 1, offset: 12, format: 'float32x3' },
                  { shaderLocation: 2, offset: 24, format: 'float32x2' },
                  { shaderLocation: 3, offset: 32, format: 'float32x4' },
                ],
              }],
            },
            fragment: { module: modMesh3D, entryPoint: 'fs_main', targets: [{ format, blend: premulBlend }] },
            primitive: { topology: 'triangle-list', cullMode: 'none' },
            depthStencil: { format: 'depth24plus', depthWriteEnabled: true, depthCompare: 'less' },
            multisample: { count: 4 },
          }),
          line3D: device.createRenderPipeline({
            layout: layout3D,
            vertex: {
              module: modLine3D,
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
            fragment: { module: modLine3D, entryPoint: 'fs_main', targets: [{ format, blend: premulBlend }] },
            primitive: { topology: 'triangle-list' },
            depthStencil: { format: 'depth24plus', depthWriteEnabled: false, depthCompare: 'less-equal' },
            multisample: { count: 4 },
          }),
        };

        this.uniform2DBuf = device.createBuffer({ size: 32, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
        this.uniform3DBuf = device.createBuffer({ size: 96, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
        this.bind2D = device.createBindGroup({ layout: bgl2D, entries: [{ binding: 0, resource: { buffer: this.uniform2DBuf } }] });
        this.bind3D = device.createBindGroup({ layout: bgl3D, entries: [{ binding: 0, resource: { buffer: this.uniform3DBuf } }] });

        device.lost.then(() => {
          this.device = null;
          this.pipelines = null;
          this.msaaTex = null;
          this.depthTex = null;
          this.initPromise = null;
        });

        this.compute = await device.createComputePipelineAsync({
          layout: 'auto', compute: { module: device.createShaderModule({ code: CURVE_WGSL }), entryPoint: 'main' },
        }).catch(() => null);
        this.device = device;
        this.format = format;
        this.canvas = canvas;
        this.context = context;
        this.pipelines = pipelines;
        return true;
      } catch {
        this.failed = true;
        return false;
      }
    })();

    return this.initPromise;
  }

  ensureAttachments(w, h) {
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    if (this.texW === w && this.texH === h && this.msaaTex && this.depthTex) return;
    this.msaaTex?.destroy();
    this.depthTex?.destroy();
    this.msaaTex = this.device.createTexture({
      size: [w, h],
      sampleCount: 4,
      format: this.format,
      usage: GPUTextureUsage.RENDER_ATTACHMENT,
    });
    this.depthTex = this.device.createTexture({
      size: [w, h],
      sampleCount: 4,
      format: 'depth24plus',
      usage: GPUTextureUsage.RENDER_ATTACHMENT,
    });
    this.texW = w;
    this.texH = h;
  }

  uploadBuffer(typedArray, usage) {
    const byteLen = Math.max(4, Math.ceil(typedArray.byteLength / 4) * 4);
    const buf = this.device.createBuffer({ size: byteLen, usage: usage | GPUBufferUsage.COPY_DST });
    this.device.queue.writeBuffer(buf, 0, typedArray);
    return buf;
  }

  render2D(geometry, targetCanvas, view, dpr, isDark, hoverPoint = null) {
    const w = targetCanvas.width;
    const h = targetCanvas.height;
    this.ensureAttachments(w, h);

    const uData = new Float32Array([w, h, dpr, view.edgeFade ? 1 : 0, 0, 0, 0, 0]);
    this.device.queue.writeBuffer(this.uniform2DBuf, 0, uData);

    const tempBuffers = [];
    const encoder = this.device.createCommandEncoder();
    const curves = geometry.gpuCurves?.length && this.compute
      ? dispatchCurves(this.device, this.compute, encoder, geometry, view, tempBuffers) : null;
    if (!curves && geometry.fallback) geometry = geometry.fallback();
    const resolveTarget = this.context.getCurrentTexture().createView();
    const pass = encoder.beginRenderPass({
      colorAttachments: [{
        view: this.msaaTex.createView(),
        resolveTarget,
        clearValue: { r: 0, g: 0, b: 0, a: 0 },
        loadOp: 'clear',
        storeOp: 'discard',
      }],
    });

    // 1. Shaded fills (inequalities & definite integrals)
    if (geometry.fillTriangles.length >= 18) {
      const buf = this.uploadBuffer(geometry.fillTriangles, GPUBufferUsage.VERTEX);
      tempBuffers.push(buf);
      pass.setPipeline(this.pipelines.fill2D);
      pass.setBindGroup(0, this.bind2D);
      pass.setVertexBuffer(0, buf);
      pass.draw(geometry.fillTriangles.length / 6);
    }

    // 2. Gridlines & axes
    if (geometry.gridSegments.length >= 10) {
      const buf = this.uploadBuffer(geometry.gridSegments, GPUBufferUsage.VERTEX);
      tempBuffers.push(buf);
      pass.setPipeline(this.pipelines.line2D);
      pass.setBindGroup(0, this.bind2D);
      pass.setVertexBuffer(0, buf);
      pass.draw(6, geometry.gridSegments.length / 10);
    }

    // 3. Mathematical curves & implicit contours
    if (geometry.curveSegments.length >= 10) {
      const buf = this.uploadBuffer(geometry.curveSegments, GPUBufferUsage.VERTEX);
      tempBuffers.push(buf);
      pass.setPipeline(this.pipelines.line2D);
      pass.setBindGroup(0, this.bind2D);
      pass.setVertexBuffer(0, buf);
      pass.draw(6, geometry.curveSegments.length / 10);
    }

    if (curves) {
      pass.setPipeline(this.pipelines.line2D);
      pass.setBindGroup(0, this.bind2D);
      pass.setVertexBuffer(0, curves.output);
      pass.draw(6, curves.count);
    }

    // 4. Points (+ hover trace point if present)
    let pts = geometry.points;
    if (hoverPoint) {
      const merged = new Float32Array(pts.length + 7);
      merged.set(pts, 0);
      merged.set([hoverPoint.nx, hoverPoint.ny, hoverPoint.r, hoverPoint.g, hoverPoint.b, 1, 6.5], pts.length);
      pts = merged;
    }
    if (pts.length >= 7) {
      const buf = this.uploadBuffer(pts, GPUBufferUsage.VERTEX);
      tempBuffers.push(buf);
      pass.setPipeline(this.pipelines.point2D);
      pass.setBindGroup(0, this.bind2D);
      pass.setVertexBuffer(0, buf);
      pass.draw(6, pts.length / 7);
    }

    pass.end();
    this.device.queue.submit([encoder.finish()]);
    for (const buf of tempBuffers) buf.destroy();

    const ctx = targetCanvas.getContext('2d');
    if (ctx) {
      ctx.clearRect(0, 0, w, h);
      ctx.drawImage(this.canvas, 0, 0, w, h);
      drawLabels2D(ctx, geometry.labels, w, h, dpr, isDark);
    }
  }

  render3D(geometry, targetCanvas, view, dpr, isDark) {
    const w = targetCanvas.width;
    const h = targetCanvas.height;
    this.ensureAttachments(w, h);

    const { mvp, eye } = buildCamera3D(view, w / Math.max(1, h));
    const uData = new Float32Array(24);
    uData.set(mvp, 0);
    uData[16] = eye[0]; uData[17] = eye[1]; uData[18] = eye[2]; uData[19] = 1;
    uData[20] = w; uData[21] = h; uData[22] = dpr; uData[23] = view.edgeFade ? 1 : 0;
    this.device.queue.writeBuffer(this.uniform3DBuf, 0, uData);

    const tempBuffers = [];
    const encoder = this.device.createCommandEncoder();
    const resolveTarget = this.context.getCurrentTexture().createView();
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

    // 1. 3D Lit Surfaces (Z-buffered!)
    if (geometry.surfaces.length > 0) {
      pass.setPipeline(this.pipelines.mesh3D);
      pass.setBindGroup(0, this.bind3D);
      for (const surf of geometry.surfaces) {
        if (!surf.indices.length) continue;
        const vBuf = this.uploadBuffer(surf.vertices, GPUBufferUsage.VERTEX);
        const iBuf = this.uploadBuffer(surf.indices, GPUBufferUsage.INDEX);
        tempBuffers.push(vBuf, iBuf);
        pass.setVertexBuffer(0, vBuf);
        pass.setIndexBuffer(iBuf, 'uint32');
        pass.drawIndexed(surf.indices.length);
      }
    }

    // 2. 3D Axes, Floor Grid, Wireframe, & Space Curves (depth-tested!)
    if (geometry.lines3d.length >= 11) {
      const buf = this.uploadBuffer(geometry.lines3d, GPUBufferUsage.VERTEX);
      tempBuffers.push(buf);
      pass.setPipeline(this.pipelines.line3D);
      pass.setBindGroup(0, this.bind3D);
      pass.setVertexBuffer(0, buf);
      pass.draw(6, geometry.lines3d.length / 11);
    }

    // 3. Projected 3D Points via SDF Point pipeline
    if (geometry.points3d.length > 0) {
      const u2D = new Float32Array([w, h, dpr, 0, 0, 0, 0, 0]);
      this.device.queue.writeBuffer(this.uniform2DBuf, 0, u2D);
      const pts = [];
      for (const p of geometry.points3d) {
        const proj = projectPoint3D(mvp, p.x, p.y, p.z);
        if (proj) pts.push(proj.nx, proj.ny, p.r, p.g, p.b, p.a, p.radius);
      }
      if (pts.length >= 7) {
        const buf = this.uploadBuffer(new Float32Array(pts), GPUBufferUsage.VERTEX);
        tempBuffers.push(buf);
        pass.setPipeline(this.pipelines.point3D);
        pass.setBindGroup(0, this.bind2D);
        pass.setVertexBuffer(0, buf);
        pass.draw(6, pts.length / 7);
      }
    }

    pass.end();
    this.device.queue.submit([encoder.finish()]);
    for (const buf of tempBuffers) buf.destroy();

    const ctx = targetCanvas.getContext('2d');
    if (ctx) {
      ctx.clearRect(0, 0, w, h);
      ctx.drawImage(this.canvas, 0, 0, w, h);
      drawLabels3D(ctx, geometry.axisLabels3d, mvp, w, h, dpr, isDark);
    }
  }
}

const sharedEngine = new GraphWebGpuEngine();

// ---------- Crisp DPR Text Labels ----------

function drawLabels2D(ctx, labels, w, h, dpr, isDark) {
  if (!labels?.length) return;
  ctx.save();
  ctx.font = `600 ${Math.round(10.5 * dpr)}px ui-monospace, SFMono-Regular, Menlo, sans-serif`;
  const textFill = isDark ? 'rgba(226, 232, 246, 0.78)' : 'rgba(42, 47, 65, 0.72)';
  const halo = isDark ? 'rgba(18, 20, 28, 0.72)' : 'rgba(255, 255, 255, 0.78)';

  for (const label of labels) {
    const px = label.xNorm * w;
    const py = label.yNorm * h;
    ctx.textAlign = label.align || 'center';
    ctx.textBaseline = label.baseline || 'middle';
    ctx.font = label.isAxis
      ? `italic 700 ${Math.round(12 * dpr)}px Georgia, serif`
      : `600 ${Math.round(10.5 * dpr)}px ui-monospace, SFMono-Regular, Menlo, sans-serif`;
    ctx.lineWidth = 3 * dpr;
    ctx.strokeStyle = halo;
    ctx.strokeText(label.text, px, py);
    ctx.fillStyle = textFill;
    ctx.fillText(label.text, px, py);
  }
  ctx.restore();
}

function drawLabels3D(ctx, labels, mvp, w, h, dpr, isDark) {
  if (!labels?.length) return;
  ctx.save();
  ctx.font = `700 ${Math.round(11 * dpr)}px ui-monospace, SFMono-Regular, Menlo, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const halo = isDark ? 'rgba(18, 20, 28, 0.8)' : 'rgba(255, 255, 255, 0.85)';

  for (const label of labels) {
    const proj = projectPoint3D(mvp, label.x, label.y, label.z);
    if (!proj) continue;
    const px = (proj.nx * 0.5 + 0.5) * w;
    const py = (0.5 - proj.ny * 0.5) * h;
    if (px < 12 || px > w - 12 || py < 10 || py > h - 10) continue;
    ctx.font = `${label.tick ? 600 : 700} ${Math.round((label.tick ? 9.5 : 11) * dpr)}px ui-monospace, SFMono-Regular, Menlo, sans-serif`;
    ctx.lineWidth = 3 * dpr;
    ctx.strokeStyle = halo;
    ctx.strokeText(label.text, px, py);
    ctx.fillStyle = label.color || (isDark ? '#e2e8f6' : '#2a2f41');
    ctx.fillText(label.text, px, py);
  }
  ctx.restore();
}

// ---------- Software Canvas2D Fallback (when host browser lacks WebGPU) ----------

function renderFallback2D(geometry, targetCanvas, view, dpr, isDark, hoverPoint = null) {
  const ctx = targetCanvas.getContext('2d');
  if (!ctx) return;
  const w = targetCanvas.width, h = targetCanvas.height;
  ctx.clearRect(0, 0, w, h);

  const sx = nx => (nx * 0.5 + 0.5) * w;
  const sy = ny => (0.5 - ny * 0.5) * h;
  const rgba = (r, g, b, a) => `rgba(${Math.round(r * 255)},${Math.round(g * 255)},${Math.round(b * 255)},${a})`;

  // Fills
  const fills = geometry.fillTriangles;
  for (let i = 0; i < fills.length; i += 18) {
    ctx.beginPath();
    ctx.moveTo(sx(fills[i]), sy(fills[i + 1]));
    ctx.lineTo(sx(fills[i + 6]), sy(fills[i + 7]));
    ctx.lineTo(sx(fills[i + 12]), sy(fills[i + 13]));
    ctx.closePath();
    ctx.fillStyle = rgba(fills[i + 2], fills[i + 3], fills[i + 4], fills[i + 5]);
    ctx.fill();
  }

  // Segments helper
  const drawSegs = segs => {
    ctx.lineCap = 'round';
    for (let i = 0; i < segs.length; i += 10) {
      const dash = segs[i + 9];
      ctx.setLineDash(dash === 1 ? [6 * dpr, 4 * dpr] : dash === 2 ? [2 * dpr, 4 * dpr] : []);
      ctx.strokeStyle = rgba(segs[i + 4], segs[i + 5], segs[i + 6], segs[i + 7]);
      ctx.lineWidth = segs[i + 8] * dpr;
      ctx.beginPath();
      ctx.moveTo(sx(segs[i]), sy(segs[i + 1]));
      ctx.lineTo(sx(segs[i + 2]), sy(segs[i + 3]));
      ctx.stroke();
    }
    ctx.setLineDash([]);
  };

  drawSegs(geometry.gridSegments);
  drawSegs(geometry.curveSegments);

  // Points
  const pts = geometry.points;
  for (let i = 0; i < pts.length; i += 7) {
    ctx.beginPath();
    ctx.arc(sx(pts[i]), sy(pts[i + 1]), pts[i + 6] * dpr, 0, Math.PI * 2);
    ctx.fillStyle = rgba(pts[i + 2], pts[i + 3], pts[i + 4], pts[i + 5]);
    ctx.fill();
    ctx.lineWidth = 1.5 * dpr;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();
  }
  if (hoverPoint) {
    ctx.beginPath();
    ctx.arc(sx(hoverPoint.nx), sy(hoverPoint.ny), 6 * dpr, 0, Math.PI * 2);
    ctx.fillStyle = rgba(hoverPoint.r, hoverPoint.g, hoverPoint.b, 1);
    ctx.fill();
    ctx.lineWidth = 2 * dpr;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();
  }

  drawLabels2D(ctx, geometry.labels, w, h, dpr, isDark);
}

function renderFallback3D(geometry, targetCanvas, view, dpr, isDark) {
  const ctx = targetCanvas.getContext('2d');
  if (!ctx) return;
  const w = targetCanvas.width, h = targetCanvas.height;
  ctx.clearRect(0, 0, w, h);

  const { mvp, eye } = buildCamera3D(view, w / Math.max(1, h));
  const sx = nx => (nx * 0.5 + 0.5) * w;
  const sy = ny => (0.5 - ny * 0.5) * h;

  // Painter's algorithm sort for fallback 3D triangles
  const drawList = [];
  for (const surf of geometry.surfaces) {
    const v = surf.vertices, idx = surf.indices;
    for (let i = 0; i < idx.length; i += 3) {
      const a = idx[i] * 12, b = idx[i + 1] * 12, c = idx[i + 2] * 12;
      const p0 = projectPoint3D(mvp, v[a], v[a + 1], v[a + 2]);
      const p1 = projectPoint3D(mvp, v[b], v[b + 1], v[b + 2]);
      const p2 = projectPoint3D(mvp, v[c], v[c + 1], v[c + 2]);
      if (!p0 || !p1 || !p2) continue;
      const depth = (p0.nz + p1.nz + p2.nz) / 3;
      let nx = (v[a + 3] + v[b + 3] + v[c + 3]) / 3;
      let ny = (v[a + 4] + v[b + 4] + v[c + 4]) / 3;
      let nz = (v[a + 5] + v[b + 5] + v[c + 5]) / 3;
      const vx = eye[0] - v[a], vy = eye[1] - v[a + 1], vz = eye[2] - v[a + 2];
      if (nx * vx + ny * vy + nz * vz < 0) { nx = -nx; ny = -ny; nz = -nz; }
      const shade = 0.36 + 0.64 * Math.max(0, (nx * 0.56 + ny * 0.38 + nz * 0.73));
      const r = Math.min(255, Math.round(v[a + 8] * shade * 255));
      const g = Math.min(255, Math.round(v[a + 9] * shade * 255));
      const bl = Math.min(255, Math.round(v[a + 10] * shade * 255));
      drawList.push({ depth, p0, p1, p2, fill: `rgba(${r},${g},${bl},${v[a + 11]})` });
    }
  }
  drawList.sort((a, b) => b.depth - a.depth);

  // Floor/axis lines behind
  const lines = geometry.lines3d;
  for (let i = 0; i < lines.length; i += 11) {
    const p0 = projectPoint3D(mvp, lines[i], lines[i + 1], lines[i + 2]);
    const p1 = projectPoint3D(mvp, lines[i + 3], lines[i + 4], lines[i + 5]);
    if (!p0 || !p1) continue;
    ctx.strokeStyle = `rgba(${Math.round(lines[i + 6] * 255)},${Math.round(lines[i + 7] * 255)},${Math.round(lines[i + 8] * 255)},${lines[i + 9]})`;
    ctx.lineWidth = lines[i + 10] * dpr;
    ctx.beginPath();
    ctx.moveTo(sx(p0.nx), sy(p0.ny));
    ctx.lineTo(sx(p1.nx), sy(p1.ny));
    ctx.stroke();
  }

  for (const tri of drawList) {
    ctx.beginPath();
    ctx.moveTo(sx(tri.p0.nx), sy(tri.p0.ny));
    ctx.lineTo(sx(tri.p1.nx), sy(tri.p1.ny));
    ctx.lineTo(sx(tri.p2.nx), sy(tri.p2.ny));
    ctx.closePath();
    ctx.fillStyle = tri.fill;
    ctx.fill();
  }

  for (const p of geometry.points3d || []) {
    const proj = projectPoint3D(mvp, p.x, p.y, p.z);
    if (!proj) continue;
    ctx.beginPath();
    ctx.arc(sx(proj.nx), sy(proj.ny), p.radius * dpr, 0, Math.PI * 2);
    ctx.fillStyle = `rgba(${Math.round(p.r * 255)},${Math.round(p.g * 255)},${Math.round(p.b * 255)},${p.a})`;
    ctx.fill();
    ctx.lineWidth = 1.5 * dpr;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();
  }

  drawLabels3D(ctx, geometry.axisLabels3d, mvp, w, h, dpr, isDark);
}

/**
 * Renders 2D or 3D mathematical graph geometry onto `targetCanvas` using native
 * hardware WebGPU (with automatic Canvas2D fallback if unavailable).
 * Returns `'webgpu'` or `'canvas2d'`.
 */
export async function renderGraphToCanvas(geometry, targetCanvas, view, { dpr = 1, isDark = false, hoverPoint = null, isCancelled = () => false } = {}) {
  if (!geometry || !targetCanvas || targetCanvas.width < 2 || targetCanvas.height < 2) return 'none';
  const gpuReady = await sharedEngine.ensureReady();
  if (isCancelled()) return 'none';
  if (gpuReady) {
    try {
      if (geometry.mode === '3d') {
        sharedEngine.render3D(geometry, targetCanvas, view, dpr, isDark);
      } else {
        sharedEngine.render2D(geometry, targetCanvas, view, dpr, isDark, hoverPoint);
      }
      return 'webgpu';
    } catch {
      // Fallback gracefully if a single frame fails (e.g. context lost mid-frame)
    }
  }
  if (geometry.mode === '3d') {
    renderFallback3D(geometry, targetCanvas, view, dpr, isDark);
  } else {
    renderFallback2D(geometry.fallback?.() ?? geometry, targetCanvas, view, dpr, isDark, hoverPoint);
  }
  return 'canvas2d';
}
