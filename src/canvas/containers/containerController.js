import ItemSubset from '../ItemSubset.js';
import {
  connectedImageIds, dockerfileReference, imageReference, imageSpec, isBuildSource, isBusy, isContainer, isContainerImage, parseEnv,
  sameSharedState, sharedContainerState, sharedImageState, validateImage,
} from './containerModel.js';
import { isBuildFrame } from '../portfolio/frameModel.js';
import { ui } from '../../i18n/locale.js';
import { hasNetwork, isNetworkObject, sharedNetworkState } from './networkModel.js';

const BUSY_POLL_MS = 3000, RUNNING_POLL_MS = 15000, IDLE_POLL_MS = 60000, KICK_MS = 400, NETWORK_SETTLE_MS = 700;
const MAX_STATUS_IDS = 200;
// How long a failure stays on an object that nothing else happened to.
const ERROR_MS = 10 * 60_000;
// Undoing a deletion within this time leaves the container running.
const PRUNE_MS = 5000;
// A drawing the VM could not take is sent again, but not at once.
const NETWORK_RETRY_MS = 30_000;

/**
 * Runs container and image actions and mirrors the VM's view of them into the
 * objects, so every participant (and the GPU picture of the object) sees it.
 *
 * Polling happens only while this participant may execute, the page is
 * visible and the canvas has container objects; it speeds up while an image
 * downloads or builds. It does not keep the VM up; running containers do, whether
 * or not anyone watches (the hypervisor asks the VM about them).
 *
 * The network drawn around containers (switches, routers, load balancers and
 * ACLs joined by connectors) is sent to the VM shortly after it changes; the VM
 * ignores a drawing older than the one it has and one it already applied, so
 * every participant may send it. `getBuild(id)` gives the build of a frame or code object
 * (build/builds.js), which is an image like any other here; `onLanguages` says that the
 * engines it uses changed (`languages`). `getNetwork` gives the current topology and
 * `getBasis` the canvas revision it was drawn at.
 */
