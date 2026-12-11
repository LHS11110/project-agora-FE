import { changedItemIds, changeItems, itemSnapshot } from '../itemSnapshots.js';
import { cachedStrokeEntries, drawStroke, strokeWorldBounds } from '../inkStrokeRenderer.js';
import { objectShadow } from '../objectShadow.js';
import { hasMeshColor, strokeMeshInput, uploadStrokeMesh } from './strokeMesh.js';

const EMPTY = itemSnapshot({});
const NO_IDS = new Set();
const MAX_STROKE_POINTS = 20_000;
// Past this many strokes, shadows are drawn in runs so their sprites still batch.
const SHADOW_RUN_THRESHOLD = 1000, SHADOW_RUN = 32;
const SHADOW_PIXELS = 131_072;
let nextMeshId = 1;

/** A stroke's blurred shadow, without the stroke. Blur is low frequency, so a small
 * texture stays correct at any zoom while the ink itself is drawn as triangles. */
function rasterizeShadow(stroke, bounds, world) {
  const width = bounds.maxX - bounds.minX, height = bounds.maxY - bounds.minY;
  const ratio = Math.min(objectShadow(stroke).blur >= 4 ? 1 : 2, Math.sqrt(SHADOW_PIXELS / Math.max(1, width * height)), 2048 / Math.max(width, height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.ceil(width * ratio)); canvas.height = Math.max(1, Math.ceil(height * ratio));
  const context = canvas.getContext('2d');
  context.setTransform(ratio, 0, 0, ratio, -bounds.minX * ratio, -bounds.minY * ratio);
  drawStroke(context, stroke, world.width, world.height, canvas.width + 64);
  return { canvas, left: 0, top: 0, width: canvas.width / ratio, height: canvas.height / ratio };
}

/**
 * Saved ink of one depth layer, drawn by the GPU as tessellated triangles.
 *
 * The 2D ink renderer keeps what benefits from synchronous drawing: the stroke
 * being drawn, selected or dragged strokes, and any stroke whose mesh has not
 * reached the screen yet. `items2d` is that remainder. A stroke leaves it in the
 * same task that presents the GPU frame containing it, so there is no gap.
 */
export default class InkMeshScene {
  constructor(resources, attachTexture, onCleared = () => {}) {
    Object.assign(this, { resources, attachTexture, onCleared });
    this.clear();
    this.source = EMPTY;
  }
  clear() {
    this.app = null; this.records = new Map(); this.byMesh = new Map(); this.queue = new Set(); this.waiting = new Set(); this.failed = new Set();
    // 'building': everything is still 2D. 'switching': the first complete GPU scene is on its way. 'gpu': only `waiting` is 2D.
    this.mode = 'building'; this.switchVersion = Infinity; this.dirty = false;
    this.remainder = EMPTY; this.routed = NO_IDS; this.worldKey = ''; this.loaded = null;
  }
  /** Forget GPU state. `released`: textures were already destroyed with their cache. */
  reset(released = false) {
    if (!released) for (const record of this.records.values()) if (record.shadow) this.resources.release(record.shadow.resource);
    if (this.app) { this.app.onMeshesFailed = null; this.app.onMeshesCleared = null; }
    const source = this.source;
    this.clear(); this.source = source;
  }
  get count() { return this.mode === 'building' ? 0 : this.records.size; }
  get strokes() { return cachedStrokeEntries(this.source).length; }
  get building() { return Boolean(this.app && this.queue.size); }
  get awaiting() {
    if (this.mode === 'switching') return true;
    if (this.mode === 'gpu') for (const id of this.waiting) if (this.records.has(id)) return true;
    return false;
  }
  get items2d() { return this.mode === 'gpu' ? this.remainder : this.source; }
  /** Strokes currently on screen through the GPU alone. */
  get gpuOnly() { return this.mode === 'gpu' ? Math.max(0, this.strokes - this.waiting.size) : 0; }

  get presentedVersion() { return this.app?.threaded ? this.app.presentedSceneVersion ?? -1 : Infinity; }

  eligible(id, stroke) {
    return stroke?.kind === 'stroke' && stroke.complete !== false && !stroke.__selectionOutline && !this.routed.has(id)
      && !this.failed.has(stroke) && hasMeshColor(stroke) && stroke.points?.length > 0 && stroke.points.length <= MAX_STROKE_POINTS;
  }
  drop(id) {
    const record = this.records.get(id);
    if (!record) return;
    if (record.shadow) this.resources.release(record.shadow.resource);
    this.app?.remove_mesh(record.mesh);
    this.byMesh.delete(record.mesh);
    this.records.delete(id);
    this.dirty = true;
  }
  refresh(id) {
    this.drop(id);
    const stroke = this.source[id];
    if (stroke?.kind === 'stroke') {
      this.waiting.add(id);
      if (this.eligible(id, stroke)) this.queue.add(id); else this.queue.delete(id);
    } else { this.waiting.delete(id); this.queue.delete(id); }
  }
  build(id, world) {
    const stroke = this.source[id];
    if (!this.eligible(id, stroke)) return 0;
    const bounds = strokeWorldBounds(stroke, world.width, world.height);
    if (!bounds) return 0;
    const mesh = nextMeshId++;
    if (this.app.upload_stroke) this.app.upload_stroke(mesh, strokeMeshInput(stroke), world.width, world.height);
    else if (!uploadStrokeMesh(this.app, mesh, stroke, world.width, world.height)) { this.failed.add(stroke); return 0; }
    const shadow = objectShadow(stroke);
    const record = { id, mesh, stroke, shadow: null, drawable: { mesh, id, paintedBounds: bounds }, version: null };
    if (shadow.enabled && shadow.opacity > 0) {
      const resource = this.resources.acquire(`ink-shadow:${mesh}`, () => rasterizeShadow(stroke, bounds, world));
      this.attachTexture(resource);
      record.shadow = { id, resource, raster: resource.raster, tint: null, hidden: false, paintedBounds: bounds,
        descriptor: { x: bounds.minX, y: bounds.minY, centerX: 0, centerY: 0, rotation: 0 } };
    }
    this.records.set(id, record); this.byMesh.set(mesh, id);
    this.dirty = true;
    return stroke.points.length;
  }
  /** Reconcile with the scene and spend up to `budgetMs` preparing strokes. Returns
   * true when the GPU scene must be rebuilt. */
  update({ app, items, world, routed = NO_IDS, budgetMs = 2 }) {
    const before = this.source;
    this.source = items || EMPTY;
    const worldKey = `${world.width}:${world.height}`;
    if (app !== this.app || worldKey !== this.worldKey) this.reset();
    if (!app) return false;
    if (!this.app) {
      this.app = app; this.worldKey = worldKey;
      app.onMeshesFailed = meshes => {
        for (const mesh of meshes) {
          const id = this.byMesh.get(mesh), record = this.records.get(id);
          if (record) { this.failed.add(record.stroke); this.refresh(id); }
        }
      };
      app.onMeshesCleared = () => { this.reset(); this.onCleared(); };
    }
    const changed = this.loaded ? changedItemIds(this.loaded, this.source) : null;
    if (changed) { for (const id of changed) this.refresh(id); }
    else {
      const current = new Set();
      for (const [id, stroke] of cachedStrokeEntries(this.source)) { current.add(id); if (this.records.get(id)?.stroke !== stroke) this.refresh(id); }
      for (const id of [...this.records.keys(), ...this.waiting]) if (!current.has(id)) this.refresh(id);
    }
    this.loaded = this.source;
    const routedBefore = this.routed;
    this.routed = routed;
    for (const id of routedBefore) if (!routed.has(id) && this.waiting.has(id)) this.refresh(id);
    for (const id of routed) if (!routedBefore.has(id) && this.source[id]) this.refresh(id);

    const start = performance.now();
    for (const id of this.queue) {
      this.queue.delete(id);
      this.build(id, world);
      if (performance.now() - start >= budgetMs) break;
    }
    this.settle();
    if (this.mode === 'building' && !this.queue.size) { this.mode = 'switching'; this.dirty = true; }
    const dirty = this.dirty && this.mode !== 'building';
    if (dirty) this.dirty = false;
    return dirty;
  }
  /** Hand strokes the GPU has presented over from the 2D renderer. */
  settle() {
    const presented = this.presentedVersion;
    if (this.mode === 'switching' && presented >= this.switchVersion) this.mode = 'gpu';
    if (this.mode !== 'gpu') return;
    for (const id of this.waiting) {
      const version = this.records.get(id)?.version;
      if (version != null && version <= presented) this.waiting.delete(id);
    }
    if (!this.waiting.size) { this.remainder = EMPTY; return; }
    const patch = new Map();
    for (const id of this.waiting) if (this.remainder[id] !== this.source[id]) patch.set(id, this.source[id]);
    for (const id of Object.keys(this.remainder)) if (!this.waiting.has(id)) patch.set(id, null);
    if (patch.size) this.remainder = changeItems(this.remainder, patch);
  }
  /** Records to draw, bottom to top. */
  drawables() {
    if (this.mode === 'building') return [];
    const out = [], records = [];
    for (const [id] of cachedStrokeEntries(this.source)) { const record = this.records.get(id); if (record) records.push(record); }
    const run = records.length > SHADOW_RUN_THRESHOLD ? SHADOW_RUN : 1;
    for (let i = 0; i < records.length; i += run) {
      const group = records.slice(i, i + run);
      for (const record of group) if (record.shadow) out.push(record.shadow);
      for (const record of group) out.push(record.drawable);
    }
    return out;
  }
  /** The scene holding every current record was handed to the renderer as `version`. */
  synced(version) {
    if (this.mode === 'building') return;
    for (const record of this.records.values()) if (record.version === null) record.version = version;
    if (this.mode === 'switching' && this.switchVersion === Infinity) this.switchVersion = version;
  }
}
