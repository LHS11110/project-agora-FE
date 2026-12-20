import { isFlow } from '../flow/model.js';
import { hasFrameControls } from '../portfolio/frameModel.js';
import { imageLabel, isBuildSource } from '../containers/containerModel.js';
import { objectContentView } from '../objectContentCache.js';
import { renderValueEqual } from '../canvasRenderEquality.js';
import { inheritConnectorObjectSize } from '../connectors/objectMetrics.js';
import { canRasterStyle } from '../styling/styledShapeRaster.js';
import { hasAdvancedStyle } from '../styling/objectStyleModel.js';
import { isVectorItem, isRasterImage } from '../vectorHitTest.js';
import { isRasterContent as isRasterText } from '../plainTextRaster.js';
import { contentSource, isHtmlContent } from '../content/contentPresentation.js';
import { isStaticHtml } from '../content/staticHtml.js';
import { isAgentRulesObject } from '../agentRules/agentRulesModel.js';
import { isCodeVizObject } from '../codeViz/codeVizModel.js';

// Captures are SVG markup (`bytes`: its share of the batch source), decoded only when
// rasterized. Evicting one brings its stand-in back, so the budget holds whole canvases.
const MAX_ENTRIES = 4000, MAX_BYTES = 192_000_000;
const CONFIRM_TIMEOUT_MS = 5000;
const EMPTY = new Map();
// Runtime objects that hold still between runs. A connected terminal and a belt carrying
// something do not: the page keeps those in DOM while they run (LiveContentContext.js,
// transitPlayer.js) and they are drawn here at rest.
const STILL_ROLES = new Set(['terminal', 'desktop', 'conveyor', 'timer', 'notebook', 'notebook-cell', 'executor', 'output', 'container', 'container-image', 'paas-app', 'network-switch', 'network-router', 'network-lb', 'network-acl', 'kube-deployment', 'kube-service', 'kube-pod', 'assembler', 'storage-bin', 'placer', 'ide', 'agent-rules', 'code-viz', 'graph', 'cad-3d', 'logic-lab']);
let nextKey = 1;

/** Captured images by key, for the rasterizer. Descriptors carry only the key. */
const images = new Map();
export const snapshotImage = key => images.get(key) || null;

/** Objects the GPU can stand in for: everything normally rendered as DOM except
 * what never holds still (HTML frames, uploaded media, a counting timer). */
export function canUseGpuObject(item) {
  // A frame is a huge box holding only an outline and a caption: cheaper as DOM.
  // A frame is captured too: drawing everything on the GPU leaves no DOM to show it.
  if (!item || isRasterImage(item) || ['connector', 'stroke'].includes(item.kind)) return false;
  // Pure vector shapes/strokes/connectors are drawn natively by the GPU;
  // text and code objects are captured from their exact DOM so WebGPU matches DOM 1:1.
  if (isVectorItem(item) && !isRasterText(item) && (!hasAdvancedStyle(item) || canRasterStyle(item))) return false;
  if (item.runtimeRole && (!STILL_ROLES.has(item.runtimeRole) || item.timerDeadline)) return false;
  // An HTML page runs in a frame nothing can read, unless it is only a picture.
  if (isHtmlContent(item) && !isStaticHtml(contentSource(item))) return false;
  // A YouTube object is a thumbnail until it plays (then it is live content).
  if (item.kind === 'link' && item.mediaType && !['link', 'youtube'].includes(item.mediaType)) return false;
  const state = item.runtimeState;
  return !(state?.running || state?.status === 'running' || state?.status === 'queued');
}
/**
 * Whether `item` is edited directly as soon as it is selected alone (without a separate
 * double-click `editingId` phase): tables, embedded runtime/CAD/graph/logic workspaces,
 * interactive forms/projects, PDF pagers, and frames with build/container bars.
 *
 * Objects with explicit double-click editing (`note`, `text`, `code`, `math`) and
 * display-only objects (`chart`, `user-group`, plain `link`, plain `frame`, `image`,
 * `shape`, `stroke`, `connector`) stay on WebGPU when single-selected and mount DOM
 * only when actively editing (`editingId`).
 */
export function editsOnSingleSelect(item) {
  if (!item || !canUseGpuObject(item)) return false;
  if (item.runtimeRole || isFlow(item) || isAgentRulesObject(item) || isCodeVizObject(item)) return true;
  if (item.kind === 'frame') return hasFrameControls(item);
  if (item.kind === 'link') return item.mediaType === 'youtube';
  return ['table', 'question', 'value', 'project', 'pdf'].includes(item.kind);
}
/** Contents that respond to a press before the object is selected: these return to
 * the DOM as soon as the pointer is over them. */
