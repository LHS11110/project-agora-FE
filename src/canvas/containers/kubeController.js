import ItemSubset from '../ItemSubset.js';
import { sameSharedState } from './containerModel.js';
import { desiredKube, isDeployed, isKubeMoving, isKubeObject, kubeRequest, sharedKubeState } from './kubeModel.js';

const MOVING_POLL_MS = 2500, STEADY_POLL_MS = 10_000, IDLE_POLL_MS = 60_000, KICK_MS = 300;
const MAX_IDS = 200;
// Undoing a deletion within this time leaves what the object runs alone.
const PRUNE_MS = 5000;

/**
 * Carries the canvas's Kubernetes objects to the cluster and mirrors what the cluster
 * reports into them, so every participant (and the GPU picture of the object) sees it.
 * Reads happen while this participant may execute, the page is visible and the canvas
 * has such objects; they speed up while pods start or stop.
 */
export function createKubeController({ getItems, request, saveState, getLinks = () => new Map(), getViews = () => new Map(), canExecute = () => true, visible = () => globalThis.document?.visibilityState !== 'hidden' }) {
  const nodes = new ItemSubset(isKubeObject);
  const states = new Map(), turns = new Map(), queues = new Map(), listeners = new Set();
  const gone = new Set(), asked = new Set();
  let timer = null, pruneTimer = null, polling = null, running = false, known = null, error = '', configured = true;

  const notify = () => { for (const listener of listeners) listener(); };
  const entries = () => nodes.update(getItems());
  const turn = id => turns.get(id) || 0;
  const touch = id => turns.set(id, turn(id) + 1);

  function take(id, state) {
    const item = getItems()[id];
    if (!isKubeObject(item)) return;
    states.set(id, state);
    const next = sharedKubeState(state), previous = item.kubeState || null;
    if (!sameSharedState(next, previous)) saveState(id, 'kubeState', next);
  }

  function nextDelay() {
    const current = entries();
    if (!current.length) return null;
    if (!configured) return IDLE_POLL_MS;
    if (current.some(([, item]) => isKubeMoving(item.kubeState))) return MOVING_POLL_MS;
    return current.some(([, item]) => item.kubeState) ? STEADY_POLL_MS : IDLE_POLL_MS;
  }
  function schedule(delay = nextDelay()) {
    clearTimeout(timer); timer = null;
    if (running && delay != null) timer = setTimeout(() => { void poll(); }, delay);
  }
  const kick = () => schedule(KICK_MS);

  function poll() {
    if (polling) return polling;
    const run = overview().then(late => { polling = null; notify(); if (late) kick(); else schedule(); });
    polling = run;
    return run;
  }

  /** Resolves to true when an object was acted on meanwhile, so its state is still to be read. */
  async function overview() {
    let late = false;
    if (!canExecute() || !visible()) return late;
    const ids = entries().map(([id]) => String(id)).slice(0, MAX_IDS);
    if (!ids.length) return late;
    const before = new Map(ids.map(id => [id, turn(id)]));
    try {
      const result = await request({ operation: 'overview', ids });
      configured = result?.configured !== false; error = '';
      if (!configured) return late;
      for (const id of ids) {
        if (before.get(id) !== turn(id)) { late = true; continue; }
        // Missing here: of a group this participant may not run, so it is left alone.
        if (result.objects?.[id]) take(id, result.objects[id]);
      }
      const unlisted = (result.unlisted || []).filter(id => !asked.has(id) && !getItems()[id]);
      if (unlisted.length) schedulePrune(unlisted);
    } catch (failure) { error = failure?.message || String(failure); }
    return late;
  }

  /** Whatever a deleted object still runs has no controls left. The server checks that the canvas no longer has it. */
  function schedulePrune(ids) {
    for (const id of ids) gone.add(String(id));
    clearTimeout(pruneTimer);
    if (!running) return;
    pruneTimer = setTimeout(() => {
      pruneTimer = null;
      const ids = [...gone].filter(id => !getItems()[id]).slice(0, MAX_IDS);
      gone.clear();
      if (!ids.length || !canExecute() || !configured) return;
      for (const id of ids) asked.add(id);
      Promise.resolve(request({ operation: 'prune', ids })).catch(() => { for (const id of ids) asked.delete(id); });
    }, PRUNE_MS);
  }

  function itemOf(id) {
    const item = getItems()[id];
    if (!isKubeObject(item)) throw new Error('Kubernetes 객체가 필요합니다.');
    return item;
  }

  /** One change at a time per object: the next one is based on the version the last one returned. */
  function change(key, operation, build = () => ({})) {
    const id = String(key);
    const run = (queues.get(id) || Promise.resolve()).catch(() => {}).then(async () => {
      itemOf(id);
      touch(id);
      try {
        if (!states.has(id)) states.set(id, await request(kubeRequest(id, 'status')));
        const body = build();
        let result;
        try { result = await request(kubeRequest(id, operation, states.get(id), body)); }
        catch (failure) {
          // Someone else changed it, or our view was old: show the present state before anyone decides again.
          if (failure?.code === 'KUBE_002') take(id, await request(kubeRequest(id, 'status')));
          throw failure;
        }
        take(id, result);
        return result;
      } finally { touch(id); notify(); kick(); }
    });
    queues.set(id, run);
    const done = () => { if (queues.get(id) === run) queues.delete(id); };
    run.then(done, done);
    return run;
  }

  return {
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    get error() { return error; },
    get configured() { return configured; },
    apply: id => change(id, 'apply', () => {
      const key = String(id), item = itemOf(key), state = states.get(key);
      const desired = desiredKube(item, getLinks().get(key) || [], getViews().get(key) || null);
      // Applying settings keeps the number of pods that is running now.
      return Number.isInteger(item.kubeReplicas) ? { ...desired, replicas: isDeployed(state) ? state.desired : item.kubeReplicas } : desired;
    }),
    scale: (id, replicas) => change(id, 'scale', () => ({ replicas })),
    restart: id => change(id, 'restart'),
    remove: id => change(id, 'delete'),
    deletePod: (id, pod) => change(id, 'pod_delete', () => ({ pod })),
    logs(id, pod) { itemOf(String(id)); return request(kubeRequest(id, 'logs', null, { pod })); },
    send(id, path) { itemOf(String(id)); return request(kubeRequest(id, 'request', null, { path })); },
    poll,
    /** Visible again, or the objects changed. */
    refresh({ now = false } = {}) {
      if (!running) return;
      const previous = known;
      known = new Set(entries().map(([id]) => String(id)));
      const appeared = !previous || [...known].some(id => !previous.has(id));
      if (previous) for (const id of previous) if (!known.has(id)) { if (states.has(id) && states.get(id)?.phase !== 'missing') schedulePrune([id]); states.delete(id); turns.delete(id); }
      for (const id of known) asked.delete(id);
      if (known.size && !polling && (now || appeared || !timer)) kick();
    },
    resume() { running = true; known = null; asked.clear(); gone.clear(); schedule(0); },
    dispose() { running = false; clearTimeout(timer); clearTimeout(pruneTimer); timer = pruneTimer = null; listeners.clear(); },
  };
}
