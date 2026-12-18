import ItemSubset from '../ItemSubset.js';
import { isBuildFrame } from '../portfolio/frameModel.js';
import { isBlueprintCode } from '../runtime/blueprintGraph.js';
import { ui } from '../../i18n/locale.js';
import { DEPLOYMENT_ROLE, POD_ROLE } from './kubeRoles.js';

// Container objects run in this canvas's VM through Podman (Docker compatible).
// An image object connected to a container decides the environment it starts from.
export const CONTAINER_ROLE = 'container';
export const IMAGE_ROLE = 'container-image';
export const DOCKERFILE_REPOSITORY = 'localhost/agora-dockerfile';
export const ACTIVE_JOBS = new Set(['queued', 'pulling', 'building', 'starting', 'stopping', 'removing']);
/** Work that a stop can still call off. */
export const CANCELLABLE_JOBS = new Set(['queued', 'pulling', 'building', 'starting']);
const MAX_ENV = 32;
const ENV_KEY = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;

export const isContainer = item => item?.kind === 'shape' && item.runtimeRole === CONTAINER_ROLE;
/** Objects that run the image object connected to them. */
export const runsImage = item => item?.kind === 'shape' && [CONTAINER_ROLE, 'paas-app', DEPLOYMENT_ROLE, POD_ROLE].includes(item.runtimeRole);
export const isContainerImage = item => item?.kind === 'shape' && item.runtimeRole === IMAGE_ROLE;

/** Objects whose code is built into the image (build/): a frame that builds, or one code object. */
export const isBuildSource = item => isBuildFrame(item) || isBlueprintCode(item);
const givesImage = item => isContainerImage(item) || isBuildSource(item);

export const newContainer = () => ({ containerName: '', containerCommand: '', containerEnv: '' });
export const newContainerImage = () => ({ imageSource: 'registry', imageName: 'python:3.12-slim', dockerfile: 'FROM python:3.12-slim\nRUN pip install --no-cache-dir numpy\n' });

function linkOf(items, edge) {
  const from = String(edge?.from ?? ''), to = String(edge?.to ?? '');
  const a = items.get ? items.get(from) : items[from], b = items.get ? items.get(to) : items[to];
  if (runsImage(a) && givesImage(b)) return [from, to];
  if (runsImage(b) && givesImage(a)) return [to, from];
  return null;
}

/** A code object beside a connected image or build frame is a note about the container, not a second image. */
function imagesOf(items, ids) {
  const item = id => (items.get ? items.get(id) : items[id]), all = [...ids].sort(), images = all.filter(id => !isBlueprintCode(item(id)));
  return images.length ? images : all;
}

/** What gives a container, Deployment or Pod its image (image objects, build frames, code), in either direction, by id. */
export function connectedImageIds(items, containerId) {
  const ids = new Set();
  for (const item of Object.values(items || {})) {
    if (item?.kind !== 'connector') continue;
    const link = linkOf(items, item);
    if (link && link[0] === String(containerId)) ids.add(link[1]);
  }
  return imagesOf(items, ids);
}

/**
 * Container, Deployment or Pod → connected images, kept from snapshot deltas so a large canvas is not
 * scanned on every edit. Returns the same Map until a connector or node changes.
 */
export function createContainerLinks() {
  const connectors = new ItemSubset(item => item?.kind === 'connector');
  const nodes = new ItemSubset(item => runsImage(item) || givesImage(item));
  let edges = null, members = null, links = new Map();
  return {
    update(items) {
      const nextEdges = connectors.update(items), nextMembers = nodes.update(items);
      if (nextEdges === edges && nextMembers === members) return links;
      edges = nextEdges; members = nextMembers;
      const byId = new Map(nextMembers), found = new Map();
      for (const [, edge] of nextEdges) {
        const link = linkOf(byId, edge);
        if (!link) continue;
        if (!found.has(link[0])) found.set(link[0], new Set());
        found.get(link[0]).add(link[1]);
      }
      const next = new Map([...found].map(([id, images]) => [id, imagesOf(byId, images).map(imageId => ({ id: imageId, item: byId.get(imageId) }))]));
      // Code that has nothing to do with containers is edited and moved all the time.
      const same = next.size === links.size && [...next].every(([id, images]) => links.get(id)?.length === images.length && images.every((image, index) => image.item === links.get(id)[index].item));
      if (!same) links = next;
      return links;
    },
  };
}

