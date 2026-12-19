import ItemSubset from '../ItemSubset.js';
import { CANVAS_SPACE } from '../canvasSpace.js';
import { codePreviewHeight } from '../codePreviewMetrics.js';
import { isTextContent } from '../content/contentPresentation.js';

// Objects that make objects and put them in place.
//
// An assembler (조립 객체) holds orders: what code to write. An agent reads the open
// orders over MCP and submits a code object for one; it appears beside the assembler and
// waits there for a person to check it. Once approved it rides the conveyor belts
// (컨베이어 벨트) connected to the assembler and lands in the next free slot of the
// placer (배치 객체) at their end, which lays out what it holds as a grid, a row or a
// column. Connectors decide the route, in either direction.
//
// Shipping is one commit: the product is moved to its slot at once, and carries the
// route it took (`assemblyProduct.transit`) so that every client draws it riding the
// belts until it arrives (transitPlayer.js).

export const ASSEMBLER_ROLE = 'assembler', CONVEYOR_ROLE = 'conveyor', PLACER_ROLE = 'placer';
export const ASSEMBLY_ROLES = [ASSEMBLER_ROLE, CONVEYOR_ROLE, PLACER_ROLE, 'storage-bin'];
export const isBin = item => item?.kind === 'shape' && item.runtimeRole === 'storage-bin';
export const isAssemblyObject = item => item?.kind === 'shape' && ASSEMBLY_ROLES.includes(item.runtimeRole);
export const isAssembler = item => item?.kind === 'shape' && item.runtimeRole === ASSEMBLER_ROLE;
export const isConveyor = item => item?.kind === 'shape' && item.runtimeRole === CONVEYOR_ROLE;
export const isPlacer = item => item?.kind === 'shape' && item.runtimeRole === PLACER_ROLE;

export const MAX_ORDERS = 24, MAX_TASK = 4000, MAX_FEEDBACK = 2000, MAX_CODE = 200_000, MAX_PATH = 64, MAX_VIA = 32;
export const MIN_SPEED = 40, MAX_SPEED = 1200, DEFAULT_SPEED = 240;
export const MAX_COLUMNS = 12, MAX_GAP = 400;
export const LAYOUT_MODES = ['grid', 'row', 'column'];
export const ORDER_STATUSES = ['waiting', 'coding', 'review', 'revise', 'placed'];
/** Orders an agent should work on. */
export const OPEN_STATUSES = ['waiting', 'coding', 'revise'];
export const ORDER_LABELS = { waiting: '에이전트 대기', coding: '코딩 중', review: '검증 대기', revise: '수정 요청', placed: '배치됨' };
export const ROLE_LABELS = { 'storage-bin': '보관함', [ASSEMBLER_ROLE]: '조립 객체', [CONVEYOR_ROLE]: '컨베이어 벨트', [PLACER_ROLE]: '배치 객체' };
export const LAYOUT_LABELS = { grid: '격자', row: '가로 한 줄', column: '세로 한 줄' };

