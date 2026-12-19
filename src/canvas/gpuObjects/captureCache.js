import { isFlow } from '../flow/model.js';
import { hasFrameControls } from '../portfolio/frameModel.js';
import { objectContentView } from '../objectContentCache.js';
import { encodeInSlices } from './domSnapshot.js';
import { isAgentRulesObject } from '../agentRules/agentRulesModel.js';
import { isHtmlContent } from '../content/contentPresentation.js';
import { isCodeVizObject } from '../codeViz/codeVizModel.js';

// Captures kept between visits. Every visit used to capture every object again, and
// until an object's capture arrived the GPU drew a stand-in for it: opening a canvas
// or zooming out showed previews for tens of seconds. A capture is the SVG markup that
// drew it, so it is kept in IndexedDB and decoded again on the next visit.
//
// A kept capture is used only for an object whose content is unchanged
// (`objectContentView`, which leaves out position), drawn in the same theme, locale and
// permission (`scope`). One drawn by another build may look slightly different: it is
// shown at once and captured again in the background (`stale`). Only objects drawn from themselves alone are kept:
// runtime objects and those showing other items or remote media are captured anew.

// `SIZES` says what each batch costs and when it was last used, so that keeping within the
// budget never reads the markup itself (tens of megabytes).
const DB = 'agora-object-captures-2', SOURCES = 'sources', SIZES = 'sizes', OBJECTS = 'objects', STORES = [SOURCES, SIZES, OBJECTS];
const OLD_DB = 'agora-object-captures';
// Markup kept across all canvases; the least recently used batches go first.
export const MAX_KEPT_BYTES = 120_000_000;
const BUILD = typeof __AGORA_BUILD__ === 'string' ? __AGORA_BUILD__ : 'dev';
const KEPT_KINDS = new Set(['text', 'note', 'shape', 'frame', 'table', 'code', 'link']);
// Drawn from the item alone as far as it says, but with controls of their own: what was
// kept is shown at once and always captured again.
const REDRAWN_KINDS = new Set(['math', 'value', 'question', 'chart']);

// A frame with controls also shows how many of the containers inside it run.
const REDRAWN_ROLES = new Set(['timer', 'cad-3d', 'graph', 'logic-lab']);
const redrawn = item => (item.runtimeRole ? REDRAWN_ROLES.has(item.runtimeRole) : REDRAWN_KINDS.has(item.kind) || hasFrameControls(item));
/** Whether `item`'s capture depends on nothing but the item itself. */
export function keepable(item) {
  if (!item) return false;
  if (redrawn(item)) return true;
  // What is connected to a page may have changed since.
  if (isHtmlContent(item)) return false;
  if (!KEPT_KINDS.has(item.kind) || item.runtimeRole || isFlow(item) || isAgentRulesObject(item) || isCodeVizObject(item)) return false;
  return !(item.kind === 'link' && item.mediaType && item.mediaType !== 'link');
}

