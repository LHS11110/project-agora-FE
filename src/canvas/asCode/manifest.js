import {validFrame,validFrameField,validCursor} from '../portfolio/frameModel.js';
import {validAnimation,validPlayback,validPortfolio} from '../portfolio/portfolioModel.js';
import {PROJECT_FIELDS,validProject} from '../projects/projectModel.js';
import {validNotebookCell,validNotebookCellResult,validNotebookCells,validNotebookResults} from '../notebook/notebookData.js';
import {validMediaState,validRuntimeState} from '../runtime/sharedState.js';
import { validValue } from '../values/valueData.js';
import { validQuestion } from '../questions/questionData.js';
import { validRuntimeResults } from '../runtime/runtimeResults.js';
import { logicPorts } from '../logicGates.js';
import { validShapeAppearance } from '../shapeAppearance.js';
import { normalizeArrowHead } from '../../components/arrowheadGeometry.js';
import { MAX_BEND_POINTS } from '../connectors/controlPoints.js';
import { CANVAS_SPACE } from '../canvasSpace.js';
import { CHART_TYPES, MAX_CHART_ROWS, MAX_CHART_COLUMNS, MAX_CHART_TEXT } from '../charts/chartData.js';
import * as Automerge from '@automerge/automerge/slim';
import { textColorRanges, colorRangesFromDoc } from '../content/textColors.js';
import { loadItemDoc } from '../host/hostOperations.js';
import { isValidWorkspacePath } from '../ide/ideModel.js';
import { isFlow, readFlow } from '../flow/model.js';
import { isAgentRulesObject, validAgentRulesItem } from '../agentRules/agentRulesModel.js';
import { isCodeVizObject, validCodeVizItem } from '../codeViz/codeVizModel.js';
import { validateCircuit } from '../logic/simulator.js';
import { validGraphItem } from '../graph/graphModel.js';
import { validCadItem } from '../cad/cadModel.js';
import { isDesktopObject, validDesktopItem } from '../desktop/desktopModel.js';
import { textSpliceBetween } from '../collaborativeText.js';
import { ASSEMBLY_ROLES, assemblyProblem } from '../assembly/assemblyModel.js';
import { MAX_WAYPOINTS, validWaypoints } from '../connectors/waypoints.js';

