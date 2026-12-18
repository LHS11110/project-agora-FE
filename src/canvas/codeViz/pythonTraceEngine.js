// Pure-JS educational step-by-step Python interpreter, stdlib data structure recognizer,
// memory/call-stack tracker, and real-VM sys.settrace wrapper/parser.

const MAX_STEPS = 220;
const MAX_CALL_DEPTH = 16;

function isHeapObj(val) {
  return val && typeof val === 'object' && typeof val.__addr === 'string';
}

function formatPyValue(val, depth = 0) {
  if (val === null || val === undefined) return 'None';
  if (typeof val === 'boolean') return val ? 'True' : 'False';
  if (typeof val === 'number') return String(val);
  if (typeof val === 'string') return depth === 0 ? val : JSON.stringify(val);
  if (isHeapObj(val)) {
    if (val.__kind === 'list' || val.__kind === 'min-heap') {
      return `[${val.items.map(v => formatPyValue(v, depth + 1)).join(', ')}]`;
    }
    if (val.__kind === 'tuple') {
      return `(${val.items.map(v => formatPyValue(v, depth + 1)).join(', ')})`;
    }
    if (val.__kind === 'deque' || val.__kind === 'queue' || val.__kind === 'stack') {
      return `${val.__type}([${val.items.map(v => formatPyValue(v, depth + 1)).join(', ')}])`;
    }
    if (val.__kind === 'set') {
      return `{${val.items.map(v => formatPyValue(v, depth + 1)).join(', ')}}`;
    }
    if (val.__kind === 'dict') {
      return `{${val.entries.map(([k, v]) => `${formatPyValue(k, depth + 1)}: ${formatPyValue(v, depth + 1)}`).join(', ')}}`;
    }
    if (val.__kind === 'object') {
      const fields = Object.entries(val.fields || {}).map(([k, v]) => `${k}=${isHeapObj(v) ? v.__addr : formatPyValue(v, depth + 1)}`).join(', ');
      return `${val.__type}(${fields})`;
    }
    return val.__addr;
  }
  return String(val);
}

function splitTopLevel(expr, sep = ',') {
  const parts = [];
  let cur = '';
  let depth = 0;
  let quote = null;
  for (let i = 0; i < expr.length; i++) {
    const ch = expr[i];
    if (quote) {
      cur += ch;
      if (ch === '\\') { cur += expr[++i] || ''; continue; }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; cur += ch; continue; }
    if ('([{'.includes(ch)) depth++;
    else if (')]}'.includes(ch)) depth--;
    else if (depth === 0 && expr.startsWith(sep, i)) {
      parts.push(cur.trim());
      cur = '';
      i += sep.length - 1;
      continue;
    }
    cur += ch;
  }
  if (cur.trim() !== '') parts.push(cur.trim());
  return parts;
}

