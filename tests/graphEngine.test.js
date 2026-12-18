import test from 'node:test';
import assert from 'node:assert/strict';
import { parseMathExpression, parseMathStatement, normalizeMathSource } from '../src/canvas/graph/mathParser.js';
import { compileGraphExpressions, evalAst, symbolicDiff, adaptiveIntegrate } from '../src/canvas/graph/mathEngine.js';
import { buildGraphGeometry2D, buildGraphGeometry3D } from '../src/canvas/graph/graphGeometry.js';
import {
  FILL_2D_WGSL,
  LINE_2D_WGSL,
  POINT_2D_WGSL,
  MESH_3D_WGSL,
  LINE_3D_WGSL,
  buildCamera3D,
  projectPoint3D,
} from '../src/canvas/graph/graphWebGpuRenderer.js';
import { orbitGraphView, panGraphView, placeGraphPanel, pointInGraph, zoomGraphView } from '../src/canvas/graph/graphNavigation.js';
import { DEFAULT_GRAPH_VIEW, isGraphObject, newGraphObject, validGraphItem } from '../src/canvas/graph/graphModel.js';
import { buildCreatedObject, isBoxCreationTool } from '../src/canvas/objectCreation.js';
import { canUseGpuObject, isPressable } from '../src/canvas/gpuObjects/gpuObjectStore.js';
import { planManifest } from '../src/canvas/asCode/manifest.js';

const evalFormula = (expr, extraVars = {}, extraFuncs = {}) => {
  const ast = parseMathExpression(expr);
  const env = { vars: { ...extraVars }, funcs: { ...extraFuncs }, derivCache: {} };
  return evalAst(ast, env, Object.create(null));
};

test('parser handles standard syntax, implicit multiplication, Unicode, and LaTeX', () => {
  assert.equal(evalFormula('2x + 3', { x: 4 }), 11);
  assert.equal(evalFormula('(x + 1)(x - 1)', { x: 5 }), 24);
  assert.equal(evalFormula('-x^2', { x: 3 }), -9);
  assert.ok(Math.abs(evalFormula('\\frac{1}{2} + \\sqrt{9} + \\sin(\\frac{\\pi}{2})') - 4.5) < 1e-10);
  assert.equal(evalFormula('|-7| + 4!'), 31);
  assert.equal(normalizeMathSource('x² + 2π'), 'x^(2) + 2 pi');
});

test('arrays, ranges, comprehensions, indexing, filtering, and broadcasting work like Desmos', () => {
  assert.deepEqual(evalFormula('[1, 2, 3, 4]'), [1, 2, 3, 4]);
  assert.deepEqual(evalFormula('[1...5]'), [1, 2, 3, 4, 5]);
  assert.deepEqual(evalFormula('[0, 0.5 ... 2]'), [0, 0.5, 1, 1.5, 2]);
  assert.deepEqual(evalFormula('[k^2 for k = [1...4]]'), [1, 4, 9, 16]);
  assert.equal(evalFormula('L[2]', { L: [10, 20, 30] }), 20);
  assert.deepEqual(evalFormula('L[L > 15]', { L: [10, 20, 5, 30] }), [20, 30]);
  assert.deepEqual(evalFormula('[1, 2, 3] * 2 + 1'), [3, 5, 7]);
  assert.equal(evalFormula('sum([1...10])'), 55);
  assert.equal(evalFormula('mean([2, 4, 6, 8])'), 5);
  assert.equal(evalFormula('median([10, 2, 8, 4])'), 6);
  assert.equal(evalFormula('length([1...7])'), 7);
});

test('conditionals, piecewise braces, chained comparisons, and domain restrictions evaluate accurately', () => {
  const pw = '{x < 0: -x, x < 2: x^2, 4}';
  assert.equal(evalFormula(pw, { x: -3 }), 3);
  assert.equal(evalFormula(pw, { x: 1.5 }), 2.25);
  assert.equal(evalFormula(pw, { x: 5 }), 4);

  // Domain restriction without fallback yields NaN outside domain
  assert.equal(evalFormula('{0 <= x <= 2: x + 1}', { x: 1 }), 2);
  assert.ok(Number.isNaN(evalFormula('{0 <= x <= 2: x + 1}', { x: 3 })));

  // Logical operators, if(), and ternary
  assert.equal(evalFormula('if(x > 0 and x < 5, 10, -10)', { x: 3 }), 10);
  assert.equal(evalFormula('x >= 2 ? 100 : 0', { x: 2 }), 100);
  assert.equal(evalFormula('not(x == 1)', { x: 2 }), 1);

  // Trailing restriction parsed cleanly on equation
  const stmt = parseMathStatement('y = x^2 {-2 <= x <= 2}');
  assert.equal(stmt.kind, 'explicit_y');
  assert.ok(stmt.restriction);
});

