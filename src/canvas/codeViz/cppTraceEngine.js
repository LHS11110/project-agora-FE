// Pure-JS educational C++ step-by-step trace engine with STL container recognition
// and realistic Stack / Heap + pointer & smart-pointer memory visualization.

const MAX_STEPS = 200;

function stripCppComments(src) {
  return String(src || '')
    .replace(/\/\*[\s\S]*?\*\//g, m => m.replace(/[^\n]/g, ' '))
    .replace(/\/\/[^\n]*/g, '');
}

function splitArgs(raw) {
  const out = [];
  let cur = '';
  let depth = 0;
  let quote = null;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (quote) {
      cur += ch;
      if (ch === '\\') { cur += raw[++i] || ''; continue; }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; cur += ch; continue; }
    if ('([{<'.includes(ch)) depth++;
    else if (')]}>'.includes(ch)) depth = Math.max(0, depth - 1);
    else if (ch === ',' && depth === 0) { out.push(cur.trim()); cur = ''; continue; }
    cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

function nextPowerOf2(n) {
  if (n <= 0) return 0;
  let cap = 1;
  while (cap < n) cap <<= 1;
  return cap;
}

function hashBucket(key, buckets = 8) {
  const s = String(key);
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return (h >>> 0) % buckets;
}

function maxHeapPush(arr, val, minMode = false) {
  arr.push(val);
  let i = arr.length - 1;
  while (i > 0) {
    const p = (i - 1) >> 1;
    const better = minMode ? Number(arr[i]) < Number(arr[p]) : Number(arr[i]) > Number(arr[p]);
    if (better) { [arr[i], arr[p]] = [arr[p], arr[i]]; i = p; }
    else break;
  }
}

function maxHeapPop(arr, minMode = false) {
  if (!arr.length) return null;
  const top = arr[0];
  const last = arr.pop();
  if (arr.length) {
    arr[0] = last;
    let i = 0;
    while (true) {
      let best = i;
      const l = 2 * i + 1;
      const r = 2 * i + 2;
      if (l < arr.length && (minMode ? Number(arr[l]) < Number(arr[best]) : Number(arr[l]) > Number(arr[best]))) best = l;
      if (r < arr.length && (minMode ? Number(arr[r]) < Number(arr[best]) : Number(arr[r]) > Number(arr[best]))) best = r;
      if (best === i) break;
      [arr[i], arr[best]] = [arr[best], arr[i]];
      i = best;
    }
  }
  return top;
}

function formatCppVal(entry) {
  if (!entry) return 'null';
  if (entry.isPointer) return entry.targetAddr || 'nullptr';
  if (entry.container) {
    const c = entry.container;
    if (c.kind === 'hash-map' || c.kind === 'tree-map') {
      return `{${c.entries.map(([k, v]) => `${k}: ${v}`).join(', ')}}`;
    }
    return `{${(c.items || []).join(', ')}}`;
  }
  return String(entry.value ?? '');
}

export function traceCppCode(source = '') {
  const cleaned = stripCppComments(source);
  const rawLines = cleaned.split('\n');

  let stackAddrCounter = 0x7ffd1000;
  let heapAddrCounter = 0x55a01000;
  const allocStack = () => `0x${(stackAddrCounter -= 0x8).toString(16)}`;
  const allocHeap = (type, value, owner = 'raw') => {
    const addr = `0x${(heapAddrCounter += 0x20).toString(16)}`;
    const block = { addr, type, value, owner, refCount: owner === 'shared_ptr' ? 1 : owner === 'unique_ptr' ? 1 : 0, freed: false };
    heapBlocks.set(addr, block);
    return block;
  };

  const stackVars = new Map(); // name -> { name, type, stackAddr, value, isPointer, targetAddr, smartKind, container }
  const heapBlocks = new Map(); // addr -> block
  const stdoutLines = [];
  const steps = [];
  let prevSummary = {};

  function evalScalar(expr) {
    const s = String(expr || '').trim();
    if (!s) return 0;
    if (s === 'true') return true;
    if (s === 'false') return false;
    if (s === 'nullptr' || s === 'NULL') return 'nullptr';
    if (/^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(s)) return Number(s);
    if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
      return s.slice(1, -1);
    }
    // Method queries like st.top(), pq.top(), vec.size(), q.front()
    const methodQ = /^([A-Za-z_]\w*)\.(top|front|back|size|empty)\(\)$/.exec(s);
    if (methodQ) {
      const v = stackVars.get(methodQ[1]);
      const items = v?.container?.items || [];
      if (methodQ[2] === 'top') return v?.container?.kind === 'stack' ? (items[items.length - 1] ?? 0) : (items[0] ?? 0);
      if (methodQ[2] === 'front') return items[0] ?? 0;
      if (methodQ[2] === 'back') return items[items.length - 1] ?? 0;
      if (methodQ[2] === 'size') return v?.container?.entries ? v.container.entries.length : items.length;
      if (methodQ[2] === 'empty') return (v?.container?.entries ? v.container.entries.length : items.length) === 0;
    }
    // Indexing `vec[i]`
    const idxQ = /^([A-Za-z_]\w*)\[(.+)\]$/.exec(s);
    if (idxQ) {
      const v = stackVars.get(idxQ[1]);
      const k = evalScalar(idxQ[2]);
      if (v?.container?.entries) {
        const found = v.container.entries.find(([ek]) => String(ek) === String(k));
        return found ? found[1] : 0;
      }
      if (v?.container?.items) return v.container.items[Number(k)] ?? 0;
    }
    // Pointer dereference `*ptr`
    if (s.startsWith('*') && /^[A-Za-z_]\w*$/.test(s.slice(1).trim())) {
      const p = stackVars.get(s.slice(1).trim());
      if (p?.targetAddr) {
        const hb = heapBlocks.get(p.targetAddr);
        if (hb) return hb.value;
        for (const sv of stackVars.values()) {
          if (sv.stackAddr === p.targetAddr) return sv.value;
        }
      }
      return 0;
    }
    // Simple arithmetic `a + b`
    const arith = /^([A-Za-z_]\w*|-?\d+)\s*([+\-*/%])\s*([A-Za-z_]\w*|-?\d+)$/.exec(s);
    if (arith) {
      const a = Number(evalScalar(arith[1]));
      const b = Number(evalScalar(arith[3]));
      return arith[2] === '+' ? a + b : arith[2] === '-' ? a - b : arith[2] === '*' ? a * b : arith[2] === '/' ? Math.trunc(a / b) : a % b;
    }
    if (stackVars.has(s)) {
      const entry = stackVars.get(s);
      return entry.isPointer ? entry.targetAddr : entry.value;
    }
    return s;
  }

  function snapshot(line, note = '') {
    if (steps.length >= MAX_STEPS) return;
    const nextSummary = {};
    const vars = [];
    const structures = [];

    for (const entry of stackVars.values()) {
      const display = formatCppVal(entry);
      nextSummary[entry.name] = display;
      const prev = prevSummary[entry.name];
      const status = prev === undefined ? 'new' : prev !== display ? 'changed' : 'same';
      vars.push({
        name: entry.name,
        type: entry.type,
        value: display,
        prevValue: status === 'changed' ? prev : null,
        stackAddr: entry.stackAddr,
        ref: entry.isPointer ? entry.targetAddr : (entry.heapAddr || null),
        status,
      });

      if (entry.container) {
        const c = entry.container;
        if (c.kind === 'vector' || c.kind === 'array') {
          structures.push({
            name: entry.name,
            addr: entry.heapAddr || entry.stackAddr,
            kind: c.kind,
            typeLabel: entry.type,
            items: c.items.map(String),
            size: c.items.length,
            capacity: c.capacity ?? nextPowerOf2(c.items.length),
          });
        } else if (c.kind === 'stack' || c.kind === 'queue' || c.kind === 'deque' || c.kind === 'min-heap' || c.kind === 'max-heap' || c.kind === 'set') {
          structures.push({
            name: entry.name,
            addr: entry.heapAddr || entry.stackAddr,
            kind: c.kind,
            typeLabel: entry.type,
            items: c.items.map(String),
            size: c.items.length,
          });
        } else if (c.kind === 'linked-list') {
          structures.push({
            name: entry.name,
            addr: entry.heapAddr || entry.stackAddr,
            kind: 'linked-list',
            typeLabel: entry.type,
            doubly: c.doubly !== false,
            nodes: c.items.map((val, idx) => ({
              addr: `0x${(0x55b000 + idx * 0x18).toString(16)}`,
              value: String(val),
              hasPrev: c.doubly !== false && idx > 0,
              nextAddr: idx < c.items.length - 1 ? `0x${(0x55b000 + (idx + 1) * 0x18).toString(16)}` : null,
            })),
          });
        } else if (c.kind === 'hash-map' || c.kind === 'tree-map') {
          const ordered = c.kind === 'tree-map'
            ? [...c.entries].sort(([a], [b]) => String(a).localeCompare(String(b)))
            : c.entries;
          structures.push({
            name: entry.name,
            addr: entry.heapAddr || entry.stackAddr,
            kind: c.kind,
            typeLabel: entry.type,
            entries: ordered.map(([k, v]) => ({
              key: String(k),
              value: String(v),
              bucket: c.kind === 'hash-map' ? hashBucket(k, 8) : undefined,
            })),
            size: ordered.length,
          });
        }
      }
    }

    const heap = [...heapBlocks.values()].map(b => ({
      addr: b.addr,
      type: b.type,
      kind: b.owner,
      summary: String(b.value),
      refCount: b.refCount,
      freed: b.freed,
    }));

    prevSummary = nextSummary;
    steps.push({
      step: steps.length + 1,
      line,
      note,
      frames: [{ name: 'main()', line, vars }],
      structures,
      heap,
      stdout: stdoutLines.join('\n'),
    });
  }

  for (let idx = 0; idx < rawLines.length; idx++) {
    const lineNo = idx + 1;
    const line = rawLines[idx].trim();
    if (!line || line.startsWith('#') || line.startsWith('using ') || line === '{' || line === '}' || /^int\s+main\s*\(/.test(line) || /^return\b/.test(line)) {
      continue;
    }
    const stmt = line.replace(/;\s*$/, '').trim();

    // std::cout << ...
    if (/^(?:std::)?cout\s*<</.test(stmt)) {
      const parts = stmt.replace(/^(?:std::)?cout\s*<</, '').split('<<').map(p => p.trim());
      const out = parts
        .filter(p => p !== 'std::endl' && p !== 'endl' && p !== '"\\n"')
        .map(p => String(evalScalar(p)))
        .join('');
      stdoutLines.push(out);
      snapshot(lineNo, `stdout: ${out}`);
      continue;
    }

    // Smart pointers: `auto p = std::make_unique<T>(v)` / `make_shared<T>(v)`
    const smartDecl = /^(?:auto|std::(?:unique_ptr|shared_ptr)<[^>]+>)\s+([A-Za-z_]\w*)\s*=\s*(?:std::)?make_(unique|shared)<([^>]+)>\(([^)]*)\)$/.exec(stmt);
    if (smartDecl) {
      const [, name, kind, innerType, rawVal] = smartDecl;
      const val = evalScalar(rawVal || '0');
      const block = allocHeap(innerType.trim(), val, `${kind}_ptr`);
      stackVars.set(name, {
        name,
        type: `std::${kind}_ptr<${innerType.trim()}>`,
        stackAddr: allocStack(),
        isPointer: true,
        smartKind: kind,
        targetAddr: block.addr,
      });
      snapshot(lineNo, `${name} -> ${block.addr} (${kind}_ptr)`);
      continue;
    }

    // Shared pointer copy: `auto s2 = s1`
    const smartCopy = /^auto\s+([A-Za-z_]\w*)\s*=\s*([A-Za-z_]\w*)$/.exec(stmt);
    if (smartCopy && stackVars.has(smartCopy[2])) {
      const src = stackVars.get(smartCopy[2]);
      const copy = { ...src, name: smartCopy[1], stackAddr: allocStack() };
      if (src.smartKind === 'shared' && src.targetAddr && heapBlocks.has(src.targetAddr)) {
        heapBlocks.get(src.targetAddr).refCount += 1;
      }
      stackVars.set(copy.name, copy);
      snapshot(lineNo, `${copy.name} shares ${copy.targetAddr || copy.value}`);
      continue;
    }

    // Heap allocation: `int* p = new int(99)`
    const newDecl = /^([A-Za-z_][\w:]*)\s*\*\s*([A-Za-z_]\w*)\s*=\s*new\s+([A-Za-z_][\w:]*)(?:\(([^)]*)\)|\{([^}]*)\})?$/.exec(stmt);
    if (newDecl) {
      const [, baseType, name, allocType, parenArg, braceArg] = newDecl;
      const val = evalScalar(parenArg ?? braceArg ?? '0');
      const block = allocHeap(allocType, val, 'raw');
      stackVars.set(name, {
        name,
        type: `${baseType}*`,
        stackAddr: allocStack(),
        isPointer: true,
        targetAddr: block.addr,
      });
      snapshot(lineNo, `new ${allocType}(${val}) -> ${block.addr}`);
      continue;
    }

    // Stack address pointer: `int* ptr = &count`
    const addrDecl = /^([A-Za-z_][\w:]*)\s*\*\s*([A-Za-z_]\w*)\s*=\s*&([A-Za-z_]\w*)$/.exec(stmt);
    if (addrDecl) {
      const [, baseType, name, targetName] = addrDecl;
      const target = stackVars.get(targetName);
      stackVars.set(name, {
        name,
        type: `${baseType}*`,
        stackAddr: allocStack(),
        isPointer: true,
        targetAddr: target?.stackAddr || 'nullptr',
      });
      snapshot(lineNo, `${name} = &${targetName} (${target?.stackAddr || 'nullptr'})`);
      continue;
    }

    // `delete ptr`
    const delMatch = /^delete(?:\[\])?\s+([A-Za-z_]\w*)$/.exec(stmt);
    if (delMatch) {
      const p = stackVars.get(delMatch[1]);
      if (p?.targetAddr && heapBlocks.has(p.targetAddr)) {
        heapBlocks.get(p.targetAddr).freed = true;
      }
      snapshot(lineNo, `delete ${delMatch[1]} (${p?.targetAddr || 'null'})`);
      continue;
    }

    // Pointer dereference write: `*ptr = 25`
    const derefWrite = /^\*\s*([A-Za-z_]\w*)\s*=\s*(.+)$/.exec(stmt);
    if (derefWrite) {
      const p = stackVars.get(derefWrite[1]);
      const val = evalScalar(derefWrite[2]);
      if (p?.targetAddr) {
        if (heapBlocks.has(p.targetAddr)) heapBlocks.get(p.targetAddr).value = val;
        for (const sv of stackVars.values()) {
          if (sv.stackAddr === p.targetAddr) sv.value = val;
        }
      }
      snapshot(lineNo, `*${derefWrite[1]} = ${val}`);
      continue;
    }

    // STL container declaration: `std::vector<int> v = {1, 2, 3}` etc.
    const stlDecl = /^(?:std::)?(vector|array|deque|list|forward_list|stack|queue|priority_queue|map|multimap|unordered_map|set|unordered_set)<(.+)>\s+([A-Za-z_]\w*)(?:\s*=\s*\{([^}]*)\}|\s*\{([^}]*)\})?$/.exec(stmt);
    if (stlDecl) {
      const [, stlKind, tArgs, name, eqInit, braceInit] = stlDecl;
      const initStr = eqInit ?? braceInit ?? '';
      const initItems = initStr.trim() ? splitArgs(initStr).map(evalScalar) : [];
      const heapAddr = allocHeap(`std::${stlKind}<${tArgs}>`, `{${initItems.join(', ')}}`, 'stl').addr;
      let container;
      if (stlKind === 'vector' || stlKind === 'array') {
        container = { kind: stlKind, items: [...initItems], capacity: Math.max(initItems.length, nextPowerOf2(initItems.length)) };
      } else if (stlKind === 'deque' || stlKind === 'stack' || stlKind === 'queue') {
        container = { kind: stlKind, items: [...initItems] };
      } else if (stlKind === 'list' || stlKind === 'forward_list') {
        container = { kind: 'linked-list', doubly: stlKind === 'list', items: [...initItems] };
      } else if (stlKind === 'priority_queue') {
        const isMin = /greater\s*</.test(tArgs);
        const items = [];
        for (const it of initItems) maxHeapPush(items, it, isMin);
        container = { kind: isMin ? 'min-heap' : 'max-heap', isMin, items };
      } else if (stlKind === 'set' || stlKind === 'unordered_set') {
        container = { kind: 'set', items: [...new Set(initItems)] };
      } else {
        container = { kind: stlKind === 'unordered_map' ? 'hash-map' : 'tree-map', entries: [] };
      }
      stackVars.set(name, {
        name,
        type: `std::${stlKind}<${tArgs}>`,
        stackAddr: allocStack(),
        heapAddr,
        container,
      });
      snapshot(lineNo, `init ${name}`);
      continue;
    }

    // Container method mutations: `v.push_back(40)`, `st.push(1)`, `st.pop()`, `s.insert(x)`
    const methodMut = /^([A-Za-z_]\w*)\.(push_back|emplace_back|push_front|pop_back|pop_front|push|pop|insert|erase|clear)\(([^)]*)\)$/.exec(stmt);
    if (methodMut) {
      const [, name, method, rawArgs] = methodMut;
      const v = stackVars.get(name);
      const c = v?.container;
      const args = rawArgs.trim() ? splitArgs(rawArgs).map(evalScalar) : [];
      if (c) {
        if ((method === 'push_back' || method === 'emplace_back') && c.items) {
          c.items.push(args[0]);
          if (c.kind === 'vector' && c.items.length > (c.capacity || 0)) c.capacity = nextPowerOf2(c.items.length);
        } else if (method === 'push_front' && c.items) {
          c.items.unshift(args[0]);
        } else if (method === 'pop_back' && c.items) {
          c.items.pop();
        } else if (method === 'pop_front' && c.items) {
          c.items.shift();
        } else if (method === 'push' && c.items) {
          if (c.kind === 'max-heap' || c.kind === 'min-heap') maxHeapPush(c.items, args[0], c.isMin);
          else c.items.push(args[0]);
        } else if (method === 'pop' && c.items) {
          if (c.kind === 'max-heap' || c.kind === 'min-heap') maxHeapPop(c.items, c.isMin);
          else if (c.kind === 'queue') c.items.shift();
          else c.items.pop();
        } else if (method === 'insert') {
          if (c.kind === 'set' && !c.items.includes(args[0])) c.items.push(args[0]);
        } else if (method === 'erase') {
          if (c.entries) c.entries = c.entries.filter(([k]) => String(k) !== String(args[0]));
          else if (c.items) c.items = c.items.filter(it => String(it) !== String(args[0]));
        } else if (method === 'clear') {
          if (c.entries) c.entries = [];
          if (c.items) c.items = [];
        }
        if (v.heapAddr && heapBlocks.has(v.heapAddr)) {
          heapBlocks.get(v.heapAddr).value = formatCppVal(v);
        }
      }
      snapshot(lineNo, `${name}.${method}(${args.join(', ')})`);
      continue;
    }

    // Subscript write: `vec[1] = 25` or `freq["vec"] = 4`
    const subWrite = /^([A-Za-z_]\w*)\[(.+?)\]\s*=\s*(.+)$/.exec(stmt);
    if (subWrite) {
      const [, name, keyExpr, valExpr] = subWrite;
      const v = stackVars.get(name);
      const key = evalScalar(keyExpr);
      const val = evalScalar(valExpr);
      if (v?.container) {
        if (v.container.entries) {
          const i = v.container.entries.findIndex(([k]) => String(k) === String(key));
          if (i >= 0) v.container.entries[i] = [key, val];
          else v.container.entries.push([key, val]);
        } else if (v.container.items) {
          v.container.items[Number(key)] = val;
        }
        if (v.heapAddr && heapBlocks.has(v.heapAddr)) heapBlocks.get(v.heapAddr).value = formatCppVal(v);
      }
      snapshot(lineNo, `${name}[${key}] = ${val}`);
      continue;
    }

    // Primitive/string declaration: `int count = 10` / `std::string s = "hi"`
    const primDecl = /^(?:const\s+)?(?:std::)?(int|long|double|float|bool|char|string|size_t|auto)\s+([A-Za-z_]\w*)\s*=\s*(.+)$/.exec(stmt);
    if (primDecl) {
      const [, type, name, rhs] = primDecl;
      const val = evalScalar(rhs);
      stackVars.set(name, { name, type, stackAddr: allocStack(), value: val });
      snapshot(lineNo, `${type} ${name} = ${val}`);
      continue;
    }

    // Reassignment `count = count + 1`
    const assign = /^([A-Za-z_]\w*)\s*=\s*(.+)$/.exec(stmt);
    if (assign && stackVars.has(assign[1])) {
      const val = evalScalar(assign[2]);
      stackVars.get(assign[1]).value = val;
      snapshot(lineNo, `${assign[1]} = ${val}`);
    }
  }

  if (!steps.length) snapshot(1, 'init');
  return { ok: true, language: 'cpp', sourceMode: 'builtin', steps, error: null };
}
