import ItemSubset from '../ItemSubset.js';
import { createContainerLinks, imageSpec, isContainer, isContainerImage, parseEnv, validateImage } from './containerModel.js';
import { DEPLOYMENT_ROLE, POD_ROLE, SERVICE_ROLE } from './kubeRoles.js';
import { digest } from '../digest.js';

// Kubernetes objects on the canvas. An image object connected to a Deployment or
// Pod decides what it runs; a Service sends traffic to the one it is connected to.
// Settings live on the canvas object and reach the cluster when they are applied;
// `kubeState` is what the cluster reported last, the same for every participant.
export { DEPLOYMENT_ROLE, POD_ROLE, SERVICE_ROLE };
export const KUBE_ROLES = [DEPLOYMENT_ROLE, SERVICE_ROLE, POD_ROLE];
export const KUBE_LABELS = { [DEPLOYMENT_ROLE]: 'Deployment', [SERVICE_ROLE]: 'Service', [POD_ROLE]: 'Pod' };
export const MAX_REPLICAS = 12;

export const isKubeObject = item => item?.kind === 'shape' && KUBE_ROLES.includes(item.runtimeRole);
export const isKubeWorkload = item => isKubeObject(item) && item.runtimeRole !== SERVICE_ROLE;
/** What a Service can stand in front of. */
export const isServiceTarget = item => isKubeWorkload(item) || isContainer(item);

export const KUBE_DEFAULTS = {
  [DEPLOYMENT_ROLE]: () => ({ kubeName: '', kubeCommand: '', kubeEnv: '', kubeReplicas: 2, kubePort: 0 }),
  [SERVICE_ROLE]: () => ({ kubeName: 'web', kubePort: 80, kubeTargetPort: 8080 }),
  [POD_ROLE]: () => ({ kubeName: '', kubeCommand: '', kubeEnv: '', kubePort: 0 }),
};

export const kubeNameOf = item => String((isContainer(item) ? item.containerName : item?.kubeName) || '').trim().slice(0, 80);
export const validPort = value => Number.isInteger(value) && value >= 1 && value <= 65535;

/** '' or why these settings cannot be used. */
export function validateKube(item) {
  if (item.runtimeRole === SERVICE_ROLE) {
    if (!/^[a-z]([-a-z0-9]{0,61}[a-z0-9])?$/.test(item.kubeName || '')) return '서비스 이름은 소문자로 시작하고 소문자·숫자·하이픈만 쓸 수 있습니다.';
    return validPort(item.kubePort) && validPort(item.kubeTargetPort) ? '' : '포트는 1~65535로 입력하세요.';
  }
  if (item.kubePort && !validPort(item.kubePort)) return '포트는 1~65535로 입력하세요.';
  if (String(item.kubeCommand || '').length > 4096) return '명령은 4096자 이하로 입력하세요.';
  if (item.runtimeRole === DEPLOYMENT_ROLE && !(Number.isInteger(item.kubeReplicas) && item.kubeReplicas >= 0 && item.kubeReplicas <= MAX_REPLICAS)) return '복제본은 0~12개로 지정하세요.';
  try { parseEnv(item.kubeEnv); } catch (error) { return error.message; }
  return '';
}

const ISSUES = {
  noImage: '이미지 객체를 연결하면 그 이미지로 실행합니다.',
  manyImages: '이미지 객체는 하나만 연결하세요.',
  dockerfile: 'Kubernetes에서는 레지스트리 이미지만 쓸 수 있습니다.',
  noTarget: 'Deployment나 Pod 객체를 연결하면 그쪽으로 요청을 보냅니다.',
  manyTargets: '서비스에는 대상을 하나만 연결하세요.',
};

/**
 * What an object asks of the cluster: the settings of an apply request and a
 * revision that changes with them. `links` are the connected images, `view` the
 * connected target. Throws when something is missing. The number of replicas is not
 * part of the revision: it is changed directly.
 */