test('symbolic & numerical differentiation supports prime, Leibniz, LaTeX, partial, and FTC', () => {
  // Symbolic diff of polynomial & chain rule
  const compiled = compileGraphExpressions([
    { id: 'e1', latex: 'f(x) = x^3 - 3x', visible: true },
    { id: 'e2', latex: "f'(2)", visible: true },
    { id: 'e3', latex: "f''(2)", visible: true },
    { id: 'e4', latex: 'd/dx(sin(x^2))', visible: true },
    { id: 'e5', latex: '\\frac{d}{dx}(x^4)', visible: true },
    { id: 'e6', latex: 'g(x, y) = x^2 * y + y^3', visible: true },
  ], '2d');

  // f'(2) = 3*(4) - 3 = 9, f''(2) = 6*2 = 12
  assert.equal(compiled.parsed[1].readout, '9');
  assert.equal(compiled.parsed[2].readout, '12');

  // Leibniz d/dx(sin(x^2)) at x=1.5 => 2*1.5*cos(2.25)
  const dSinAst = compiled.parsed[3].stmt.expr;
  const val = evalAst(dSinAst, compiled.env, { x: 1.5 });
  assert.ok(Math.abs(val - (3 * Math.cos(2.25))) < 1e-9);

  // Partial derivative ∂/∂x(x^2 * y + y^3) at (3, 2) => 2*3*2 = 12
  const partialAst = parseMathExpression('∂/∂x(x^2 * y + y^3)');
  assert.ok(Math.abs(evalAst(partialAst, compiled.env, { x: 3, y: 2 }) - 12) < 1e-9);

  // Fundamental Theorem of Calculus: d/dx(int(sin(t^2), t, 0, x)) = sin(x^2)
  const ftcAst = parseMathExpression('d/dx(int(sin(t^2), t, 0, x))');
  const ftcSym = symbolicDiff(parseMathExpression('int(sin(t^2), t, 0, x)'), 'x', {});
  assert.ok(ftcSym);
  assert.ok(Math.abs(evalAst(ftcAst, compiled.env, { x: 1.2 }) - Math.sin(1.44)) < 1e-9);
});

test('adaptive Gauss-Kronrod integration handles constant bounds, variable bounds, Unicode/LaTeX, and summations', () => {
  // ∫_0^pi sin(x) dx = 2
  const v1 = evalFormula('int(sin(x), x, 0, pi)');
  assert.ok(Math.abs(v1 - 2) < 1e-6, `Expected 2, got ${v1}`);

  // Unicode ∫_0^1 x^2 dx = 1/3
  const v2 = evalFormula('∫_0^1 x^2 dx');
  assert.ok(Math.abs(v2 - 1 / 3) < 1e-6, `Expected 1/3, got ${v2}`);

  // LaTeX \int_{0}^{2} (3x^2) dx = 8 and \sum_{k=1}^{5} k^2 = 55
  const v3 = evalFormula('\\int_{0}^{2} 3x^2 dx');
  assert.ok(Math.abs(v3 - 8) < 1e-6, `Expected 8, got ${v3}`);
  assert.equal(evalFormula('\\sum_{k=1}^{5} k^2'), 55);
  assert.equal(evalFormula('\\prod_{k=1}^{4} k'), 24);

  // Variable-bound antiderivative F(x) = int(2t, t, 0, x) => F(3) = 9
  const compiled = compileGraphExpressions([
    { id: 'e1', latex: 'F(x) = int(2t, t, 0, x)', visible: true },
    { id: 'e2', latex: 'F(3)', visible: true },
    { id: 'e3', latex: 'Σ_{k=1}^{5} k^2', visible: true },
    { id: 'e4', latex: 'Π_{k=1}^{4} k', visible: true },
  ], '2d');
  assert.ok(Math.abs(Number(compiled.parsed[1].readout) - 9) < 1e-5);
  assert.equal(compiled.parsed[2].readout, '55');
  assert.equal(compiled.parsed[3].readout, '24');

  // Reversed bounds flip sign
  assert.ok(Math.abs(adaptiveIntegrate(x => x, 2, 0) - (-2)) < 1e-7);
});