/** What the VM needs to obtain an image object's image. */
export function imageSpec(item) {
  if (item?.imageSource === 'dockerfile') return { source: 'dockerfile', dockerfile: String(item.dockerfile || '') };
  return { source: 'registry', reference: String(item?.imageName || '').trim() };
}

export function imageLabel(item) {
  if (!item) return '';
  if (isBuildFrame(item)) return `${ui('프레임 빌드')} · ${item.title || ui('프레임')}`;
  if (isBlueprintCode(item)) return `${ui('코드 빌드')} · ${item.filename || ui('코드')}`;
  if (item.imageSource === 'dockerfile') {
    const base = /^\s*FROM\s+(\S+)/im.exec(item.dockerfile || '')?.[1];
    return base ? `Dockerfile · ${base}` : 'Dockerfile';
  }
  return String(item.imageName || '').trim();
}

export async function sha256Hex(text) {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
}

/** The name of a built image: its Dockerfile and, with files, those too (containers.py dockerfile_reference). */
export async function dockerfileReference({ dockerfile, files = {} }) {
  const text = Object.keys(files).length ? buildDigestText(dockerfile, files) : dockerfile;
  return `${DOCKERFILE_REPOSITORY}:${(await sha256Hex(text)).slice(0, 40)}`;
}

/** What a build's name is computed from. */
export function buildDigestText(dockerfile, files) {
  const part = text => `${new TextEncoder().encode(text).length}:${text}`;
  return ['files', part(dockerfile), ...Object.keys(files).sort((a, b) => (a < b ? -1 : 1)).flatMap(path => [part(path), part(files[path])])].join('\n');
}

/** The name the VM keeps an image object's image under; built images are content addressed. */
export async function imageReference(item) {
  const spec = imageSpec(item);
  if (spec.source === 'dockerfile') return spec.dockerfile.trim() ? dockerfileReference(spec) : '';
  return spec.reference;
}

export function validateImage(item) {
  const spec = imageSpec(item);
  if (spec.source === 'dockerfile') {
    if (!/^\s*FROM\s+\S/im.test(spec.dockerfile)) return 'Dockerfile에는 FROM 명령이 필요합니다.';
    if (new TextEncoder().encode(spec.dockerfile).length > 65536) return 'Dockerfile은 64KB 이하로 입력하세요.';
    return '';
  }
  if (!spec.reference) return '이미지 이름을 입력하세요.';
  if (spec.reference.length > 255 || /\s/.test(spec.reference)) return '이미지 이름 형식이 올바르지 않습니다. 예: python:3.12-slim';
  return '';
}

/** KEY=VALUE lines; blank lines and # comments are ignored. */
export function parseEnv(text) {
  const env = [], keys = new Set();
  for (const raw of String(text || '').split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const index = line.indexOf('=');
    const key = index > 0 ? line.slice(0, index).trim() : '';
    if (!ENV_KEY.test(key) || keys.has(key)) throw new Error('환경 변수는 KEY=VALUE 형식이어야 합니다.');
    keys.add(key);
    env.push(`${key}=${line.slice(index + 1)}`);
  }
  if (env.length > MAX_ENV) throw new Error('환경 변수는 32개까지 지정할 수 있습니다.');
  return env;
}

/** The part of a VM status that every participant sees on the object. */
export function sharedContainerState(status, vm) {
  if (vm === 'stopped') return { status: 'vm-stopped' };
  if (!status) return null;
  const job = status.job && (ACTIVE_JOBS.has(status.job.status) || status.job.status === 'error') ? status.job : null;
  const state = { status: String(status.status || 'missing') };
  if (status.image) state.image = String(status.image).slice(0, 255);
  if (['host', 'isolated'].includes(status.network) && state.status === 'running') state.network = status.network;
  if (Number.isInteger(status.exitCode) && state.status === 'exited') state.exitCode = status.exitCode;
  if (job) {
    state.job = job.status;
    if (job.error) state.error = String(job.error).slice(0, 600);
  }
  return state;
}

