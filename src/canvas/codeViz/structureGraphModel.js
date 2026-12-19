// Pure graph layout & step-by-step diff engine for code-viz data structures.
// Converts every structure kind (vector, list, array, tuple, stack, queue, deque,
// linked-list, min/max-heap, binary tree, graph, set, dict/hash-map/tree-map)
// into a deterministic node-and-edge graph with distinct shapes, connector styles,
// pointer annotations, and per-node change states ('new' | 'changed' | 'moved' | 'same').

export const STRUCTURE_SHAPE_LABELS = Object.freeze({
  list: '배열 체인',
  vector: '동적 배열',
  array: '고정 배열',
  tuple: '튜플',
  stack: 'LIFO 스택',
  queue: 'FIFO 큐',
  deque: '양방향 덱',
  'linked-list': '연결 리스트',
  'min-heap': '최소 힙',
  'max-heap': '최대 힙',
  tree: '이진 트리',
  graph: '방향 그래프',
  set: '집합 허브',
  dict: '해시 맵',
  'hash-map': '해시 맵',
  'tree-map': '정렬 맵',
});

export const clipText = (value, max = 7) => {
  const s = String(value ?? '');
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
};

/** Computes a regular flat-top hexagon SVG polygon points string centered at (0, 0). */
export function hexagonPoints(rx = 22, ry = 16) {
  const pts = [];
  for (let i = 0; i < 6; i++) {
    const a = (Math.PI / 3) * i;
    pts.push(`${(Math.cos(a) * rx).toFixed(1)},${(Math.sin(a) * ry).toFixed(1)}`);
  }
  return pts.join(' ');
}

/** Computes a diamond SVG polygon points string centered at (0, 0). */
export function diamondPoints(rx = 20, ry = 16) {
  return `0,${(-ry).toFixed(1)} ${rx.toFixed(1)},0 0,${ry.toFixed(1)} ${(-rx).toFixed(1)},0`;
}

/** Computes a chamfered octagon-like tag polygon for immutable tuples / read-only cells. */
export function chamferPoints(hw = 22, hh = 14, c = 6) {
  return [
    `${(-hw + c).toFixed(1)},${(-hh).toFixed(1)}`,
    `${(hw - c).toFixed(1)},${(-hh).toFixed(1)}`,
    `${hw.toFixed(1)},${(-hh + c).toFixed(1)}`,
    `${hw.toFixed(1)},${(hh - c).toFixed(1)}`,
    `${(hw - c).toFixed(1)},${hh.toFixed(1)}`,
    `${(-hw + c).toFixed(1)},${hh.toFixed(1)}`,
    `${(-hw).toFixed(1)},${(hh - c).toFixed(1)}`,
    `${(-hw).toFixed(1)},${(-hh + c).toFixed(1)}`,
  ].join(' ');
}

/** Computes an SVG path for a smooth quadratic bezier edge between two points. */
export function curvedEdgePath(x1, y1, x2, y2, bend = 0) {
  if (!bend) return `M${x1.toFixed(1)},${y1.toFixed(1)} L${x2.toFixed(1)},${y2.toFixed(1)}`;
  const mx = (x1 + x2) / 2;
  const my = (y1 + y2) / 2;
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy) || 1;
  const cx = mx + (-dy / len) * bend;
  const cy = my + (dx / len) * bend;
  return `M${x1.toFixed(1)},${y1.toFixed(1)} Q${cx.toFixed(1)},${cy.toFixed(1)} ${x2.toFixed(1)},${y2.toFixed(1)}`;
}

/** Deterministic bucket index (0..3) when a map entry doesn't carry one from the trace engine. */
function bucketOfEntry(entry, buckets = 4) {
  if (entry?.bucket !== undefined && entry.bucket !== null) return entry.bucket;
  const s = String(entry?.key ?? '');
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return (h >>> 0) % buckets;
}

/** Normalizes a map entry tuple or object to { key, value, bucket }. */
function normalizeEntry(raw) {
  if (Array.isArray(raw)) {
    return { key: String(raw[0] ?? ''), value: String(raw[1] ?? ''), bucket: undefined };
  }
  return { key: String(raw?.key ?? ''), value: String(raw?.value ?? ''), bucket: raw?.bucket };
}

/** Finds the matching previous snapshot for a structure by addr first, then name+kind. */
export function findPreviousStructure(structure, prevStructures = []) {
  if (!structure || !Array.isArray(prevStructures) || !prevStructures.length) return null;
  if (structure.addr) {
    const byAddr = prevStructures.find(p => p?.addr && p.addr === structure.addr && p.name === structure.name);
    if (byAddr) return byAddr;
  }
  return prevStructures.find(p => p?.name === structure.name && p.kind === structure.kind) || null;
}