test('2D geometry sampler builds curves, list families, implicit contours, inequalities, integral shading, and points', () => {
  const compiled = compileGraphExpressions([
    { id: 'e1', latex: 'k = [-1, 0, 1]', color: '#7c5ce6', visible: true },
    { id: 'e2', latex: 'y = sin(x) + k', color: '#7c5ce6', visible: true },
    { id: 'e3', latex: 'x^2 + y^2 <= 4', color: '#2d70b3', visible: true, opacity: 0.25 },
    { id: 'e4', latex: 'int(cos(t), t, 0, pi/2)', color: '#388c46', visible: true },
    { id: 'e5', latex: 'r = 2 + cos(3 * theta)', color: '#c74440', visible: true },
    { id: 'e6', latex: '[(t, t^2) for t = [-1...1]]', color: '#fa7e19', visible: true },
  ], '2d');

  const geom = buildGraphGeometry2D(compiled, DEFAULT_GRAPH_VIEW, 520, 400, false);
  assert.equal(geom.mode, '2d');
  assert.ok(geom.gridSegments.length > 0);
  assert.ok(geom.curveSegments.length > 1000, 'Expected explicit + polar + implicit contour segments');
  assert.ok(geom.fillTriangles.length > 100, 'Expected inequality + definite integral shaded triangles');
  assert.equal(geom.points.length, 3 * 7, 'Expected 3 points from comprehension');
  assert.equal(compiled.parsed[3].readout, '1');
});

test('3D geometry sampler builds explicit surfaces, Marching Tetrahedra implicit surfaces, parametric surfaces & curves', () => {
  const compiled = compileGraphExpressions([
    { id: 'e1', latex: 'z = sin(x) * cos(y)', color: '#7c5ce6', visible: true },
    { id: 'e2', latex: 'x^2 + y^2 + z^2 = 4', color: '#2d70b3', visible: true },
    { id: 'e3', latex: '(2 * cos(t), 2 * sin(t), t / 2)', color: '#fa7e19', visible: true },
    { id: 'e4', latex: '(1, 1, 1)', color: '#c74440', visible: true },
  ], '3d');

  const view3d = { ...DEFAULT_GRAPH_VIEW, xMin: -4, xMax: 4, yMin: -4, yMax: 4, zMin: -3, zMax: 3, surfaceQuality: 'fast' };
  const geom = buildGraphGeometry3D(compiled, view3d, false);
  assert.equal(geom.mode, '3d');
  assert.equal(geom.surfaces.length, 2, 'Expected explicit surface + implicit sphere mesh');
  assert.ok(geom.surfaces[0].indices.length > 100);
  assert.ok(geom.surfaces[1].indices.length > 100, 'Marching Tetrahedra sphere should generate triangles');
  assert.ok(geom.lines3d.length > 300, 'Expected 3D axes, floor grid, and parametric space curve');
  assert.equal(geom.points3d.length, 1);

  // Verify 3D projection camera & WGSL shaders are defined
  const { mvp } = buildCamera3D(view3d, 1.3);
  const originProj = projectPoint3D(mvp, 0, 0, 0);
  assert.ok(originProj && Math.abs(originProj.nx) < 1e-4 && Math.abs(originProj.ny) < 1e-4);
  for (const wgsl of [FILL_2D_WGSL, LINE_2D_WGSL, POINT_2D_WGSL, MESH_3D_WGSL, LINE_3D_WGSL]) {
    assert.match(wgsl, /@vertex/);
    assert.match(wgsl, /@fragment/);
  }
});