export function sharedImageState(status, vm, previous, errorLength = 600) {
  if (vm === 'stopped') return previous?.status === 'ready' ? { status: 'ready', ...(previous.size ? { size: previous.size } : {}) } : { status: 'unknown' };
  if (!status) return null;
  const job = status.job && (ACTIVE_JOBS.has(status.job.status) || status.job.status === 'error') ? status.job : null;
  const state = { status: status.status === 'ready' ? 'ready' : 'missing' };
  if (state.status === 'ready' && Number(status.size) > 0) state.size = Number(status.size);
  if (job && !(state.status === 'ready' && job.status === 'error')) {
    state.job = job.status;
    if (job.error) state.error = String(job.error).slice(0, errorLength);
  }
  return state;
}

const comparable = state => JSON.stringify(state ? Object.fromEntries(Object.entries(state).filter(([key]) => key !== 'updatedAt').sort()) : null);
export const sameSharedState = (a, b) => comparable(a) === comparable(b);

export const isBusy = state => ACTIVE_JOBS.has(state?.job);

/** One word for an object's state, shown in its header and read by tests. */
export function containerPhase(state, hasImage) {
  if (isBusy(state)) return state.job;
  // A running container is running, whatever was last refused to it.
  if (state?.job === 'error' && state.status !== 'running') return 'error';
  switch (state?.status) {
    case 'running': return 'running';
    case 'exited': case 'stopped': return 'exited';
    case 'created': case 'configured': return 'created';
    case 'vm-stopped': return 'vm-stopped';
    case 'paused': return 'paused';
    default: return hasImage ? 'ready' : 'empty';
  }
}

export const CONTAINER_PHASE_LABELS = {
  empty: '빈 컨테이너', ready: '시작 대기', queued: '대기 중', pulling: '이미지 내려받는 중', building: '이미지 빌드 중',
  starting: '시작 중', stopping: '중지 중', removing: '삭제 중', running: '실행 중', exited: '중지됨', created: '생성됨', paused: '일시 정지됨',
  'vm-stopped': 'VM 중지됨', error: '오류',
};

export function imagePhase(state) {
  if (isBusy(state)) return state.job;
  if (state?.job === 'error') return 'error';
  return state?.status === 'ready' ? 'ready' : state?.status === 'unknown' ? 'unknown' : 'missing';
}

/** The state of a frame's image, seen from the code that is in the frame now. */
export function buildPhase(state, build) {
  const phase = imagePhase(state);
  if (!['ready', 'missing', 'unknown', 'error'].includes(phase)) return phase;
  if (!build || build.plan.problem) return build?.plan.entries.length ? 'invalid' : 'empty';
  if (state?.key === build.key || (build.key.endsWith('.') && state?.key?.startsWith(build.key))) return phase;
  return state?.status === 'ready' ? 'changed' : 'missing';
}

export const IMAGE_PHASE_LABELS = {
  missing: '준비 안 됨', unknown: '확인 필요', queued: '대기 중', pulling: '내려받는 중', building: '빌드 중', removing: '삭제 중', ready: '준비됨', error: '오류',
  changed: '코드 바뀜', invalid: '확인 필요', empty: '코드 없음',
};

export function formatBytes(bytes) {
  const value = Number(bytes);
  if (!(value > 0)) return '';
  const units = ['B', 'KB', 'MB', 'GB'];
  let index = 0, size = value;
  while (size >= 1000 && index < units.length - 1) { size /= 1000; index++; }
  return `${size >= 100 || index === 0 ? Math.round(size) : size.toFixed(1)} ${units[index]}`;
}

/** An error as shown: its first line is ours, what follows was printed by a compiler or the engine. */
export function errorText(error) {
  const [first, ...printed] = String(error || '').split('\n');
  return [ui(first), ...printed].join('\n');
}

/** Terminal colour and cursor sequences make no sense in a plain log view. */
export const stripAnsi = text => String(text || '').replace(/\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07]*(\x07|\x1b\\)|\r(?!\n)/g, '');