export function desiredKube(item, links = [], view = null) {
  const invalid = validateKube(item);
  if (invalid) throw new Error(invalid);
  if (item.runtimeRole === SERVICE_ROLE) {
    if (view?.targets?.length !== 1) throw new Error(view?.targets?.length ? ISSUES.manyTargets : ISSUES.noTarget);
    const settings = { name: item.kubeName, port: item.kubePort, targetPort: item.kubeTargetPort, targetId: view.targets[0].id };
    return { ...settings, revision: digest(JSON.stringify(settings)) };
  }
  if (links.length !== 1) throw new Error(links.length ? ISSUES.manyImages : ISSUES.noImage);
  const image = links[0].item, problem = validateImage(image);
  // Built images exist only in this canvas's VM.
  if (!isContainerImage(image) || image.imageSource === 'dockerfile') throw new Error(ISSUES.dockerfile);
  if (problem) throw new Error(problem);
  const settings = { name: kubeNameOf(item), image: imageSpec(image).reference, command: String(item.kubeCommand || '').trim(), env: parseEnv(item.kubeEnv), ...(item.kubePort ? { port: item.kubePort } : {}) };
  return { ...settings, revision: digest(JSON.stringify(settings)) };
}

/** The same without throwing: `{ revision }` or `{ issue }`. */
export function kubePlan(item, links, view) {
  try { return { revision: desiredKube(item, links, view).revision }; } catch (error) { return { issue: error.message }; }
}

/** Applied, but the drawing or the settings have changed since. */
export const isKubeChanged = (state, plan) => Boolean(isDeployed(state) && plan.revision && state.revision !== plan.revision);
export const isDeployed = state => Boolean(state && state.phase !== 'missing' && state.phase !== 'deleting');

/** One request body for the server. `state` supplies the version the change is based on. */
export function kubeRequest(id, operation, state, desired = {}) {
  const body = { objectId: String(id), operation };
  if (!['status', 'logs', 'request', 'pod_delete'].includes(operation)) {
    if (typeof state?.version !== 'string' || state.phase === 'deleting' || (operation !== 'apply' && !state.version)) throw new Error('배포 상태를 새로 고친 뒤 다시 시도하세요.');
    body.version = state.version;
  }
  return { ...body, ...desired };
}

// --- What the cluster reports ------------------------------------------------

const POD_PHASES = new Set(['pending', 'starting', 'waiting', 'not-ready', 'running', 'succeeded', 'failed', 'terminating']);
const SETTLED_PODS = new Set(['running', 'succeeded']);
const text = (value, limit) => String(value ?? '').slice(0, limit);

/** The part of a state kept on the object: small, and without what changes on every read. */
export function sharedKubeState(state) {
  if (!state || state.phase === 'missing') return null;
  const shared = { phase: text(state.phase, 20) };
  if (state.revision) shared.revision = text(state.revision, 64);
  for (const key of ['desired', 'ready', 'updated', 'port', 'targetPort']) if (Number.isInteger(state[key])) shared[key] = state[key];
  for (const [key, limit] of [['image', 255], ['message', 400], ['service', 63], ['clusterIP', 64], ['target', 128]]) if (state[key]) shared[key] = text(state[key], limit);
  if (Array.isArray(state.pods)) shared.pods = state.pods.slice(-16).map(pod => ({
    name: text(pod.name, 253), phase: POD_PHASES.has(pod.phase) ? pod.phase : 'pending', ready: Boolean(pod.ready), restarts: Number(pod.restarts) || 0,
    ...Object.fromEntries([['reason', 80], ['message', 240], ['ip', 64], ['node', 80], ['image', 255], ['started', 40], ['template', 40]].filter(([key]) => pod[key]).map(([key, limit]) => [key, text(pod[key], limit)])),
    ...(Number.isInteger(pod.exitCode) ? { exitCode: pod.exitCode } : {}),
  }));
  if (Array.isArray(state.endpoints)) shared.endpoints = state.endpoints.slice(0, 32).map(end => ({ pod: text(end.pod, 253), ip: text(end.ip, 64), ready: Boolean(end.ready) }));
  return shared;
}