// Who an agent is, as it names itself when it claims an order.
const ID = /^[\w-]{1,128}$/, ORDER_ID = /^[\w-]{1,40}$/, LANGUAGE = /^[a-z0-9+#-]{1,32}$/;
const plain = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const finite = value => typeof value === 'number' && Number.isFinite(value);
const fail = message => { throw new Error(message); };

export const newAssembler = () => ({ assemblyLanguage: 'python', assemblyOrders: [] });
export const newConveyor = () => ({ conveyorSpeed: DEFAULT_SPEED });
export const newPlacer = () => ({ layoutMode: 'grid', layoutColumns: 3, layoutGap: 24, layoutFit: true });

export function validOrder(order) {
  return plain(order) && ORDER_ID.test(order.id || '') && typeof order.task === 'string' && order.task.trim().length > 0 && order.task.length <= MAX_TASK
    && ORDER_STATUSES.includes(order.status) && finite(order.at) && Number.isInteger(order.round) && order.round >= 0 && order.round <= 999
    && (order.productId === undefined || ID.test(order.productId)) && (order.feedback === undefined || (typeof order.feedback === 'string' && order.feedback.length <= MAX_FEEDBACK))
    && (order.language === undefined || LANGUAGE.test(order.language)) && (order.agent === undefined || (typeof order.agent === 'string' && order.agent.length <= 100))
    && Object.keys(order).every(key => ['id', 'task', 'status', 'at', 'round', 'productId', 'feedback', 'language', 'agent'].includes(key));
}
export const validOrders = orders => Array.isArray(orders) && orders.length <= MAX_ORDERS && orders.every(validOrder) && new Set(orders.map(order => order.id)).size === orders.length;

export function validTransit(transit) {
  return plain(transit) && Array.isArray(transit.path) && transit.path.length >= 2 && transit.path.length <= MAX_PATH
    && transit.path.every(point => Array.isArray(point) && point.length === 2 && point.every(finite))
    && finite(transit.start) && finite(transit.duration) && transit.duration >= 200 && transit.duration <= 60000
    && (transit.via === undefined || (Array.isArray(transit.via) && transit.via.length <= MAX_VIA && transit.via.every(id => typeof id === 'string' && ID.test(id))))
    && Object.keys(transit).every(key => ['path', 'start', 'duration', 'via'].includes(key));
}
export function validProduct(product) {
  return plain(product) && ID.test(product.assembler || '') && ORDER_ID.test(product.order || '') && ['review', 'revise', 'placed'].includes(product.stage)
    && (product.carrier === undefined || (typeof product.carrier === 'string' && ID.test(product.carrier)))
    && (product.transit === undefined || validTransit(product.transit)) && Object.keys(product).every(key => ['assembler', 'order', 'stage', 'transit', 'carrier'].includes(key));
}

/** Problems with the assembly fields of `item`, as a message, or '' when there are none. */
export function assemblyProblem(item) {
  const role = item.runtimeRole;
  if ((item.assemblyLanguage !== undefined || item.assemblyOrders !== undefined) && role !== ASSEMBLER_ROLE) return '주문은 조립 객체에만 둘 수 있습니다.';
  if (item.assemblyLanguage !== undefined && (typeof item.assemblyLanguage !== 'string' || !LANGUAGE.test(item.assemblyLanguage))) return '조립 객체의 언어를 확인해주세요.';
  if (item.assemblyOrders !== undefined && !validOrders(item.assemblyOrders)) return '주문은 24개까지, 작업 설명은 4000자까지 둘 수 있습니다.';
  if (item.conveyorSpeed !== undefined && (role !== CONVEYOR_ROLE || !finite(item.conveyorSpeed) || item.conveyorSpeed < MIN_SPEED || item.conveyorSpeed > MAX_SPEED)) return '컨베이어 속도는 40~1200 사이여야 합니다.';
  const layout = ['layoutMode', 'layoutColumns', 'layoutGap', 'layoutFit'].filter(field => item[field] !== undefined);
  if (layout.length && role !== PLACER_ROLE) return '배치 설정은 배치 객체에만 둘 수 있습니다.';
  if (item.layoutMode !== undefined && !LAYOUT_MODES.includes(item.layoutMode)) return '배치 방식은 grid, row, column 중 하나입니다.';
  if (item.layoutColumns !== undefined && (!Number.isInteger(item.layoutColumns) || item.layoutColumns < 1 || item.layoutColumns > MAX_COLUMNS)) return '열 수는 1~12 사이의 정수여야 합니다.';
  if (item.layoutGap !== undefined && (!finite(item.layoutGap) || item.layoutGap < 0 || item.layoutGap > MAX_GAP)) return '간격은 0~400 사이여야 합니다.';
  if (item.layoutFit !== undefined && typeof item.layoutFit !== 'boolean') return 'layoutFit은 불리언이어야 합니다.';
  if (item.assemblyProduct !== undefined && (isAssemblyObject(item) || !validProduct(item.assemblyProduct))) return '조립 결과 정보를 확인해주세요.';
  return '';
}

// ---- Orders -------------------------------------------------------------------------

const orderId = () => (globalThis.crypto?.randomUUID?.() || `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`).replace(/-/g, '').slice(0, 16);
const ordersOf = item => (Array.isArray(item?.assemblyOrders) ? item.assemblyOrders : []);
const findOrder = (item, id) => ordersOf(item).find(order => order.id === String(id));
const withOrder = (item, id, change) => ({ ...item, assemblyOrders: ordersOf(item).map(order => (order.id === String(id) ? change(order) : order)) });

/** The assembler with a new order for `task`. */
export function addOrder(item, task, { now = Date.now(), id = orderId(), language = item.assemblyLanguage } = {}) {
  const text = String(task || '').trim();
  if (!text) fail('만들 코드를 설명해주세요.');
  if (text.length > MAX_TASK) fail('작업 설명은 4000자까지 쓸 수 있습니다.');
  const orders = ordersOf(item);
  if (orders.some(order => order.id === id)) fail('같은 ID의 주문이 이미 있습니다.');
  if (orders.length >= MAX_ORDERS) fail('주문은 24개까지입니다. 배치된 주문을 비우세요.');
  const order = { id, task: text, status: 'waiting', at: now, round: 0 };
  if (language && LANGUAGE.test(language)) order.language = language;
  return { ...item, assemblyOrders: [...orders, order] };
}

/** The assembler without the order. One that is being coded or checked stays. */
export function removeOrder(item, id) {
  const order = findOrder(item, id);
  if (!order) return item;
  if (order.status === 'coding') fail('에이전트가 코딩 중인 주문은 지울 수 없습니다.');
  return { ...item, assemblyOrders: ordersOf(item).filter(entry => entry !== order) };
}
export const clearPlaced = item => ({ ...item, assemblyOrders: ordersOf(item).filter(order => order.status !== 'placed') });

/** Orders an agent should work on, oldest first, as an agent is shown them. */
export function openOrders(items, assemblerId) {
  const item = items[assemblerId];
  return ordersOf(item).filter(order => OPEN_STATUSES.includes(order.status)).map(order => {
    const product = order.productId && items[order.productId];
    return {
      assembler: String(assemblerId), assemblerTitle: item.title || '', order: order.id, status: order.status, task: order.task,
      language: order.language || item.assemblyLanguage || 'python', round: order.round,
      ...(order.feedback ? { feedback: order.feedback } : {}),
      ...(product && order.status === 'revise' ? { productId: order.productId, currentCode: String(product.text ?? product.code ?? ''), filename: product.filename || '' } : {}),
    };
  });
}

/** An agent takes an order: others see it being coded. */
export function claimOrder(items, assemblerId, id, { agent = '', now = Date.now() } = {}) {
  const item = assemblerOf(items, assemblerId), order = findOrder(item, id);
  if (!order) fail('주문을 찾을 수 없습니다.');
  if (!['waiting', 'revise', 'coding'].includes(order.status)) fail('이 주문은 지금 코딩할 차례가 아닙니다.');
  return { [assemblerId]: withOrder(item, id, entry => ({ ...entry, status: 'coding', at: now, ...(agent ? { agent: String(agent).slice(0, 100) } : {}) })) };
}

const EXTENSIONS = { python: 'py', javascript: 'js', typescript: 'ts', java: 'java', c: 'c', cpp: 'cpp', bash: 'sh', go: 'go', rust: 'rs', ruby: 'rb', php: 'php', html: 'html', css: 'css', sql: 'sql', lean4: 'lean', kotlin: 'kt', swift: 'swift', csharp: 'cs', json: 'json', yaml: 'yaml', markdown: 'md' };
const fileName = (name, language) => String(name || '').split(/[\\/]/).pop().replace(/[^\p{L}\p{N}._ -]/gu, '').slice(0, 80) || `product.${EXTENSIONS[language] || 'txt'}`;
const PRODUCT_WIDTH = 0.26, GAP = 24;

function assemblerOf(items, id) {
  const item = items[id];
  if (!isAssembler(item)) fail('조립 객체를 찾을 수 없습니다.');
  return item;
}

/** Where the products of an assembler wait to be checked: beside it, one under another. */
function dockPosition(items, assemblerId, skip) {
  const assembler = items[assemblerId];
  const waiting = Object.entries(items).filter(([id, item]) => id !== skip && item?.assemblyProduct?.assembler === String(assemblerId) && item.assemblyProduct.stage !== 'placed');
  const x = assembler.x + assembler.width + GAP / CANVAS_SPACE.width;
  const y = waiting.reduce((bottom, [, item]) => Math.max(bottom, item.y + sizeOf(item).height + GAP / CANVAS_SPACE.height), assembler.y);
  return { x, y };
}

/**
 * An agent's code for an order: a new code object beside the assembler, or the one it
 * submitted before when the order came back for revision. Returns the item changes.
 */
export function submitProduct(items, assemblerId, id, { code, filename, language } = {}, { now = Date.now(), productId, permission } = {}) {
  const assembler = assemblerOf(items, assemblerId), order = findOrder(assembler, id);
  if (!order) fail('주문을 찾을 수 없습니다.');
  if (!OPEN_STATUSES.includes(order.status)) fail('검증 중이거나 배치된 주문에는 코드를 낼 수 없습니다.');
  if (typeof code !== 'string' || !code.trim()) fail('코드가 필요합니다.');
  if (code.length > MAX_CODE) fail('코드는 200000자까지입니다.');
  const lang = LANGUAGE.test(language || '') ? language : order.language || assembler.assemblyLanguage || 'python';
  const previous = order.productId && items[order.productId], key = previous ? order.productId : String(productId || '');
  if (!ID.test(key)) fail('결과 객체 ID가 필요합니다.');
  const stage = { assembler: String(assemblerId), order: order.id, stage: 'review' };
  const product = previous
    ? { ...previous, text: code, language: lang, filename: fileName(filename || previous.filename, lang), assemblyProduct: stage }
    : { kind: 'text', renderMode: 'code', text: code, language: lang, filename: fileName(filename, lang), ...dockPosition(items, assemblerId, key), width: PRODUCT_WIDTH,
      ...(assembler.permission !== undefined ? { permission: assembler.permission } : permission !== undefined ? { permission } : {}), assemblyProduct: stage };
  if (previous) delete product.code;
  return {
    [key]: product,
    [assemblerId]: withOrder(assembler, id, entry => { const next = { ...entry, status: 'review', productId: key, at: now, round: entry.round + 1 }; delete next.agent; return next; }),
  };
}

/** A person sends the product back with what to change. */
export function requestRevision(items, assemblerId, id, feedback, { now = Date.now() } = {}) {
  const assembler = assemblerOf(items, assemblerId), order = findOrder(assembler, id);
  if (!order || order.status !== 'review') fail('검증 대기 중인 주문이 아닙니다.');
  const text = String(feedback || '').trim();
  if (!text) fail('고칠 점을 적어주세요.');
  if (text.length > MAX_FEEDBACK) fail('수정 요청은 2000자까지 쓸 수 있습니다.');
  const changes = { [assemblerId]: withOrder(assembler, id, entry => ({ ...entry, status: 'revise', feedback: text, at: now })) };
  const product = items[order.productId];
  if (product?.assemblyProduct) changes[order.productId] = { ...product, assemblyProduct: { ...product.assemblyProduct, stage: 'revise' } };
  return changes;
}

// ---- Geometry -----------------------------------------------------------------------

/** Normalized size of an item; code without a height is as tall as its lines. */
export function sizeOf(item) {
  const width = Number(item?.width) > 0 ? Number(item.width) : 0.24;
  const height = Number(item?.height) > 0 ? Number(item.height) : isTextContent(item) ? codePreviewHeight(item, CANVAS_SPACE.height) / CANVAS_SPACE.height : 0.12;
  return { width, height };
}
const px = item => { const { width, height } = sizeOf(item); return { x: item.x * CANVAS_SPACE.width, y: item.y * CANVAS_SPACE.height, w: width * CANVAS_SPACE.width, h: height * CANVAS_SPACE.height }; };
const centerPx = item => { const box = px(item); return { x: box.x + box.w / 2, y: box.y + box.h / 2 }; };

/** The two ends of a belt in world pixels: along its longer side, turned with it. */
export function beltEnds(item) {
  const { x, y, w, h } = px(item), cx = x + w / 2, cy = y + h / 2, half = Math.max(w, h) / 2;
  const angle = (Number(item.rotation) || 0) * Math.PI / 180 + (h > w ? Math.PI / 2 : 0);
  const dx = Math.cos(angle) * half, dy = Math.sin(angle) * half;
  return [{ x: cx - dx, y: cy - dy }, { x: cx + dx, y: cy + dy }];
}

const neighbours = (items, connectors, id) => {
  const found = [];
  for (const [, edge] of connectors) {
    const from = String(edge.from), to = String(edge.to);
    if (from === id && to !== id) found.push({ id: to, forward: true });
    else if (to === id && from !== id) found.push({ id: from, forward: false });
  }
  // Connectors drawn from here first, then by id: the same route on every client.
  return found.filter(entry => isConveyor(items[entry.id]) || isPlacer(items[entry.id]))
    .sort((a, b) => Number(b.forward) - Number(a.forward) || a.id.localeCompare(b.id));
};

/**
 * The route from an assembler: the belts in the order they are ridden and the placer
 * at their end (null when they end without one). The nearest placer wins; without one,
 * the belts are followed as a chain.
 */
export function assemblyRoute(items, assemblerId) {
  const start = String(assemblerId), connectors = Object.entries(items).filter(([, item]) => item?.kind === 'connector');
  const parent = new Map([[start, null]]), queue = [start];
  while (queue.length) {
    const id = queue.shift();
    if (id !== start && isPlacer(items[id])) {
      const chain = [];
      for (let at = parent.get(id); at && at !== start; at = parent.get(at)) chain.unshift(at);
      return { conveyors: chain, placer: id };
    }
    if (id !== start && !isConveyor(items[id])) continue;
    for (const next of neighbours(items, connectors, id)) if (!parent.has(next.id) && parent.size < 256) { parent.set(next.id, id); queue.push(next.id); }
  }
  const chain = [], seen = new Set([start]);
  for (let at = start; chain.length < MAX_VIA;) {
    const next = neighbours(items, connectors, at).find(entry => !seen.has(entry.id) && isConveyor(items[entry.id]));
    if (!next) break;
    seen.add(next.id); chain.push(next.id); at = next.id;
  }
  return { conveyors: chain, placer: null };
}

// Whether a placer holds `item`: its centre is inside, and it is not itself a frame for others.
function holds(box, id, placerId, item) {
  if (id === String(placerId) || !item || ['connector', 'stroke', 'frame', 'channel', 'host-tombstone'].includes(item.kind) || isAssemblyObject(item) || item.type === 'chat_room') return false;
  if (!Number.isFinite(Number(item.x)) || !Number.isFinite(Number(item.y))) return false;
  const own = px(item), center = { x: own.x + own.w / 2, y: own.y + own.h / 2 };
  if (center.x < box.x || center.x > box.x + box.w || center.y < box.y || center.y > box.y + box.h) return false;
  return !(own.w >= box.w && own.h >= box.h);
}

/** Objects a placer holds, in reading order. */
export function placedContents(items, placerId) {
  const placer = items[placerId];
  if (!placer) return [];
  const box = px(placer), inside = Object.entries(items).filter(([id, item]) => holds(box, id, placerId, item)).map(([id]) => id);
  // Rows top to bottom (centres within 24px are one row), then left to right.
  return inside.sort((a, b) => {
    const pa = centerPx(items[a]), pb = centerPx(items[b]);
    return Math.abs(pa.y - pb.y) > 24 ? pa.y - pb.y : pa.x - pb.x || a.localeCompare(b);
  });
}

/**
 * How many objects each placer holds, for drawing it: `update(items, query)` with the
 * spatial index query (normalized bounds → [{ id, item }]). The same map while no count
 * changes, so pictures of placers are taken again only when one does.
 */
export function createPlacerIndex() {
  const placers = new ItemSubset(item => isPlacer(item) || isBin(item));
  let views = new Map();
  return {
    update(items, query) {
      const next = new Map();
      let changed = false;
      for (const [id, placer] of placers.update(items)) {
        const box = px(placer), size = sizeOf(placer);
        const candidates = query({ minX: placer.x, minY: placer.y, maxX: placer.x + size.width, maxY: placer.y + size.height }) || [];
        let count = 0;
        for (const entry of candidates) if (holds(box, String(entry.id), id, entry.item)) count++;
        const before = views.get(id);
        next.set(id, before?.count === count ? before : { count });
        if (before?.count !== count) changed = true;
      }
      if (changed || next.size !== views.size) views = next;
      return views;
    },
  };
}

const HEADER = 40, PADDING = 16;
/**
 * Where each of `sizes` (normalized {width, height}) goes in a placer: its normalized
 * box, and how big the placer must be to hold them all.
 */
export function layoutSlots(placer, sizes) {
  const mode = LAYOUT_MODES.includes(placer.layoutMode) ? placer.layoutMode : 'grid';
  const gap = finite(placer.layoutGap) ? Math.min(MAX_GAP, Math.max(0, placer.layoutGap)) : 24;
  const columns = mode === 'row' ? Infinity : mode === 'column' ? 1 : Math.min(MAX_COLUMNS, Math.max(1, Math.round(Number(placer.layoutColumns) || 3)));
  const box = px(placer), left = box.x + PADDING, top = box.y + HEADER, inner = Math.max(40, box.w - PADDING * 2);
  const cell = mode === 'grid' ? (inner - gap * (columns - 1)) / columns : mode === 'column' ? inner : Infinity;
  const slots = [];
  let x = left, y = top, row = 0, column = 0, right = left;
  for (const size of sizes) {
    let w = size.width * CANVAS_SPACE.width, h = size.height * CANVAS_SPACE.height;
    if (Number.isFinite(cell) && (placer.layoutFit !== false || w > cell)) w = Math.max(40, cell);
    if (column >= columns) { y += row + gap; x = left; row = 0; column = 0; }
    slots.push({ x: x / CANVAS_SPACE.width, y: y / CANVAS_SPACE.height, width: w / CANVAS_SPACE.width, height: h / CANVAS_SPACE.height, resized: Math.abs(w - size.width * CANVAS_SPACE.width) > 0.5 });
    right = Math.max(right, x + w); row = Math.max(row, h);
    // A grid keeps its columns aligned; a row follows what it holds.
    x += (mode === 'grid' ? cell : w) + gap; column++;
  }
  const bottom = y + row + PADDING, end = right + PADDING;
  return {
    slots,
    width: Math.max(box.w, end - box.x) / CANVAS_SPACE.width,
    height: Math.max(box.h, bottom - box.y) / CANVAS_SPACE.height,
  };
}

const placed = (item, slot) => {
  const next = { ...item, x: slot.x, y: slot.y };
  if (slot.resized) next.width = slot.width;
  return next;
};
const grown = (placer, layout) => (layout.width > placer.width + 1e-9 || layout.height > placer.height + 1e-9 ? { ...placer, width: Math.max(placer.width, layout.width), height: Math.max(placer.height, layout.height) } : null);

/** Lays out again everything a placer holds. Returns the item changes. */
export function arrangePlacer(items, placerId) {
  const placer = items[placerId];
  if (!isPlacer(placer)) fail('배치 객체를 찾을 수 없습니다.');
  const ids = placedContents(items, placerId), layout = layoutSlots(placer, ids.map(id => sizeOf(items[id])));
  const changes = {};
  ids.forEach((id, index) => {
    const next = placed(items[id], layout.slots[index]);
    if (next.x !== items[id].x || next.y !== items[id].y || next.width !== items[id].width) changes[id] = next;
  });
  const bigger = grown(placer, layout);
  if (bigger) changes[placerId] = bigger;
  return changes;
}

const length = path => path.reduce((sum, point, index) => (index ? sum + Math.hypot(point.x - path[index - 1].x, point.y - path[index - 1].y) : 0), 0);

/**
 * A person approves the product of an order: it is put in the next slot of the placer
 * at the end of the belts, and remembers the ride there. Returns the item changes.
 */
export function shipProduct(items, assemblerId, id, { now = Date.now() } = {}) {
  const assembler = assemblerOf(items, assemblerId), order = findOrder(assembler, id);
  if (!order || order.status !== 'review') fail('검증 대기 중인 주문이 아닙니다.');
  const product = items[order.productId];
  if (!product) fail('검증할 결과 객체가 지워졌습니다. 주문을 지우고 다시 요청하세요.');
  const route = assemblyRoute(items, assemblerId);
  if (!route.placer && !route.conveyors.length) fail('조립 객체에 컨베이어 벨트나 배치 객체를 연결하세요.');
  const changes = transport(items, order.productId, route, { assembler: String(assemblerId), order: order.id }, now);
  changes[assemblerId] = withOrder(assembler, id, entry => { const next = { ...entry, status: 'placed', at: now }; delete next.feedback; return next; });
  return changes;
}

function transport(items, productId, route, metadata, now) {
  const product = items[productId];
  const size = sizeOf(product);
  let slot;
  const changes = {};
  if (route.container) {
    const container = items[route.container];
    const y = container.y + sizeOf(container).height + PADDING / CANVAS_SPACE.height;
    const x = Object.entries(items).reduce((right, [id, item]) =>
      id !== productId && item?.assemblyProduct?.carrier === route.container
        ? Math.max(right, item.x + sizeOf(item).width + PADDING / CANVAS_SPACE.width) : right, container.x);
    slot = { x, y, width: size.width };
    metadata = { ...metadata, carrier: route.container };
  } else if (route.placer) {
    const placer = items[route.placer], ids = placedContents(items, route.placer).filter(entry => entry !== productId);
    const layout = layoutSlots(isBin(placer) ? { ...placer, layoutMode: 'row' } : placer, [...ids.map(entry => sizeOf(items[entry])), size]);
    slot = layout.slots.at(-1);
    const bigger = grown(placer, layout);
    if (bigger) changes[route.placer] = bigger;
  }
  const path = [centerPx(product)];
  for (const belt of route.conveyors) {
    const [a, b] = beltEnds(items[belt]), last = path.at(-1);
    const forward = Math.hypot(a.x - last.x, a.y - last.y) <= Math.hypot(b.x - last.x, b.y - last.y);
    path.push(...(forward ? [a, b] : [b, a]));
  }
  const width = slot ? slot.width * CANVAS_SPACE.width : size.width * CANVAS_SPACE.width, height = size.height * CANVAS_SPACE.height;
  if (slot) path.push({ x: slot.x * CANVAS_SPACE.width + width / 2, y: slot.y * CANVAS_SPACE.height + height / 2 });
  const end = path.at(-1);
  const final = slot ? placed(product, slot) : { ...product, x: (end.x - width / 2) / CANVAS_SPACE.width, y: (end.y - height / 2) / CANVAS_SPACE.height };
  const speeds = route.conveyors.map(belt => Number(items[belt].conveyorSpeed)).filter(speed => speed >= MIN_SPEED && speed <= MAX_SPEED);
  const speed = speeds.length ? Math.min(...speeds) : DEFAULT_SPEED;
  const duration = Math.round(Math.min(30000, Math.max(800, length(path) / speed * 1000)));
  const points = path.filter((point, index) => !index || Math.hypot(point.x - path[index - 1].x, point.y - path[index - 1].y) > 0.5).slice(0, MAX_PATH)
    .map(point => [Number((point.x / CANVAS_SPACE.width).toFixed(6)), Number((point.y / CANVAS_SPACE.height).toFixed(6))]);
  const transit = points.length >= 2 ? { path: points, start: now, duration, ...(route.conveyors.length ? { via: route.conveyors.slice(0, MAX_VIA) } : {}) } : undefined;
  changes[productId] = { ...final, assemblyProduct: { ...metadata, stage: 'placed', ...(transit ? { transit } : {}) } };
  return changes;
}
// Only follow outgoing links for manual deliveries. Leave space for both endpoints
// of every belt and for a final slot in the synchronized path.
export function deliveryRoute(items, source, resume = false) {
  const conveyors = isConveyor(items[source]) && !resume ? [source] : [];
  const seen = new Set([source]);
  const links = Object.values(items).filter(item => item?.kind === 'connector');
  let at = source;
  while (conveyors.length < (MAX_PATH - 2) / 2) {
    const next = links.filter(edge => String(edge.from) === at).map(edge => String(edge.to))
      .filter(id => !seen.has(id) && (isConveyor(items[id]) || isPlacer(items[id]) || isBin(items[id]) || items[id]?.runtimeRole === 'container')).sort()[0];
    if (!next) break;
    if (items[next].runtimeRole === 'container') return { conveyors, container: next };
    if (!isConveyor(items[next])) return { conveyors, placer: next };
    conveyors.push(next);
    seen.add(next);
    at = next;
  }
  return { conveyors, placer: !conveyors.length && isBin(items[source]) ? source : null };
}

function inside(item, point) {
  const c = centerPx(item), box = px(item);
  const dx = point.x * CANVAS_SPACE.width - c.x, dy = point.y * CANVAS_SPACE.height - c.y;
  const angle = (Number(item.rotation) || 0) * Math.PI / 180;
  const cos = Math.cos(angle), sin = Math.sin(angle);
  return Math.abs(dx*cos + dy*sin) <= box.w/2 && Math.abs(dy*cos - dx*sin) <= box.h/2;
}

export function dropTarget(items, point, query) {
  const hits = query?.({ minX: point.x, maxX: point.x, minY: point.y, maxY: point.y });
  const candidates = hits ? Array.from(hits, hit => String(hit.id)) : Object.keys(items);
  return candidates.reverse().find(id => (isBin(items[id]) || isConveyor(items[id])) && inside(items[id], point));
}

export function deliver(items, source, ids, now = Date.now(), resume = false) {
  const route = deliveryRoute(items, source, resume);
  const changes = {};
  if (!route.container && !route.conveyors.length && (!route.placer || resume && route.placer === source)) return changes;
  const current = { ...items };
  for (const id of ids) {
    const item = current[id], prior = item?.assemblyProduct;
    if (!item || id === route.container || isAssemblyObject(item) || !finite(item.x) || !finite(item.y)
      || ['connector','stroke','frame','channel','host-tombstone'].includes(item.kind)
      || item.type === 'chat_room' || (prior && prior.stage !== 'placed')) continue;
    const metadata = { assembler: prior?.assembler || source, order: prior?.order || 'manual' };
    const patch = transport(current, id, route, metadata, now);
    Object.assign(current, patch);
    Object.assign(changes, patch);
  }
  return changes;
}

export function atBeltEnd(belt, item) {
  const center = centerPx(item);
  return beltEnds(belt).some(end => Math.hypot(center.x - end.x, center.y - end.y) < 1);
}
