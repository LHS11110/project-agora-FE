import ItemSubset from '../ItemSubset.js';
import { isBuildSource } from '../containers/containerModel.js';
import { digest } from '../digest.js';
import { entriesInFrame } from '../portfolio/frameControl.js';
import { isBlueprintCode, isBlueprintNode } from '../runtime/blueprintGraph.js';
import { planBuild } from './buildPlan.js';
import { buildSpec, dockerBuild } from './dockerBuild.js';

const nameOf = docker => digest(JSON.stringify([docker.dockerfile, docker.files, docker.stages]));

/**
 * The builds of the canvas: for a frame that builds or a single code object, what it
 * consists of (`plan`), the Docker build made from it (`docker`), a `key` that changes
 * with it, and the request to the VM (`spec()`). Worked out again only when a code, a
 * connector, the frame or the engines of the VM changed.
 *
 * `query` (bounds → spatial index entries) says what a frame contains; the index follows
 * the items, so membership is taken in `update`, which runs after it. `getRuntime` gives
 * the engine settings per language, or null while they are unknown.
 */
export function createBuilds({ getItems, query, getRuntime = () => null }) {
  const connectors = new ItemSubset(item => item?.kind === 'connector');
  const parts = new ItemSubset(item => isBlueprintCode(item) || isBlueprintNode(item) || item?.kind === 'value');
  const members = new Map(), known = new Map();

  const inside = (id, frame) => entriesInFrame(id, frame, query).filter(({ item }) => isBlueprintCode(item) || isBlueprintNode(item)).map(entry => String(entry.id)).sort();

  function of(id) {
    const key = String(id), items = getItems(), source = items[key];
    if (!isBuildSource(source)) { known.delete(key); members.delete(key); return null; }
    if (source.kind === 'frame' && !members.has(key)) members.set(key, inside(key, source));
    const ids = source.kind === 'frame' ? members.get(key) : [key];
    const basis = [connectors.update(items), parts.update(items), ids, getRuntime()], last = known.get(key);
    if (last && basis.every((part, index) => part === last.basis[index])) return last.build;
    const plan = planBuild(items, ids.filter(member => items[member]), basis[0]), docker = plan.problem ? null : dockerBuild(plan, basis[3]);
    // Code, then engines: who may not execute never learns the engines, and compares only the code.
    const name = docker ? `${nameOf(dockerBuild(plan, null))}.${basis[3] ? nameOf(docker) : ''}` : '';
    // The same build in another basis keeps its identity, and what was computed from it.
    let build = last?.build;
    if (!build || build.key !== name || JSON.stringify([build.plan.entries, build.plan.notes, build.plan.problem]) !== JSON.stringify([plan.entries, plan.notes, plan.problem])) {
      let spec = null;
      build = { plan, docker, key: name, spec: () => (spec ||= buildSpec(docker).then(value => ({ ...value, owner: key }))) };
    }
    known.set(key, { basis, build });
    return build;
  }

  return {
    of,
    /** Takes in what a frame contains now. */
    update(id) {
      const key = String(id), frame = getItems()[key];
      if (frame?.kind === 'frame') {
        const next = inside(key, frame), before = members.get(key);
        if (!before || before.length !== next.length || next.some((member, index) => member !== before[index])) members.set(key, next);
      }
      return of(key);
    },
  };
}