export const isPressable = item => Boolean(item?.runtimeRole) || isFlow(item) || isAgentRulesObject(item) || isCodeVizObject(item) || hasFrameControls(item) || ['question', 'value', 'project', 'pdf', 'link', 'user-group'].includes(item?.kind)
  || (['text', 'code'].includes(item?.kind) && Boolean(item.language));
/** Objects drawn from other canvas items as well as their own. */
export const hasOutsideContent = item => ['notebook', 'notebook-cell', 'code-viz'].includes(item?.runtimeRole) || isCodeVizObject(item);
// Objects that draw what is connected to them (images, switches, backends, service targets)
// or what they hold (a placer counts its objects).
const LINKED_ROLES = ['container', 'paas-app', 'network-switch', 'network-router', 'network-lb', 'network-acl', 'kube-deployment', 'kube-service', 'kube-pod', 'storage-bin', 'placer'];
export const showsConnectedImages = item => LINKED_ROLES.includes(item?.runtimeRole);
// Of code that is built, a container names only the object: typing in it changes nothing there.
const sameImage = (a, b) => (isBuildSource(a) && isBuildSource(b) ? imageLabel(a) === imageLabel(b) : renderValueEqual(objectContentView(a), objectContentView(b)));
/**
 * Whether what is connected to `id` still looks the same. `links`: container id to its
 * image objects (createContainerLinks); `views`: the network around each object
 * (createNetworkIndex, createKubeIndex). Moving a connected object changes nothing.
 */
export function sameSurroundings(before, after, id) {
  if (before === after) return true;
  if (before?.views?.get(id) !== after?.views?.get(id)) return false;
  const was = before?.links?.get(id) || [], now = after?.links?.get(id) || [];
  return was === now || was.length === now.length
    && now.every((link, index) => link.id === was[index].id && sameImage(was[index].item, link.item));
}

/**
 * Which canvas objects are currently drawn by the GPU instead of the DOM.
 *
 * An entry is created once the object's DOM has been captured. Its phase is
 * `dom` while the object is being used (the capture is kept for later), `both`
 * while the GPU picture is on its way to the screen, and `gpu` once it has been
 * presented and the DOM can go.
 */