const KINDS = new Set(['frame','portfolio','project','text', 'note', 'code', 'math', 'shape', 'table', 'chart', 'question', 'value', 'image', 'link', 'connector', 'stroke', 'pdf', 'user-group']);
const NUMBERS = new Set(['vizStep','timerDuration','timerRemaining','timerDeadline','order','valueNumber','valueMin','valueMax','valueStep','pdfPage','questionMaxScore', 'questionScore', 'shadowBlur', 'shadowOpacity', 'shadowOffsetX', 'shadowOffsetY', 'depth', 'x', 'y', 'width', 'height', 'rotation', 'fontSize', 'strokeWidth', 'bend', 'opacity', 'contentScale', 'contentScaleX', 'contentScaleY', 'bendPointCount', 'headSize', 'vertexCount', 'fillOpacity', 'sketchFillOpacity']);
const CONTAINER_STRINGS = ['containerName', 'containerCommand', 'containerEnv'], IMAGE_STRINGS = ['imageSource', 'imageName', 'dockerfile'], IDE_STRINGS = ['ideTitle', 'ideRootPath', 'ideOpenPath'], DESKTOP_STRINGS = ['desktopMode', 'desktopSession', 'desktopResolution'], AGENT_RULES_STRINGS = ['agentRulesTitle', 'agentRulesRoot', 'agentRulesActivePath', 'agentRulesDefaultMode'], CODE_VIZ_STRINGS = ['vizTitle', 'vizLanguage', 'vizPreset', 'vizCode', 'vizTab'];
// Network objects: which settings each role may carry (networkName is shared).
const NETWORK_STRINGS = { 'network-switch': ['networkCidr'], 'network-router': [], 'network-lb': ['lbAlgorithm', 'lbPorts'], 'network-acl': ['aclDefault', 'aclRules'] };
const NETWORK_BOOLEANS = { 'network-router': ['routerNat'], 'network-lb': ['lbHealth'] };
// Kubernetes objects: the settings each role may carry.
const PAAS_LIMITS = { paasPort: [1,65535], paasRoute: [1024,65535], paasMemory: [32,2048], paasInstances: [1,12] };
const KUBE_FIELDS = { 'kube-deployment': ['kubeName', 'kubeCommand', 'kubeEnv', 'kubeReplicas', 'kubePort'], 'kube-service': ['kubeName', 'kubePort', 'kubeTargetPort'], 'kube-pod': ['kubeName', 'kubeCommand', 'kubeEnv', 'kubePort'] };
const KUBE_STRINGS = { kubeName: 80, kubeCommand: 4096, kubeEnv: 40000 }, KUBE_NUMBERS = { kubeReplicas: 12, kubePort: 65535, kubeTargetPort: 65535 };
const NETWORK_ROLE_NAMES = Object.keys(NETWORK_STRINGS);
const STRINGS = new Set(['paasEnv', 'frameEnv', ...CONTAINER_STRINGS, ...IMAGE_STRINGS, ...IDE_STRINGS, ...DESKTOP_STRINGS, ...AGENT_RULES_STRINGS, ...CODE_VIZ_STRINGS, ...Object.keys(KUBE_STRINGS), 'networkName', ...Object.values(NETWORK_STRINGS).flat(), 'graphMode', 'valueType','valueText','questionType', 'questionPrompt', 'questionAnswer', 'questionFeedback', 'questionVersion', 'questionGradedVersion', 'kind', 'text', 'code', 'formula', 'format', 'filename', 'language', 'shapeType', 'visualStyle', 'volumeStyle', 'chartType', 'color', 'fill', 'groupId', 'src', 'url', 'title', 'mediaType', 'from', 'to', 'fromPort', 'toPort', 'startHead', 'endHead', 'brush', 'embedUrl', 'videoId', 'renderMode', 'label', 'labelMode', 'groupTitle', 'thumbnail', 'cornerStyle', 'runtimeRole','notebookId','channelType','name','categoryId']);
// Assembly objects: orders and their products, belts and placers (assemblyModel.js checks them).
const ASSEMBLY_FIELDS = ['assemblyLanguage', 'assemblyOrders', 'assemblyProduct', 'conveyorSpeed', 'layoutMode', 'layoutColumns', 'layoutGap', 'layoutFit'];
const FIELDS = new Set(['circuit', 'waypoints', ...Object.keys(PAAS_LIMITS), ...ASSEMBLY_FIELDS, 'frameId','frameRoles','animationPriority','frameOrder','frameLinkPriority','portfolioCursor','animation','animationPlayback','portfolioPages','portfolioDescription',...PROJECT_FIELDS,...NUMBERS, ...STRINGS, 'notebookCells','notebookResults','notebookCellIds','notebookCell','notebookResult','valueOptions', 'mediaState', 'mediaLoop', 'runtimeState', 'permission', 'points', 'rows', 'columns', 'simulatePressure', 'complete', 'strokeEnabled', 'shadowEnabled', 'locked', 'imageFrameEnabled', 'bendPoints', 'members', 'textColors', 'runtimeResults', 'questionOptions', 'questionSubmitted', 'containerState', 'imageState', 'networkState', 'kubeState', ...Object.keys(KUBE_NUMBERS), ...Object.values(NETWORK_BOOLEANS).flat(), 'ideOpenTabs', 'agentRulesFiles', 'graphExpressions', 'graphView', 'cadShapes', 'cadView']);
export const CANVAS_ITEM_FIELDS = new Set([...FIELDS].filter(field => field !== 'textColors'));
const unsafeId = id => !id || ['__proto__', 'constructor', 'prototype'].includes(id);
const plain = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const fail = message => { throw new Error(message); };
// Structural walk with exactly stable()'s equality. Growing stroke point arrays
// differ in length, so each 30 Hz save compares in O(1) instead of serialising the
// whole stroke several times. Rare shapes stable() treats specially (undefined,
// functions, mixed types, [] vs [undefined]) fall back to string comparison.
const UNSURE = 2;
function structuralSame(a, b) {
  if (a === b) return 1;
  const ta = typeof a, tb = typeof b;
  if (ta !== tb) return UNSURE;
  if (ta === 'number') return Number.isFinite(a) || Number.isFinite(b) ? 0 : 1;
  if (ta === 'string' || ta === 'boolean') return 0;
  if (ta !== 'object' || a === null || b === null) return UNSURE;
  const arrayA = Array.isArray(a), arrayB = Array.isArray(b);
  if (arrayA !== arrayB) return UNSURE;
  if (arrayA) {
    if (a.length !== b.length) return Math.min(a.length, b.length) === 0 && Math.max(a.length, b.length) === 1 ? UNSURE : 0;
    for (let i = 0; i < a.length; i++) {
      if (a[i] === undefined || b[i] === undefined) return UNSURE;
      const result = structuralSame(a[i], b[i]);
      if (result !== 1) return result;
    }
    return 1;
  }
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return 0;
  for (const key of keys) {
    if (!Object.prototype.propertyIsEnumerable.call(b, key)) return 0;
    const result = structuralSame(a[key], b[key]);
    if (result !== 1) return result;
  }
  return 1;
}
export function sameStable(a, b) {
  const result = structuralSame(a, b);
  return result === UNSURE ? stable(a) === stable(b) : result === 1;
}

