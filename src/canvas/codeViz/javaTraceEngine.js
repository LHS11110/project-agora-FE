// Pure-JS educational Java step-by-step trace engine with Java Collections Framework (JCF)
// recognition, line-by-line loops/conditionals, and JVM Stack vs Heap reference visualization.

const MAX_STEPS = 220;

function stripJavaComments(src) {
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

function hashBucket(key, buckets = 8) {
  const s = String(key);
  let h = 0;
  for (let i = 0; i < s.length; i++) h = Math.imul(31, h) + s.charCodeAt(i);
  return (h >>> 0) % buckets;
}

function minHeapPush(arr, val) {
  arr.push(val);
  let i = arr.length - 1;
  while (i > 0) {
    const p = (i - 1) >> 1;
    if (Number(arr[i]) < Number(arr[p])) { [arr[i], arr[p]] = [arr[p], arr[i]]; i = p; }
    else break;
  }
}

function minHeapPop(arr) {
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
      if (l < arr.length && Number(arr[l]) < Number(arr[best])) best = l;
      if (r < arr.length && Number(arr[r]) < Number(arr[best])) best = r;
      if (best === i) break;
      [arr[i], arr[best]] = [arr[best], arr[i]];
      i = best;
    }
  }
  return top;
}

function nextCap(n) {
  return n <= 10 ? 10 : Math.ceil(n * 1.5);
}

function formatJavaObj(entry) {
  if (!entry) return 'null';
  if (entry.container) {
    const c = entry.container;
    if (c.kind === 'hash-map' || c.kind === 'tree-map') {
      return `{${c.entries.map(([k, v]) => `${k}=${v}`).join(', ')}}`;
    }
    return `[${(c.items || []).join(', ')}]`;
  }
  return String(entry.value ?? 'null');
}

