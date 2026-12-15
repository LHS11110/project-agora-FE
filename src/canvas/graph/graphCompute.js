// Compile a bounded postfix program, never interpolate user text into WGSL.
// One shared pipeline handles edits, zoom and slider changes without recompilation.
const binary = ['+', '-', '*', '/', '^'];
const unary = ['sin', 'cos', 'tan', 'abs', 'sqrt', 'exp', 'ln', 'log', 'floor', 'ceil', 'atan'];
const MAX_OPS = 96;
const HEADER = 13;
const STRIDE = HEADER + MAX_OPS * 2;

export function compileCurve(entry, env) {
  if (!['explicit_y', 'explicit_x'].includes(entry.plotKind) || entry.restriction) return null;
  const variable = entry.plotKind === 'explicit_x' ? 'y' : 'x';
  const code = [];
  function emit(node, depth = 0) {
    if (!node || depth > 24 || code.length >= MAX_OPS * 2) return false;
    let op = 0, value = 0;
    if (node.type === 'Number') value = node.value;
    else if (node.type === 'Symbol') {
      if (node.name === variable) op = 1;
      else value = env.vars[node.name] ?? ({ pi: Math.PI, e: Math.E })[node.name];
    } else if (node.type === 'Binary' && binary.includes(node.op)) {
      if (!emit(node.left, depth + 1) || !emit(node.right, depth + 1)) return false;
      op = 2 + binary.indexOf(node.op);
    } else if (node.type === 'Unary' && node.op === '-') {
      if (!emit(node.arg, depth + 1)) return false;
      op = 7;
    } else if (node.type === 'Call' && unary.includes(node.name) && node.args.length === 1 && !env.funcs[node.name]) {
      if (!emit(node.args[0], depth + 1)) return false;
      op = 8 + unary.indexOf(node.name);
    } else return false;
    if (!Number.isFinite(value) || Math.abs(value) > 1e30 || (value && Math.abs(value) < 1e-30)) return false;
    code.push(op, value);
    return code.length <= MAX_OPS * 2;
  }
  return emit(entry.ast) ? code : null;
}

export const CURVE_WGSL = /* wgsl */ `
@group(0) @binding(0) var<storage, read> data: array<f32>;
@group(0) @binding(1) var<storage, read_write> segments: array<f32>;

fn evaluate(base: u32, x: f32) -> f32 {
  var stack: array<f32, 26>;
  var n = 0u;
  let end = base + ${HEADER}u + 2u * u32(data[base]);
  for (var i = base + ${HEADER}u; i < end; i += 2u) {
    let op = u32(data[i]);
    if (op < 2u) {
      stack[n] = select(data[i+1u], x, op == 1u);
      n++;
      continue;
    }
    let b = stack[n-1u];
    if (op <= 6u) { n--; }
    var a = stack[n-1u];
    switch op {
      case 2u: { a += b; }
      case 3u: { a -= b; }
      case 4u: { a *= b; }
      case 5u: { if (b == 0.0) { return 1e35; } a /= b; }
      case 6u: {
        if ((a < 0.0 && floor(b) != b) || (a == 0.0 && b < 0.0)) { return 1e35; }
        let negative = a < 0.0 && abs(b) % 2.0 == 1.0;
        if (b == 0.0) { a = 1.0; }
        else if (b == 2.0) { a *= a; }
        else if (a != 0.0) { a = select(1.0, -1.0, negative) * pow(abs(a), b); }
      }
      case 7u: { a = -a; }
      case 8u: { a = sin(a); }
      case 9u: { a = cos(a); }
      case 10u: { a = tan(a); }
      case 11u: { a = abs(a); }
      case 12u: { if (a < 0.0) { return 1e35; } a = sqrt(a); }
      case 13u: { a = exp(a); }
      case 14u, 15u: {
        if (a <= 0.0) { return 1e35; }
        a = log(a) * select(1.0, 0.43429448, op == 15u);
      }
      case 16u: { a = floor(a); }
      case 17u: { a = ceil(a); }
      case 18u: { a = atan(a); }
      default: { return 1e35; }
    }
    if (!(abs(a) < 1e34)) { return 1e35; }
    stack[n-1u] = a;
  }
  return stack[0];
}

@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) tid: vec3<u32>) {
  let base = tid.y * ${STRIDE}u;
  let count = u32(data[base+1u]);
  if (tid.x >= count) { return; }
  let t = vec2<f32>(f32(tid.x), f32(tid.x+1u)) / f32(count);
  let x = data[base+2u] + t * data[base+3u];
  let y = vec2<f32>(evaluate(base, x.x), evaluate(base, x.y));
  if (any(abs(y) >= vec2<f32>(1e34))) { return; }
  let v = (y - data[base+4u]) / data[base+5u];
  if (min(v.x,v.y) > 3.0 || max(v.x,v.y) < -2.0) { return; }
  let jump = abs(y.y-y.x);
  if (jump > data[base+5u]*0.72) {
    let mid = evaluate(base, (x.x+x.y)*0.5);
    if (abs(mid-(y.x+y.y)*0.5) > jump*0.35) { return; }
  }
  let offset = (tid.y * count + tid.x) * 10u;
  let flipped = data[base+12u] != 0.0;
  let xs = select(t, v, flipped)*2.0-1.0;
  let ys = select(v, t, flipped)*2.0-1.0;
  segments[offset] = xs.x;
  segments[offset+1u] = ys.x;
  segments[offset+2u] = xs.y;
  segments[offset+3u] = ys.y;
  for (var j = 0u; j < 6u; j++) { segments[offset+4u+j] = data[base+6u+j]; }
}`;

export function dispatchCurves(device, pipeline, encoder, geometry, view, buffers) {
  const { gpuCurves, sampleCount } = geometry;
  const input = new Float32Array(STRIDE * gpuCurves.length);
  gpuCurves.forEach(({ code, rgb, width, dash, flipped }, i) => {
    const x = [view.xMin, view.xMax - view.xMin];
    const y = [view.yMin, view.yMax - view.yMin];
    input.set([code.length / 2, sampleCount, ...(flipped ? y : x), ...(flipped ? x : y),
      ...rgb, 0.96, width, dash, Number(flipped), ...code], i * STRIDE);
  });
  const program = device.createBuffer({ size: input.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
  const count = sampleCount * gpuCurves.length;
  const output = device.createBuffer({ size: count * 40, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.VERTEX });
  buffers.push(program, output);
  device.queue.writeBuffer(program, 0, input);
  const pass = encoder.beginComputePass();
  pass.setPipeline(pipeline);
  pass.setBindGroup(0, device.createBindGroup({
    layout: pipeline.getBindGroupLayout(0),
    entries: [program, output].map((buffer, binding) => ({ binding, resource: { buffer } })),
  }));
  pass.dispatchWorkgroups(Math.ceil(sampleCount / 64), gpuCurves.length);
  pass.end();
  return { output, count };
}