/**
 * Compares the current structure against its previous snapshot and computes:
 * - isNewStructure
 * - addedCount, changedCount, removedCount
 * - removedValues (up to 4 values removed in this exact step for visual feedback)
 * - itemStates (array indexed by current items)
 * - entryStates (map key -> { state, prevValue })
 */
export function diffStructureState(structure, prevStructure) {
  const result = {
    isNewStructure: !prevStructure,
    addedCount: 0,
    changedCount: 0,
    removedCount: 0,
    removedValues: [],
    itemStates: [],
    entryStates: new Map(),
    nodeStates: new Map(),
  };

  if (!structure) return result;
  const kind = structure.kind;
  const items = Array.isArray(structure.items) ? structure.items.map(String) : [];
  const entries = Array.isArray(structure.entries) ? structure.entries.map(normalizeEntry) : [];

  if (kind === 'dict' || kind === 'hash-map' || kind === 'tree-map') {
    const prevEntries = prevStructure?.entries ? prevStructure.entries.map(normalizeEntry) : [];
    const prevMap = new Map(prevEntries.map(e => [e.key, e.value]));
    const curKeys = new Set(entries.map(e => e.key));
    for (const e of entries) {
      if (!prevStructure || !prevMap.has(e.key)) {
        result.entryStates.set(e.key, { state: 'new' });
        result.addedCount += 1;
      } else if (prevMap.get(e.key) !== e.value) {
        result.entryStates.set(e.key, { state: 'changed', prevValue: prevMap.get(e.key) });
        result.changedCount += 1;
      } else {
        result.entryStates.set(e.key, { state: 'same' });
      }
    }
    if (prevStructure) {
      for (const pe of prevEntries) {
        if (!curKeys.has(pe.key)) {
          result.removedCount += 1;
          if (result.removedValues.length < 4) result.removedValues.push(pe.key);
        }
      }
    }
    return result;
  }

  if (kind === 'linked-list') {
    const curNodes = Array.isArray(structure.nodes) ? structure.nodes : items.map((v, i) => ({ value: v, addr: `n${i}` }));
    const prevNodes = prevStructure
      ? (Array.isArray(prevStructure.nodes) ? prevStructure.nodes : (prevStructure.items || []).map((v, i) => ({ value: v, addr: `n${i}` })))
      : [];
    const prevByAddr = new Map();
    prevNodes.forEach((n, idx) => prevByAddr.set(n.addr || `i${idx}`, { value: String(n.value), idx }));
    const curAddrs = new Set();
    curNodes.forEach((n, idx) => {
      const id = n.addr || `i${idx}`;
      curAddrs.add(id);
      const val = String(n.value);
      const old = prevByAddr.get(id);
      if (!prevStructure || !old) {
        result.nodeStates.set(id, { state: 'new' });
        result.addedCount += 1;
      } else if (old.value !== val) {
        result.nodeStates.set(id, { state: 'changed', prevValue: old.value });
        result.changedCount += 1;
      } else if (old.idx !== idx) {
        result.nodeStates.set(id, { state: 'moved' });
      } else {
        result.nodeStates.set(id, { state: 'same' });
      }
    });
    if (prevStructure) {
      prevNodes.forEach((n, idx) => {
        const id = n.addr || `i${idx}`;
        if (!curAddrs.has(id)) {
          result.removedCount += 1;
          if (result.removedValues.length < 4) result.removedValues.push(String(n.value));
        }
      });
    }
    return result;
  }

  if (kind === 'graph') {
    const curNodes = (structure.graph?.nodes || []).map(String);
    const prevNodes = new Set((prevStructure?.graph?.nodes || []).map(String));
    for (const n of curNodes) {
      if (!prevStructure || !prevNodes.has(n)) {
        result.nodeStates.set(n, { state: 'new' });
        result.addedCount += 1;
      } else {
        result.nodeStates.set(n, { state: 'same' });
      }
    }
    if (prevStructure) {
      for (const pn of prevNodes) {
        if (!curNodes.includes(pn)) {
          result.removedCount += 1;
          if (result.removedValues.length < 4) result.removedValues.push(pn);
        }
      }
    }
    return result;
  }

  if (kind === 'tree') {
    const collect = (node, out = new Map(), depth = 0) => {
      if (!node || depth > 4) return out;
      const key = node.addr || `${depth}:${node.value}`;
      out.set(key, String(node.value));
      collect(node.left, out, depth + 1);
      collect(node.right, out, depth + 1);
      return out;
    };
    const curMap = collect(structure.tree);
    const prevMap = prevStructure?.tree ? collect(prevStructure.tree) : new Map();
    for (const [k, v] of curMap) {
      if (!prevStructure || !prevMap.has(k)) {
        result.nodeStates.set(k, { state: 'new' });
        result.addedCount += 1;
      } else if (prevMap.get(k) !== v) {
        result.nodeStates.set(k, { state: 'changed', prevValue: prevMap.get(k) });
        result.changedCount += 1;
      } else {
        result.nodeStates.set(k, { state: 'same' });
      }
    }
    return result;
  }

  // Linear / unordered value collections: list, vector, array, tuple, stack, queue, deque, set, min/max-heap
  const prevItems = Array.isArray(prevStructure?.items) ? prevStructure.items.map(String) : [];
  if (!prevStructure) {
    result.itemStates = items.map(() => ({ state: 'new' }));
    result.addedCount = items.length;
    return result;
  }

  if (kind === 'set') {
    const prevSet = new Set(prevItems);
    const curSet = new Set(items);
    result.itemStates = items.map((val, idx) => {
      if (!prevSet.has(val)) {
        result.addedCount += 1;
        return { state: 'new' };
      }
      if (prevItems[idx] !== val) return { state: 'moved' };
      return { state: 'same' };
    });
    for (const pv of prevItems) {
      if (!curSet.has(pv)) {
        result.removedCount += 1;
        if (result.removedValues.length < 4) result.removedValues.push(pv);
      }
    }
    return result;
  }

  // Positional diff with multiset move detection (so pop_front/sort/heapify highlight moved values cleanly!)
  const prevCounts = new Map();
  for (const pv of prevItems) prevCounts.set(pv, (prevCounts.get(pv) || 0) + 1);
  const curCounts = new Map();
  for (const cv of items) curCounts.set(cv, (curCounts.get(cv) || 0) + 1);

  const exactMatch = items.map((val, i) => i < prevItems.length && prevItems[i] === val);
  const availableMoves = new Map();
  prevItems.forEach((pv, i) => {
    if (i >= items.length || items[i] !== pv) availableMoves.set(pv, (availableMoves.get(pv) || 0) + 1);
  });

  result.itemStates = items.map((val, i) => {
    if (exactMatch[i]) return { state: 'same' };
    if ((availableMoves.get(val) || 0) > 0) {
      availableMoves.set(val, availableMoves.get(val) - 1);
      return { state: 'moved' };
    }
    if (i < prevItems.length) {
      result.changedCount += 1;
      return { state: 'changed', prevValue: prevItems[i] };
    }
    result.addedCount += 1;
    return { state: 'new' };
  });

  for (const [pv, count] of prevCounts) {
    const diff = count - (curCounts.get(pv) || 0);
    for (let k = 0; k < diff; k++) {
      result.removedCount += 1;
      if (result.removedValues.length < 4) result.removedValues.push(pv);
    }
  }
  return result;
}