export function createContainerController({ getItems, request, saveState, canExecute = () => true, visible = () => globalThis.document?.visibilityState !== 'hidden', now = () => Date.now(), getNetwork = () => null, getBasis = () => undefined, getBuild = () => null, onLanguages = () => {} }) {
  const nodes = new ItemSubset(item => item?.runtimeRole === 'paas-app' || isContainer(item) || isContainerImage(item) || isBuildFrame(item) || isNetworkObject(item));
  const references = new Map();
  const listeners = new Set();
  let timer = null, running = false, polling = null, disposed = false, lastError = '';
  // Objects acted on: a status asked for before the action ended is older than its result.
  const stamps = new Map(), acting = new Map();
  // Containers that may have lost their object, and those the server was already asked about.
  const gone = new Set(), asked = new Set();
  let known = null, pruneTimer = null;
  // Engine settings of the VM's languages, and what the last builds printed.
  let languages = null;
  const logs = new Map();
  // What was asked to be built: the code may have changed by the time it is called off.
  const wanted = new Map();
  let networkTimer = null, appliedKey = null, applying = null, networkError = '', networkFailed = null;

  const notify = () => { for (const listener of listeners) listener(); };
  // A failed request never reached the VM, so its status cannot clear the error;
  // the error stays until the object's state really changes or someone acts again.
  const keepsFailure = (previous, next) => previous?.job === 'error' && !next?.job && (previous.status || 'missing') === (next?.status || 'missing')
    && !(now() - previous.updatedAt > ERROR_MS);
  const touch = id => stamps.set(id, (stamps.get(id) || 0) + 1);
  const stampOf = id => (acting.get(id) ? NaN : stamps.get(id) || 0);
  const withoutError = state => { if (!state) return {}; const { error: _error, job: _job, ...rest } = state; return rest; };
  const entries = () => nodes.update(getItems());

  const hasImage = item => isContainerImage(item) || isBuildFrame(item);
  const keyOf = (id, item) => (isBuildSource(item) ? getBuild(id)?.key || '' : JSON.stringify(imageSpec(item)));
  /** Why an object gives no image, or ''. */
  function problemOf(id, item) {
    if (!isBuildSource(item)) return validateImage(item);
    const plan = getBuild(id)?.plan;
    return plan ? plan.problem && ui(plan.problem, plan.problemValues) : '빌드할 코드 객체가 없습니다.';
  }
  const specOf = async (id, item) => (isBuildSource(item) ? getBuild(id).spec() : imageSpec(item));

  async function referenceOf(id, item) {
    const key = keyOf(id, item);
    const cached = references.get(id);
    if (cached?.key === key) return cached.reference;
    const reference = isBuildSource(item) ? await dockerfileReference(await specOf(id, item)) : await imageReference(item);
    references.set(id, { key, reference });
    return reference;
  }

  function nextDelay() {
    let delay = null;
    for (const [, item] of entries()) {
      const state = isContainer(item) ? item.containerState : item.imageState;
      if (isBusy(state)) return BUSY_POLL_MS;
      if (isContainer(item) && state?.status === 'running') delay = RUNNING_POLL_MS;
      else if (delay == null && item) delay = IDLE_POLL_MS;
    }
    return delay;
  }

  function schedule(delay = nextDelay()) {
    clearTimeout(timer); timer = null;
    if (disposed || !running || delay == null) return;
    timer = setTimeout(() => { void poll(); }, delay);
  }

  async function poll() {
    if (polling) return polling;
    // Set before the first await: a poll that ends at once must still clear it.
    const run = statusOnce();
    polling = run;
    let late = false;
    try { late = await run; } finally {
      if (polling === run) polling = null;
      notify();
      if (late) kick(); else schedule();
      // Drawn while the page was hidden, or refused for a passing reason.
      if (running && networkTimer === null && networkUnsent()) networkTimer = setTimeout(() => { void applyNetwork(); }, NETWORK_SETTLE_MS);
    }
  }

  /** Resolves to true when an object was acted on meanwhile, so its state is still to be read. */
  async function statusOnce() {
    let late = false;
    try {
      if (!canExecute() || !visible()) return;
      const current = entries();
      const containers = current.filter(([, item]) => isContainer(item)).slice(0, MAX_STATUS_IDS);
      const images = current.filter(([, item]) => hasImage(item)).slice(0, MAX_STATUS_IDS);
      const networkObjects = current.filter(([, item]) => isNetworkObject(item));
      const network = networkObjects.length > 0 || containers.some(([, item]) => item.networkState);
      if (!containers.length && !images.length && !networkObjects.length) return;
      const imageRefs = [];
      for (const [id, item] of images) {
        const reference = problemOf(id, item) ? '' : await referenceOf(id, item);
        if (reference) imageRefs.push([id, reference]);
      }
      const before = new Map([...containers, ...images].map(([id]) => [id, stampOf(id)]));
      const changed = id => { const same = before.get(id) === stampOf(id); if (!same) late = true; return !same; };
      const result = await request({ operation: 'status', containers: containers.map(([id]) => id), images: [...new Set(imageRefs.map(([, reference]) => reference))], ...(network ? { network: true } : {}) });
      lastError = '';
      if (result?.languages && JSON.stringify(result.languages) !== JSON.stringify(languages)) {
        // Builds use these engines: their images have other names now.
        languages = result.languages;
        onLanguages();
        if (images.some(([, item]) => isBuildFrame(item))) late = true;
      }
      const items = getItems();
      for (const [id] of containers) {
        const item = items[id];
        if (!isContainer(item) || changed(id)) continue;
        const previous = item.containerState || null;
        let next = sharedContainerState(result?.containers?.[id], result?.vm);
        // Nothing in the VM for this object: it is an empty (or never started) container.
        if (next?.status === 'missing' && !next.job) next = null;
        if (next?.status === 'vm-stopped' && (!previous || previous.status === 'missing' || previous.status === 'vm-stopped' && !previous.job)) next = previous?.status === 'vm-stopped' ? previous : null;
        if (keepsFailure(previous, next)) continue;
        if (!sameSharedState(next, previous)) saveState(id, 'containerState', next);
      }
      for (const [id, reference] of imageRefs) {
        const item = items[id];
        if (!hasImage(item) || changed(id)) continue;
        // Given another image while the VM was asked about the previous one.
        const key = keyOf(id, item), building = isBuildFrame(item);
        if (references.get(id)?.key !== key) { late = true; continue; }
        const previous = item.imageState || null;
        const status = result?.images?.[reference], next = sharedImageState(status, result?.vm, previous, building ? 1200 : 600);
        if (building && status?.job?.log) logs.set(id, String(status.job.log));
        // A frame's state says of which code it is; a stopped VM could not tell about another.
        if (building && next) next.key = result?.vm === 'stopped' ? previous?.key || '' : key;
        // What failed was another version of the code.
        if (!next || (keepsFailure(previous, next) && (!building || previous.key === key))) continue;
        if (!sameSharedState(next, previous)) saveState(id, 'imageState', next);
      }
      if (network) {
        for (const [id] of [...networkObjects, ...containers]) {
          const item = items[id];
          if (!isNetworkObject(item) && !isContainer(item)) continue;
          const previous = item.networkState || null;
          const next = sharedNetworkState(result?.network, id, item.runtimeRole, result?.vm);
          // A container that never joined a network has nothing to show.
          if (isContainer(item) && !previous && (!next || next.vm === 'stopped')) continue;
          if (!sameSharedState(next, previous)) saveState(id, 'networkState', next);
        }
      }
      // Running without an object here: deleted while nobody could tell the VM, or not visible to this participant.
      const unlisted = (Array.isArray(result?.unlisted) ? result.unlisted : []).filter(id => !asked.has(id));
      if (unlisted.length) schedulePrune(unlisted);
    } catch (error) {
      lastError = error?.message || String(error);
    }
    return late;
  }

  /** A container whose object was deleted has no controls left, and would keep the VM up for good. */
  function schedulePrune(ids) {
    for (const id of ids) gone.add(String(id));
    clearTimeout(pruneTimer);
    if (disposed) return;
    pruneTimer = setTimeout(() => {
      pruneTimer = null;
      const items = getItems(), ids = [...gone].filter(id => !items[id]).slice(0, MAX_STATUS_IDS);
      gone.clear();
      if (!ids.length || !canExecute()) return;
      for (const id of ids) asked.add(id);
      // The server stops only those that the canvas itself no longer has.
      Promise.resolve(request({ operation: 'prune', containers: ids })).catch(() => {});
    }, PRUNE_MS);
  }

  /** Looks at once at objects that appeared (pasted, or brought back by an undo). */
  function membersChanged() {
    const next = new Map(entries().map(([id, item]) => [id, isContainer(item) || item.runtimeRole === 'paas-app']));
    const previous = known;
    known = next;
    if (!previous) return false;
    for (const [id, container] of previous) {
      if (next.has(id)) continue;
      references.delete(id); stamps.delete(id); logs.delete(id); wanted.delete(id);
      if (container) schedulePrune([id]);
    }
    const appeared = [...next.keys()].filter(id => !previous.has(id));
    for (const id of appeared) asked.delete(id);
    return appeared.length > 0;
  }

  const kick = () => schedule(KICK_MS);

  function drawnNetwork() {
    const built = getNetwork();
    const basis = getBasis();
    return { topology: built?.topology || null, key: built?.key || '', basis: Number.isSafeInteger(basis) && basis >= 0 ? basis : undefined };
  }

  function networkUnsent() {
    if (applying || !canExecute() || !visible()) return false;
    const { topology, key } = drawnNetwork();
    if (!topology || key === appliedKey || (appliedKey === null && !hasNetwork(topology))) return false;
    return !(networkFailed?.key === key && now() - networkFailed.at < NETWORK_RETRY_MS);
  }

  /** Sends the drawn network once it stops changing. Nothing is sent before a network was ever drawn. */
  async function applyNetwork({ force = false } = {}) {
    clearTimeout(networkTimer); networkTimer = null;
    if (disposed || !canExecute() || !visible()) return null;
    const { topology, key, basis } = drawnNetwork();
    if (!topology || (!force && key === appliedKey) || (appliedKey === null && !hasNetwork(topology))) return null;
    if (applying) { await applying.catch(() => {}); return applyNetwork({ force }); }
    const run = request({ operation: 'network_apply', topology, ...(basis !== undefined ? { basis } : {}) });
    applying = run;
    try {
      const result = await run;
      appliedKey = key; networkError = ''; networkFailed = null;
      return result;
    } catch (error) {
      networkError = error?.message || String(error); networkFailed = { key, at: now() };
      return null;
    } finally {
      if (applying === run) applying = null;
      notify(); kick();
    }
  }

  function containerItem(id) {
    const item = getItems()[String(id)];
    if (!isContainer(item)) throw new Error('컨테이너 객체가 필요합니다.');
    return item;
  }
  function imageItem(id) {
    const item = getItems()[String(id)];
    if (!hasImage(item)) throw new Error('이미지 객체가 필요합니다.');
    return item;
  }

  /** Resolves the connected image when the container starts: an empty container needs one. */
  function connectedImage(id) {
    const items = getItems(), ids = connectedImageIds(items, id);
    if (!ids.length) throw new Error('컨테이너에 이미지 객체를 연결하세요.');
    if (ids.length > 1) throw new Error('컨테이너에는 이미지 객체 하나만 연결할 수 있습니다.');
    const image = items[ids[0]], invalid = problemOf(ids[0], image);
    if (invalid) throw new Error(invalid);
    return { id: ids[0], item: image };
  }

  async function act(id, field, optimistic, body, settled = null) {
    const key = String(id), stateOf = () => getItems()[key]?.[field] || null;
    const previous = stateOf();
    // The last action decides what the object shows; an earlier one may end after it.
    touch(key); acting.set(key, (acting.get(key) || 0) + 1);
    const turn = stamps.get(key), last = () => stamps.get(key) === turn;
    saveState(key, field, { ...withoutError(previous), ...optimistic });
    try {
      const result = await request({ objectId: key, ...body });
      if (last() && settled) saveState(key, field, settled(withoutError(stateOf() || previous)));
      return result;
    } catch (error) {
      if (last()) saveState(key, field, { status: 'missing', ...withoutError(stateOf() || previous), job: 'error', error: error?.message || String(error) });
      throw error;
    } finally {
      if (acting.get(key) > 1) acting.set(key, acting.get(key) - 1); else acting.delete(key);
      kick();
    }
  }

  return {
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    get error() { return lastError; },
    connectedImage,
    async start(id) {
      const item = containerItem(id);
      let image = connectedImage(id);
      // Code is built for the engines the VM runs it with.
      if (isBuildSource(image.item) && !languages) { await poll(); image = connectedImage(id); }
      const spec = await specOf(image.id, image.item);
      const env = parseEnv(item.containerEnv);
      const command = String(item.containerCommand || '').trim();
      if (command.length > 4096) throw new Error('명령은 4096자 이하로 입력하세요.');
      const { topology, key, basis } = drawnNetwork();
      const network = topology && (hasNetwork(topology) || appliedKey !== null) ? { topology, ...(basis !== undefined ? { basis } : {}) } : {};
      const result = await act(id, 'containerState', { job: 'queued' }, { operation: 'start', image: spec, command, env, retry: true, ...network });
      if (network.topology) appliedKey = key;
      return result;
    },
    /** Also calls off a start that is still obtaining its image. */
    stop(id) {
      containerItem(id);
      return act(id, 'containerState', { job: 'stopping' }, { operation: 'stop' },
        state => ({ ...state, status: ['running', 'paused'].includes(state.status) ? 'exited' : state.status || 'missing' }));
    },
    async remove(id) {
      containerItem(id);
      return act(id, 'containerState', { job: 'removing' }, { operation: 'remove' }, () => null);
    },
    logs(id, tail = 200) { containerItem(id); return request({ objectId: String(id), operation: 'logs', tail }); },
    exec(id, command) {
      containerItem(id);
      const text = String(command || '').trim();
      if (!text) return Promise.reject(new Error('실행할 명령을 입력하세요.'));
      return request({ objectId: String(id), operation: 'exec', command: text });
    },
    async prepareImage(id) {
      const item = imageItem(id), building = isBuildFrame(item);
      if (building && !languages) await poll();
      const invalid = problemOf(id, item);
      if (invalid) throw new Error(invalid);
      const spec = await specOf(id, item);
      logs.delete(String(id)); wanted.set(String(id), spec);
      return act(id, 'imageState', { job: 'queued', ...(building ? { key: keyOf(id, item) } : {}) }, { operation: 'image_prepare', image: spec, retry: true });
    },
    async removeImage(id) {
      const item = imageItem(id), invalid = !isBusy(item.imageState) && problemOf(id, item);
      if (invalid) throw new Error(invalid);
      return act(id, 'imageState', { job: 'removing' }, { operation: 'image_remove', image: isBusy(item.imageState) && wanted.get(String(id)) || await specOf(id, item) }, () => ({ status: 'missing' }));
    },
    /** Engine settings per language, once the VM's manager has told them. */
    get languages() { return languages; },
    /** What the last build of a frame printed. */
    buildLog: id => logs.get(String(id)) || '',
    /** The drawn network changed: send it to the VM once it settles. */
    networkChanged() {
      clearTimeout(networkTimer); networkTimer = null;
      if (disposed || !running) return;
      networkTimer = setTimeout(() => { void applyNetwork(); }, NETWORK_SETTLE_MS);
    },
    applyNetwork,
    get networkError() { return networkError; },
    /** Live tables and counters of one network object or container, read on demand. */
    networkDetails(id) {
      const item = getItems()[String(id)];
      if (!isNetworkObject(item) && !isContainer(item)) return Promise.reject(new Error('네트워크 객체가 필요합니다.'));
      return request({ objectId: String(id), operation: 'network_status' });
    },
    poll,
    resume() { disposed = false; running = true; known = null; asked.clear(); gone.clear(); schedule(0); },
    dispose() { disposed = true; running = false; clearTimeout(timer); clearTimeout(networkTimer); networkTimer = null; clearTimeout(pruneTimer); listeners.clear(); },
    /** Visible again, or the item set changed: look sooner rather than at the slow interval. */
    refresh({ now: atOnce = false } = {}) {
      if (!running) return;
      const appeared = membersChanged();
      if (!polling && entries().length && (atOnce || appeared || !timer)) schedule(KICK_MS);
    },
    now,
  };
}