const stable = value => {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.keys(value).sort().filter(key => value[key] !== undefined).map(key => `${JSON.stringify(key)}:${stable(value[key])}`).join(',')}}`;
  return JSON.stringify(value) ?? 'null';
};
/** What a kept capture must match: the object's content, its key order aside. */
export const contentKey = item => stable(objectContentView(item));

let opened = null;
function database() {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return opened ||= new Promise(resolve => {
    const request = indexedDB.open(DB, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      db.createObjectStore(SOURCES, { keyPath: 'key' });
      for (const name of [SIZES, OBJECTS]) db.createObjectStore(name, { keyPath: 'key' }).createIndex('scope', 'scope');
      indexedDB.deleteDatabase(OLD_DB);
    };
    request.onsuccess = () => resolve(request.result);
    // Private browsing or a blocked database: nothing is kept.
    request.onerror = request.onblocked = () => resolve(null);
  });
}
const done = request => new Promise((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
const finished = tx => new Promise((resolve, reject) => { tx.oncomplete = () => resolve(); tx.onerror = tx.onabort = () => reject(tx.error); });
const idle = () => new Promise(resolve => (typeof requestIdleCallback === 'function' ? requestIdleCallback(resolve, { timeout: 2000 }) : setTimeout(resolve, 50)));

/** The batches to drop, least recently used first, so that the rest fits in `budget`. */
export function batchesToDrop(sizes, budget = MAX_KEPT_BYTES) {
  let total = sizes.reduce((sum, batch) => sum + batch.size, 0);
  const drop = [];
  for (const batch of [...sizes].sort((a, b) => a.used - b.used)) {
    if (total <= budget) break;
    drop.push(batch.key); total -= batch.size;
  }
  return drop;
}

let pruning = null;
async function prune() {
  const db = await database();
  if (!db) return;
  const tx = db.transaction([SOURCES, SIZES], 'readwrite'), sizes = tx.objectStore(SIZES);
  for (const key of batchesToDrop(await done(sizes.getAll()))) { sizes.delete(key); tx.objectStore(SOURCES).delete(key); }
  await finished(tx);
}

/**
 * Keeps the objects of one capture batch. `captures`: `{ id, item, snapshot, html }`
 * sharing one snapshot image and its `source`.
 */
export async function keepCaptures(scope, captures) {
  const kept = captures.filter(({ item, snapshot }) => keepable(item) && snapshot?.source);
  if (!kept.length) return;
  // Read now: the caller lets go of the source once this returns.
  const { source, image } = kept[0].snapshot, key = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  try {
    await idle();
    const db = await database();
    if (!db) return;
    const records = kept.map(({ id, item, snapshot, html }) => ({ key: `${scope}\n${id}`, scope, build: BUILD, id: String(id), content: contentKey(item), batch: key,
      top: snapshot.top, width: snapshot.width, height: snapshot.height, pad: snapshot.pad, rotation: snapshot.rotation, html }));
    const tx = db.transaction(STORES, 'readwrite');
    tx.objectStore(SOURCES).put({ key, source, width: image.width, height: image.height });
    tx.objectStore(SIZES).put({ key, scope, size: source.length, used: Date.now() });
    for (const record of records) tx.objectStore(OBJECTS).put(record);
    await finished(tx);
    pruning ||= prune().catch(() => {}).finally(() => { pruning = null; });
  } catch { /* nothing kept: the next visit captures again */ }
}

/**
 * Hands kept captures for `items` whose content still matches to `onBatch`, one batch
 * (a Map: id -> `{ snapshot, html, stale }`) at a time: decoding one holds the main
 * thread, so others get a turn in between. Batches with objects `inView` come first.
 * Resolves once all are restored, or `wanted()` no longer holds.
 * Batches no object of the scope uses any more are dropped on the way.
 */
export async function restoreCaptures(scope, items, { onBatch, inView = new Set(), wanted = () => true }) {
  try {
    const db = await database();
    if (!db) return;
    const tx = db.transaction(STORES, 'readwrite'), objects = tx.objectStore(OBJECTS), sizes = tx.objectStore(SIZES), committed = finished(tx);
    const [records, batches] = await Promise.all([done(objects.index('scope').getAll(scope)), done(sizes.index('scope').getAll(scope))]);
    const byBatch = new Map(), referenced = new Set(records.map(record => record.batch)), present = new Set(batches.map(batch => batch.key));
    for (const record of records) {
      // Its batch was dropped.
      if (!present.has(record.batch)) { objects.delete(record.key); continue; }
      const item = items[record.id];
      if (!keepable(item) || contentKey(item) !== record.content) continue;
      if (!byBatch.has(record.batch)) byBatch.set(record.batch, []);
      byBatch.get(record.batch).push(record);
    }
    const used = [];
    for (const batch of batches) {
      const uses = byBatch.get(batch.key);
      if (!referenced.has(batch.key)) { sizes.delete(batch.key); tx.objectStore(SOURCES).delete(batch.key); }
      else if (uses) { sizes.put({ ...batch, used: Date.now() }); used.push({ batch, uses, seen: uses.filter(record => inView.has(record.id)).length }); }
    }
    await committed;
    used.sort((a, b) => b.seen - a.seen);
    for (const { batch, uses } of used) {
      const kept = await done(db.transaction(SOURCES).objectStore(SOURCES).get(batch.key));
      if (!wanted()) return;
      if (!kept) continue;
      const image = new Image(kept.width, kept.height);
      image.src = `data:image/svg+xml;charset=utf-8,${await encodeInSlices(kept.source, () => new Promise(resolve => setTimeout(resolve, 0)))}`;
      try { await image.decode(); } catch { continue; }
      const found = new Map(), bytes = Math.ceil(batch.size / uses.length);
      for (const record of uses) {
        found.set(record.id, { html: record.html, stale: record.build !== BUILD || redrawn(items[record.id]),
          snapshot: { image, top: record.top, width: record.width, height: record.height, pad: record.pad, rotation: record.rotation, bytes } });
      }
      if (!wanted()) return;
      onBatch(found);
      await new Promise(resolve => setTimeout(resolve));
    }
  } catch { /* what is missing is captured anew */ }
}

/** Forgets every kept capture (signing out). */
export async function forgetCaptures() {
  if (typeof indexedDB !== 'undefined') indexedDB.deleteDatabase(OLD_DB);
  const db = await database();
  if (!db) return;
  const tx = db.transaction(STORES, 'readwrite');
  for (const name of STORES) tx.objectStore(name).clear();
  await finished(tx).catch(() => {});
}
