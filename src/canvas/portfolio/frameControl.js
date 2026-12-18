import ItemSubset from '../ItemSubset.js';
import { buildPhase, containerPhase, isBusy, isContainer } from '../containers/containerModel.js';
import { ui } from '../../i18n/locale.js';
import { hasFrameControls, hasFrameRole } from './frameModel.js';

// A frame can act on what lies inside it: its range is what is drawn, so an object
// belongs to it while the object's centre is within the frame.
const PARALLEL = 3;
const NOT_STATEFUL = new Set(['portfolio', 'channel']);
const EMPTY = Object.freeze({ containers: [], total: 0, running: 0, busy: 0, objects: { total: 0, locked: 0, hidden: 0 }, build: null, batch: null, message: '' });

/** Spatial index entries whose centre is inside `frame`. `query`: bounds → entries. */
export function entriesInFrame(frameId, frame, query) {
  const area = { minX: frame.x, minY: frame.y, maxX: frame.x + frame.width, maxY: frame.y + frame.height };
  return query(area).filter(({ id, item, bounds }) => {
    if (!item || !bounds || String(id) === String(frameId) || NOT_STATEFUL.has(item.kind)) return false;
    const x = (bounds.minX + bounds.maxX) / 2, y = (bounds.minY + bounds.maxY) / 2;
    return x >= area.minX && x <= area.maxX && y >= area.minY && y <= area.maxY;
  });
}

const nameOf = item => item?.containerName || ui('컨테이너');

function summarize(frameId, frame, query, isHidden, builds) {
  const entries = entriesInFrame(frameId, frame, query), view = { ...EMPTY };
  if (hasFrameRole(frame, 'containers')) {
    view.containers = entries.filter(({ item }) => isContainer(item)).map(({ id, item }) => ({ id: String(id), name: nameOf(item), phase: containerPhase(item.containerState, true) }))
      .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
    view.total = view.containers.length;
    view.running = view.containers.filter(({ phase }) => phase === 'running').length;
    view.busy = entries.filter(({ item }) => isContainer(item) && isBusy(item.containerState)).length;
  }
  if (hasFrameRole(frame, 'objects')) {
    view.objects = { total: entries.length, locked: entries.filter(({ item }) => item.locked === true).length, hidden: entries.filter(({ item }) => isHidden(item)).length };
  }
  if (hasFrameRole(frame, 'build')) {
    const build = builds?.update(frameId), plan = build?.plan, state = frame.imageState || null, phase = buildPhase(state, build);
    let order = 0;
    view.build = {
      phase, size: phase === 'ready' ? state.size || 0 : 0, error: phase === 'error' ? state.error || '' : '',
      problem: plan?.entries.length && plan.problem ? ui(plan.problem, plan.problemValues) : '', notes: (plan?.notes || []).map(note => ui(note.text, note.values)),
      entries: (plan?.entries || []).map(({ id, name, language, role }) => ({ id, name, language, role, ...(role === 'step' ? { order: ++order } : {}) })),
    };
  }
  return view;
}

/**
 * What the frames with controls show and do. `update` runs after every change of the
 * items; a frame's view keeps its identity until something it shows changes, and
 * `onChange(id)` then says that its picture is out of date.
 *
 * `setLocked(ids, locked)` and `setHidden(ids, hidden)` change objects; `canWrite(item)`
 * and `canExecute(item)` say which ones this participant may. `notify(text)` tells what
 * went wrong: the buttons are also on the canvas, where a frame has no room for it.
 */
