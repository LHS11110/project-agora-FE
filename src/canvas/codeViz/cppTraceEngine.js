// Pure-JS educational C++ step-by-step trace engine with STL container recognition,
// line-by-line loops/conditionals, and Stack/Heap + pointer & smart-pointer memory visualization.

const MAX_STEPS = 220;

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

/**
 * Parse brace-delimited C++ lines inside main() (or top-level) into a lightweight AST
 * so for/while/if blocks execute line-by-line with accurate line numbers.
 */
function parseCppStatements(rawLines) {
  const entries = [];
  for (let i = 0; i < rawLines.length; i++) {
    const text = rawLines[i].trim();
    if (!text || text.startsWith('#') || text.startsWith('using ')) continue;
    const closeElse = /^\}\s*(else\b.*)$/.exec(text);
    if (closeElse) {
      entries.push({ line: i + 1, text: '}' });
      entries.push({ line: i + 1, text: closeElse[1].trim() });
    } else {
      entries.push({ line: i + 1, text });
    }
  }
  // If `int main(...)` exists, extract its body; otherwise execute all statements.
  const mainIdx = entries.findIndex(e => /^(?:int|void)\s+main\s*\(/.test(e.text));
  let start = 0;
  let end = entries.length;
  if (mainIdx >= 0) {
    let depth = 0;
    let opened = false;
    start = mainIdx + 1;
    for (let i = mainIdx; i < entries.length; i++) {
      for (const ch of entries[i].text) {
        if (ch === '{') { depth++; opened = true; }
        else if (ch === '}') depth--;
      }
      if (opened && depth === 0) { end = i; break; }
    }
    if (entries[mainIdx].text.endsWith('{')) start = mainIdx + 1;
    else if (entries[mainIdx + 1]?.text === '{') start = mainIdx + 2;
  }

  function parseBlock(from, to) {
    const nodes = [];
    let i = from;
    while (i < to) {
      const cur = entries[i];
      if (cur.text === '{' || cur.text === '}') { i++; continue; }
      const ctrlMatch = /^(for|while|if|else\s+if|else)\b/.exec(cur.text);
      if (ctrlMatch && (cur.text.endsWith('{') || entries[i + 1]?.text === '{')) {
        const bodyStart = cur.text.endsWith('{') ? i + 1 : i + 2;
        let depth = 1;
        let j = bodyStart;
        while (j < to && depth > 0) {
          for (const ch of entries[j].text) {
            if (ch === '{') depth++;
            else if (ch === '}') depth--;
          }
          if (depth === 0) break;
          j++;
        }
        const header = cur.text.replace(/\{\s*$/, '').trim();
        nodes.push({ kind: 'block', line: cur.line, header, body: parseBlock(bodyStart, j) });
        i = j + 1;
        continue;
      }
      nodes.push({ kind: 'stmt', line: cur.line, text: cur.text });
      i++;
    }
    return nodes;
  }

  return parseBlock(start, end);
}

export function traceCppCode(source = '') {
  const cleaned = stripCppComments(source);
  const rawLines = cleaned.split('\n');
  const ast = parseCppStatements(rawLines);

  let stackAddrCounter = 0x7ffd1000;
  let heapAddrCounter = 0x55a01000;
  const allocStack = () => `0x${(stackAddrCounter -= 0x8).toString(16)}`;
  const allocHeap = (type, value, owner = 'raw') => {
    const addr = `0x${(heapAddrCounter += 0x20).toString(16)}`;
    const block = { addr, type, value, owner, refCount: owner === 'shared_ptr' ? 1 : owner === 'unique_ptr' ? 1 : 0, freed: false };
    heapBlocks.set(addr, block);
    return block;
  };

  const stackVars = new Map();
  const heapBlocks = new Map();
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
    if (s.startsWith('(') && s.endsWith(')')) return evalScalar(s.slice(1, -1));
    if (s.startsWith('!')) return !evalScalar(s.slice(1));

    // Comparison operators
    for (const op of ['&&', '||', '==', '!=', '<=', '>=', '<', '>']) {
      const idx = s.indexOf(op);
      if (idx > 0 && !s.startsWith('"')) {
        const l = evalScalar(s.slice(0, idx));
        const r = evalScalar(s.slice(idx + op.length));
        if (op === '&&') return Boolean(l) && Boolean(r);
        if (op === '||') return Boolean(l) || Boolean(r);
        if (op === '==') return l === r;
        if (op === '!=') return l !== r;
        if (op === '<=') return Number(l) <= Number(r);
        if (op === '>=') return Number(l) >= Number(r);
        if (op === '<') return Number(l) < Number(r);
        if (op === '>') return Number(l) > Number(r);
      }
    }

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

    const arith = /^(.+?)\s*([+\-*/%])\s*(.+)$/.exec(s);
    if (arith && !s.startsWith('"') && !s.startsWith('-')) {
      const a = Number(evalScalar(arith[1]));
      const b = Number(evalScalar(arith[3]));
      if (Number.isFinite(a) && Number.isFinite(b)) {
        return arith[2] === '+' ? a + b : arith[2] === '-' ? a - b : arith[2] === '*' ? a * b : arith[2] === '/' ? Math.trunc(a / b) : a % b;
      }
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

  function execSimpleStmt(rawStmt, lineNo, { silent = false } = {}) {
    const stmt = String(rawStmt || '').replace(/;\s*$/, '').trim();
    if (!stmt || /^return\b/.test(stmt)) return;

    // Increment / Decrement `i++`, `++i`, `i--`, `--i`
    const incDec = /^(?:(\+\+|--)([A-Za-z_]\w*)|([A-Za-z_]\w*)(\+\+|--))$/.exec(stmt);
    if (incDec) {
      const op = incDec[1] || incDec[4];
      const name = incDec[2] || incDec[3];
      if (stackVars.has(name)) {
        const entry = stackVars.get(name);
        entry.value = Number(entry.value || 0) + (op === '++' ? 1 : -1);
        if (!silent) snapshot(lineNo, `${name} = ${entry.value}`);
      }
      return;
    }

    // Compound assignment `sum += i`
    const augAssign = /^([A-Za-z_]\w*)\s*(\+=|-=|\*=)\s*(.+)$/.exec(stmt);
    if (augAssign && stackVars.has(augAssign[1])) {
      const entry = stackVars.get(augAssign[1]);
      const rhs = Number(evalScalar(augAssign[3]));
      entry.value = augAssign[2] === '+=' ? Number(entry.value) + rhs : augAssign[2] === '-=' ? Number(entry.value) - rhs : Number(entry.value) * rhs;
      if (!silent) snapshot(lineNo, `${entry.name} = ${entry.value}`);
      return;
    }

    // std::cout << ...
    if (/^(?:std::)?cout\s*<</.test(stmt)) {
      const parts = stmt.replace(/^(?:std::)?cout\s*<</, '').split('<<').map(p => p.trim());
      const out = parts
        .filter(p => p !== 'std::endl' && p !== 'endl' && p !== '"\\n"')
        .map(p => String(evalScalar(p)))
        .join('');
      stdoutLines.push(out);
      if (!silent) snapshot(lineNo, `stdout: ${out}`);
      return;
    }

    // Smart pointers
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
      if (!silent) snapshot(lineNo, `${name} -> ${block.addr} (${kind}_ptr)`);
      return;
    }

    const smartCopy = /^auto\s+([A-Za-z_]\w*)\s*=\s*([A-Za-z_]\w*)$/.exec(stmt);
    if (smartCopy && stackVars.has(smartCopy[2])) {
      const src = stackVars.get(smartCopy[2]);
      const copy = { ...src, name: smartCopy[1], stackAddr: allocStack() };
      if (src.smartKind === 'shared' && src.targetAddr && heapBlocks.has(src.targetAddr)) {
        heapBlocks.get(src.targetAddr).refCount += 1;
      }
      stackVars.set(copy.name, copy);
      if (!silent) snapshot(lineNo, `${copy.name} shares ${copy.targetAddr || copy.value}`);
      return;
    }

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
      if (!silent) snapshot(lineNo, `new ${allocType}(${val}) -> ${block.addr}`);
      return;
    }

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
      if (!silent) snapshot(lineNo, `${name} = &${targetName} (${target?.stackAddr || 'nullptr'})`);
      return;
    }

    const delMatch = /^delete(?:\[\])?\s+([A-Za-z_]\w*)$/.exec(stmt);
    if (delMatch) {
      const p = stackVars.get(delMatch[1]);
      if (p?.targetAddr && heapBlocks.has(p.targetAddr)) {
        heapBlocks.get(p.targetAddr).freed = true;
      }
      if (!silent) snapshot(lineNo, `delete ${delMatch[1]} (${p?.targetAddr || 'null'})`);
      return;
    }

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
      if (!silent) snapshot(lineNo, `*${derefWrite[1]} = ${val}`);
      return;
    }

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
      if (!silent) snapshot(lineNo, `init ${name}`);
      return;
    }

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
      if (!silent) snapshot(lineNo, `${name}.${method}(${args.join(', ')})`);
      return;
    }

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
      if (!silent) snapshot(lineNo, `${name}[${key}] = ${val}`);
      return;
    }

    const primDecl = /^(?:const\s+)?(?:std::)?(int|long|double|float|bool|char|string|size_t|auto)\s+([A-Za-z_]\w*)\s*=\s*(.+)$/.exec(stmt);
    if (primDecl) {
      const [, type, name, rhs] = primDecl;
      const val = evalScalar(rhs);
      stackVars.set(name, { name, type, stackAddr: allocStack(), value: val });
      if (!silent) snapshot(lineNo, `${type} ${name} = ${val}`);
      return;
    }

    const assign = /^([A-Za-z_]\w*)\s*=\s*(.+)$/.exec(stmt);
    if (assign && stackVars.has(assign[1])) {
      const val = evalScalar(assign[2]);
      stackVars.get(assign[1]).value = val;
      if (!silent) snapshot(lineNo, `${assign[1]} = ${val}`);
    }
  }

  function execNodes(nodes) {
    for (let i = 0; i < nodes.length; i++) {
      if (steps.length >= MAX_STEPS) return;
      const node = nodes[i];
      if (node.kind === 'stmt') {
        execSimpleStmt(node.text, node.line);
        continue;
      }

      // `for (init; cond; update)`
      const forClassic = /^for\s*\(([^;]*);([^;]*);([^)]*)\)$/.exec(node.header);
      if (forClassic) {
        const [, initPart, condPart, updatePart] = forClassic;
        if (initPart.trim()) execSimpleStmt(initPart, node.line);
        let guard = 0;
        while ((!condPart.trim() || Boolean(evalScalar(condPart))) && guard++ < 60 && steps.length < MAX_STEPS) {
          execNodes(node.body);
          if (updatePart.trim()) execSimpleStmt(updatePart, node.line);
        }
        continue;
      }

      // Range-based `for (auto x : vec)`
      const forRange = /^for\s*\((?:const\s+)?(?:auto|[A-Za-z_][\w:]*)\s*&?\s*([A-Za-z_]\w*)\s*:\s*([A-Za-z_]\w*)\)$/.exec(node.header);
      if (forRange) {
        const [, loopVar, colName] = forRange;
        const col = stackVars.get(colName);
        const list = col?.container?.items || [];
        for (const item of list) {
          if (steps.length >= MAX_STEPS) break;
          stackVars.set(loopVar, { name: loopVar, type: 'auto', stackAddr: stackVars.get(loopVar)?.stackAddr || allocStack(), value: item });
          snapshot(node.line, `${loopVar} = ${item}`);
          execNodes(node.body);
        }
        continue;
      }

      // `while (cond)`
      const whileMatch = /^while\s*\((.+)\)$/.exec(node.header);
      if (whileMatch) {
        let guard = 0;
        while (Boolean(evalScalar(whileMatch[1])) && guard++ < 60 && steps.length < MAX_STEPS) {
          execNodes(node.body);
        }
        continue;
      }

      // `if (cond)` / `else if (cond)` / `else`
      const ifMatch = /^if\s*\((.+)\)$/.exec(node.header);
      if (ifMatch) {
        const branches = [{ cond: ifMatch[1], body: node.body }];
        while (i + 1 < nodes.length && nodes[i + 1].kind === 'block' && /^else\b/.test(nodes[i + 1].header)) {
          i++;
          const next = nodes[i];
          const elif = /^else\s+if\s*\((.+)\)$/.exec(next.header);
          branches.push({ cond: elif ? elif[1] : null, body: next.body });
        }
        for (const br of branches) {
          if (br.cond === null || Boolean(evalScalar(br.cond))) {
            execNodes(br.body);
            break;
          }
        }
      }
    }
  }

  execNodes(ast);
  if (!steps.length) snapshot(1, 'init');
  return { ok: true, language: 'cpp', sourceMode: 'builtin', steps, error: null };
}