/**
 * Builds a complete SVG graph descriptor `{ width, height, nodes, edges, guides, empty }`
 * for any data structure kind.
 */
export function buildStructureGraph(structure, prevStructures = []) {
  const prev = findPreviousStructure(structure, prevStructures);
  const diff = diffStructureState(structure, prev);
  const kind = structure?.kind || 'list';
  const items = Array.isArray(structure?.items) ? structure.items.map(String) : [];
  const entries = Array.isArray(structure?.entries) ? structure.entries.map(normalizeEntry) : [];
  const nodes = [];
  const edges = [];
  const guides = [];

  if (kind === 'list' || kind === 'vector' || kind === 'array' || kind === 'tuple') {
    const capped = items.slice(0, 14);
    const capSlots = structure.capacity !== undefined && structure.capacity > capped.length
      ? Math.min(4, structure.capacity - capped.length)
      : 0;
    const total = capped.length + capSlots;
    if (!total) return { width: 320, height: 60, nodes, edges, guides, diff, empty: true };
    const perRow = Math.min(6, Math.max(1, total));
    const rows = Math.ceil(total / perRow);
    const cellW = 48;
    const gapX = 14;
    const rowH = 58;
    const startX = 36;
    const width = Math.max(300, Math.min(400, startX * 2 + perRow * cellW + (perRow - 1) * gapX));
    const height = rows * rowH + 22;

    const coords = [];
    for (let idx = 0; idx < total; idx++) {
      const r = Math.floor(idx / perRow);
      const c = idx % perRow;
      const x = startX + c * (cellW + gapX) + cellW / 2;
      const y = 34 + r * rowH;
      coords.push({ x, y, r, c });
      const isCap = idx >= capped.length;
      const info = isCap ? { state: 'capacity' } : (diff.itemStates[idx] || { state: 'same' });
      nodes.push({
        id: `idx-${idx}`,
        shape: kind === 'tuple' ? 'chamfer' : 'rect',
        x,
        y,
        w: cellW,
        h: 30,
        label: isCap ? '·' : clipText(capped[idx], 7),
        fullLabel: isCap ? `capacity [${idx}]` : capped[idx],
        subLabel: `[${idx}]`,
        role: isCap ? 'capacity' : (idx === 0 ? 'head' : 'cell'),
        state: isCap ? 'same' : info.state,
        prevValue: info.prevValue,
        isCapacity: isCap,
      });
      if (idx > 0) {
        const prevCoord = coords[idx - 1];
        if (prevCoord.r === r) {
          edges.push({
            id: `rail-${idx - 1}-${idx}`,
            d: curvedEdgePath(prevCoord.x + cellW / 2, prevCoord.y, x - cellW / 2, y, 0),
            style: isCap ? 'dashed' : (kind === 'tuple' ? 'immutable' : 'rail'),
            arrow: kind !== 'array' && !isCap,
            state: info.state === 'new' ? 'new' : 'same',
          });
        } else {
          // Wrap connector between rows.
          const wrapY = prevCoord.y + 24;
          edges.push({
            id: `wrap-${idx - 1}-${idx}`,
            d: `M${prevCoord.x.toFixed(1)},${(prevCoord.y + 15).toFixed(1)} L${prevCoord.x.toFixed(1)},${wrapY.toFixed(1)} L${x.toFixed(1)},${wrapY.toFixed(1)} L${x.toFixed(1)},${(y - 15).toFixed(1)}`,
            style: 'dashed',
            arrow: true,
            state: 'same',
          });
        }
      }
    }
    return { width, height, nodes, edges, guides, diff, empty: false };
  }

  if (kind === 'stack') {
    const capped = [...items].reverse().slice(0, 7);
    if (!capped.length) return { width: 260, height: 68, nodes, edges, guides, diff, empty: true };
    const width = 300;
    const slotW = 112;
    const slotH = 26;
    const gapY = 12;
    const topY = 42;
    const bottomY = topY + (capped.length - 1) * (slotH + gapY) + slotH / 2 + 12;
    const cx = 178;
    const height = bottomY + 14;

    // Open-top U-bracket well guide.
    guides.push({
      id: 'stack-well',
      d: `M${cx - slotW / 2 - 12},${topY - 18} L${cx - slotW / 2 - 12},${bottomY} L${cx + slotW / 2 + 12},${bottomY} L${cx + slotW / 2 + 12},${topY - 18}`,
      kind: 'well',
    });

    // TOP diamond pointer badge on the left pointing into top element.
    nodes.push({
      id: 'ptr-top',
      shape: 'diamond',
      x: 56,
      y: topY,
      rx: 28,
      ry: 14,
      label: 'TOP',
      role: 'pointer',
      state: diff.addedCount > 0 || diff.removedCount > 0 ? 'changed' : 'same',
    });
    edges.push({
      id: 'edge-top-ptr',
      d: curvedEdgePath(84, topY, cx - slotW / 2 - 2, topY, -6),
      style: 'active',
      arrow: true,
      state: diff.addedCount > 0 ? 'new' : 'same',
    });

    capped.forEach((val, rIdx) => {
      const origIdx = items.length - 1 - rIdx;
      const y = topY + rIdx * (slotH + gapY);
      const info = diff.itemStates[origIdx] || { state: 'same' };
      nodes.push({
        id: `stk-${origIdx}`,
        shape: 'rect',
        x: cx,
        y,
        w: slotW,
        h: slotH,
        label: clipText(val, 14),
        fullLabel: val,
        subLabel: rIdx === 0 ? `#${origIdx}` : '',
        role: rIdx === 0 ? 'root' : 'cell',
        state: info.state,
        prevValue: info.prevValue,
      });
      if (rIdx > 0) {
        const prevY = topY + (rIdx - 1) * (slotH + gapY);
        edges.push({
          id: `stk-e-${origIdx}`,
          d: curvedEdgePath(cx, prevY + slotH / 2, cx, y - slotH / 2, 0),
          style: 'rail',
          arrow: true,
          state: 'same',
        });
      }
    });
    return { width, height, nodes, edges, guides, diff, empty: false };
  }

  if (kind === 'queue' || kind === 'deque') {
    const capped = items.slice(0, 8);
    if (!capped.length) return { width: 320, height: 64, nodes, edges, guides, diff, empty: true };
    const isDeque = kind === 'deque';
    const nodeW = 54;
    const gapX = 18;
    const startX = 28;
    const cy = 54;
    const width = Math.max(320, startX * 2 + capped.length * nodeW + (capped.length - 1) * gapX);
    const height = 98;
    const firstX = startX + nodeW / 2;
    const lastX = startX + (capped.length - 1) * (nodeW + gapX) + nodeW / 2;

    // FRONT & BACK hexagon pointer badges above the lane.
    nodes.push({ id: 'ptr-front', shape: 'hexagon', x: firstX, y: 16, rx: 28, ry: 11, label: 'FRONT', role: 'pointer', state: 'same' });
    edges.push({ id: 'edge-front', d: curvedEdgePath(firstX, 27, firstX, cy - 16, 0), style: 'active', arrow: true, state: 'same' });

    if (capped.length > 1) {
      nodes.push({ id: 'ptr-back', shape: 'hexagon', x: lastX, y: 16, rx: 26, ry: 11, label: 'BACK', role: 'pointer-alt', state: 'same' });
      edges.push({ id: 'edge-back', d: curvedEdgePath(lastX, 27, lastX, cy - 16, 0), style: 'prev', arrow: true, state: 'same' });
    }

    capped.forEach((val, idx) => {
      const x = startX + idx * (nodeW + gapX) + nodeW / 2;
      const info = diff.itemStates[idx] || { state: 'same' };
      nodes.push({
        id: `q-${idx}`,
        shape: 'capsule',
        x,
        y: cy,
        w: nodeW,
        h: 30,
        label: clipText(val, 7),
        fullLabel: val,
        subLabel: `[${idx}]`,
        role: idx === 0 ? 'head' : idx === capped.length - 1 ? 'tail' : 'cell',
        state: info.state,
        prevValue: info.prevValue,
      });
      if (idx > 0) {
        const px = startX + (idx - 1) * (nodeW + gapX) + nodeW / 2;
        edges.push({
          id: `q-fwd-${idx}`,
          d: curvedEdgePath(px + nodeW / 2, cy - (isDeque ? 4 : 0), x - nodeW / 2, cy - (isDeque ? 4 : 0), isDeque ? -8 : 0),
          style: 'next',
          arrow: true,
          state: info.state === 'new' ? 'new' : 'same',
        });
        if (isDeque) {
          edges.push({
            id: `q-bwd-${idx}`,
            d: curvedEdgePath(x - nodeW / 2, cy + 5, px + nodeW / 2, cy + 5, -8),
            style: 'prev',
            arrow: true,
            state: info.state === 'new' ? 'new' : 'same',
          });
        }
      }
    });
    return { width, height, nodes, edges, guides, diff, empty: false };
  }

  if (kind === 'linked-list') {
    const rawNodes = (Array.isArray(structure.nodes) && structure.nodes.length
      ? structure.nodes
      : items.map((v, i) => ({ value: v, addr: `n${i}`, nextAddr: i + 1 < items.length ? `n${i + 1}` : null, hasPrev: Boolean(structure.doubly && i > 0) }))
    ).slice(0, 6);
    if (!rawNodes.length) {
      nodes.push({ id: 'ptr-head', shape: 'hexagon', x: 54, y: 34, rx: 28, ry: 13, label: 'HEAD', role: 'pointer', state: 'same' });
      nodes.push({ id: 'll-null', shape: 'diamond', x: 152, y: 34, rx: 26, ry: 14, label: 'NULL', role: 'null', state: 'same' });
      edges.push({ id: 'head-null', d: curvedEdgePath(82, 34, 126, 34, 0), style: 'dashed', arrow: true, state: 'same' });
      return { width: 220, height: 68, nodes, edges, guides, diff, empty: false };
    }
    const doubly = Boolean(structure.doubly);
    const boxW = doubly ? 74 : 62;
    const gapX = 24;
    const cy = 54;
    const headX = 34;
    const firstX = headX + 46 + boxW / 2;
    const nullX = firstX + rawNodes.length * (boxW + gapX) + 8;
    const width = Math.max(320, nullX + 36);
    const height = doubly ? 104 : 88;

    nodes.push({ id: 'ptr-head', shape: 'hexagon', x: headX, y: cy, rx: 24, ry: 12, label: 'HEAD', role: 'pointer', state: 'same' });
    edges.push({ id: 'edge-head', d: curvedEdgePath(headX + 24, cy, firstX - boxW / 2, cy, 0), style: 'active', arrow: true, state: 'same' });

    rawNodes.forEach((n, idx) => {
      const id = n.addr || `i${idx}`;
      const x = firstX + idx * (boxW + gapX);
      const info = diff.nodeStates.get(id) || { state: 'same' };
      nodes.push({
        id: `ll-${id}`,
        shape: 'split-box',
        x,
        y: cy,
        w: boxW,
        h: 32,
        doubly,
        hasPrev: Boolean(n.hasPrev ?? (doubly && idx > 0)),
        hasNext: Boolean(n.nextAddr ?? idx < rawNodes.length - 1),
        label: clipText(n.value, 6),
        fullLabel: String(n.value),
        subLabel: n.addr ? clipText(n.addr, 8) : '',
        role: idx === 0 ? 'head' : 'cell',
        state: info.state,
        prevValue: info.prevValue,
      });
      if (idx > 0) {
        const px = firstX + (idx - 1) * (boxW + gapX);
        edges.push({
          id: `ll-next-${id}`,
          d: curvedEdgePath(px + boxW / 2, cy - (doubly ? 5 : 0), x - boxW / 2, cy - (doubly ? 5 : 0), doubly ? -9 : -5),
          style: 'next',
          arrow: true,
          state: info.state === 'new' ? 'new' : 'same',
        });
        if (doubly) {
          edges.push({
            id: `ll-prev-${id}`,
            d: curvedEdgePath(x - boxW / 2, cy + 7, px + boxW / 2, cy + 7, -10),
            style: 'prev',
            arrow: true,
            state: info.state === 'new' ? 'new' : 'same',
          });
        }
      }
    });

    const lastX = firstX + (rawNodes.length - 1) * (boxW + gapX);
    nodes.push({ id: 'll-null', shape: 'diamond', x: nullX, y: cy, rx: 24, ry: 14, label: 'NULL', role: 'null', state: 'same' });
    edges.push({
      id: 'll-to-null',
      d: curvedEdgePath(lastX + boxW / 2, cy, nullX - 24, cy, 0),
      style: 'dashed',
      arrow: true,
      state: 'same',
    });
    return { width, height, nodes, edges, guides, diff, empty: false };
  }

  if (kind === 'min-heap' || kind === 'max-heap') {
    const capped = items.slice(0, 15);
    if (!capped.length) return { width: 320, height: 64, nodes, edges, guides, diff, empty: true };
    const width = 340;
    const levels = Math.floor(Math.log2(capped.length)) + 1;
    const rowH = 48;
    const height = Math.max(76, levels * rowH + 22);
    const posOf = idx => {
      const level = Math.floor(Math.log2(idx + 1));
      const levelStart = (1 << level) - 1;
      const offset = idx - levelStart;
      const countInLevel = 1 << level;
      return {
        x: ((offset + 0.5) / countInLevel) * (width - 36) + 18,
        y: level * rowH + 26,
      };
    };

    for (let idx = 1; idx < capped.length; idx++) {
      const parentIdx = (idx - 1) >> 1;
      const p = posOf(parentIdx);
      const c = posOf(idx);
      const dx = c.x - p.x;
      const dy = c.y - p.y;
      const len = Math.hypot(dx, dy) || 1;
      const x1 = p.x + (dx / len) * 16;
      const y1 = p.y + (dy / len) * 16;
      const x2 = c.x - (dx / len) * 16;
      const y2 = c.y - (dy / len) * 16;
      const info = diff.itemStates[idx] || { state: 'same' };
      edges.push({
        id: `hp-e-${idx}`,
        d: curvedEdgePath(x1, y1, x2, y2, idx % 2 === 1 ? 8 : -8),
        style: 'tree',
        arrow: true,
        state: info.state === 'new' || info.state === 'changed' || info.state === 'moved' ? 'new' : 'same',
      });
    }
    capped.forEach((val, idx) => {
      const { x, y } = posOf(idx);
      const info = diff.itemStates[idx] || { state: 'same' };
      nodes.push({
        id: `hp-${idx}`,
        shape: idx === 0 ? 'hexagon' : 'circle',
        x,
        y,
        r: 15,
        rx: 20,
        ry: 16,
        label: clipText(val, 5),
        fullLabel: val,
        subLabel: String(idx),
        role: idx === 0 ? 'root' : 'cell',
        state: info.state,
        prevValue: info.prevValue,
      });
    });
    return { width, height, nodes, edges, guides, diff, empty: false };
  }

  if (kind === 'tree') {
    if (!structure.tree) return { width: 320, height: 64, nodes, edges, guides, diff, empty: true };
    const width = 340;
    let maxY = 26;
    const walk = (node, depth, minX, maxX) => {
      if (!node || depth > 4) return null;
      const x = (minX + maxX) / 2;
      const y = depth * 48 + 26;
      maxY = Math.max(maxY, y);
      const key = node.addr || `${depth}:${node.value}`;
      const info = diff.nodeStates.get(key) || { state: 'same' };
      const isLeaf = !node.left && !node.right;
      nodes.push({
        id: `tr-${key}`,
        shape: depth === 0 ? 'hexagon' : isLeaf ? 'rect' : 'circle',
        x,
        y,
        r: 15,
        rx: 20,
        ry: 16,
        w: 36,
        h: 24,
        label: clipText(node.value, 5),
        fullLabel: String(node.value),
        role: depth === 0 ? 'root' : isLeaf ? 'leaf' : 'cell',
        state: info.state,
        prevValue: info.prevValue,
      });
      if (node.left) {
        const child = walk(node.left, depth + 1, minX, x);
        if (child) {
          edges.push({
            id: `tr-l-${key}`,
            d: curvedEdgePath(x - 6, y + 14, child.x, child.y - 14, 10),
            style: 'tree',
            label: 'L',
            arrow: true,
            state: info.state === 'new' ? 'new' : 'same',
          });
        }
      }
      if (node.right) {
        const child = walk(node.right, depth + 1, x, maxX);
        if (child) {
          edges.push({
            id: `tr-r-${key}`,
            d: curvedEdgePath(x + 6, y + 14, child.x, child.y - 14, -10),
            style: 'tree',
            label: 'R',
            arrow: true,
            state: info.state === 'new' ? 'new' : 'same',
          });
        }
      }
      return { x, y };
    };
    walk(structure.tree, 0, 18, width - 18);
    return { width, height: maxY + 34, nodes, edges, guides, diff, empty: false };
  }

  if (kind === 'graph') {
    const gNodes = (structure.graph?.nodes || []).slice(0, 12).map(String);
    const gEdges = structure.graph?.edges || [];
    if (!gNodes.length) return { width: 320, height: 64, nodes, edges, guides, diff, empty: true };
    const width = 340;
    const height = 176;
    const cx = width / 2;
    const cy = height / 2;
    const rx = Math.min(126, 70 + gNodes.length * 9);
    const ry = 58;
    const coords = new Map();
    const outDeg = new Map();
    gNodes.forEach((label, idx) => {
      const angle = (idx / gNodes.length) * Math.PI * 2 - Math.PI / 2;
      coords.set(label, { x: cx + Math.cos(angle) * rx, y: cy + Math.sin(angle) * ry });
      outDeg.set(label, 0);
    });
    const edgeSet = new Set(gEdges.map(e => `${e.from}->${e.to}`));
    gEdges.forEach(e => outDeg.set(e.from, (outDeg.get(e.from) || 0) + 1));

    gEdges.forEach((edge, idx) => {
      const a = coords.get(String(edge.from));
      const b = coords.get(String(edge.to));
      if (!a || !b) return;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len = Math.hypot(dx, dy) || 1;
      const hasReverse = edgeSet.has(`${edge.to}->${edge.from}`);
      const pad = 18;
      edges.push({
        id: `gr-e-${idx}-${edge.from}-${edge.to}`,
        d: curvedEdgePath(a.x + (dx / len) * pad, a.y + (dy / len) * pad, b.x - (dx / len) * pad, b.y - (dy / len) * pad, hasReverse ? 22 : 12),
        style: 'next',
        arrow: true,
        state: diff.nodeStates.get(String(edge.to))?.state === 'new' ? 'new' : 'same',
      });
    });

    gNodes.forEach((label, idx) => {
      const { x, y } = coords.get(label);
      const info = diff.nodeStates.get(label) || { state: 'same' };
      const isSink = (outDeg.get(label) || 0) === 0;
      nodes.push({
        id: `gr-${label}`,
        shape: idx === 0 ? 'hexagon' : isSink ? 'diamond' : 'circle',
        x,
        y,
        r: 15,
        rx: 20,
        ry: 16,
        label: clipText(label, 5),
        fullLabel: label,
        role: idx === 0 ? 'root' : isSink ? 'sink' : 'cell',
        state: info.state,
      });
    });
    return { width, height, nodes, edges, guides, diff, empty: false };
  }

  if (kind === 'set') {
    const capped = items.slice(0, 10);
    if (!capped.length) return { width: 280, height: 64, nodes, edges, guides, diff, empty: true };
    const isOrdered = /btree|tree/i.test(String(structure.typeLabel || ''));
    if (isOrdered) {
      const nodeW = 52;
      const gapX = 16;
      const startX = 28;
      const cy = 44;
      const width = Math.max(300, startX * 2 + capped.length * nodeW + (capped.length - 1) * gapX);
      capped.forEach((val, idx) => {
        const x = startX + idx * (nodeW + gapX) + nodeW / 2;
        const info = diff.itemStates[idx] || { state: 'same' };
        nodes.push({ id: `set-${idx}`, shape: 'hexagon', x, y: cy, rx: 24, ry: 16, label: clipText(val, 6), fullLabel: val, role: idx === 0 ? 'head' : 'set', state: info.state });
        if (idx > 0) {
          const px = startX + (idx - 1) * (nodeW + gapX) + nodeW / 2;
          edges.push({ id: `set-e-${idx}`, d: curvedEdgePath(px + 24, cy, x - 24, cy, 0), style: 'tree', arrow: true, state: info.state === 'new' ? 'new' : 'same' });
        }
      });
      return { width, height: 82, nodes, edges, guides, diff, empty: false };
    }
    const width = 340;
    const height = capped.length <= 4 ? 132 : 168;
    const cx = width / 2;
    const cy = height / 2;
    const rx = Math.min(122, 68 + capped.length * 10);
    const ry = capped.length <= 4 ? 42 : 58;
    nodes.push({ id: 'set-hub', shape: 'diamond', x: cx, y: cy, rx: 24, ry: 15, label: 'SET', role: 'pointer', state: 'same' });
    capped.forEach((val, idx) => {
      const angle = (idx / capped.length) * Math.PI * 2 - Math.PI / 2;
      const x = cx + Math.cos(angle) * rx;
      const y = cy + Math.sin(angle) * ry;
      const info = diff.itemStates[idx] || { state: 'same' };
      const dx = x - cx;
      const dy = y - cy;
      const len = Math.hypot(dx, dy) || 1;
      edges.push({
        id: `set-spoke-${val}-${idx}`,
        d: curvedEdgePath(cx + (dx / len) * 20, cy + (dy / len) * 14, x - (dx / len) * 20, y - (dy / len) * 14, 0),
        style: 'dashed',
        arrow: false,
        state: info.state === 'new' ? 'new' : 'same',
      });
      nodes.push({
        id: `set-${val}-${idx}`,
        shape: 'hexagon',
        x,
        y,
        rx: 23,
        ry: 15,
        label: clipText(val, 6),
        fullLabel: val,
        role: 'set',
        state: info.state,
      });
    });
    return { width, height, nodes, edges, guides, diff, empty: false };
  }

  // Maps / Dicts: Hash bucket diamonds -> Key capsules -> Value rounded boxes (or sorted tree-map spine!)
  const capped = entries.slice(0, 8);
  if (!capped.length) return { width: 320, height: 64, nodes, edges, guides, diff, empty: true };
  const isTreeMap = kind === 'tree-map';
  const width = 344;
  const rowH = 38;
  const bucketX = 42;
  const keyX = 148;
  const valX = 278;

  if (isTreeMap) {
    const height = capped.length * rowH + 28;
    capped.forEach((entry, idx) => {
      const y = 26 + idx * rowH;
      const info = diff.entryStates.get(entry.key) || { state: 'same' };
      nodes.push({ id: `tm-k-${entry.key}`, shape: 'hexagon', x: keyX - 38, y, rx: 38, ry: 14, label: clipText(entry.key, 9), fullLabel: entry.key, role: idx === 0 ? 'root' : 'key', state: info.state });
      nodes.push({ id: `tm-v-${entry.key}`, shape: 'rect', x: valX - 18, y, w: 86, h: 26, label: clipText(entry.value, 10), fullLabel: entry.value, role: 'value', state: info.state, prevValue: info.prevValue });
      edges.push({ id: `tm-kv-${entry.key}`, d: curvedEdgePath(keyX, y, valX - 61, y, 0), style: 'next', arrow: true, state: info.state === 'new' || info.state === 'changed' ? 'new' : 'same' });
      if (idx > 0) {
        const py = 26 + (idx - 1) * rowH;
        edges.push({ id: `tm-ord-${idx}`, d: curvedEdgePath(keyX - 38, py + 14, keyX - 38, y - 14, 0), style: 'tree', arrow: true, state: 'same' });
      }
    });
    return { width, height, nodes, edges, guides, diff, empty: false };
  }

  // Group entries by deterministic bucket so collisions visibly fan out from one bucket diamond!
  const grouped = new Map();
  capped.forEach(e => {
    const b = bucketOfEntry(e);
    if (!grouped.has(b)) grouped.set(b, []);
    grouped.get(b).push(e);
  });
  const sortedBuckets = [...grouped.keys()].sort((a, b) => a - b);
  let row = 0;
  sortedBuckets.forEach(bucket => {
    const bucketEntries = grouped.get(bucket);
    const firstRow = row;
    const midY = 26 + (firstRow + (bucketEntries.length - 1) / 2) * rowH;
    nodes.push({
      id: `bucket-${bucket}`,
      shape: 'diamond',
      x: bucketX,
      y: midY,
      rx: 22,
      ry: 14,
      label: `B${bucket}`,
      role: 'bucket',
      state: 'same',
    });
    bucketEntries.forEach(entry => {
      const y = 26 + row * rowH;
      const info = diff.entryStates.get(entry.key) || { state: 'same' };
      edges.push({
        id: `hm-bk-${bucket}-${entry.key}`,
        d: curvedEdgePath(bucketX + 22, midY, keyX - 42, y, bucketEntries.length > 1 ? 0 : -4),
        style: 'hash',
        arrow: true,
        state: info.state === 'new' ? 'new' : 'same',
      });
      nodes.push({
        id: `hm-k-${entry.key}`,
        shape: 'capsule',
        x: keyX,
        y,
        w: 84,
        h: 26,
        label: clipText(entry.key, 9),
        fullLabel: entry.key,
        role: 'key',
        state: info.state,
      });
      edges.push({
        id: `hm-kv-${entry.key}`,
        d: curvedEdgePath(keyX + 42, y, valX - 46, y, 0),
        style: 'next',
        arrow: true,
        state: info.state === 'new' || info.state === 'changed' ? 'new' : 'same',
      });
      nodes.push({
        id: `hm-v-${entry.key}`,
        shape: 'rect',
        x: valX,
        y,
        w: 92,
        h: 26,
        label: clipText(entry.value, 11),
        fullLabel: entry.value,
        role: 'value',
        state: info.state,
        prevValue: info.prevValue,
      });
      row += 1;
    });
  });
  return { width, height: Math.max(66, row * rowH + 22), nodes, edges, guides, diff, empty: false };
}