function findTopLevelOp(expr, ops) {
  let depth = 0;
  let quote = null;
  // Scan right-to-left for left-associative operators
  for (let i = expr.length - 1; i >= 0; i--) {
    const ch = expr[i];
    if (quote) {
      if (ch === quote && expr[i - 1] !== '\\') quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; continue; }
    if (')]}'.includes(ch)) depth++;
    else if ('([{'.includes(ch)) depth--;
    if (depth !== 0) continue;
    for (const op of ops) {
      const start = i - op.length + 1;
      if (start < 0) continue;
      if (expr.slice(start, i + 1) === op) {
        if (/^[a-z]/.test(op)) {
          const prev = start > 0 ? expr[start - 1] : ' ';
          const next = i + 1 < expr.length ? expr[i + 1] : ' ';
          if (/[A-Za-z0-9_]/.test(prev) || /[A-Za-z0-9_]/.test(next)) continue;
        }
        // Avoid matching '==' when searching for '=' or '-' inside unary '-1'
        if ((op === '+' || op === '-') && start === 0) continue;
        if ((op === '+' || op === '-') && /[=<>!+\-*/,([{\s]$/.test(expr.slice(0, start).trimEnd().slice(-1) || '(')) {
          const prevNonWs = expr.slice(0, start).trimEnd().slice(-1);
          if (!prevNonWs || '=<>!+-*/,([{'.includes(prevNonWs)) continue;
        }
        if ((op === '<' || op === '>') && (expr[start - 1] === '<' || expr[start - 1] === '>' || expr[i + 1] === '=')) continue;
        return { op, index: start };
      }
    }
  }
  return null;
}

function stripInlineComment(line) {
  let quote = null;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quote) {
      if (ch === '\\') { i++; continue; }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '#') return line.slice(0, i);
  }
  return line;
}

function parseLogicalLines(source) {
  const rawLines = String(source || '').replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let acc = '';
  let startLine = 0;
  let startIndent = 0;
  let balance = 0;
  for (let i = 0; i < rawLines.length; i++) {
    const cleaned = stripInlineComment(rawLines[i]);
    if (!acc && !cleaned.trim()) continue;
    if (!acc) {
      startLine = i + 1;
      startIndent = cleaned.match(/^ */)[0].length;
    }
    acc = acc ? `${acc} ${cleaned.trim()}` : cleaned.trim();
    let quote = null;
    for (let j = 0; j < cleaned.length; j++) {
      const ch = cleaned[j];
      if (quote) {
        if (ch === '\\') { j++; continue; }
        if (ch === quote) quote = null;
        continue;
      }
      if (ch === '"' || ch === "'") quote = ch;
      else if ('([{'.includes(ch)) balance++;
      else if (')]}'.includes(ch)) balance = Math.max(0, balance - 1);
    }
    if (balance === 0) {
      out.push({ line: startLine, indent: startIndent, text: acc.trim() });
      acc = '';
    }
  }
  if (acc) out.push({ line: startLine, indent: startIndent, text: acc.trim() });
  return out;
}

function parseBlock(lines, startIdx, minIndent) {
  const stmts = [];
  let i = startIdx;
  while (i < lines.length && lines[i].indent >= minIndent) {
    const cur = lines[i];
    if (cur.indent > minIndent) { i++; continue; }
    const text = cur.text;
    if (text.endsWith(':')) {
      const bodyStart = i + 1;
      const bodyIndent = bodyStart < lines.length && lines[bodyStart].indent > cur.indent
        ? lines[bodyStart].indent
        : cur.indent + 4;
      const { stmts: body, nextIdx } = parseBlock(lines, bodyStart, bodyIndent);
      stmts.push({ line: cur.line, text, body });
      i = nextIdx;
    } else {
      stmts.push({ line: cur.line, text, body: null });
      i++;
    }
  }
  return { stmts, nextIdx: i };
}

function heapSiftUp(arr, idx) {
  while (idx > 0) {
    const parent = (idx - 1) >> 1;
    if (Number(arr[idx]) < Number(arr[parent])) {
      [arr[idx], arr[parent]] = [arr[parent], arr[idx]];
      idx = parent;
    } else break;
  }
}

function heapSiftDown(arr, idx) {
  const n = arr.length;
  while (true) {
    let smallest = idx;
    const l = 2 * idx + 1;
    const r = 2 * idx + 2;
    if (l < n && Number(arr[l]) < Number(arr[smallest])) smallest = l;
    if (r < n && Number(arr[r]) < Number(arr[smallest])) smallest = r;
    if (smallest === idx) break;
    [arr[idx], arr[smallest]] = [arr[smallest], arr[idx]];
    idx = smallest;
  }
}

function detectGraphCandidate(entries) {
  if (!entries.length || entries.length > 20) return null;
  const nodes = new Set();
  const edges = [];
  let hasListNeighbor = false;
  for (const [k, v] of entries) {
    if (typeof k !== 'string' && typeof k !== 'number') return null;
    if (!isHeapObj(v) || !['list', 'set', 'tuple'].includes(v.__kind)) return null;
    hasListNeighbor = true;
    nodes.add(String(k));
    for (const neighbor of v.items) {
      if (typeof neighbor === 'string' || typeof neighbor === 'number') {
        nodes.add(String(neighbor));
        edges.push({ from: String(k), to: String(neighbor) });
      } else {
        return null;
      }
    }
  }
  return hasListNeighbor ? { nodes: [...nodes], edges } : null;
}

function extractLinkedListChain(headObj) {
  const nodes = [];
  const seen = new Set();
  let cur = headObj;
  while (isHeapObj(cur) && cur.__kind === 'object' && !seen.has(cur.__addr) && nodes.length < 16) {
    seen.add(cur.__addr);
    const val = cur.fields?.val ?? cur.fields?.value ?? cur.fields?.data ?? cur.__addr;
    const next = cur.fields?.next;
    const prev = cur.fields?.prev;
    nodes.push({
      addr: cur.__addr,
      value: formatPyValue(val),
      hasPrev: Boolean(isHeapObj(prev)),
      nextAddr: isHeapObj(next) ? next.__addr : null,
    });
    cur = isHeapObj(next) ? next : null;
  }
  return nodes;
}

function extractBinaryTree(rootObj, seen = new Set(), depth = 0) {
  if (!isHeapObj(rootObj) || rootObj.__kind !== 'object' || seen.has(rootObj.__addr) || depth > 5) return null;
  seen.add(rootObj.__addr);
  const val = rootObj.fields?.val ?? rootObj.fields?.value ?? rootObj.fields?.key ?? rootObj.__addr;
  return {
    addr: rootObj.__addr,
    value: formatPyValue(val),
    left: extractBinaryTree(rootObj.fields?.left, seen, depth + 1),
    right: extractBinaryTree(rootObj.fields?.right, seen, depth + 1),
  };
}

export function tracePythonCode(source = '') {
  const lines = parseLogicalLines(source);
  const { stmts: program } = parseBlock(lines, 0, 0);

  let nextAddr = 0x1000;
  const heap = new Map();
  const alloc = obj => {
    const addr = `0x${(nextAddr += 0x10).toString(16)}`;
    const record = { ...obj, __addr: addr };
    heap.set(addr, record);
    return record;
  };

  const functions = new Map();
  const classes = new Map();
  const globalFrame = { name: '<module>', line: 1, vars: Object.create(null) };
  const callStack = [globalFrame];
  const stdoutLines = [];
  const steps = [];
  let prevVarSummary = {};

  function lookupVar(name) {
    for (let i = callStack.length - 1; i >= 0; i--) {
      if (Object.hasOwn(callStack[i].vars, name)) return callStack[i].vars[name];
    }
    return undefined;
  }

  function setVar(name, val) {
    callStack[callStack.length - 1].vars[name] = val;
  }

  function snapshot(line, note = '') {
    if (steps.length >= MAX_STEPS) return;
    const refCounts = new Map();
    const bumpRef = val => {
      if (!isHeapObj(val)) return;
      refCounts.set(val.__addr, (refCounts.get(val.__addr) || 0) + 1);
    };
    const nextVarSummary = {};
    const frames = callStack.map((frame, fIdx) => {
      const vars = Object.entries(frame.vars).map(([name, val]) => {
        bumpRef(val);
        const display = formatPyValue(val);
        const key = `${fIdx}:${name}`;
        nextVarSummary[key] = display;
        const prev = prevVarSummary[key];
        const status = prev === undefined ? 'new' : prev !== display ? 'changed' : 'same';
        return {
          name,
          type: isHeapObj(val) ? val.__type : val === null ? 'NoneType' : typeof val === 'boolean' ? 'bool' : typeof val === 'number' ? (Number.isInteger(val) ? 'int' : 'float') : typeof val === 'string' ? 'str' : typeof val,
          value: display,
          prevValue: status === 'changed' ? prev : null,
          ref: isHeapObj(val) ? val.__addr : null,
          status,
        };
      });
      return { name: frame.name, line: frame.line, vars };
    });

    // Collect structures bound to visible variables
    const structures = [];
    const seenStructAddrs = new Set();
    const topVars = callStack[callStack.length - 1].vars;
    const allVisible = Object.entries({ ...globalFrame.vars, ...topVars });
    for (const [varName, val] of allVisible) {
      if (!isHeapObj(val) || seenStructAddrs.has(val.__addr)) continue;
      seenStructAddrs.add(val.__addr);
      if (val.__kind === 'list' || val.__kind === 'tuple') {
        structures.push({
          name: varName,
          addr: val.__addr,
          kind: val.__kind === 'tuple' ? 'tuple' : 'list',
          typeLabel: val.__type,
          items: val.items.map(v => formatPyValue(v)),
          size: val.items.length,
        });
      } else if (val.__kind === 'min-heap') {
        structures.push({
          name: varName,
          addr: val.__addr,
          kind: 'min-heap',
          typeLabel: 'heapq (min-heap)',
          items: val.items.map(v => formatPyValue(v)),
          size: val.items.length,
        });
      } else if (val.__kind === 'deque' || val.__kind === 'queue' || val.__kind === 'stack') {
        structures.push({
          name: varName,
          addr: val.__addr,
          kind: val.__kind,
          typeLabel: val.__type,
          items: val.items.map(v => formatPyValue(v)),
          size: val.items.length,
        });
      } else if (val.__kind === 'set') {
        structures.push({
          name: varName,
          addr: val.__addr,
          kind: 'set',
          typeLabel: val.__type,
          items: val.items.map(v => formatPyValue(v)),
          size: val.items.length,
        });
      } else if (val.__kind === 'dict') {
        const graph = detectGraphCandidate(val.entries);
        structures.push({
          name: varName,
          addr: val.__addr,
          kind: graph ? 'graph' : 'dict',
          typeLabel: graph ? `${val.__type} (Graph)` : val.__type,
          entries: val.entries.map(([k, v]) => ({ key: formatPyValue(k), value: formatPyValue(v) })),
          ...(graph ? { graph } : {}),
          size: val.entries.length,
        });
      } else if (val.__kind === 'object') {
        if (val.fields && (Object.hasOwn(val.fields, 'left') || Object.hasOwn(val.fields, 'right'))) {
          structures.push({
            name: varName,
            addr: val.__addr,
            kind: 'tree',
            typeLabel: `${val.__type} (Tree)`,
            tree: extractBinaryTree(val),
          });
        } else if (val.fields && Object.hasOwn(val.fields, 'next')) {
          const chain = extractLinkedListChain(val);
          // Only add head-like nodes if they have a chain or aren't already inside another chain
          if (chain.length >= 2 || varName.toLowerCase().includes('head')) {
            structures.push({
              name: varName,
              addr: val.__addr,
              kind: 'linked-list',
              typeLabel: `${val.__type} (Linked List)`,
              nodes: chain,
              doubly: chain.some(n => n.hasPrev),
            });
          }
        }
      }
    }

    const heapObjects = [...heap.values()].slice(-24).map(obj => ({
      addr: obj.__addr,
      type: obj.__type,
      kind: obj.__kind,
      summary: formatPyValue(obj),
      refCount: refCounts.get(obj.__addr) || 0,
      freed: false,
    }));

    prevVarSummary = nextVarSummary;
    steps.push({
      step: steps.length + 1,
      line,
      note,
      frames,
      structures,
      heap: heapObjects,
      stdout: stdoutLines.join('\n'),
    });
  }

  function evalExpr(raw) {
    const expr = String(raw || '').trim();
    if (!expr) return null;
    if (expr === 'None') return null;
    if (expr === 'True') return true;
    if (expr === 'False') return false;
    if (/^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(expr)) return Number(expr);
    if ((expr.startsWith('"') && expr.endsWith('"')) || (expr.startsWith("'") && expr.endsWith("'"))) {
      try {
        return expr.startsWith('"') ? JSON.parse(expr) : expr.slice(1, -1).replace(/\\'/g, "'");
      } catch {
        return expr.slice(1, -1);
      }
    }
    // Strip wrapping parentheses
    if (expr.startsWith('(') && expr.endsWith(')')) {
      let depth = 0;
      let balanced = true;
      for (let i = 0; i < expr.length - 1; i++) {
        if (expr[i] === '(') depth++;
        else if (expr[i] === ')') depth--;
        if (depth === 0) { balanced = false; break; }
      }
      if (balanced) {
        const inner = expr.slice(1, -1);
        const parts = splitTopLevel(inner, ',');
        if (parts.length > 1 || inner.trim().endsWith(',')) {
          return alloc({ __kind: 'tuple', __type: 'tuple', items: parts.map(evalExpr) });
        }
        return evalExpr(inner);
      }
    }

    // Logical / membership / comparison / arithmetic operators (lowest to highest precedence)
    for (const ops of [['or'], ['and'], ['not in', 'in', '==', '!=', '<=', '>=', '<', '>'], ['+', '-'], ['//', '*', '/', '%']]) {
      const found = findTopLevelOp(expr, ops);
      if (!found) continue;
      const left = evalExpr(expr.slice(0, found.index));
      const right = evalExpr(expr.slice(found.index + found.op.length));
      switch (found.op) {
        case 'or': return left || right;
        case 'and': return left && right;
        case '==': return left === right;
        case '!=': return left !== right;
        case '<=': return left <= right;
        case '>=': return left >= right;
        case '<': return left < right;
        case '>': return left > right;
        case '+': return (typeof left === 'string' || typeof right === 'string') ? String(left) + String(right) : Number(left) + Number(right);
        case '-': return Number(left) - Number(right);
        case '*': return Number(left) * Number(right);
        case '/': return Number(left) / Number(right);
        case '//': return Math.floor(Number(left) / Number(right));
        case '%': return Number(left) % Number(right);
        case 'in':
        case 'not in': {
          let present = false;
          if (isHeapObj(right)) {
            if (right.__kind === 'dict') present = right.entries.some(([k]) => k === left);
            else if (Array.isArray(right.items)) present = right.items.includes(left);
          } else if (typeof right === 'string') {
            present = right.includes(String(left));
          }
          return found.op === 'in' ? present : !present;
        }
        default: break;
      }
    }
    if (expr.startsWith('not ')) return !evalExpr(expr.slice(4));
    if (expr.startsWith('-') && !expr.includes(' ')) return -Number(evalExpr(expr.slice(1)));

    // List literal
    if (expr.startsWith('[') && expr.endsWith(']')) {
      const inner = expr.slice(1, -1).trim();
      const items = inner ? splitTopLevel(inner, ',').map(evalExpr) : [];
      return alloc({ __kind: 'list', __type: 'list', items });
    }
    // Dict or Set literal
    if (expr.startsWith('{') && expr.endsWith('}')) {
      const inner = expr.slice(1, -1).trim();
      if (!inner) return alloc({ __kind: 'dict', __type: 'dict', entries: [] });
      const parts = splitTopLevel(inner, ',');
      if (parts[0].includes(':')) {
        const entries = parts.map(p => {
          const [k, v] = splitTopLevel(p, ':');
          return [evalExpr(k), evalExpr(v)];
        });
        return alloc({ __kind: 'dict', __type: 'dict', entries });
      }
      const items = [];
      for (const p of parts) {
        const v = evalExpr(p);
        if (!items.includes(v)) items.push(v);
      }
      return alloc({ __kind: 'set', __type: 'set', items });
    }

    // Indexing `target[idx]`
    const idxMatch = /^([A-Za-z_]\w*)\[(.+)\]$/.exec(expr);
    if (idxMatch) {
      const container = lookupVar(idxMatch[1]);
      const key = evalExpr(idxMatch[2]);
      if (isHeapObj(container)) {
        if (container.__kind === 'dict') {
          const found = container.entries.find(([k]) => k === key);
          return found ? found[1] : null;
        }
        if (Array.isArray(container.items)) {
          const i = Number(key) < 0 ? container.items.length + Number(key) : Number(key);
          return container.items[i] ?? null;
        }
      }
      return null;
    }

    // Function / method / stdlib call
    const callMatch = /^([A-Za-z_][\w.]*)\(([\s\S]*)\)$/.exec(expr);
    if (callMatch) {
      const callee = callMatch[1];
      const rawArgs = callMatch[2].trim();
      const args = rawArgs ? splitTopLevel(rawArgs, ',').map(evalExpr) : [];
      return invokeCall(callee, args);
    }

    // Attribute read `obj.attr`
    const attrMatch = /^([A-Za-z_]\w*)\.([A-Za-z_]\w*)$/.exec(expr);
    if (attrMatch) {
      const obj = lookupVar(attrMatch[1]);
      if (isHeapObj(obj) && obj.__kind === 'object') return obj.fields[attrMatch[2]] ?? null;
      return null;
    }

    // Identifier
    if (/^[A-Za-z_]\w*$/.test(expr)) {
      const val = lookupVar(expr);
      return val !== undefined ? val : expr;
    }
    return expr;
  }

  function invokeCall(callee, args) {
    // Builtins
    if (callee === 'print') {
      stdoutLines.push(args.map(v => formatPyValue(v)).join(' '));
      return null;
    }
    if (callee === 'len') {
      const x = args[0];
      if (typeof x === 'string') return x.length;
      if (isHeapObj(x)) return x.__kind === 'dict' ? x.entries.length : (x.items?.length ?? 0);
      return 0;
    }
    if (callee === 'int') return parseInt(args[0], 10) || 0;
    if (callee === 'float') return parseFloat(args[0]) || 0;
    if (callee === 'str') return formatPyValue(args[0]);
    if (callee === 'abs') return Math.abs(Number(args[0]));
    if (callee === 'min') return Math.min(...(isHeapObj(args[0]) && args[0].items ? args[0].items : args).map(Number));
    if (callee === 'max') return Math.max(...(isHeapObj(args[0]) && args[0].items ? args[0].items : args).map(Number));
    if (callee === 'sum') return (isHeapObj(args[0]) && args[0].items ? args[0].items : args).reduce((a, b) => a + Number(b), 0);
    if (callee === 'range') {
      const start = args.length >= 2 ? Number(args[0]) : 0;
      const stop = args.length >= 2 ? Number(args[1]) : Number(args[0] || 0);
      const step = args.length >= 3 ? Number(args[2]) : 1;
      const items = [];
      for (let v = start; step > 0 ? v < stop : v > stop; v += step) {
        items.push(v);
        if (items.length >= 64) break;
      }
      return alloc({ __kind: 'list', __type: 'range', items });
    }
    if (callee === 'set' || callee === 'frozenset') {
      const src = isHeapObj(args[0]) && Array.isArray(args[0].items) ? args[0].items : [];
      return alloc({ __kind: 'set', __type: callee, items: [...new Set(src)] });
    }
    if (callee === 'list') {
      const src = isHeapObj(args[0]) && Array.isArray(args[0].items) ? [...args[0].items] : [];
      return alloc({ __kind: 'list', __type: 'list', items: src });
    }
    if (callee === 'dict' || callee === 'OrderedDict' || callee === 'collections.OrderedDict' || callee === 'defaultdict' || callee === 'collections.defaultdict') {
      return alloc({ __kind: 'dict', __type: callee.split('.').at(-1), entries: [] });
    }
    if (callee === 'deque' || callee === 'collections.deque') {
      const src = isHeapObj(args[0]) && Array.isArray(args[0].items) ? [...args[0].items] : [];
      return alloc({ __kind: 'deque', __type: 'collections.deque', items: src });
    }
    if (callee === 'Counter' || callee === 'collections.Counter') {
      const src = isHeapObj(args[0]) && Array.isArray(args[0].items) ? args[0].items : [];
      const map = new Map();
      for (const item of src) map.set(item, (map.get(item) || 0) + 1);
      return alloc({ __kind: 'dict', __type: 'collections.Counter', entries: [...map.entries()] });
    }
    if (callee === 'Queue' || callee === 'queue.Queue') {
      return alloc({ __kind: 'queue', __type: 'queue.Queue', items: [] });
    }
    if (callee === 'LifoQueue' || callee === 'queue.LifoQueue') {
      return alloc({ __kind: 'stack', __type: 'queue.LifoQueue', items: [] });
    }
    if (callee === 'PriorityQueue' || callee === 'queue.PriorityQueue') {
      return alloc({ __kind: 'min-heap', __type: 'queue.PriorityQueue', items: [] });
    }
    if (callee === 'heapq.heappush' || callee === 'heappush') {
      const target = args[0];
      if (isHeapObj(target) && Array.isArray(target.items)) {
        target.__kind = 'min-heap';
        target.__type = 'heapq';
        target.items.push(args[1]);
        heapSiftUp(target.items, target.items.length - 1);
      }
      return null;
    }
    if (callee === 'heapq.heappop' || callee === 'heappop') {
      const target = args[0];
      if (isHeapObj(target) && Array.isArray(target.items) && target.items.length) {
        target.__kind = 'min-heap';
        target.__type = 'heapq';
        const min = target.items[0];
        const last = target.items.pop();
        if (target.items.length) {
          target.items[0] = last;
          heapSiftDown(target.items, 0);
        }
        return min;
      }
      return null;
    }
    if (callee === 'heapq.heapify' || callee === 'heapify') {
      const target = args[0];
      if (isHeapObj(target) && Array.isArray(target.items)) {
        target.__kind = 'min-heap';
        target.__type = 'heapq';
        for (let i = (target.items.length >> 1) - 1; i >= 0; i--) heapSiftDown(target.items, i);
      }
      return null;
    }

    // Method calls `target.method(...)`
    if (callee.includes('.')) {
      const dot = callee.lastIndexOf('.');
      const targetName = callee.slice(0, dot);
      const method = callee.slice(dot + 1);
      const target = lookupVar(targetName);
      if (isHeapObj(target)) {
        if (method === 'append' && Array.isArray(target.items)) { target.items.push(args[0]); return null; }
        if (method === 'appendleft' && Array.isArray(target.items)) { target.items.unshift(args[0]); return null; }
        if (method === 'pop' && Array.isArray(target.items)) {
          if (args.length) return target.items.splice(Number(args[0]), 1)[0] ?? null;
          return target.items.pop() ?? null;
        }
        if (method === 'popleft' && Array.isArray(target.items)) return target.items.shift() ?? null;
        if (method === 'put' && Array.isArray(target.items)) {
          target.items.push(args[0]);
          if (target.__kind === 'min-heap') heapSiftUp(target.items, target.items.length - 1);
          return null;
        }
        if (method === 'get' && Array.isArray(target.items)) {
          if (target.__kind === 'stack') return target.items.pop() ?? null;
          if (target.__kind === 'min-heap') {
            const top = target.items[0];
            const last = target.items.pop();
            if (target.items.length) { target.items[0] = last; heapSiftDown(target.items, 0); }
            return top ?? null;
          }
          return target.items.shift() ?? null;
        }
        if (method === 'insert' && Array.isArray(target.items)) { target.items.splice(Number(args[0]), 0, args[1]); return null; }
        if (method === 'remove' && Array.isArray(target.items)) {
          const i = target.items.indexOf(args[0]);
          if (i >= 0) target.items.splice(i, 1);
          return null;
        }
        if (method === 'sort' && Array.isArray(target.items)) {
          target.items.sort((a, b) => (typeof a === 'number' && typeof b === 'number' ? a - b : String(a).localeCompare(String(b))));
          return null;
        }
        if (method === 'reverse' && Array.isArray(target.items)) { target.items.reverse(); return null; }
        if (method === 'add' && target.__kind === 'set') { if (!target.items.includes(args[0])) target.items.push(args[0]); return null; }
        if (method === 'discard' && target.__kind === 'set') {
          const i = target.items.indexOf(args[0]);
          if (i >= 0) target.items.splice(i, 1);
          return null;
        }
        if (method === 'get' && target.__kind === 'dict') {
          const found = target.entries.find(([k]) => k === args[0]);
          return found ? found[1] : (args[1] ?? null);
        }
        if (method === 'keys' && target.__kind === 'dict') return alloc({ __kind: 'list', __type: 'dict_keys', items: target.entries.map(([k]) => k) });
        if (method === 'values' && target.__kind === 'dict') return alloc({ __kind: 'list', __type: 'dict_values', items: target.entries.map(([, v]) => v) });
      }
    }

    // Class instantiation
    if (classes.has(callee)) {
      const cls = classes.get(callee);
      const instance = alloc({ __kind: 'object', __type: callee, fields: {} });
      if (cls.init && callStack.length < MAX_CALL_DEPTH) {
        const frame = { name: `${callee}.__init__`, line: cls.init.line, vars: Object.create(null) };
        frame.vars.self = instance;
        cls.init.params.slice(1).forEach((p, idx) => { frame.vars[p] = args[idx] ?? null; });
        callStack.push(frame);
        execBlock(cls.init.body);
        callStack.pop();
      }
      return instance;
    }

    // User function call
    if (functions.has(callee) && callStack.length < MAX_CALL_DEPTH) {
      const fn = functions.get(callee);
      const frame = { name: `${callee}(${args.map(a => formatPyValue(a)).join(', ')})`, line: fn.line, vars: Object.create(null) };
      fn.params.forEach((p, idx) => { frame.vars[p] = args[idx] ?? null; });
      callStack.push(frame);
      snapshot(fn.line, `call ${callee}`);
      const res = execBlock(fn.body);
      callStack.pop();
      return res?.returned ? res.value : null;
    }
    return null;
  }

  function execBlock(stmts) {
    for (let i = 0; i < stmts.length; i++) {
      if (steps.length >= MAX_STEPS) return { returned: false };
      const stmt = stmts[i];
      const text = stmt.text;
      callStack[callStack.length - 1].line = stmt.line;

      if (text.startsWith('import ') || text.startsWith('from ') || text === 'pass') continue;

      // Function def
      const defMatch = /^def\s+([A-Za-z_]\w*)\s*\(([^)]*)\)\s*:$/.exec(text);
      if (defMatch) {
        const params = defMatch[2].split(',').map(p => p.trim().split(':')[0].split('=')[0].trim()).filter(Boolean);
        functions.set(defMatch[1], { line: stmt.line, params, body: stmt.body || [] });
        continue;
      }

      // Class def
      const clsMatch = /^class\s+([A-Za-z_]\w*)(?:\([^)]*\))?\s*:$/.exec(text);
      if (clsMatch) {
        const cls = { init: null };
        for (const member of stmt.body || []) {
          const m = /^def\s+__init__\s*\(([^)]*)\)\s*:$/.exec(member.text);
          if (m) {
            cls.init = { line: member.line, params: m[1].split(',').map(p => p.trim()).filter(Boolean), body: member.body || [] };
          }
        }
        classes.set(clsMatch[1], cls);
        continue;
      }

      // Return
      if (text === 'return' || text.startsWith('return ')) {
        const val = text === 'return' ? null : evalExpr(text.slice(7));
        snapshot(stmt.line, `return ${formatPyValue(val)}`);
        return { returned: true, value: val };
      }

      // If / Elif / Else
      if (text.startsWith('if ') && text.endsWith(':')) {
        const branches = [{ cond: text.slice(3, -1), body: stmt.body || [], line: stmt.line }];
        while (i + 1 < stmts.length && (stmts[i + 1].text.startsWith('elif ') || stmts[i + 1].text === 'else:')) {
          i++;
          const next = stmts[i];
          branches.push({
            cond: next.text === 'else:' ? null : next.text.slice(5, -1),
            body: next.body || [],
            line: next.line,
          });
        }
        for (const br of branches) {
          if (br.cond === null || Boolean(evalExpr(br.cond))) {
            const res = execBlock(br.body);
            if (res?.returned) return res;
            break;
          }
        }
        continue;
      }

      // While loop
      if (text.startsWith('while ') && text.endsWith(':')) {
        const condExpr = text.slice(6, -1);
        let guard = 0;
        while (Boolean(evalExpr(condExpr)) && guard++ < 80 && steps.length < MAX_STEPS) {
          const res = execBlock(stmt.body || []);
          if (res?.returned) return res;
        }
        continue;
      }

      // For loop
      const forMatch = /^for\s+([A-Za-z_]\w*)\s+in\s+(.+):$/.exec(text);
      if (forMatch) {
        const varName = forMatch[1];
        const iterable = evalExpr(forMatch[2]);
        const seq = isHeapObj(iterable)
          ? (iterable.__kind === 'dict' ? iterable.entries.map(([k]) => k) : (iterable.items || []))
          : [];
        for (const item of seq) {
          if (steps.length >= MAX_STEPS) break;
          setVar(varName, item);
          snapshot(stmt.line, `${varName} = ${formatPyValue(item)}`);
          const res = execBlock(stmt.body || []);
          if (res?.returned) return res;
        }
        continue;
      }

      // Attribute assignment `obj.attr = expr`
      const attrAssign = /^([A-Za-z_]\w*)\.([A-Za-z_]\w*)\s*=\s*(.+)$/.exec(text);
      if (attrAssign) {
        const obj = lookupVar(attrAssign[1]);
        const val = evalExpr(attrAssign[3]);
        if (isHeapObj(obj) && obj.__kind === 'object') {
          obj.fields[attrAssign[2]] = val;
        }
        snapshot(stmt.line, `${attrAssign[1]}.${attrAssign[2]} = ${formatPyValue(val)}`);
        continue;
      }

      // Subscript assignment `container[key] = expr`
      const subAssign = /^([A-Za-z_]\w*)\[(.+?)\]\s*=\s*(.+)$/.exec(text);
      if (subAssign) {
        const target = lookupVar(subAssign[1]);
        const key = evalExpr(subAssign[2]);
        const val = evalExpr(subAssign[3]);
        if (isHeapObj(target)) {
          if (target.__kind === 'dict') {
            const idx = target.entries.findIndex(([k]) => k === key);
            if (idx >= 0) target.entries[idx] = [key, val];
            else target.entries.push([key, val]);
          } else if (Array.isArray(target.items)) {
            target.items[Number(key)] = val;
          }
        }
        snapshot(stmt.line, `${subAssign[1]}[${formatPyValue(key)}] = ${formatPyValue(val)}`);
        continue;
      }

      // Augmented assignment `x += expr`
      const augAssign = /^([A-Za-z_]\w*)\s*(\+=|-=|\*=)\s*(.+)$/.exec(text);
      if (augAssign) {
        const cur = Number(lookupVar(augAssign[1]) || 0);
        const rhs = Number(evalExpr(augAssign[3]) || 0);
        const next = augAssign[2] === '+=' ? cur + rhs : augAssign[2] === '-=' ? cur - rhs : cur * rhs;
        setVar(augAssign[1], next);
        snapshot(stmt.line, `${augAssign[1]} = ${next}`);
        continue;
      }

      // Simple assignment `x = expr`
      const assign = /^([A-Za-z_]\w*)\s*=\s*(.+)$/.exec(text);
      if (assign && !text.startsWith('==')) {
        const val = evalExpr(assign[2]);
        setVar(assign[1], val);
        snapshot(stmt.line, `${assign[1]} = ${formatPyValue(val)}`);
        continue;
      }

      // Expression statement (method call / print / heapq)
      evalExpr(text);
      snapshot(stmt.line, text);
    }
    return { returned: false };
  }

  try {
    execBlock(program);
    if (!steps.length) snapshot(1, 'init');
    return { ok: true, language: 'python', sourceMode: 'builtin', steps, error: null };
  } catch (err) {
    return { ok: false, language: 'python', sourceMode: 'builtin', steps, error: err?.message || 'Python trace error' };
  }
}

