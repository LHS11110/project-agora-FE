import test from 'node:test';
import assert from 'node:assert/strict';
import { animationPose, gpuAnimatable, GpuAnimations } from '../src/canvas/portfolio/gpuAnimation.js';
import { MoveGroups, groupOffset } from '../src/canvas/wgpu/moveGroups.js';
import { itemSnapshot, changeItems } from '../src/canvas/itemSnapshots.js';
import SceneViewModel from '../src/canvas/SceneViewModel.js';
import { writeObjectVisibilityPatch } from '../src/canvas/styling/objectStyleModel.js';

const config = (effect, extra = {}) => ({ effect, duration: 1000, delay: 0, loop: false, easing: 'linear', distance: 40, ...extra });
const playing = (item, effect, extra = {}, runId = 'run-1') => ({ ...item, animation: config(effect, extra), animationPlayback: { runId, action: 'play', startedAt: 0, config: config(effect, extra) } });
const shape = { kind: 'shape', shapeType: 'rectangle', x: .1, y: .1, width: .1, height: .1, fill: '#ff0000' };
const close = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);

test('poses follow the DOM keyframes, easing, delay and loop', () => {
  const fade = animationPose(config('fade'), 250);
  close(fade.alpha, .25); assert.equal(fade.scale, 1); assert.equal(fade.dx, 0);
  const slide = animationPose(config('slide-up'), 500);
  close(slide.dy, 20); close(slide.alpha, .5);
  close(animationPose(config('slide-left'), 0).dx, 40);
  const zoom = animationPose(config('zoom'), 500);
  close(zoom.scale, .9);
  // Three keyframes: the middle one at half way.
  close(animationPose(config('pulse'), 500).scale, 1.08);
  close(animationPose(config('float'), 250).dy, -20);
  close(animationPose(config('spin'), 250).turn, Math.PI / 2);
  assert.equal(animationPose(config('fade'), 250).turn, 0);
  // fill "backwards": the first keyframe through the delay.
  close(animationPose(config('fade', { delay: 300 }), 100).alpha, 0);
  close(animationPose(config('fade', { delay: 300 }), 800).alpha, .5);
  // One run ends; a loop goes on.
  assert.equal(animationPose(config('fade'), 1000), null);
  close(animationPose(config('fade', { loop: true }), 2250).alpha, .25);
  // An eased run is not linear but ends where the linear one does.
  const eased = animationPose(config('fade', { easing: 'ease-in-out' }), 250).alpha;
  assert.ok(eased < .25 && eased > 0);
  close(animationPose(config('fade', { easing: 'ease-in-out' }), 999.9).alpha, 1);
});

test('the GPU plays plain and captured objects; reveals, live content and scaled or turned strokes stay DOM', () => {
  assert.equal(gpuAnimatable(playing(shape, 'fade')), true);
  assert.equal(gpuAnimatable(playing(shape, 'spin')), true);
  assert.equal(gpuAnimatable(shape), false);
  assert.equal(gpuAnimatable(playing({ ...shape, ...writeObjectVisibilityPatch(shape, { hidden: true, revealAfterAnimation: true }) }, 'fade')), false);
  // Captured at rest (the capture host has no animation context), then posed.
  assert.equal(gpuAnimatable(playing({ kind: 'note', x: 0, y: 0, width: .1, height: .1, text: 'hi' }, 'fade')), true);
  assert.equal(gpuAnimatable(playing({ kind: 'link', mediaType: 'video', x: 0, y: 0, width: .1, height: .1 }, 'fade')), false);
  const stroke = { kind: 'stroke', points: [{ x: .1, y: .1 }, { x: .2, y: .2 }], color: '#000', size: 2 };
  assert.equal(gpuAnimatable(playing(stroke, 'float')), true);
  assert.equal(gpuAnimatable(playing(stroke, 'zoom')), false);
  assert.equal(gpuAnimatable(playing(stroke, 'spin')), false);
});

test('a GPU-only scene draws a GPU-played object at rest instead of in the DOM', () => {
  const scene = new SceneViewModel();
  scene.only = { paint: new Set(), handover: new Set() }; scene.gpu = null;
  assert.equal(scene.animates(playing(shape, 'fade')), false);
  assert.equal(scene.animates(playing(shape, 'spin')), false);
  scene.only = null;
  assert.equal(scene.animates(playing(shape, 'fade')), true);
});

test('one playback is one posed group, moved by its pose', () => {
  // Playbacks start on this client's clock (playbackStart), so the test clock runs from it.
  const base = Date.now(); let clock = base; const frames = [];
  const groups = new MoveGroups();
  const player = new GpuAnimations(groups, { now: () => clock, request: fn => frames.push(fn), cancel: () => {} });
  // The first sight of a playback starts it on this client (playbackStart).
  const items = itemSnapshot({ a: playing(shape, 'slide-up', {}, 'run-pose'), b: playing(shape, 'slide-up', {}, 'run-pose'), c: shape });
  player.update(items);
  assert.equal(groups.list.length, 1);
  const [group] = groups.list;
  assert.deepEqual([...group.ids].sort(), ['a', 'b']);
  assert.ok(group.slot >= 2);
  close(groupOffset(group, null, { width: 1600, height: 1000 }).dy, 40, .5);
  clock = base + 500; frames.shift()();
  close(groups.list[0].pose.dy, 20, .5); close(groups.list[0].pose.alpha, .5, .02);
  // Same members: the same set, so the GPU is not re-tagged.
  const before = groups.list[0].ids;
  player.update(changeItems(items, { c: { ...shape, x: .3 } }));
  assert.equal(groups.list[0].ids, before);
  // Over: the group goes and the objects rest.
  clock = base + 1100; frames.shift()();
  assert.equal(groups.list.length, 0);
  player.stop();
});

test('a posed group sets style; a stopped player lets its groups go', () => {
  const groups = new MoveGroups();
  assert.equal(groups.pose('p', new Set(['a']), { dx: 1, dy: 2, scale: .5, alpha: .25 }), true);
  const version = groups.version;
  groups.pose('p', groups.list[0].ids, { dx: 3, dy: 2, scale: .5, alpha: .25 });
  assert.equal(groups.version, version);
  assert.deepEqual(groupOffset(groups.list[0], { x: 0, y: 0 }, { width: 1600, height: 1000 }), { dx: 3, dy: 2 });
  const player = new GpuAnimations(groups, { now: () => Date.now(), request: () => 1, cancel: () => {} });
  player.update(itemSnapshot({ a: playing(shape, 'fade', { loop: true }, 'run-stop') }));
  assert.equal(groups.list.length, 2);
  player.stop();
  assert.deepEqual(groups.list.map(g => g.key), ['p']);
});