function parseJavaStatements(rawLines) {
  const entries = [];
  for (let i = 0; i < rawLines.length; i++) {
    const text = rawLines[i].trim();
    if (!text || text.startsWith('import ') || text.startsWith('package ')) continue;
    const closeElse = /^\}\s*(else\b.*)$/.exec(text);
    if (closeElse) {
      entries.push({ line: i + 1, text: '}' });
      entries.push({ line: i + 1, text: closeElse[1].trim() });
    } else {
      entries.push({ line: i + 1, text });
    }
  }
  const mainIdx = entries.findIndex(e => /public\s+static\s+void\s+main\s*\(/.test(e.text));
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
      if (cur.text === '{' || cur.text === '}' || /^(?:public\s+)?class\s+/.test(cur.text)) { i++; continue; }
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

export function traceJavaCode(source = '') {
  const rawLines = stripJavaComments(source).split('\n');
  const ast = parseJavaStatements(rawLines);
  let refCounter = 0x100;
  const heap = new Map();
  const stackVars = new Map();
  const stdoutLines = [];
  const steps = [];
  let prevSummary = {};

  const allocHeap = (type, summary, kind = 'jcf') => {
    const addr = `@${(refCounter += 0x10).toString(16)}`;
    const obj = { addr, type, kind, summary, refCount: 1, freed: false };
    heap.set(addr, obj);
    return obj;
  };

  function evalExpr(raw) {
    const s = String(raw || '').trim();
    if (!s) return null;
    if (s === 'null') return null;
    if (s === 'true') return true;
    if (s === 'false') return false;
    if (/^-?(?:0|[1-9]\d*)(?:\.\d+)?[lLfFdD]?$/.test(s)) return Number(s.replace(/[lLfFdD]$/, ''));
    if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) return s.slice(1, -1);
    if (s.startsWith('(') && s.endsWith(')')) return evalExpr(s.slice(1, -1));
    if (s.startsWith('!')) return !evalExpr(s.slice(1));

    // Comparison & logical operators
    for (const op of ['&&', '||', '==', '!=', '<=', '>=', '<', '>']) {
      const idx = s.indexOf(op);
      if (idx > 0 && !s.startsWith('"')) {
        const l = evalExpr(s.slice(0, idx));
        const r = evalExpr(s.slice(idx + op.length));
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

    // String concatenation / addition `a + b`
    if (s.includes('+')) {
      const parts = [];
      let cur = '';
      let quote = null;
      let depth = 0;
      for (let i = 0; i < s.length; i++) {
        const ch = s[i];
        if (quote) {
          cur += ch;
          if (ch === '\\') { cur += s[++i] || ''; continue; }
          if (ch === quote) quote = null;
          continue;
        }
        if (ch === '"' || ch === "'") { quote = ch; cur += ch; continue; }
        if ('(['.includes(ch)) depth++;
        else if (')]'.includes(ch)) depth--;
        else if (ch === '+' && depth === 0) { parts.push(cur.trim()); cur = ''; continue; }
        cur += ch;
      }
      if (cur.trim()) parts.push(cur.trim());
      if (parts.length > 1) {
        const vals = parts.map(evalExpr);
        if (vals.some(v => typeof v === 'string')) return vals.map(v => String(v ?? 'null')).join('');
        return vals.reduce((a, b) => Number(a) + Number(b), 0);
      }
    }

    // Basic arithmetic `a * b`, `a - b`, `a / b`, `a % b`
    const arith = /^(.+?)\s*([\-*/%])\s*(.+)$/.exec(s);
    if (arith && !s.startsWith('"') && !s.startsWith('-')) {
      const a = Number(evalExpr(arith[1]));
      const b = Number(evalExpr(arith[3]));
      if (Number.isFinite(a) && Number.isFinite(b)) {
        return arith[2] === '-' ? a - b : arith[2] === '*' ? a * b : arith[2] === '/' ? Math.trunc(a / b) : a % b;
      }
    }

    // Array length `arr.length`
    const lenMatch = /^([A-Za-z_]\w*)\.length$/.exec(s);
    if (lenMatch) {
      const v = stackVars.get(lenMatch[1]);
      return v?.container?.items?.length ?? 0;
    }

    const call = /^([A-Za-z_]\w*)\.(poll|pollFirst|pollLast|pop|peek|peekFirst|peekLast|removeFirst|removeLast|get|size|isEmpty)\(([^)]*)\)$/.exec(s);
    if (call) {
      const [, varName, method, argStr] = call;
      const v = stackVars.get(varName);
      const c = v?.container;
      const args = argStr.trim() ? splitArgs(argStr).map(evalExpr) : [];
      if (c) {
        let out = null;
        if (method === 'poll' || method === 'pollFirst' || method === 'removeFirst') {
          out = c.kind === 'min-heap' ? minHeapPop(c.items) : (c.items?.shift() ?? null);
        } else if (method === 'pollLast' || method === 'removeLast' || method === 'pop') {
          out = c.items?.pop() ?? null;
        } else if (method === 'peek' || method === 'peekFirst') {
          out = c.kind === 'stack' ? (c.items?.[c.items.length - 1] ?? null) : (c.items?.[0] ?? null);
        } else if (method === 'peekLast') {
          out = c.items?.[c.items.length - 1] ?? null;
        } else if (method === 'get') {
          if (c.entries) {
            const hit = c.entries.find(([k]) => String(k) === String(args[0]));
            out = hit ? hit[1] : null;
          } else {
            out = c.items?.[Number(args[0])] ?? null;
          }
        } else if (method === 'size') {
          out = c.entries ? c.entries.length : (c.items?.length ?? 0);
        } else if (method === 'isEmpty') {
          out = (c.entries ? c.entries.length : (c.items?.length ?? 0)) === 0;
        }
        if (v.ref && heap.has(v.ref)) heap.get(v.ref).summary = formatJavaObj(v);
        return out;
      }
    }

    const idx = /^([A-Za-z_]\w*)\[(.+)\]$/.exec(s);
    if (idx) {
      const v = stackVars.get(idx[1]);
      return v?.container?.items?.[Number(evalExpr(idx[2]))] ?? null;
    }

    if (stackVars.has(s)) {
      const v = stackVars.get(s);
      return v.container ? formatJavaObj(v) : v.value;
    }
    return s;
  }

  function snapshot(line, note = '') {
    if (steps.length >= MAX_STEPS) return;
    const nextSummary = {};
    const vars = [];
    const structures = [];

    for (const v of stackVars.values()) {
      const display = v.container ? `${v.ref} ${formatJavaObj(v)}` : String(v.value ?? 'null');
      nextSummary[v.name] = display;
      const prev = prevSummary[v.name];
      const status = prev === undefined ? 'new' : prev !== display ? 'changed' : 'same';
      vars.push({
        name: v.name,
        type: v.type,
        value: formatJavaObj(v),
        prevValue: status === 'changed' ? prev : null,
        ref: v.ref || null,
        status,
      });

      if (v.container) {
        const c = v.container;
        if (c.kind === 'array' || c.kind === 'vector') {
          structures.push({
            name: v.name,
            addr: v.ref,
            kind: c.kind,
            typeLabel: v.type,
            items: c.items.map(String),
            size: c.items.length,
            capacity: c.kind === 'vector' ? nextCap(c.items.length) : c.items.length,
          });
        } else if (['stack', 'queue', 'deque', 'min-heap', 'set'].includes(c.kind)) {
          structures.push({
            name: v.name,
            addr: v.ref,
            kind: c.kind,
            typeLabel: v.type,
            items: c.items.map(String),
            size: c.items.length,
          });
        } else if (c.kind === 'linked-list') {
          structures.push({
            name: v.name,
            addr: v.ref,
            kind: 'linked-list',
            typeLabel: v.type,
            doubly: true,
            nodes: c.items.map((val, idx) => ({
              addr: `${v.ref}#${idx}`,
              value: String(val),
              hasPrev: idx > 0,
              nextAddr: idx < c.items.length - 1 ? `${v.ref}#${idx + 1}` : null,
            })),
          });
        } else if (c.kind === 'hash-map' || c.kind === 'tree-map') {
          const ordered = c.kind === 'tree-map'
            ? [...c.entries].sort(([a], [b]) => String(a).localeCompare(String(b)))
            : c.entries;
          structures.push({
            name: v.name,
            addr: v.ref,
            kind: c.kind,
            typeLabel: v.type,
            entries: ordered.map(([k, val]) => ({
              key: String(k),
              value: String(val),
              bucket: c.kind === 'hash-map' ? hashBucket(k, 8) : undefined,
            })),
            size: ordered.length,
          });
        }
      }
    }

    prevSummary = nextSummary;
    steps.push({
      step: steps.length + 1,
      line,
      note,
      frames: [{ name: 'Main.main(String[])', line, vars }],
      structures,
      heap: [...heap.values()],
      stdout: stdoutLines.join('\n'),
    });
  }

  function execSimpleStmt(rawStmt, lineNo) {
    const stmt = String(rawStmt || '').replace(/;\s*$/, '').trim();
    if (!stmt || /^return\b/.test(stmt)) return;

    const incDec = /^(?:(\+\+|--)([A-Za-z_]\w*)|([A-Za-z_]\w*)(\+\+|--))$/.exec(stmt);
    if (incDec) {
      const op = incDec[1] || incDec[4];
      const name = incDec[2] || incDec[3];
      if (stackVars.has(name)) {
        const entry = stackVars.get(name);
        entry.value = Number(entry.value || 0) + (op === '++' ? 1 : -1);
        snapshot(lineNo, `${name} = ${entry.value}`);
      }
      return;
    }

    const augAssign = /^([A-Za-z_]\w*)\s*(\+=|-=|\*=)\s*(.+)$/.exec(stmt);
    if (augAssign && stackVars.has(augAssign[1])) {
      const entry = stackVars.get(augAssign[1]);
      const rhs = Number(evalExpr(augAssign[3]));
      entry.value = augAssign[2] === '+=' ? Number(entry.value) + rhs : augAssign[2] === '-=' ? Number(entry.value) - rhs : Number(entry.value) * rhs;
      snapshot(lineNo, `${entry.name} = ${entry.value}`);
      return;
    }

    const printMatch = /^System\.out\.print(?:ln)?\(([\s\S]*)\)$/.exec(stmt);
    if (printMatch) {
      const out = String(evalExpr(printMatch[1]) ?? '');
      stdoutLines.push(out);
      snapshot(lineNo, `stdout: ${out}`);
      return;
    }

    const jcfDecl = /^(?:List|Queue|Deque|Map|Set|ArrayList|LinkedList|Stack|ArrayDeque|PriorityQueue|HashMap|LinkedHashMap|TreeMap|HashSet|TreeSet)(?:<[^>]*>)?\s+([A-Za-z_]\w*)\s*=\s*new\s+(ArrayList|LinkedList|Stack|ArrayDeque|PriorityQueue|HashMap|LinkedHashMap|TreeMap|HashSet|TreeSet)(?:<[^>]*>)?\(([^)]*)\)$/.exec(stmt);
    if (jcfDecl) {
      const [, name, impl] = jcfDecl;
      let container;
      if (impl === 'ArrayList') container = { kind: 'vector', items: [] };
      else if (impl === 'LinkedList') container = { kind: 'linked-list', items: [] };
      else if (impl === 'Stack') container = { kind: 'stack', items: [] };
      else if (impl === 'ArrayDeque') container = { kind: 'deque', items: [] };
      else if (impl === 'PriorityQueue') container = { kind: 'min-heap', items: [] };
      else if (impl === 'HashSet' || impl === 'TreeSet') container = { kind: 'set', sorted: impl === 'TreeSet', items: [] };
      else container = { kind: impl === 'TreeMap' ? 'tree-map' : 'hash-map', entries: [] };

      const obj = allocHeap(`java.util.${impl}`, container.entries ? '{}' : '[]', 'jcf');
      stackVars.set(name, { name, type: impl, ref: obj.addr, container });
      snapshot(lineNo, `new ${impl}() -> ${obj.addr}`);
      return;
    }

    const arrDecl = /^([A-Za-z_]\w*)\[\]\s+([A-Za-z_]\w*)\s*=\s*(?:new\s+[A-Za-z_]\w*\[\]\s*)?\{([^}]*)\}$/.exec(stmt);
    if (arrDecl) {
      const [, elemType, name, rawItems] = arrDecl;
      const items = rawItems.trim() ? splitArgs(rawItems).map(evalExpr) : [];
      const obj = allocHeap(`${elemType}[]`, `[${items.join(', ')}]`, 'array');
      stackVars.set(name, { name, type: `${elemType}[]`, ref: obj.addr, container: { kind: 'array', items } });
      snapshot(lineNo, `new ${elemType}[] -> ${obj.addr}`);
      return;
    }

    const mutCall = /^([A-Za-z_]\w*)\.(add|addFirst|addLast|offer|offerFirst|offerLast|push|pop|poll|pollFirst|pollLast|remove|removeFirst|removeLast|set|put|putIfAbsent|clear)\(([\s\S]*)\)$/.exec(stmt);
    if (mutCall) {
      const [, name, method, rawArgs] = mutCall;
      const v = stackVars.get(name);
      const c = v?.container;
      const args = rawArgs.trim() ? splitArgs(rawArgs).map(evalExpr) : [];
      if (c) {
        if (method === 'put' || method === 'putIfAbsent') {
          const idx = c.entries.findIndex(([k]) => String(k) === String(args[0]));
          if (idx >= 0) { if (method === 'put') c.entries[idx] = [args[0], args[1]]; }
          else c.entries.push([args[0], args[1]]);
        } else if (method === 'set' && c.items) {
          c.items[Number(args[0])] = args[1];
        } else if ((method === 'add' || method === 'offer' || method === 'addLast' || method === 'offerLast' || method === 'push') && c.items) {
          if (c.kind === 'min-heap') minHeapPush(c.items, args[0]);
          else if (c.kind === 'set') {
            if (!c.items.includes(args[0])) c.items.push(args[0]);
            if (c.sorted) c.items.sort((a, b) => String(a).localeCompare(String(b)));
          } else c.items.push(args[0]);
        } else if ((method === 'addFirst' || method === 'offerFirst') && c.items) {
          c.items.unshift(args[0]);
        } else if ((method === 'poll' || method === 'pollFirst' || method === 'removeFirst') && c.items) {
          if (c.kind === 'min-heap') minHeapPop(c.items);
          else c.items.shift();
        } else if ((method === 'pop' || method === 'pollLast' || method === 'removeLast') && c.items) {
          c.items.pop();
        } else if (method === 'remove') {
          if (c.entries) c.entries = c.entries.filter(([k]) => String(k) !== String(args[0]));
          else if (c.items) {
            if (typeof args[0] === 'number' && c.kind !== 'set') c.items.splice(args[0], 1);
            else c.items = c.items.filter(it => String(it) !== String(args[0]));
          }
        } else if (method === 'clear') {
          if (c.entries) c.entries = [];
          if (c.items) c.items = [];
        }
        if (v.ref && heap.has(v.ref)) heap.get(v.ref).summary = formatJavaObj(v);
      }
      snapshot(lineNo, `${name}.${method}(${args.join(', ')})`);
      return;
    }

    const arrAssign = /^([A-Za-z_]\w*)\[(.+?)\]\s*=\s*(.+)$/.exec(stmt);
    if (arrAssign) {
      const v = stackVars.get(arrAssign[1]);
      const idxVal = Number(evalExpr(arrAssign[2]));
      const nextVal = evalExpr(arrAssign[3]);
      if (v?.container?.items) {
        v.container.items[idxVal] = nextVal;
        if (v.ref && heap.has(v.ref)) heap.get(v.ref).summary = formatJavaObj(v);
      }
      snapshot(lineNo, `${arrAssign[1]}[${idxVal}] = ${nextVal}`);
      return;
    }

    const primDecl = /^(?:final\s+)?(int|long|double|float|boolean|char|String|Integer|var)\s+([A-Za-z_]\w*)\s*=\s*(.+)$/.exec(stmt);
    if (primDecl) {
      const [, type, name, rhs] = primDecl;
      const val = evalExpr(rhs);
      let ref = null;
      if (type === 'String' && typeof val === 'string') {
        ref = allocHeap('java.lang.String', `"${val}"`, 'string').addr;
      }
      stackVars.set(name, { name, type, value: val, ref });
      snapshot(lineNo, `${type} ${name} = ${val}`);
      return;
    }

    const assign = /^([A-Za-z_]\w*)\s*=\s*(.+)$/.exec(stmt);
    if (assign && stackVars.has(assign[1])) {
      const val = evalExpr(assign[2]);
      stackVars.get(assign[1]).value = val;
      snapshot(lineNo, `${assign[1]} = ${val}`);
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

      const forClassic = /^for\s*\(([^;]*);([^;]*);([^)]*)\)$/.exec(node.header);
      if (forClassic) {
        const [, initPart, condPart, updatePart] = forClassic;
        if (initPart.trim()) execSimpleStmt(initPart, node.line);
        let guard = 0;
        while ((!condPart.trim() || Boolean(evalExpr(condPart))) && guard++ < 60 && steps.length < MAX_STEPS) {
          execNodes(node.body);
          if (updatePart.trim()) execSimpleStmt(updatePart, node.line);
        }
        continue;
      }

      const forEach = /^for\s*\(([A-Za-z_]\w*)\s+([A-Za-z_]\w*)\s*:\s*([A-Za-z_]\w*)\)$/.exec(node.header);
      if (forEach) {
        const [, type, loopVar, colName] = forEach;
        const col = stackVars.get(colName);
        const list = col?.container?.items || [];
        for (const item of list) {
          if (steps.length >= MAX_STEPS) break;
          stackVars.set(loopVar, { name: loopVar, type, value: item, ref: null });
          snapshot(node.line, `${loopVar} = ${item}`);
          execNodes(node.body);
        }
        continue;
      }

      const whileMatch = /^while\s*\((.+)\)$/.exec(node.header);
      if (whileMatch) {
        let guard = 0;
        while (Boolean(evalExpr(whileMatch[1])) && guard++ < 60 && steps.length < MAX_STEPS) {
          execNodes(node.body);
        }
        continue;
      }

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
          if (br.cond === null || Boolean(evalExpr(br.cond))) {
            execNodes(br.body);
            break;
          }
        }
      }
    }
  }

  execNodes(ast);
  if (!steps.length) snapshot(1, 'init');
  return { ok: true, language: 'java', sourceMode: 'builtin', steps, error: null };
}