test('Canvas graph object creation is frameless, WebGPU-eligible, and validated by manifest', () => {
  assert.equal(isBoxCreationTool('graph'), true);
  const created = buildCreatedObject('graph', { x: 0.5, y: 0.5 }, { permission: 'default' });
  assert.ok(created.item);
  assert.equal(isGraphObject(created.item), true);
  assert.equal(created.item.runtimeRole, 'graph');
  assert.equal(created.item.shadowEnabled, false, 'Graph object defaults to frameless with no box shadow');
  assert.equal(validGraphItem(created.item), true);
  assert.equal(canUseGpuObject(created.item), true);
  assert.equal(isPressable(created.item), true);

  assert.doesNotThrow(() => planManifest(JSON.stringify({
    version: 1,
    items: {
      g1: { ...created.item, x: 0.1, y: 0.1, width: 0.46, height: 0.36 },
    },
  }), {}, 'default'));

  assert.throws(() => planManifest(JSON.stringify({
    version: 1,
    items: {
      badGraph: { ...created.item, graphMode: '5d', x: 0.1, y: 0.1, width: 0.46, height: 0.36 },
    },
  }), {}, 'default'), /수식 그래프/);

  assert.throws(() => planManifest(JSON.stringify({
    version: 1,
    items: {
      wrongRole: {
        kind: 'shape',
        shapeType: 'rectangle',
        runtimeRole: 'terminal',
        ...newGraphObject('2d'),
        x: 0.1, y: 0.1, width: 0.4, height: 0.3,
      },
    },
  }), {}, 'default'), /수식 그래프/);
});

test('WebGPU curve programs skip CPU sampling and retain hover and fallback geometry', () => {
  const compiled = compileGraphExpressions(['a=2', 'y=a*sin(x)+x^2', 'x=3y'].map((latex, id) => ({
    id: String(id), latex, visible: true,
  })));
  const gpu = buildGraphGeometry2D(compiled, DEFAULT_GRAPH_VIEW, 500, 400, false, true);
  assert.deepEqual(gpu.gpuCurves.map(c => c.flipped), [false, true]);
  assert.equal(gpu.curveSegments.length, 0);
  assert.deepEqual(gpu.hitCurves[0].sample(1, 0), [1, 2 * Math.sin(1) + 1]);
  assert.deepEqual(gpu.hitCurves[1].sample(0, 2), [6, 2]);
  assert.ok(gpu.fallback().curveSegments.length > 0);
});

test('complex and oversized expressions stay on the CPU alongside accelerated curves', () => {
  const compiled = compileGraphExpressions(['y=cos(x)', 'y={x<0:-x,x}', 'y=x+[1,2]', 'y=x' + '+1'.repeat(100)]
    .map((latex, id) => ({ id: String(id), latex, visible: true })));
  const mixed = buildGraphGeometry2D(compiled, DEFAULT_GRAPH_VIEW, 500, 400, false, true);
  assert.equal(mixed.gpuCurves.length, 1);
  assert.ok(mixed.curveSegments.length > 0);
  assert.equal(mixed.fallback().gpuCurves.length, 0);
});

const navView = { ...DEFAULT_GRAPH_VIEW, xMin: -5, xMax: 5, yMin: -4, yMax: 4, zMin: -3, zMax: 3, yaw: 0.72, pitch: 0.56, distance: 15 };
const near = (a, b, e = 1e-6) => assert.ok(Math.abs(a - b) < e, `${a} is not ${b}`);

test('dragging a graph moves the coordinates with the pointer in 2D and 3D', () => {
  const flat = panGraphView(navView, '2d', 100, 40, 500, 400);
  near(flat.xMin, -7); near(flat.xMax, 3); near(flat.yMin, -3.2); near(flat.yMax, 4.8);

  // In 3D the point that was under the pointer is under it afterwards.
  for (const view of [navView, { ...navView, yaw: 0, pitch: 0.9 }, { ...navView, yaw: 2.4, pitch: -0.7 }]) {
    const width = 480, height = 360, { mvp } = buildCamera3D(view, width / height), next = panGraphView(view, '3d', 6, 4, width, height);
    const onScreen = v => { const p = projectPoint3D(mvp, -(v.xMax + v.xMin) / (v.xMax - v.xMin), -(v.yMax + v.yMin) / (v.yMax - v.yMin), 0); return [(p.nx + 1) / 2 * width, (1 - p.ny) / 2 * height]; };
    const from = onScreen(view), to = onScreen(next);
    near(to[0] - from[0], 6, 0.4); near(to[1] - from[1], 4, 0.4);
    near(next.xMax - next.xMin, 10); near(next.zMax - next.zMin, 6);
  }
});