export const podTrouble = pod => Boolean(pod && (pod.phase === 'waiting' || pod.phase === 'failed' || (pod.phase === 'pending' && pod.reason)));
/** Still moving: worth reading again soon. */
export const isKubeMoving = state => Boolean(state && (['progressing', 'deleting'].includes(state.phase) || state.pods?.some(pod => !SETTLED_PODS.has(pod.phase))));

/** One word for an object's state, shown in its header and read by tests. */
export function kubePhase(item) {
  const state = item?.kubeState;
  if (!state) return 'missing';
  if (item.runtimeRole === SERVICE_ROLE && state.phase === 'progressing') return 'no-endpoints';
  if (state.phase === 'progressing' && state.pods?.some(podTrouble)) return 'failing';
  return state.phase;
}
export const KUBE_PHASE_LABELS = {
  missing: '미배포', progressing: '배포 중', failing: '확인 필요', failed: '배포 실패', ready: '준비 완료', stopped: '중지됨', deleting: '삭제 중', 'no-endpoints': '받을 Pod 없음',
};
export const POD_PHASE_LABELS = {
  pending: '배치 대기', starting: '시작 중', waiting: '실행 실패', 'not-ready': '준비 중', running: '실행 중', succeeded: '종료됨', failed: '오류로 종료됨', terminating: '종료 중',
};
/** The part of a pod's name that differs between the pods of one object. */
export const shortPodName = name => String(name || '').split('-').at(-1);

/** The newest template among a Deployment's pods: the others belong to the version being replaced. */
export function currentTemplate(pods = []) {
  let newest = null;
  for (const pod of pods) if (pod.template && pod.phase !== 'terminating' && (!newest || String(pod.started || '~') >= String(newest.started || '~'))) newest = pod;
  return newest?.template || '';
}

// --- What is connected to what -----------------------------------------------

/**
 * Object id to what surrounds it: a Service's targets, a workload's services. Kept
 * from snapshot deltas, so the same Map (and the same view of an object) is returned
 * until a connector or one of these objects changes.
 */
export function createKubeIndex() {
  const edges = new ItemSubset(item => item?.kind === 'connector');
  const nodes = new ItemSubset(item => isKubeObject(item) || isContainer(item));
  let lastEdges = null, lastNodes = null, views = new Map();
  return {
    update(items) {
      const nextEdges = edges.update(items), nextNodes = nodes.update(items);
      if (nextEdges === lastEdges && nextNodes === lastNodes) return views;
      lastEdges = nextEdges; lastNodes = nextNodes;
      const byId = new Map(nextNodes.map(([id, item]) => [String(id), item])), targets = new Map(), services = new Map();
      const add = (map, id, peer) => { if (!map.has(id)) map.set(id, new Map()); map.get(id).set(peer.id, peer); };
      for (const [, edge] of nextEdges) {
        const a = String(edge?.from ?? ''), b = String(edge?.to ?? '');
        for (const [service, target] of [[a, b], [b, a]]) {
          const from = byId.get(service), to = byId.get(target);
          if (from?.runtimeRole !== SERVICE_ROLE || !isServiceTarget(to)) continue;
          add(targets, service, { id: target, role: to.runtimeRole, name: kubeNameOf(to) });
          add(services, target, { id: service, role: SERVICE_ROLE, name: kubeNameOf(from), port: from.kubePort });
        }
      }
      const next = new Map();
      const list = map => [...(map?.values() || [])].sort((x, y) => (x.id < y.id ? -1 : 1));
      for (const [id, item] of byId) {
        if (!isKubeObject(item)) continue;
        const view = item.runtimeRole === SERVICE_ROLE ? { targets: list(targets.get(id)) } : { services: list(services.get(id)) };
        const previous = views.get(id);
        next.set(id, previous && JSON.stringify(previous) === JSON.stringify(view) ? previous : view);
      }
      if (next.size !== views.size || [...next].some(([id, view]) => views.get(id) !== view)) views = next;
      return views;
    },
  };
}

/** Both kinds of connection of one object, for a caller without the indexes (an MCP call). */
export function kubeSurroundings(items, id) {
  return { links: createContainerLinks().update(items).get(String(id)) || [], view: createKubeIndex().update(items).get(String(id)) || null };
}
