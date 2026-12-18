import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CAD_PRESETS,
  CAD_ROLE,
  CAD_SHAPE_CATALOG,
  createCadShape,
  isCadObject,
  newCadObject,
  normalizeCadShape,
  normalizeCadView,
  validCadItem,
} from '../src/canvas/cad/cadModel.js';
import {
  alignShapes,
  computeShapeWorldBounds,
  dropShapesToWorkplane,
  duplicateShapes,
  evaluateCadScene,
  exportSceneToOBJ,
  exportSceneToSTL,
  groupShapes,
  mirrorShapes,
  ungroupShapes,
} from '../src/canvas/cad/cadCsgEngine.js';
import {
  CAD_VIEW_PRESETS,
  buildCadCamera,
  computeSelectionGizmos,
  fitCadViewToBounds,
  hitTestCadGizmo,
  orbitCadView,
  pickCadShape,
  projectCadPoint,
  screenToRay,
  zoomCadView,
} from '../src/canvas/cad/cadNavigation.js';
import {
  CAD_HOLE_WGSL,
  CAD_LINE_WGSL,
  CAD_SOLID_WGSL,
  WORKPLANE_WGSL,
} from '../src/canvas/cad/cadWebGpuRenderer.js';
import { buildCreatedObject } from '../src/canvas/objectCreation.js';
import { canUseGpuObject } from '../src/canvas/gpuObjects/gpuObjectStore.js';
import { planManifest } from '../src/canvas/asCode/manifest.js';

test('all 12 Tinkercad primitive shapes generate valid closed 3D meshes resting flush on Z=0', () => {
  assert.equal(CAD_SHAPE_CATALOG.length, 12);
  for (const entry of CAD_SHAPE_CATALOG) {
    const shape = createCadShape(entry.type, { pos: [0, 0, 0] });
    const evaluated = evaluateCadScene([shape]);
    assert.equal(evaluated.items.length, 1, entry.type);
    const mesh = evaluated.items[0];
    assert.ok(mesh.triangleCount >= 4, `${entry.type} has triangles`);
    for (let i = 0; i < mesh.vertices.length; i++) {
      assert.ok(Number.isFinite(mesh.vertices[i]), `${entry.type} vertex ${i} is finite`);
    }
    assert.ok(Math.abs(mesh.bounds.minZ) < 0.5, `${entry.type} rests on Z=0 (got ${mesh.bounds.minZ})`);
    assert.ok(mesh.bounds.maxZ > 1, `${entry.type} has positive height`);
  }
  // Chamfered box bevel also produces valid manifold geometry
  const beveled = createCadShape('box', { size: [30, 20, 10], params: { bevel: 2 } });
  const evalBevel = evaluateCadScene([beveled]);
  assert.ok(evalBevel.items[0].triangleCount > 12, 'beveled box has extra chamfer faces');
});

test('BSP CSG boolean grouping subtracts hole primitives and ungroups non-destructively', () => {
  const plate = createCadShape('box', { id: 'plate', pos: [0, 0, 0], size: [40, 30, 10], color: '#3498db' });
  const hole = createCadShape('cylinder', { id: 'hole', mode: 'hole', pos: [0, 0, -2], size: [12, 12, 14], params: { sides: 16 } });

  const grouped = groupShapes([plate, hole], ['plate', 'hole']);
  assert.ok(grouped);
  assert.equal(grouped.shapes.length, 1);
  assert.equal(grouped.shapes[0].type, 'group');
  assert.equal(grouped.shapes[0].children.length, 2);

  const evalPlain = evaluateCadScene([plate]);
  const evalCsg = evaluateCadScene(grouped.shapes);
  assert.equal(evalCsg.items.length, 1);
  assert.ok(
    evalCsg.items[0].triangleCount > evalPlain.items[0].triangleCount,
    'subtracting a cylinder hole adds internal bore geometry',
  );
  // Bounding box stays bounded by the solid plate
  assert.ok(evalCsg.items[0].bounds.maxZ <= 10.1 && evalCsg.items[0].bounds.minZ >= -0.1);

  const ungrouped = ungroupShapes(grouped.shapes, [grouped.shapes[0].id]);
  assert.ok(ungrouped);
  assert.equal(ungrouped.shapes.length, 2);
  assert.ok(ungrouped.shapes.some(s => s.mode === 'hole' && s.type === 'cylinder'));
  assert.ok(ungrouped.shapes.some(s => s.mode === 'solid' && s.type === 'box'));
});

test('Tinkercad Align, Mirror, Drop to Workplane, and Duplicate operations work accurately', () => {
  const a = createCadShape('box', { id: 'a', pos: [-20, -10, 5], size: [10, 10, 10] });
  const b = createCadShape('box', { id: 'b', pos: [20, 15, 12], size: [20, 10, 20] });

  // Align X max -> both maxX equal 30
  const aligned = alignShapes([a, b], ['a', 'b'], 'x', 'max');
  const bA = computeShapeWorldBounds(aligned[0]);
  const bB = computeShapeWorldBounds(aligned[1]);
  assert.ok(Math.abs(bA.maxX - bB.maxX) < 0.05);

  // Drop to Workplane Z=0
  const dropped = dropShapesToWorkplane([a, b], ['a', 'b'], 0);
  assert.ok(Math.abs(computeShapeWorldBounds(dropped[0]).minZ) < 0.05);
  assert.ok(Math.abs(computeShapeWorldBounds(dropped[1]).minZ) < 0.05);

  // Mirror across X
  const mirrored = mirrorShapes([a], ['a'], 'x');
  assert.equal(mirrored[0].mirror[0], true);
  assert.ok(evaluateCadScene(mirrored).items[0].triangleCount >= 12);

  // Duplicate
  const duped = duplicateShapes([a], ['a'], 1);
  assert.equal(duped.shapes.length, 2);
  assert.notEqual(duped.shapes[0].id, duped.shapes[1].id);
});

