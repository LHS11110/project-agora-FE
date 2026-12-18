import {
  addOrder, arrangePlacer, assemblyProblem, assemblyRoute, clearPlaced, isAssembler, isAssemblyObject, removeOrder, requestRevision, shipProduct,
} from './assemblyModel.js';

/**
 * What people do with assembly objects on the canvas page. Every action is one commit
 * through `patchItems` (which checks permissions and locks); a refused action tells why
 * through `notify` and returns false.
 */
export function createAssemblyController({ getItems, patchItems, canWrite = () => true, notify = () => {}, focus = () => {}, player = null, now = () => Date.now() }) {
  const commit = (changes, before) => {
    for (const [id, item] of Object.entries(changes)) {
      const previous = getItems()[id];
      if (previous && !canWrite(previous)) throw new Error('이 객체를 바꿀 권한이 없습니다.');
      const problem = assemblyProblem(item);
      if (problem) throw new Error(problem);
    }
    before?.(changes);
    return patchItems(changes) !== false;
  };
  const run = (work, before) => {
    try { return commit(work(getItems()), before); } catch (error) { notify(error.message); return false; }
  };
  const one = (id, change) => items => ({ [id]: change(items[id]) });

  return {
    /** A new order on the assembler. */
    order: (id, task, language) => run(one(id, item => addOrder(item, task, { now: now(), language }))),
    remove: (id, order) => run(one(id, item => removeOrder(item, order))),
    clearPlaced: id => run(one(id, item => clearPlaced(item))),
    /** Approves the product: it rides the belts to the placer. */
    approve: (id, order) => run(items => shipProduct(items, id, order, { now: now() }), changes => {
      for (const [key, item] of Object.entries(changes)) if (item.assemblyProduct?.transit) player?.hold(key, item);
    }),
    revise: (id, order, feedback) => run(items => requestRevision(items, id, order, feedback, { now: now() })),
    arrange: id => run(items => arrangePlacer(items, id)),
    /** Settings of an assembly object (a role's own fields, a title). */
    settings: (id, patch) => run(one(id, item => {
      if (!isAssemblyObject(item)) throw new Error('조립·컨베이어·배치 객체가 아닙니다.');
      return { ...item, ...patch };
    })),
    route: id => (isAssembler(getItems()[id]) ? assemblyRoute(getItems(), id) : null),
    item: id => getItems()[id] || null,
    focus,
  };
}