export function stable(value) {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  if (plain(value)) return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stable(value[key])}`).join(',')}}`;
  return JSON.stringify(value);
}
function convert(item, direction) {
  const result = JSON.parse(JSON.stringify(Object.fromEntries(Object.entries(item).filter(([key]) => FIELDS.has(key)))));
  if (direction === 'export' && item.kind === 'text') {
    const ranges = item.__initialTextColors ?? textColorRanges(item);
    if (ranges.length || item.__initialTextColors !== undefined) result.textColors = ranges;
  }
  if (direction === 'import' && result.textColors != null) { result.__initialTextColors = result.textColors; delete result.textColors; }
  for (const key of ['x', 'y', 'width', 'height']) {
    if (result[key] != null) {
      const size = ['x', 'width'].includes(key) ? CANVAS_SPACE.width : CANVAS_SPACE.height;
      result[key] = direction === 'export' ? Number((result[key] * size).toFixed(6)) : result[key] / size;
    }
  }
  if (result.points) result.points = result.points.map(point => ({ ...point,
    x: direction === 'export' ? Number((point.x * CANVAS_SPACE.width).toFixed(6)) : point.x / CANVAS_SPACE.width,
    y: direction === 'export' ? Number((point.y * CANVAS_SPACE.height).toFixed(6)) : point.y / CANVAS_SPACE.height,
  }));
  return result;
}
export function exportManifest(items) {
  return { version: 1, mode: 'merge', items: Object.fromEntries(Object.entries(items).filter(([, item]) => item?.type !== 'chat_room' && item?.kind !== 'channel').map(([id, item]) => [id, convert(item, 'export')])), remove: [] };
}
function validateItem(id, item) {
  if (unsafeId(id) || !plain(item)) fail(`${id}: 올바른 객체 ID와 객체 정의가 필요합니다.`);
  for(const key of ['frameId','animationPriority','frameOrder','frameLinkPriority'])if(item[key]!==undefined&&!validFrameField(key,item[key]))fail(`${id}: 프레임 또는 우선순위 설정을 확인해주세요.`);
  if(item.kind==='frame'&&!validFrame(item)||item.kind!=='frame'&&item.frameEnv!==undefined)fail(`${id}: 프레임 설정을 확인해주세요.`);
  if(item.portfolioCursor!==undefined&&(item.kind!=='portfolio'||!validCursor(item.portfolioCursor)))fail(`${id}: 발표 진행 정보를 확인해주세요.`);
  if(item.animation!==undefined&&!validAnimation(item.animation))fail(`${id}: 애니메이션 설정을 확인해주세요.`);
  if(item.animationPlayback!==undefined&&!validPlayback(item.animationPlayback))fail(`${id}: 애니메이션 재생 정보를 확인해주세요.`);
  if(item.kind==='portfolio'&&!validPortfolio(item))fail(`${id}: 포트폴리오 설정을 확인해주세요.`);
  if(item.mediaLoop!==undefined&&(item.kind!=='link'||typeof item.mediaLoop!=='boolean'))fail(`${id}: mediaLoop는 링크 객체의 불리언이어야 합니다.`);
  if(item.mediaState!==undefined&&(item.kind!=='link'||!validMediaState(item.mediaState)))fail(`${id}: 올바른 공유 재생 상태가 필요합니다.`);
  if(item.runtimeState!==undefined&&!validRuntimeState(item))fail(`${id}: 올바른 공유 실행 상태가 필요합니다.`);
  if(item.pdfPage!==undefined&&(item.kind!=='pdf'||!Number.isSafeInteger(item.pdfPage)||item.pdfPage<1||item.pdfPage>1000000))fail(`${id}: PDF 페이지 번호를 확인해주세요.`);
  if(item.kind==='project'&&!validProject(item))fail(`${id}: 올바른 프로젝트 또는 이슈 데이터가 필요합니다.`);
  if (item.kind === 'value' && !validValue(item)) fail(`${id}: 값 객체의 유형·범위·현재 값을 확인해주세요.`);
  if (item.kind === 'pdf' && !/^\/api\/canvases\/\d+\/pdfs\/[0-9a-f-]{36}$/.test(item.src || '')) fail(`${id}: 업로드한 PDF의 src가 필요합니다.`);
  if (!KINDS.has(item.kind)) fail(`${id}: 지원하지 않는 kind입니다.`);
  for (const [key, value] of Object.entries(item)) {
    if (!FIELDS.has(key)) fail(`${id}.${key}: 지원하지 않는 필드입니다.`);
    if (NUMBERS.has(key) && (typeof value !== 'number' || !Number.isFinite(value))) fail(`${id}.${key}: 유한한 숫자가 필요합니다.`);
    if (STRINGS.has(key) && typeof value !== 'string') fail(`${id}.${key}: 문자열이 필요합니다.`);
  }
  if(item.permission!=null && !(typeof item.permission==='string' && item.permission.length || Array.isArray(item.permission) && item.permission.length>0 && item.permission.length<=64 && item.permission.every(g=>typeof g==='string'&&g.length)))fail(`${id}.permission: 올바른 그룹 또는 그룹 배열이 필요합니다.`);
  if (item.groupTitle != null && item.groupTitle.length > 80) fail(`${id}.groupTitle: 최대 80자입니다.`);
  if (item.members != null && (!Array.isArray(item.members) || item.members.length > 50 || item.members.some(member => !plain(member) || !Number.isInteger(member.user_id) || member.user_id < 1 || typeof member.nickname !== 'string' || member.nickname.length > 100 || !Number.isInteger(member.tag_number) || member.tag_number < 0 || (member.profile_image && !/^\/api\/users\/profile-images\/\d+$/.test(member.profile_image)) || ['borderColor', 'nameColor'].some(field => member[field] != null && !/^#[0-9a-f]{6}$/i.test(member[field]))))) fail(`${id}.members: 올바른 사용자 프로필 배열이 필요합니다(최대 50명).`);
  if (item.locked !== undefined && typeof item.locked !== 'boolean') fail(`${id}.locked: 불리언이 필요합니다.`);
  if (item.imageFrameEnabled != null && typeof item.imageFrameEnabled !== 'boolean') fail(`${id}.imageFrameEnabled: 불리언이 필요합니다.`);
  if (item.textColors != null && (item.kind !== 'text' || !Array.isArray(item.textColors) || item.textColors.length > 10000 || item.textColors.some((range, index) => !plain(range) || !Number.isInteger(range.start) || !Number.isInteger(range.end) || range.start < 0 || range.end <= range.start || range.end > String(item.text || '').length || !/^#[0-9a-f]{6}$/i.test(range.color || '') || (index > 0 && item.textColors[index - 1].end > range.start)))) fail(`${id}.textColors: 올바른 글자 색상 범위가 필요합니다.`);
  if (item.shadowEnabled != null && typeof item.shadowEnabled !== 'boolean') fail(`${id}.shadowEnabled: 불리언이 필요합니다.`);
  for (const [field, min, max] of [['shadowBlur',0,24],['shadowOpacity',0,1],['shadowOffsetX',-24,24],['shadowOffsetY',-24,24]]) if (item[field] != null && (item[field] < min || item[field] > max)) fail(`${id}.${field}: ${min}~${max} 범위가 필요합니다.`);
  for (const field of ['vertexCount', 'cornerStyle', 'fillOpacity', 'sketchFillOpacity']) if (item[field] != null && !validShapeAppearance(field, item[field])) fail(`${id}.${field}: 꼭짓점은 3~64 정수, 모서리는 sharp/rounded, 채우기는 0~1 범위가 필요합니다.`);
  if (item.kind === 'shape' && item.strokeWidth != null && !validShapeAppearance('strokeWidth', item.strokeWidth)) fail(`${id}.strokeWidth: 도형 테두리는 0.5~64px 범위가 필요합니다.`);
  if (item.depth != null && !Number.isSafeInteger(item.depth)) fail(`${id}.depth: 정수가 필요합니다.`);
  if (item.visualStyle != null && !['standard', 'sketch'].includes(item.visualStyle)) fail(`${id}.visualStyle: standard 또는 sketch가 필요합니다.`);
  if (item.volumeStyle != null && !['solid', 'wireframe'].includes(item.volumeStyle)) fail(`${id}.volumeStyle: solid 또는 wireframe이 필요합니다.`);
  if(item.notebookCells!==undefined&&(item.runtimeRole!=='notebook'||!validNotebookCells(item.notebookCells)))fail(`${id}.notebookCells: 올바른 노트북 셀이 필요합니다.`);
  if(item.notebookResults!==undefined&&(item.runtimeRole!=='notebook'||!validNotebookResults(item.notebookResults)))fail(`${id}.notebookResults: 올바른 노트북 출력이 필요합니다.`);
  if(item.notebookCellIds!==undefined&&(item.runtimeRole!=='notebook'||!Array.isArray(item.notebookCellIds)||item.notebookCellIds.length>32||new Set(item.notebookCellIds).size!==item.notebookCellIds.length||item.notebookCellIds.some(cellId=>typeof cellId!=='string'||!/^[a-zA-Z0-9_-]{1,128}$/.test(cellId))))fail(`${id}.notebookCellIds: 올바른 노트북 셀 객체 ID 목록이 필요합니다.`);
  if(item.runtimeRole==='notebook-cell'&&(!/^[a-zA-Z0-9_-]{1,128}$/.test(item.notebookId||'')||!validNotebookCell(item.notebookCell)||item.notebookResult!==undefined&&!validNotebookCellResult(item.notebookResult)))fail(`${id}: 올바른 노트북 셀 객체가 필요합니다.`);
  if(item.runtimeRole!=='notebook-cell'&&(item.notebookId!==undefined||item.notebookCell!==undefined||item.notebookResult!==undefined))fail(`${id}: 노트북 셀 데이터는 셀 객체에만 설정할 수 있습니다.`);
  const timerFields = ['timerDuration','timerRemaining','timerDeadline'];
  if (item.runtimeRole === 'timer' || timerFields.some(field => item[field] !== undefined)) {
    if (item.kind !== 'shape' || item.runtimeRole !== 'timer' ||
        !timerFields.every(field => Number.isSafeInteger(item[field]) && item[field] >= 0) ||
        item.timerDuration < 1 || item.timerDuration > 86400 ||
        item.timerRemaining > item.timerDuration * 1000) fail(`${id}: 올바른 타이머 설정이 필요합니다.`);
  }
  if (item.runtimeResults != null && (item.runtimeRole !== 'output' || !validRuntimeResults(item.runtimeResults))) fail(`${id}.runtimeResults: 올바른 실행 결과 배열이 필요합니다.`);
  if (CONTAINER_STRINGS.some(field => item[field] !== undefined) && item.runtimeRole !== 'container') fail(`${id}: 컨테이너 설정은 컨테이너 객체에만 둘 수 있습니다.`);
  if (IMAGE_STRINGS.some(field => item[field] !== undefined) && item.runtimeRole !== 'container-image') fail(`${id}: 이미지 설정은 이미지 객체에만 둘 수 있습니다.`);
  if ((item.containerName?.length > 80) || (item.containerCommand?.length > 4096) || (item.containerEnv?.length > 40000)) fail(`${id}: 컨테이너 이름·명령·환경 변수가 너무 깁니다.`);
  if ((item.imageSource != null && !['registry', 'dockerfile'].includes(item.imageSource)) || (item.imageName?.length > 255) || (item.dockerfile?.length > 65536)) fail(`${id}: 이미지 방식은 registry 또는 dockerfile이며 이름은 255자, Dockerfile은 64KB 이하여야 합니다.`);
  for (const [role, fields] of Object.entries(NETWORK_STRINGS)) if (fields.some(field => item[field] !== undefined) && item.runtimeRole !== role) fail(`${id}: 네트워크 설정은 해당 네트워크 객체에만 둘 수 있습니다.`);
  for (const [role, fields] of Object.entries(NETWORK_BOOLEANS)) for (const field of fields) if (item[field] !== undefined && (item.runtimeRole !== role || typeof item[field] !== 'boolean')) fail(`${id}.${field}: 해당 네트워크 객체의 불리언이어야 합니다.`);
  if (item.networkName !== undefined && (!NETWORK_ROLE_NAMES.includes(item.runtimeRole) || item.networkName.length > 80)) fail(`${id}.networkName: 네트워크 객체의 80자 이하 이름이어야 합니다.`);
  if ((item.networkCidr?.length > 18) || (item.lbPorts?.length > 8000) || (item.aclRules?.length > 8000)) fail(`${id}: 네트워크 설정이 너무 깁니다.`);
  if ((item.lbAlgorithm != null && !['round-robin', 'random', 'source-hash'].includes(item.lbAlgorithm)) || (item.aclDefault != null && !['allow', 'deny'].includes(item.aclDefault))) fail(`${id}: 분산 방식은 round-robin/random/source-hash, ACL 기본 정책은 allow/deny여야 합니다.`);
  if (item.networkState != null && (![...NETWORK_ROLE_NAMES, 'container'].includes(item.runtimeRole) || !plain(item.networkState) || JSON.stringify(item.networkState).length > 8192)) fail(`${id}.networkState: 올바른 상태 객체가 필요합니다.`);
  if (item.runtimeRole === 'logic-lab') validateCircuit(item.circuit);
  else if (item.circuit !== undefined) fail(`${id}: 회로 설정은 논리 회로 객체에만 사용할 수 있습니다.`);
  if (item.paasEnv !== undefined && (item.runtimeRole !== 'paas-app' || item.paasEnv.length > 8192)) fail(`${id}: PaaS 환경 변수를 확인하세요.`);
  for (const [field, [min, max]] of Object.entries(PAAS_LIMITS)) if (item[field] !== undefined &&
    (item.runtimeRole !== 'paas-app' || !Number.isInteger(item[field]) || item[field] < min || item[field] > max)) fail(`${id}.${field}: PaaS 설정을 확인하세요.`);
  for (const [field, limit] of Object.entries({ ...KUBE_STRINGS, ...KUBE_NUMBERS })) if (item[field] !== undefined) {
    if (!KUBE_FIELDS[item.runtimeRole]?.includes(field)) fail(`${id}.${field}: 해당 Kubernetes 객체의 설정이 아닙니다.`);
    if (field in KUBE_STRINGS ? item[field].length > limit : !Number.isInteger(item[field]) || item[field] < 0 || item[field] > limit) fail(`${id}.${field}: Kubernetes 설정 값이 허용 범위를 벗어났습니다.`);
  }
  if (item.kubeState != null && (!KUBE_FIELDS[item.runtimeRole] || !plain(item.kubeState) || JSON.stringify(item.kubeState).length > 16384)) fail(`${id}.kubeState: 올바른 상태 객체가 필요합니다.`);
  for (const [field, role] of [['containerState', 'container'], ['imageState', 'container-image']]) {
    const value = item[field];
    const building = field === 'imageState' && item.kind === 'frame';
    if (value != null && ((item.runtimeRole !== role && !building) || typeof value !== 'object' || Array.isArray(value) || JSON.stringify(value).length > (building ? 4096 : 2048))) fail(`${id}.${field}: 올바른 상태 객체가 필요합니다.`);
  }
  if ((IDE_STRINGS.some(field => item[field] !== undefined) || item.ideOpenTabs !== undefined) && item.runtimeRole !== 'ide') fail(`${id}: IDE 설정은 IDE 객체에만 둘 수 있습니다.`);
  if (item.ideTitle != null && item.ideTitle.length > 120) fail(`${id}.ideTitle: 최대 120자입니다.`);
  if (item.ideRootPath != null && (item.ideRootPath.length > 512 || !isValidWorkspacePath(item.ideRootPath))) fail(`${id}.ideRootPath: 올바른 워크스페이스 경로가 필요합니다.`);
  if (item.ideOpenPath != null && item.ideOpenPath !== '' && (item.ideOpenPath.length > 512 || !isValidWorkspacePath(item.ideOpenPath))) fail(`${id}.ideOpenPath: 올바른 워크스페이스 파일 경로가 필요합니다.`);
  if (item.ideOpenTabs != null && (!Array.isArray(item.ideOpenTabs) || item.ideOpenTabs.length > 16 || item.ideOpenTabs.some(tab => typeof tab !== 'string' || tab.length > 512 || !isValidWorkspacePath(tab)))) fail(`${id}.ideOpenTabs: 올바른 열린 파일 경로 목록이 필요합니다.`);
  if ((AGENT_RULES_STRINGS.some(field => item[field] !== undefined) || item.agentRulesFiles !== undefined) && !isAgentRulesObject(item)) fail(`${id}: 에이전트 규칙 설정은 에이전트 규칙 객체에만 둘 수 있습니다.`);
  if (isFlow(item)) readFlow(item);
  if (isAgentRulesObject(item) && !validAgentRulesItem(item)) fail(`${id}: 올바른 에이전트 규칙 디렉터리 및 문서 데이터가 필요합니다.`);
  if ((CODE_VIZ_STRINGS.some(field => item[field] !== undefined) || item.vizStep !== undefined) && !isCodeVizObject(item)) fail(`${id}: 코드 시각화 설정은 코드 시각화 객체에만 둘 수 있습니다.`);
  if (isCodeVizObject(item) && !validCodeVizItem(item)) fail(`${id}: 올바른 코드·증명 시각화 데이터가 필요합니다.`);
  if ((item.graphMode !== undefined || item.graphExpressions !== undefined || item.graphView !== undefined) && item.runtimeRole !== 'graph') fail(`${id}: 수식 그래프 설정은 그래프 객체에만 둘 수 있습니다.`);
  if (item.runtimeRole === 'graph' && !validGraphItem(item)) fail(`${id}: 올바른 수식 그래프 데이터가 필요합니다.`);
  if ((item.cadShapes !== undefined || item.cadView !== undefined) && item.runtimeRole !== 'cad-3d') fail(`${id}: 3D 모델링 설정은 3D 모델링 객체에만 둘 수 있습니다.`);
  if (item.runtimeRole === 'cad-3d' && !validCadItem(item)) fail(`${id}: 올바른 3D 모델링 데이터가 필요합니다.`);
  if (DESKTOP_STRINGS.some(field => item[field] !== undefined) && !isDesktopObject(item)) fail(`${id}: 원격 데스크톱 설정은 데스크톱 객체에만 둘 수 있습니다.`);
  if (isDesktopObject(item) && !validDesktopItem(item)) fail(`${id}: 올바른 원격 데스크톱 설정(모드·세션 ID·해상도)이 필요합니다.`);
  const assembly = assemblyProblem(item);
  if (assembly) fail(`${id}: ${assembly}`);
  if (item.runtimeRole != null && (item.kind !== 'shape' || !['executor', 'output', 'terminal', 'desktop','notebook','notebook-cell','timer','container','container-image','logic-lab','paas-app',...NETWORK_ROLE_NAMES,...Object.keys(KUBE_FIELDS),...ASSEMBLY_ROLES,'ide','agent-rules','code-viz','graph','cad-3d'].includes(item.runtimeRole))) fail(`${id}.runtimeRole: 도형에서 지원하는 실행 객체 종류를 선택해주세요.`);
  if (item.kind === 'question' && !validQuestion(item)) fail(`${id}: 올바른 문제·답안·수동 채점 데이터가 필요합니다.`);
  if (item.kind === 'chart') {
    if (!CHART_TYPES.includes(item.chartType)) fail(`${id}.chartType: 지원하는 그래프 종류가 필요합니다.`);
    if (item.title != null && item.title.length > 120) fail(`${id}.title: 최대 120자입니다.`);
    if (!Array.isArray(item.columns) || item.columns.length < 2 || item.columns.length > MAX_CHART_COLUMNS || item.columns.some(value => typeof value !== 'string' || value.length > 1000)
      || !Array.isArray(item.rows) || !item.rows.length || item.rows.length > MAX_CHART_ROWS || item.rows.some(row => !Array.isArray(row) || row.length !== item.columns.length || row.some(value => typeof value !== 'string' || value.length > 1000))
      || JSON.stringify([item.columns, item.rows]).length > MAX_CHART_TEXT * 2 + 4096) fail(`${id}: 올바른 그래프 데이터가 필요합니다.`);
  }
  if (item.strokeEnabled != null && typeof item.strokeEnabled !== 'boolean') fail(`${id}.strokeEnabled: 불리언이 필요합니다.`);
  if (item.fill != null && item.fill !== '' && !/^#[0-9a-f]{6}$/i.test(item.fill)) fail(`${id}.fill: #RRGGBB 색상 또는 빈 문자열이 필요합니다.`);
  for (const key of ['startHead', 'endHead']) if (item[key] != null && normalizeArrowHead(item[key], null) === null) fail(`${id}.${key}: 지원하는 화살표 머리 모양을 선택해주세요.`);
  if (item.headSize != null && (item.headSize < 2 || item.headSize > 128)) fail(`${id}.headSize: 2~128px 사이의 값이 필요합니다.`);
  if (item.bendPointCount != null && (!Number.isInteger(item.bendPointCount) || item.bendPointCount < 1 || item.bendPointCount > MAX_BEND_POINTS)) fail(`${id}.bendPointCount: 1~${MAX_BEND_POINTS} 사이의 정수가 필요합니다.`);
  if (item.waypoints !== undefined && (item.kind !== 'connector' || !validWaypoints(item.waypoints))) fail(`${id}.waypoints: 연결선의 경유점은 1~${MAX_WAYPOINTS}개의 {t, x, y} 배열이어야 합니다.`);
  if (item.bendPoints != null && (!Array.isArray(item.bendPoints) || item.bendPoints.length < 1 || item.bendPoints.length > MAX_BEND_POINTS || (item.bendPointCount != null && item.bendPoints.length !== item.bendPointCount) || item.bendPoints.some(point => !plain(point) || !Number.isFinite(point.x) || !Number.isFinite(point.y)))) fail(`${id}.bendPoints: 조절점 개수와 같은 길이의 {x, y} 배열이 필요합니다.`);
  if (item.renderMode != null && !['plain', 'markdown', 'latex', 'code'].includes(item.renderMode)) fail(`${id}.renderMode: plain, markdown, latex, code 중 선택해주세요.`);
  if (item.labelMode != null && !['plain', 'markdown', 'latex'].includes(item.labelMode)) fail(`${id}.labelMode: plain, markdown, latex 중 선택해주세요.`);
  if (item.label != null && item.label.length > 2000) fail(`${id}.label: 최대 2000자입니다.`);
  for (const key of ['width', 'height', 'fontSize', 'strokeWidth', 'contentScale', 'contentScaleX', 'contentScaleY']) if (item[key] != null && item[key] <= 0) fail(`${id}.${key}: 0보다 커야 합니다.`);
  if (item.opacity != null && (item.opacity < 0 || item.opacity > 1)) fail(`${id}.opacity: 0~1 사이의 값이 필요합니다.`);
  if (item.complete != null && typeof item.complete !== 'boolean') fail(`${id}.complete: boolean이 필요합니다.`);
  if (item.simulatePressure != null && typeof item.simulatePressure !== 'boolean') fail(`${id}.simulatePressure: boolean이 필요합니다.`);
  if (item.points != null && (!Array.isArray(item.points) || item.points.some(p => !plain(p) || !Number.isFinite(p.x) || !Number.isFinite(p.y) || (p.pressure != null && (!Number.isFinite(p.pressure) || p.pressure < 0 || p.pressure > 1))))) fail(`${id}.points: x, y와 선택적인 pressure(0~1)가 필요합니다.`);
  if (item.kind === 'stroke' && !item.points?.length) fail(`${id}: 드로잉에는 points가 필요합니다.`);
  if (item.kind === 'table' && (!Array.isArray(item.columns) || !item.columns.length || item.columns.length > 30 || item.columns.some(v => typeof v !== 'string') || !Array.isArray(item.rows) || !item.rows.length || item.rows.length > 100 || item.rows.some(row => !Array.isArray(row) || row.length !== item.columns.length || row.some(v => typeof v !== 'string')))) fail(`${id}: 표의 columns와 rows를 같은 열 수의 문자열 배열로 작성해주세요(최대 100행, 30열).`);
}
export function planManifest(source, currentItems, permission) {
  let manifest;
  try { manifest = typeof source === 'string' ? JSON.parse(source) : source; } catch (error) { fail(`JSON 문법 오류: ${error.message}`); }
  if (!plain(manifest) || manifest.version !== 1 || !plain(manifest.items)) fail('version: 1과 items 객체가 필요합니다.');
  for (const key of Object.keys(manifest)) if (!['version', 'mode', 'canvas', 'items', 'remove'].includes(key)) fail(`${key}: 지원하지 않는 최상위 필드입니다.`);
  const mode = manifest.mode || 'merge';
  if (!['merge', 'replace'].includes(mode)) fail('mode는 merge 또는 replace입니다.');
  // Legacy canvas dimensions are metadata, not bounds or a coordinate scale.
  // Coordinates always use world pixels, including negative and out-of-frame values.
  const remove = manifest.remove || [];
  if (!Array.isArray(remove) || remove.some(id => typeof id !== 'string' || unsafeId(id))) fail('remove는 삭제할 ID의 문자열 배열입니다.');
  if (remove.some(id => currentItems[id]?.type === 'chat_room') || Object.keys(manifest.items).some(id => currentItems[id]?.type === 'chat_room')) fail('채팅방 내부 데이터는 객체로 수정하거나 삭제할 수 없습니다.');
  const definitions = Object.entries(manifest.items);
  const deletes = new Set(remove.filter(id => Object.hasOwn(currentItems, id)));
  if (mode === 'replace') Object.keys(currentItems).forEach(id => { if (currentItems[id]?.type !== 'chat_room' && currentItems[id]?.kind !== 'channel' && !Object.hasOwn(manifest.items, id)) deletes.add(id); });
  const creates = [], updates = [];
  const desired = { ...currentItems };
  deletes.forEach(id => { delete desired[id]; });
  for (const [id, definition] of definitions) {
    if (remove.includes(id)) fail(`${id}: items와 remove에 동시에 지정할 수 없습니다.`);
    const previous = Object.hasOwn(currentItems, id) ? currentItems[id] : null;
    if (!plain(definition)) fail(`${id}: 객체 정의가 필요합니다.`);
    const merged = { ...(previous ? convert(previous, 'export') : { permission }), ...definition };
    if (previous?.kind === 'text' && typeof definition.text === 'string' && definition.text !== previous.text && !Object.hasOwn(definition, 'textColors') && merged.textColors?.length) {
      const doc = loadItemDoc(previous), change = textSpliceBetween(doc.content, definition.text);
      const updated = Automerge.change(doc, draft => Automerge.splice(draft, ['content'], change.index, change.deleteCount, change.insertText));
      merged.textColors = colorRangesFromDoc(updated);
    }
    validateItem(id, merged);
    if (previous && previous.kind !== merged.kind) fail(`${id}: 기존 kind 변경은 새 ID로 생성해주세요.`);
    if (!['connector', 'stroke'].includes(merged.kind) && (!Number.isFinite(merged.x) || !Number.isFinite(merged.y))) fail(`${id}: x, y 좌표가 필요합니다.`);
    const item = convert(merged, 'import');
    desired[id] = item;
    if (!previous) creates.push({ id, item });
    else if (stable(convert(previous, 'export')) !== stable(merged)) updates.push({ id, item });
  }
  for (const [id, item] of Object.entries(desired)) if (item.kind === 'connector' && (!Object.hasOwn(desired, item.from) || !Object.hasOwn(desired, item.to) || ['connector', 'stroke'].includes(desired[item.from]?.kind) || ['connector', 'stroke'].includes(desired[item.to]?.kind))) fail(`${id}: 연결의 from/to는 남아 있는 일반 객체 ID여야 합니다. 연결도 함께 삭제해주세요.`);
  for (const [id, item] of Object.entries(desired)) if (item.kind === 'connector') {
    for (const [field, endpoint, direction] of [['fromPort', 'from', 'output'], ['toPort', 'to', 'input']]) {
      if (item[field] != null && !logicPorts(desired[item[endpoint]]?.shapeType).some(port => port.id === item[field] && port.direction === direction)) fail(`${id}.${field}: 해당 게이트의 ${direction === 'output' ? '출력' : '입력'} 핀을 선택해주세요.`);
    }
  }
  const touched = [...creates, ...updates].map(entry => entry.id).concat([...deletes]);
  return { creates, updates, deletes: [...deletes], baseline: Object.fromEntries([...new Set([...Object.keys(currentItems), ...touched])].map(id => [id, stable(currentItems[id] ? convert(currentItems[id], 'export') : null)])), existingIds: Object.keys(currentItems).sort(), mode };
}
export function assertPlanCurrent(plan, items) {
  if (stable(Object.keys(items).sort()) !== stable(plan.existingIds) || Object.entries(plan.baseline).some(([id, value]) => stable(items[id] ? convert(items[id], 'export') : null) !== value)) fail('검토 후 객체가 변경되었습니다. 변경 검토를 다시 실행해주세요.');
}
export const exampleManifest = {
  version: 1, mode: 'merge', items: {
    'iac-title': { kind: 'text', x: 160, y: 120, width: 400, fontSize: 26, renderMode: 'markdown', text: '# Canvas as Code\n객체와 연결을 코드로 관리합니다.' },
    'iac-service': { kind: 'text', renderMode: 'code', x: 760, y: 180, width: 460, height: 260, filename: 'hello.py', language: 'python', text: 'print("Hello, FreLog!")' },
    'iac-link': { kind: 'connector', bend: 0, from: 'iac-title', to: 'iac-service', color: '#617d68', strokeWidth: 2, endHead: 'triangle' },
  }, remove: [],
};