export function createGpuObjectStore() {
  const listeners = new Set();
  let entries = EMPTY, bytes = 0, disabled = false, notifyQueued = false;
  const deadlines = new Map();
  const emit = () => {
    if (notifyQueued) return;
    notifyQueued = true;
    queueMicrotask(() => { notifyQueued = false; for (const listener of listeners) listener(); });
  };
  const write = change => { const next = new Map(entries); change(next); entries = next; emit(); };
  const forget = (map, id) => {
    const entry = map.get(id);
    if (!entry) return;
    entry.unsubscribe?.(); images.delete(entry.key); bytes -= entry.bytes; clearTimeout(deadlines.get(id)); deadlines.delete(id);
    map.delete(id);
  };
  const awaitPresentation = id => {
    clearTimeout(deadlines.get(id));
    // A layer without a GPU renderer never presents; the object then stays DOM.
    const timer = setTimeout(() => { if (entries.get(id)?.phase === 'both') { api.refused.set(id, entries.get(id).item); api.invalidate(id); } }, CONFIRM_TIMEOUT_MS);
    timer?.unref?.();
    deadlines.set(id, timer);
  };
  const put = (next, id, { item, snapshot, html, unsubscribe, offscreen, stale = false }) => {
    forget(next, id);
    api.failed.delete(id);
    const key = `gpu${nextKey++}`;
    images.set(key, snapshot);
    bytes += snapshot.bytes;
    next.set(id, { key, item, html, phase: offscreen ? 'gpu' : 'both', bytes: snapshot.bytes, width: snapshot.width, height: snapshot.height, rotation: snapshot.rotation, itemRotation: Number(item.rotation) || 0, unsubscribe, ...(stale ? { stale } : {}) });
    for (const old of next.keys()) { if (next.size <= MAX_ENTRIES && bytes <= MAX_BYTES) break; if (old !== id) forget(next, old); }
  };
  const api = {
    refused: new Map(),
    subscribe: listener => { listeners.add(listener); return () => listeners.delete(listener); },
    getSnapshot: () => entries,
    get enabled() { return !disabled; },
    /** Keep a capture that no longer matches its object on screen until a new one
     * replaces it, instead of dropping it (GPU-only drawing has no DOM to fall back on). */
    keepStale: false,
    /** The captured entry if it still shows `item` as it is now. */
    get(id, item) {
      const entry = entries.get(String(id));
      if (!entry || !item || entry.stale) return null;
      if (entry.item !== item) {
        if (!renderValueEqual(objectContentView(entry.item), objectContentView(item)) || !canUseGpuObject(item)) return null;
        // Placement changed: keep the measured size that connectors route around.
        inheritConnectorObjectSize(entry.item, item);
        entry.item = item;
      }
      return entry;
    },
    /** The size at which the GPU shows `item` now, if it does: its capture, or the last
     * one (stretched, see gpuObjectProxy) while a new one is made. */
    drawn(id, item) {
      const entry = api.get(id, item);
      if (entry || !api.keepStale || !item) return entry;
      const last = api.peek(id);
      if (!last) return null;
      const [sx, sy] = stretched(item, last);
      return { width: last.width * sx, height: last.height * sy };
    },
    /** `offscreen`: captured out of view (useWarmCapture.js), so no DOM waits for the GPU to take over. */
    set(id, { item, snapshot, html, unsubscribe, offscreen = false }) {
      if (disabled) { unsubscribe?.(); return; }
      id = String(id);
      write(next => put(next, id, { item, snapshot, html, unsubscribe, offscreen }));
      if (!offscreen) awaitPresentation(id);
    },
    /** Every capture kept from an earlier visit has been restored (captureCache.js). */
    restored: false,
    finishRestoring() { api.restored = true; write(() => {}); },
    /** Some of those captures at once. `stale`: drawn by another build, shown until captured
     * again. `offscreen: false`: the object's DOM shows until the GPU takes over. */
    restore(captures) {
      if (disabled || !captures.length) return;
      write(next => { for (const { id, ...capture } of captures) put(next, String(id), { offscreen: true, ...capture }); });
      for (const { id, offscreen } of captures) if (offscreen === false) awaitPresentation(String(id));
    },
    setPhase(id, phase) {
      id = String(id);
      const entry = entries.get(id);
      if (!entry || entry.phase === phase) return;
      write(next => next.set(id, { ...entry, phase }));
      if (phase === 'both') awaitPresentation(id); else { clearTimeout(deadlines.get(id)); deadlines.delete(id); }
    },
    /** A GPU frame containing the capture `key` of object `id` is on screen. */
    confirm(id, key) { const entry = entries.get(String(id)); if (entry?.key === key && entry.phase === 'both') api.setPhase(id, 'gpu'); },
    /** Objects whose capture failed as they are (id -> item): their DOM is what can show them. */
    failed: new Map(),
    markFailed(id, item) {
      id = String(id);
      if (api.failed.get(id) === item) return;
      api.failed.set(id, item);
      if (api.failed.size > MAX_ENTRIES) api.failed.delete(api.failed.keys().next().value);
      write(() => {});
    },
    /** Drops the capture of `id`, stale or not (the object is gone). */
    remove(id) { id = String(id); if (entries.has(id)) write(next => forget(next, id)); },
    /** The last capture of `id`, current or not. */
    peek(id) { return entries.get(String(id)) || null; },
    /** Ids whose capture went stale, until useWarmCapture.js takes them: what an object shows
     * may come from elsewhere (a connected style, a run), and then its item stays the same. */
    outdated: new Set(),
    invalidate(id) {
      id = String(id);
      // What could not be captured may be possible now (even if no entry was ever stored,
      // e.g. a previously connected or scrolling HTML object).
      const again = api.failed.delete(id);
      const entry = entries.get(id);
      if (!entry) {
        if (again) write(() => {});
        return;
      }
      if (api.keepStale && !disabled) api.outdated.add(id);
      if (again && entry.stale) write(() => {});
      if (api.keepStale && !disabled) { if (!entry.stale) write(next => next.set(id, { ...entry, stale: true, phase: entry.phase === 'dom' ? 'dom' : 'gpu' })); return; }
      write(next => forget(next, id));
    },
    // `epoch` counts clears: everything has to be captured again.
    epoch: 0,
    clear() { api.epoch++; api.outdated.clear(); api.restored = false; api.refused.clear(); api.failed.clear(); if (entries.size) write(next => { for (const id of [...next.keys()]) forget(next, id); }); },
    /** The GPU is gone: every object returns to the DOM for good. */
    disable() { disabled = true; api.clear(); },
  };
  return api;
}

function stretched(item, entry) {
  const ratio = (now, before) => (entry.stale && Number(now) > 0 && Number(before) > 0 ? Number(now) / Number(before) : 1);
  return [ratio(item.width, entry.item?.width), ratio(item.height, entry.item?.height)];
}

/** The sprite standing in for a captured object, as a scene item. A stale capture
 * (the object changed since) is stretched to the object's current size. */
export function gpuObjectProxy(item, entry, world) {
  const [sx, sy] = stretched(item, entry);
  return {
    kind: 'shape', shapeType: 'rectangle', __snapshot: entry.key,
    x: item.x, y: item.y, width: entry.width * sx / world.width, height: entry.height * sy / world.height,
    rotation: entry.rotation + (Number(item.rotation) || 0) - entry.itemRotation,
    depth: item.depth, strokeEnabled: false, shadowEnabled: false,
  };
}