test('3D camera (perspective & ortho), ray picking, and Tinkercad gizmo hit-testing work accurately', () => {
  const box = createCadShape('box', { id: 'center', pos: [0, 0, 0], size: [24, 24, 24] });
  const evaluated = evaluateCadScene([box]);

  for (const ortho of [false, true]) {
    const view = normalizeCadView({ ...CAD_VIEW_PRESETS.home, target: [0, 0, 12], distance: 110, ortho });
    const cam = buildCadCamera(view, 4 / 3);
    const centerRay = screenToRay(0.5, 0.5, cam);
    const hit = pickCadShape(evaluated, centerRay);
    assert.ok(hit, `center ray hits cube (ortho=${ortho})`);
    assert.equal(hit.id, 'center');

    const missRay = screenToRay(0.02, 0.02, cam);
    assert.equal(pickCadShape(evaluated, missRay), null);

    // Gizmo hit-test on lift cone projected point
    const gizmos = computeSelectionGizmos(box, evaluated.items[0].bounds, cam);
    assert.ok(gizmos.handles.some(h => h.id === 'lift'));
    assert.ok(gizmos.handles.some(h => h.id === 'height'));
    assert.ok(gizmos.handles.some(h => h.id === 'rotate-z'));
    const lift = gizmos.handles.find(h => h.id === 'lift');
    const proj = projectCadPoint(cam.mvp, lift.pos[0], lift.pos[1], lift.pos[2]);
    const hitHandle = hitTestCadGizmo(gizmos, cam.mvp, (proj.nx * 0.5 + 0.5) * 400, (0.5 - proj.ny * 0.5) * 300, 400, 300);
    assert.equal(hitHandle?.id, 'lift');
  }

  const orbited = orbitCadView(normalizeCadView({}), 40, -20);
  const zoomed = zoomCadView(orbited, 0.8);
  assert.ok(zoomed.distance < orbited.distance);
  const fitted = fitCadViewToBounds(zoomed, evaluated.items[0].bounds);
  assert.ok(Number.isFinite(fitted.distance));
});

test('STL and OBJ exporters emit valid 3D mesh geometry and skip ungrouped hole volumes', () => {
  const solid = createCadShape('box', { id: 's', pos: [0, 0, 0], size: [20, 20, 10] });
  const hole = createCadShape('cylinder', { id: 'h', mode: 'hole', pos: [30, 0, 0], size: [10, 10, 10] });
  const evaluated = evaluateCadScene([solid, hole]);

  const stl = exportSceneToSTL(evaluated, 'test_part');
  assert.ok(stl.startsWith('solid test_part'));
  assert.ok(stl.includes('facet normal'));
  assert.ok(stl.endsWith('endsolid test_part'));
  assert.equal((stl.match(/endfacet/g) || []).length, 12, 'only solid box triangles exported');

  const obj = exportSceneToOBJ(evaluated, 'test_part');
  assert.ok(obj.includes('\nv '));
  assert.ok(obj.includes('\nvn '));
  assert.ok(obj.includes('\nf '));
  assert.equal((obj.match(/\nf /g) || []).length, 12);
});

test('WebGPU WGSL shaders, canvas creation, GPU-object eligibility, and manifest validation pass', () => {
  for (const shader of [WORKPLANE_WGSL, CAD_SOLID_WGSL, CAD_HOLE_WGSL, CAD_LINE_WGSL]) {
    assert.ok(shader.includes('@vertex') && shader.includes('@fragment'));
  }

  const { item } = buildCreatedObject('cad-3d', { point: { x: 0.5, y: 0.5 }, dragged: false });
  assert.equal(item.runtimeRole, CAD_ROLE);
  assert.equal(isCadObject(item), true);
  assert.equal(canUseGpuObject(item), true, 'idle CAD object is captured onto Canvas WebGPU layer (0 DOM)');
  assert.equal(validCadItem(item), true);

  // All starter presets validate and evaluate cleanly
  for (const preset of CAD_PRESETS) {
    const obj = newCadObject(preset.id);
    const full = { kind: 'shape', shapeType: 'rectangle', runtimeRole: 'cad-3d', x: 0.2, y: 0.2, width: 0.48, height: 0.38, ...obj };
    assert.equal(validCadItem(full), true, `preset ${preset.id} is valid`);
    const plan = planManifest(JSON.stringify({ version: 1, mode: 'merge', items: { cad1: full } }), {}, ['default']);
    assert.equal(plan.creates[0]?.id, 'cad1', `preset ${preset.id} passes manifest validation`);
    assert.ok(evaluateCadScene(obj.cadShapes).items.every(m => m.triangleCount > 0));
  }

  // Rejects invalid CAD payload
  assert.equal(validCadItem({ cadShapes: [{ id: 'bad', type: 'box', size: [-5, 10, 10] }] }), false);
  assert.equal(normalizeCadShape({ type: 'unknown' }).type, 'box');
});