export function createFrameControls({ getItems, query, controller, canWrite = () => true, canExecute = () => true, setLocked, setHidden, isHidden = () => false, canHide = () => true, onChange = () => {}, notify = () => {}, builds = null, createContainer = () => false }) {
  const frames = new ItemSubset(hasFrameControls), views = new Map(), keys = new Map(), listeners = new Set();
  let seen = null;

  const keep = (id, view) => { views.set(id, view); for (const listener of listeners) listener(); onChange(id); };
  const show = (id, changes) => { if (getItems()[id]) keep(id, { ...(views.get(id) || EMPTY), ...changes }); if (changes.message) notify(changes.message); };

  /** `again`: something other than the items changed (the engines that code is built for). */
  function update(items = getItems(), { again = false } = {}) {
    if (items === seen && !again) return;
    seen = items;
    const present = new Set();
    for (const [id, frame] of frames.update(items)) {
      present.add(id);
      const view = summarize(id, frame, query, isHidden, builds), key = JSON.stringify(view);
      if (keys.get(id) === key) continue;
      keys.set(id, key);
      const { batch = null, message = '' } = views.get(id) || {};
      keep(id, { ...view, batch, message });
    }
    for (const id of [...views.keys()]) if (!present.has(id)) { views.delete(id); keys.delete(id); }
  }

  function frameOf(id, role) {
    const frame = getItems()[String(id)];
    if (!hasFrameRole(frame, role)) throw new Error(ui('이 프레임에는 켜져 있지 않은 기능입니다.'));
    return frame;
  }

  const ACTIONS = {
    start: { wanted: item => item.containerState?.status !== 'running' && !isBusy(item.containerState), act: id => controller.start(id) },
    stop: { wanted: item => item.containerState?.status === 'running' || isBusy(item.containerState), act: id => controller.stop(id) },
    restart: { wanted: item => item.containerState?.status === 'running', act: async id => { await controller.stop(id); await controller.start(id); } },
  };

  /** Starts, stops or restarts every container in the frame that needs it. One that fails does not hold up the others. */
  async function containers(frameId, action) {
    const id = String(frameId), { wanted, act } = ACTIONS[action];
    frameOf(id, 'containers');
    if (views.get(id)?.batch) return null;
    show(id, { batch: { action, done: 0, total: 0 }, message: '' });
    const failed = [];
    let done = 0, message = '';
    try {
      // The state on the objects can be a minute old.
      await controller.poll();
      const targets = entriesInFrame(id, frameOf(id, 'containers'), query).map(entry => [String(entry.id), getItems()[String(entry.id)]])
        .filter(([, item]) => isContainer(item) && wanted(item));
      const total = targets.length;
      show(id, { batch: { action, done, total } });
      const one = async ([target, item]) => {
        try {
          if (!canExecute(item)) throw new Error('이 그룹에는 실행 권한이 없습니다.');
          await act(target);
        } catch (error) { failed.push({ id: target, name: nameOf(item), message: error?.message || String(error) }); }
        show(id, { batch: { action, done: ++done, total } });
      };
      // The first start may boot the VM: the others wait for that instead of racing it.
      if (action !== 'stop' && targets.length) await one(targets.shift());
      await Promise.all(Array.from({ length: PARALLEL }, async () => { while (targets.length) await one(targets.shift()); }));
      message = !total ? ui('대상 컨테이너가 없습니다.')
        : failed.length ? ui('{v0}개 중 {v1}개 실패: {v2}', { v0: total, v1: failed.length, v2: failed.map(entry => `${entry.name} — ${ui(entry.message)}`).join(' / ') }) : '';
      return { total, failed };
    } catch (error) { message = ui(error?.message || String(error)); throw error; } finally {
      if (views.has(id)) show(id, { batch: null, message });
    }
  }

  /** Locks, unlocks, hides or shows every object in the frame this participant may change. */
  function objects(frameId, action) {
    const id = String(frameId), inside = entriesInFrame(id, frameOf(id, 'objects'), query).map(entry => [String(entry.id), getItems()[String(entry.id)]]).filter(([, item]) => item);
    const locking = action === 'lock' || action === 'unlock', on = action === 'lock' || action === 'hide';
    const pending = inside.filter(([, item]) => (locking ? (item.locked === true) !== on : canHide(item) && isHidden(item) !== on));
    // A locked object keeps its state until it is unlocked.
    const allowed = pending.filter(([, item]) => canWrite(item) && (locking || item.locked !== true)).map(([target]) => target);
    if (allowed.length) (locking ? setLocked : setHidden)(allowed, on);
    const skipped = pending.length - allowed.length;
    show(id, { message: skipped ? ui('잠겼거나 쓰기 권한이 없는 객체 {v0}개는 바꾸지 않았습니다.', { v0: skipped }) : '' });
    return { changed: allowed.length, skipped };
  }

  /** `start` builds the code in the frame, `cancel` calls that off, `remove` deletes the image from the VM, `container` adds a container that runs it. */
  async function build(frameId, action) {
    const id = String(frameId);
    frameOf(id, 'build');
    show(id, { message: '' });
    try {
      if (action === 'container') { if (createContainer(id) === false) throw new Error('컨테이너를 만들지 못했습니다. 연결과 권한을 확인해주세요.'); }
      else await (action === 'start' ? controller.prepareImage(id) : controller.removeImage(id));
    } catch (error) { show(id, { message: ui(error?.message || String(error)) }); throw error; }
  }

  return {
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    getView: id => views.get(String(id)) || EMPTY,
    update, containers, objects, build,
    /** The Docker build itself, to look at or take elsewhere. */
    buildOf: id => builds?.of(id) || null,
    buildLog: id => controller.buildLog?.(id) || '',
  };
}
