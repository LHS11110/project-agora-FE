import { objectContentView } from '../objectContentCache.js';

// Captures kept between visits. Every visit used to capture every object again, and
// until an object's capture arrived the GPU drew a stand-in for it: opening a canvas
// or zooming out showed previews for tens of seconds. A capture is the SVG markup that
// drew it, so it is kept in IndexedDB and decoded again on the next visit.
//
// A kept capture is used only for an object whose content is unchanged
// (`objectContentView`, which leaves out position), drawn by the same build, theme,
// locale and permission (`scope`). Only objects drawn from themselves alone are kept:
// runtime objects and those showing other items or remote media are captured anew.

const DB = 'agora-object-captures', BATCHES = 'batches', OBJECTS = 'objects';
// Markup kept across all canvases; the least recently used batches go first.
export const MAX_KEPT_BYTES = 120_000_000;
const BUILD = typeof __AGORA_BUILD__ === 'string' ? __AGORA_BUILD__ : 'dev';
const KEPT_KINDS = new Set(['text', 'note', 'shape', 'frame', 'table', 'code', 'link']);

export const captureScope = key => `${BUILD}|${key}`;

/** Whether `item`'s capture depends on nothing but the item itself. */
export function keepable(item) {
  if (!item || !KEPT_KINDS.has(item.kind) || item.runtimeRole) return false;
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
      if (!db.objectStoreNames.contains(BATCHES)) db.createObjectStore(BATCHES, { keyPath: 'key' }).createIndex('scope', 'scope');
      if (!db.objectStoreNames.contains(OBJECTS)) db.createObjectStore(OBJECTS, { keyPath: 'key' }).createIndex('scope', 'scope');
    };
    request.onsuccess = () => resolve(request.result);
    // Private browsing or a blocked database: nothing is kept.
    request.onerror = request.onblocked = () => resolve(null);
  });
}
const done = request => new Promise((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
const finished = tx => new Promise((resolve, reject) => { tx.oncomplete = () => resolve(); tx.onerror = tx.onabort = () => reject(tx.error); });

let pruning = null;
async function prune() {
  const db = await database();
  if (!db) return;
  const tx = db.transaction([BATCHES], 'readwrite'), batches = tx.objectStore(BATCHES);
  const all = await done(batches.getAll());
  let total = all.reduce((sum, batch) => sum + batch.size, 0);
  for (const batch of all.sort((a, b) => a.used - b.used)) {
    if (total <= MAX_KEPT_BYTES) break;
    batches.delete(batch.key); total -= batch.size;
  }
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
  const { source, image } = kept[0].snapshot, key = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`, used = Date.now();
  const batch = { key, scope, source, width: image.width, height: image.height, size: source.length, used };
  const records = kept.map(({ id, item, snapshot, html }) => ({ key: `${scope}\n${id}`, scope, id: String(id), content: contentKey(item), batch: key,
    top: snapshot.top, width: snapshot.width, height: snapshot.height, pad: snapshot.pad, rotation: snapshot.rotation, html }));
  try {
    const db = await database();
    if (!db) return;
    const tx = db.transaction([BATCHES, OBJECTS], 'readwrite');
    tx.objectStore(BATCHES).put(batch);
    for (const record of records) tx.objectStore(OBJECTS).put(record);
    await finished(tx);
    pruning ||= prune().catch(() => {}).finally(() => { pruning = null; });
  } catch { /* nothing kept: the next visit captures again */ }
}

/**
 * Kept captures for `items` whose content still matches: id -> `{ snapshot, html }`.
 * Batches no object of the scope uses any more are dropped on the way.
 */
export async function restoreCaptures(scope, items) {
  const found = new Map();
  try {
    const db = await database();
    if (!db) return found;
    const read = db.transaction([BATCHES, OBJECTS], 'readonly');
    const [records, batches] = await Promise.all([done(read.objectStore(OBJECTS).index('scope').getAll(scope)), done(read.objectStore(BATCHES).index('scope').getAll(scope))]);
    const byBatch = new Map(), referenced = new Set(records.map(record => record.batch));
    for (const record of records) {
      const item = items[record.id];
      if (!keepable(item) || contentKey(item) !== record.content) continue;
      if (!byBatch.has(record.batch)) byBatch.set(record.batch, []);
      byBatch.get(record.batch).push(record);
    }
    const write = db.transaction([BATCHES, OBJECTS], 'readwrite'), store = write.objectStore(BATCHES), now = Date.now();
    const committed = finished(write).catch(() => {}), present = new Set(batches.map(batch => batch.key));
    // Objects whose batch was pruned.
    for (const record of records) if (!present.has(record.batch)) write.objectStore(OBJECTS).delete(record.key);
    // Every request is queued before the first await: the transaction stays open for them.
    await Promise.all(batches.map(async batch => {
      if (!referenced.has(batch.key)) { store.delete(batch.key); return; }
      const uses = byBatch.get(batch.key);
      if (!uses) return;
      store.put({ ...batch, used: now });
      const image = new Image(batch.width, batch.height);
      image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(batch.source)}`;
      try { await image.decode(); } catch { return; }
      const bytes = Math.ceil(batch.size / uses.length);
      for (const record of uses) {
        found.set(record.id, { html: record.html, snapshot: { image, top: record.top, width: record.width, height: record.height, pad: record.pad, rotation: record.rotation, bytes } });
      }
    }));
    await committed;
  } catch { /* start from nothing */ }
  return found;
}

/** Forgets every kept capture (signing out). */
export async function forgetCaptures() {
  const db = await database();
  if (!db) return;
  const tx = db.transaction([BATCHES, OBJECTS], 'readwrite');
  tx.objectStore(BATCHES).clear(); tx.objectStore(OBJECTS).clear();
  await finished(tx).catch(() => {});
}