test('zooming keeps the point under the pointer, keeps proportions and can be undone', () => {
  const closer = zoomGraphView(navView, '2d', 0.5, { u: 0.25, v: 0.25 });
  near(closer.xMax - closer.xMin, 5); near(closer.xMin + 0.25 * 5, -2.5); near(closer.yMax - 0.25 * 4, 2);
  assert.equal(closer.zMin, navView.zMin);
  let view = navView;
  for (let i = 0; i < 12; i++) { const next = zoomGraphView(view, '3d', 0.75); assert.ok(next.xMax - next.xMin < view.xMax - view.xMin); view = next; }
  near((view.xMax - view.xMin) / (view.zMax - view.zMin), 10 / 6);
  for (let i = 0; i < 12; i++) view = zoomGraphView(view, '3d', 1 / 0.75);
  near(view.xMin, -5); near(view.zMax, 3);
  for (let i = 0; i < 200; i++) view = zoomGraphView(view, '2d', 0.5);
  assert.ok(view.xMax > view.xMin && view.yMax > view.yMin);
  for (let i = 0; i < 200; i++) view = zoomGraphView(view, '2d', 2);
  assert.ok(view.xMax <= 1e6 && view.xMin >= -1e6);
  assert.ok(validGraphItem({ kind: 'shape', runtimeRole: 'graph', graphMode: '2d', graphExpressions: [], graphView: view }));
});

test('turning a graph passes through 0 and pointer positions follow the object', () => {
  const turned = orbitGraphView({ ...navView, yaw: 0.1 }, 10, -56);
  near(turned.yaw, 0); near(turned.pitch, 0);
  // A camera at exactly 0 stays there instead of jumping to the default.
  assert.notDeepEqual([...buildCamera3D(turned, 1).mvp], [...buildCamera3D(navView, 1).mvp]);
  const element = { offsetWidth: 200, offsetHeight: 100, getBoundingClientRect: () => ({ left: 100, top: 50, width: 200, height: 400 }) };
  const at = pointInGraph({ clientX: 200, clientY: 250 }, element, 90);
  near(at.x, 100); near(at.y, 50);
  near(pointInGraph({ clientX: 200, clientY: 450 }, element, 90).x, 200);
});

test('the editor goes where there is room and never leaves the page', () => {
  const area = { left: 10, right: 1000, top: 80, bottom: 800 }, size = { width: 300, height: 400 };
  assert.deepEqual(placeGraphPanel({ left: 100, right: 500, top: 200 }, size, area), { left: 512, top: 200 });
  assert.equal(placeGraphPanel({ left: 500, right: 900, top: 200 }, size, area).left, 188);
  assert.deepEqual(placeGraphPanel({ left: 20, right: 990, top: -50 }, size, area), { left: 700, top: 80 });
  assert.equal(placeGraphPanel({ left: 100, right: 500, top: 700 }, size, area).top, 400);
});

test('2D expressions are drawn in 3D as well', () => {
  const draw = latex => buildGraphGeometry3D(compileGraphExpressions([].concat(latex).map((text, i) => ({ id: 'e' + i, latex: text, color: '#7c5ce6', visible: true })), '3d'), { ...navView, showGrid: false, showAxes: false, showLabels: false }, false);
  for (const latex of ['f(x) = sin(x)', 'y = x^2', 'x = y^2', 'r = 2 + cos(theta)', 'x^2 + y^2 + z^2 < 4']) assert.ok(draw(latex).surfaces.length, latex);
  assert.ok(draw('(cos(t), sin(t))').lines3d.length);
  assert.equal(draw('(1, 2)').points3d.length, 1);
  for (const preset of [['f(x) = sin(x) + 0.35cos(2x)', "y = f'(x)", 'int(f(t), t, 0, pi)']]) assert.ok(draw(preset).surfaces.length >= 3);
  for (const { vertices } of draw(['y = tan(x)', 'y = 1/x']).surfaces) assert.ok(vertices.every(Number.isFinite));
});