/**
 * Generates a safe Python VM tracer script using `sys.settrace` that runs user code
 * on the real canvas Python VM and prints a structured JSON trace block.
 */
export function buildPythonVmTraceScript(userCode = '') {
  const encoded = JSON.stringify(String(userCode || ''));
  return `import sys, json, collections, queue
__USER_CODE__ = ${encoded}
__STEPS__ = []
__STDOUT__ = []

class __Cap:
    def write(self, s):
        if s: __STDOUT__.append(s)
    def flush(self): pass

def __classify__(val):
    t = type(val)
    tn = f"{t.__module__}.{t.__name__}" if t.__module__ != "builtins" else t.__name__
    addr = hex(id(val))
    if isinstance(val, collections.deque):
        return {"kind": "deque", "typeLabel": tn, "addr": addr, "items": [repr(x) for x in list(val)[:32]], "size": len(val)}
    if isinstance(val, (dict, collections.Counter, collections.OrderedDict, collections.defaultdict)):
        return {"kind": "dict", "typeLabel": tn, "addr": addr, "entries": [{"key": repr(k), "value": repr(v)} for k, v in list(val.items())[:32]], "size": len(val)}
    if isinstance(val, (set, frozenset)):
        return {"kind": "set", "typeLabel": tn, "addr": addr, "items": [repr(x) for x in list(val)[:32]], "size": len(val)}
    if isinstance(val, list):
        return {"kind": "list", "typeLabel": tn, "addr": addr, "items": [repr(x) for x in val[:32]], "size": len(val)}
    if isinstance(val, tuple):
        return {"kind": "tuple", "typeLabel": tn, "addr": addr, "items": [repr(x) for x in val[:32]], "size": len(val)}
    if isinstance(val, queue.LifoQueue):
        return {"kind": "stack", "typeLabel": tn, "addr": addr, "items": [repr(x) for x in list(val.queue)[:32]], "size": val.qsize()}
    if isinstance(val, queue.PriorityQueue):
        return {"kind": "min-heap", "typeLabel": tn, "addr": addr, "items": [repr(x) for x in list(val.queue)[:32]], "size": val.qsize()}
    if isinstance(val, queue.Queue):
        return {"kind": "queue", "typeLabel": tn, "addr": addr, "items": [repr(x) for x in list(val.queue)[:32]], "size": val.qsize()}
    return None

def __tracer__(frame, event, arg):
    if frame.f_code.co_filename != "<viz>" or event != "line" or len(__STEPS__) >= 180:
        return __tracer__
    vars_list, structs, heap = [], [], []
    seen = set()
    for k, v in list(frame.f_locals.items()):
        if k.startswith("__") or callable(v) or type(v).__name__ == "module":
            continue
        c = __classify__(v)
        vars_list.append({"name": k, "type": type(v).__name__, "value": repr(v)[:160], "ref": hex(id(v)) if c else None, "status": "same"})
        if c and c["addr"] not in seen:
            seen.add(c["addr"])
            structs.append({"name": k, **c})
            heap.append({"addr": c["addr"], "type": c["typeLabel"], "kind": c["kind"], "summary": repr(v)[:120], "refCount": sys.getrefcount(v) - 3, "freed": False})
    __STEPS__.append({"step": len(__STEPS__) + 1, "line": frame.f_lineno, "note": f"line {frame.f_lineno}", "frames": [{"name": frame.f_code.co_name, "line": frame.f_lineno, "vars": vars_list}], "structures": structs, "heap": heap, "stdout": "".join(__STDOUT__)})
    return __tracer__

__orig_out__ = sys.stdout
sys.stdout = __Cap()
__ns__ = {"__name__": "__main__"}
sys.settrace(__tracer__)
try:
    exec(compile(__USER_CODE__, "<viz>", "exec"), __ns__, __ns__)
finally:
    sys.settrace(None)
    sys.stdout = __orig_out__
print("__AGORA_TRACE_JSON__" + json.dumps(__STEPS__, ensure_ascii=False))
`;
}

export function parseVmTraceOutput(stdout = '', language = 'python') {
  const marker = '__AGORA_TRACE_JSON__';
  const idx = String(stdout || '').lastIndexOf(marker);
  if (idx < 0) return null;
  try {
    const raw = JSON.parse(stdout.slice(idx + marker.length).trim());
    if (!Array.isArray(raw) || !raw.length) return null;
    // Annotate changed variables across consecutive VM trace steps
    let prev = {};
    const steps = raw.map((step, i) => {
      const next = {};
      const frames = (step.frames || []).map((f, fi) => ({
        ...f,
        vars: (f.vars || []).map(v => {
          const key = `${fi}:${v.name}`;
          next[key] = v.value;
          const status = prev[key] === undefined ? 'new' : prev[key] !== v.value ? 'changed' : 'same';
          return { ...v, status, prevValue: status === 'changed' ? prev[key] : null };
        }),
      }));
      prev = next;
      return { ...step, step: i + 1, frames };
    });
    return { ok: true, language, sourceMode: 'vm', steps, error: null };
  } catch {
    return null;
  }
}
