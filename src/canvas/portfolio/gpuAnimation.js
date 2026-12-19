import ItemSubset from '../ItemSubset.js';
import { hasRenderedAnimation, playbackStart } from './portfolioModel.js';
import { readObjectVisibility } from '../styling/objectStyleModel.js';
import { isRasterImage, isVectorItem } from '../vectorHitTest.js';
import { isRasterContent as isRasterText } from '../plainTextRaster.js';
import { canUseGpuObject } from '../gpuObjects/gpuObjectStore.js';

// Object animations drawn by the GPU instead of the DOM.
//
// The objects of one playback (one run, one setting) form one move group
// (wgpu/moveGroups.js): each frame sets the group's offset, scale and opacity, a
// single uniform write however many objects play (offset, scale, turn and opacity). The objects themselves are drawn
// as at rest, so nothing is re-rasterized and no DOM is mounted for them.
//
// Mirrors the DOM playback (animationStore.js: WAAPI with the effect's keyframes, the
// setting's easing over each iteration, fill "backwards" through the delay, endless
// when looping), timed from this client's start of the playback (playbackStart).
//
// Objects the GPU shows through a capture of their DOM are captured at rest (the
// capture host has no animation context), so they play here too.
//
// Kept in the DOM: objects revealed by their animation (their resting picture is the
// hidden one), objects the GPU cannot draw at all (live content), and scaling or turning
// a stroke (stroke meshes take an offset and an opacity only).

const CENTRED = new Set(['zoom', 'pulse', 'spin']);
export const GPU_ANIMATION_EFFECTS = new Set(['fade', 'slide-up', 'slide-left', 'zoom', 'pulse', 'float', 'spin']);

/** Whether the GPU can play `effect` on `item`. */
export function gpuPlayable(item, effect) {
  if (!GPU_ANIMATION_EFFECTS.has(effect) || readObjectVisibility(item).hidden) return false;
  if (item.kind === 'stroke') return !CENTRED.has(effect);
  return isVectorItem(item) || isRasterImage(item) || isRasterText(item) || canUseGpuObject(item);
}
/** Whether `item`'s running animation can be played by the GPU. */
export function gpuAnimatable(item) {
  return hasRenderedAnimation(item) && gpuPlayable(item, item.animationPlayback.config?.effect);
}

/** The pose of an entrance that has not played yet: not drawn. */
export const UNSEEN_POSE = Object.freeze({ dx: 0, dy: 0, scale: 1, alpha: 0 });

function cubicBezier(x1, y1, x2, y2) {
  const at = (a, b, t) => 3 * a * (1 - t) ** 2 * t + 3 * b * (1 - t) * t * t + t ** 3;
  return x => {
    if (x <= 0) return 0; if (x >= 1) return 1;
    let lo = 0, hi = 1, t = x;
    for (let i = 0; i < 24; i++) { const value = at(x1, x2, t); if (Math.abs(value - x) < 1e-5) break; if (value < x) lo = t; else hi = t; t = (lo + hi) / 2; }
    return at(y1, y2, t);
  };
}
const EASINGS = { linear: t => t, ease: cubicBezier(.25, .1, .25, 1), 'ease-in': cubicBezier(.42, 0, 1, 1), 'ease-out': cubicBezier(0, 0, .58, 1), 'ease-in-out': cubicBezier(.42, 0, .58, 1) };

// Keyframes of each effect (portfolioModel.animationFrames) as tracks of evenly spaced values.
function tracks(config) {
  const d = Number(config.distance) || 0;
  switch (config.effect) {
    case 'fade': return { alpha: [0, 1] };
    case 'slide-up': return { alpha: [0, 1], dy: [d, 0] };
    case 'slide-left': return { alpha: [0, 1], dx: [d, 0] };
    case 'zoom': return { alpha: [0, 1], scale: [.8, 1] };
    case 'pulse': return { scale: [1, 1.08, 1] };
    case 'spin': return { turn: [0, 2 * Math.PI] };
    case 'float': return { dy: [0, -d, 0] };
    default: return {};
  }
}
const sample = (values, p) => {
  if (!values) return null;
  const at = Math.min(1, Math.max(0, p)) * (values.length - 1), i = Math.min(values.length - 2, Math.floor(at));
  return values[i] + (values[i + 1] - values[i]) * (at - i);
};

/**
 * The pose `elapsed` ms after the playback started: { dx, dy } in world pixels, the
 * scale and turn (radians) about each object's centre and the opacity. Null once a single run is over.
 */
export function animationPose(config, elapsed) {
  const delay = Math.max(0, Number(config?.delay) || 0), duration = Math.max(1, Number(config?.duration) || 1000);
  const active = elapsed - delay;
  if (!config?.loop && active >= duration) return null;
  const progress = active <= 0 ? 0 : config.loop ? (active % duration) / duration : active / duration;
  const p = (EASINGS[config.easing] || EASINGS.linear)(progress), t = tracks(config);
  return { dx: sample(t.dx, p) ?? 0, dy: sample(t.dy, p) ?? 0, scale: sample(t.scale, p) ?? 1, alpha: sample(t.alpha, p) ?? 1, turn: sample(t.turn, p) ?? 0 };
}

const configKey = config => `${config.effect}|${config.duration}|${config.delay}|${config.loop ? 1 : 0}|${config.easing}|${config.distance}`;

/** Plays the GPU-drawable animations of the page's items through `groups` (a MoveGroups). */
export class GpuAnimations {
  constructor(groups, { now = () => Date.now(), request = fn => requestAnimationFrame(fn), cancel = id => cancelAnimationFrame(id) } = {}) {
    this.groups = groups; this.now = now; this.request = request; this.cancel = cancel;
    this.subset = new ItemSubset(gpuAnimatable); this.runs = new Map(); this.frame = 0;
  }
  /** Follows the playbacks in `items` (null: none). */
  update(items) {
    const entries = items ? this.subset.update(items) : [];
    if (entries === this.entries) return;
    this.entries = entries;
    const next = new Map();
    for (const [id, item] of entries) {
      const playback = item.animationPlayback, key = `anim:${playback.runId}:${configKey(playback.config)}`;
      let run = next.get(key);
      if (!run) next.set(key, run = { key, playback, ids: [] });
      run.ids.push(String(id));
    }
    for (const [key, run] of next) {
      const old = this.runs.get(key);
      // The same members keep the same set: a new set re-tags the objects on the GPU.
      run.ids = old && old.ids.size === run.ids.length && run.ids.every(id => old.ids.has(id)) ? old.ids : new Set(run.ids);
      run.done = old?.done || false;
    }
    for (const key of this.runs.keys()) if (!next.has(key)) this.groups.delete(key);
    this.runs = next;
    this.tick();
  }
  tick = () => {
    this.cancel(this.frame); this.frame = 0;
    const now = this.now();
    let playing = false;
    for (const run of this.runs.values()) {
      if (run.done) continue;
      const pose = animationPose(run.playback.config, now - playbackStart(run.playback, now));
      if (!pose) { run.done = true; this.groups.delete(run.key); continue; }
      // With no free group the objects show at rest until one is free.
      this.groups.pose(run.key, run.ids, pose); playing = true;
    }
    if (playing) this.frame = this.request(this.tick);
  };
  stop() { this.cancel(this.frame); this.frame = 0; for (const key of this.runs.keys()) this.groups.delete(key); this.runs.clear(); this.entries = null; this.subset = new ItemSubset(gpuAnimatable); }
}
