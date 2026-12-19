// Bounded educational Rust step-by-step trace engine with control flow,
// stdout formatting, stdlib collection recognition, and symbolic Stack/Heap
// ownership, borrow, move, RefCell, Box, Rc/Arc, and scope-drop modeling.
// No source code is evaluated.

const KINDS = new Map(Object.entries({
  Vec: 'vector',
  VecDeque: 'deque',
  LinkedList: 'linked-list',
  BinaryHeap: 'max-heap',
  HashSet: 'set',
  BTreeSet: 'set',
  HashMap: 'hash-map',
  BTreeMap: 'tree-map',
  Array: 'array',
}));

const MAX_ITEMS = 128;
const MAX_STEPS = 200;
const MAX_VARS = 64;
const MAX_STDOUT = 8192;
const MAX_ITER = 100;

const isShared = type => type === 'Rc' || type === 'Arc';
const isSmartPtr = type => type === 'Box' || type === 'RefCell' || isShared(type);
const isMapType = type => type === 'HashMap' || type === 'BTreeMap';
const isSetType = type => type === 'HashSet' || type === 'BTreeSet';
const compareValues = (a, b) => {
  const na = Number(a);
  const nb = Number(b);
  if (Number.isFinite(na) && Number.isFinite(nb) && String(a).trim() !== '' && String(b).trim() !== '') {
    return na - nb;
  }
  return String(a).localeCompare(String(b));
};

const unescapeStr = raw => raw
  .replace(/\\n/g, '\n')
  .replace(/\\t/g, '\t')
  .replace(/\\r/g, '\r')
  .replace(/\\"/g, '"')
  .replace(/\\\\/g, '\\');

const stripQuotes = text => (
  typeof text === 'string' && text.length >= 2 && text.startsWith('"') && text.endsWith('"')
    ? unescapeStr(text.slice(1, -1))
    : text
);

const nextVecCapacity = len => {
  if (len <= 0) return 0;
  let cap = 4;
  while (cap < len) cap *= 2;
  return cap;
};

const STRING_TOKEN_RE = /"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])'|[^"']+/g;

function splitTopLevel(text, separator = ',') {
  let depth = 0;
  let current = '';
  const result = [];
  for (const seg of String(text || '').match(STRING_TOKEN_RE) || []) {
    if (seg.startsWith('"') || seg.startsWith("'")) {
      current += seg;
      continue;
    }
    for (const ch of seg) {
      if ('([{'.includes(ch)) depth++;
      else if (')]}'.includes(ch)) depth = Math.max(0, depth - 1);
      if (ch === separator && depth === 0) {
        result.push(current.trim());
        current = '';
      } else {
        current += ch;
      }
    }
  }
  if (current.trim()) result.push(current.trim());
  return result;
}

function stripRustComments(source) {
  return String(source || '')
    .slice(0, 65536)
    .replace(/"(?:\\.|[^"\\])*"|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, token => (
      token.startsWith('"') ? token : token.replace(/[^\n]/g, ' ')
    ));
}

function findMatchingBrace(text, openIndex) {
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = openIndex; i < text.length; i++) {
    const ch = text[i];
    if (inStr) {
      if (esc) { esc = false; continue; }
      if (ch === '\\') { esc = true; continue; }
      if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') { inStr = true; continue; }
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/**
 * Parses a Rust block body into a sequence of structured statements with exact 1-based line numbers.
 */
function parseBlock(body, startLine) {
  const nodes = [];
  let i = 0;
  let line = startLine;
  const len = body.length;

  const advance = count => {
    for (let k = 0; k < count; k++) {
      if (body[i + k] === '\n') line++;
    }
    i += count;
  };

  const skipWs = () => {
    while (i < len && /\s/.test(body[i])) advance(1);
  };

  while (i < len) {
    skipWs();
    if (i >= len) break;
    const stmtLine = line;

    // Scan header up to top-level `;` or `{`
    let paren = 0;
    let bracket = 0;
    let inStr = false;
    let esc = false;
    let start = i;
    let found = null;
    while (i < len) {
      const ch = body[i];
      if (inStr) {
        if (esc) { esc = false; advance(1); continue; }
        if (ch === '\\') { esc = true; advance(1); continue; }
        if (ch === '"') inStr = false;
        advance(1);
        continue;
      }
      if (ch === '"') { inStr = true; advance(1); continue; }
      if (ch === '(') paren++;
      else if (ch === ')') paren = Math.max(0, paren - 1);
      else if (ch === '[') bracket++;
      else if (ch === ']') bracket = Math.max(0, bracket - 1);
      else if (paren === 0 && bracket === 0 && (ch === ';' || ch === '{')) {
        found = ch;
        break;
      }
      advance(1);
    }

    const head = body.slice(start, i).trim();
    if (found === ';') {
      advance(1);
      if (head) nodes.push({ kind: 'stmt', line: stmtLine, text: head });
      continue;
    }

    if (found === '{') {
      const closeIdx = findMatchingBrace(body, i);
      if (closeIdx < 0) {
        nodes.push({ kind: 'unsupported', line: stmtLine, text: head || '{' });
        break;
      }
      const innerStartLine = line;
      const innerText = body.slice(i + 1, closeIdx);
      const innerNodes = parseBlock(innerText, innerStartLine);
      advance(closeIdx - i + 1);

      if (!head) {
        nodes.push({ kind: 'block', line: stmtLine, body: innerNodes });
        continue;
      }
      if (/^if\b/.test(head)) {
        const branches = [{ cond: head.replace(/^if\b/, '').trim(), body: innerNodes, line: stmtLine }];
        let elseBody = null;
        while (true) {
          const savedI = i;
          const savedLine = line;
          skipWs();
          if (!/^else\b/.test(body.slice(i))) { i = savedI; line = savedLine; break; }
          const elseLine = line;
          advance(4);
          skipWs();
          if (/^if\b/.test(body.slice(i))) {
            advance(2);
            const condStart = i;
            let p = 0, b = 0, s = false, e = false;
            while (i < len) {
              const c = body[i];
              if (s) {
                if (e) { e = false; advance(1); continue; }
                if (c === '\\') { e = true; advance(1); continue; }
                if (c === '"') s = false;
                advance(1); continue;
              }
              if (c === '"') { s = true; advance(1); continue; }
              if (c === '(') p++; else if (c === ')') p = Math.max(0, p - 1);
              else if (c === '[') b++; else if (c === ']') b = Math.max(0, b - 1);
              else if (p === 0 && b === 0 && c === '{') break;
              advance(1);
            }
            const cond = body.slice(condStart, i).trim();
            const cClose = findMatchingBrace(body, i);
            if (cClose < 0) break;
            const cNodes = parseBlock(body.slice(i + 1, cClose), line);
            advance(cClose - i + 1);
            branches.push({ cond, body: cNodes, line: elseLine });
          } else if (body[i] === '{') {
            const eClose = findMatchingBrace(body, i);
            if (eClose < 0) break;
            elseBody = parseBlock(body.slice(i + 1, eClose), line);
            advance(eClose - i + 1);
            break;
          } else {
            i = savedI;
            line = savedLine;
            break;
          }
        }
        nodes.push({ kind: 'if', line: stmtLine, branches, elseBody });
      } else if (/^while\s+let\s+Some\(\s*(\w+)\s*\)\s*=\s*([\s\S]+)$/.test(head)) {
        const m = /^while\s+let\s+Some\(\s*(\w+)\s*\)\s*=\s*([\s\S]+)$/.exec(head);
        nodes.push({ kind: 'while-let-some', line: stmtLine, name: m[1], expr: m[2].trim(), body: innerNodes, text: head });
      } else if (/^while\b/.test(head)) {
        nodes.push({ kind: 'while', line: stmtLine, cond: head.replace(/^while\b/, '').trim(), body: innerNodes, text: head });
      } else if (/^for\s+([A-Za-z_]\w*)\s+in\s+([\s\S]+)$/.test(head)) {
        const m = /^for\s+([A-Za-z_]\w*)\s+in\s+([\s\S]+)$/.exec(head);
        nodes.push({ kind: 'for', line: stmtLine, name: m[1], iter: m[2].trim(), body: innerNodes, text: head });
      } else if (/^loop\s*$/.test(head)) {
        nodes.push({ kind: 'loop', line: stmtLine, body: innerNodes, text: 'loop' });
      } else {
        nodes.push({ kind: 'unsupported', line: stmtLine, text: head });
      }
      continue;
    }

    if (head) nodes.push({ kind: 'stmt', line: stmtLine, text: head });
  }
  return nodes;
}

function parseProgram(source) {
  const clean = stripRustComments(source);
  const main = /\bfn\s+main\s*\(\s*\)[^{]*\{/.exec(clean);
  if (!main) {
    return parseBlock(clean, 1);
  }
  const openIdx = main.index + main[0].length - 1;
  const closeIdx = findMatchingBrace(clean, openIdx);
  const startLine = clean.slice(0, openIdx).split('\n').length;
  const body = closeIdx >= 0 ? clean.slice(openIdx + 1, closeIdx) : clean.slice(openIdx + 1);
  return parseBlock(body, startLine);
}

function blockSummary(block) {
  if (block.type === 'String') return JSON.stringify(block.text);
  if (isSmartPtr(block.type)) return block.text;
  if (isMapType(block.type)) return `{${block.entries.map(e => `${e.key}: ${e.value}`).join(', ')}}`;
  return `[${block.items.join(', ')}]`;
}

function blockDisplayPlain(block) {
  if (block.type === 'String') return block.text;
  return blockSummary(block);
}

function mutateBlock(block, method, args) {
  const { items, entries, type } = block;
  const [a, b] = args;
  if (['insert', 'push', 'push_front', 'push_back', 'push_str', 'remove'].includes(method) && !args.length) return false;
  if (method === 'clear') {
    items.length = 0;
    entries.length = 0;
    if (type === 'String') block.text = '';
  } else if (type === 'String' && method === 'push_str') {
    block.text = (block.text + stripQuotes(a)).slice(0, 1024);
  } else if (type === 'String' && method === 'push') {
    const ch = typeof a === 'string' && a.startsWith("'") && a.endsWith("'") ? a.slice(1, -1) : stripQuotes(a);
    block.text = (block.text + ch).slice(0, 1024);
  } else if (method === 'insert' && isMapType(type)) {
    const old = entries.find(e => e.key === a);
    if (old) old.value = b;
    else if (entries.length < MAX_ITEMS) entries.push({ key: a, value: b });
    if (type === 'BTreeMap') entries.sort((x, y) => compareValues(x.key, y.key));
  } else if (method === 'insert' && isSetType(type)) {
    if (!items.includes(a) && items.length < MAX_ITEMS) items.push(a);
    if (type === 'BTreeSet') items.sort(compareValues);
  } else if (method === 'remove') {
    if (isMapType(type)) {
      const pos = entries.findIndex(e => e.key === a);
      if (pos >= 0) entries.splice(pos, 1);
    } else if (isSetType(type)) {
      const pos = items.indexOf(a);
      if (pos >= 0) items.splice(pos, 1);
    } else {
      const pos = Number(a);
      if (Number.isInteger(pos) && pos >= 0 && pos < items.length) items.splice(pos, 1);
    }
  } else if (method === 'push' || method === 'push_back' || method === 'push_front') {
    if (items.length < MAX_ITEMS) {
      if (method === 'push_front') items.unshift(a);
      else items.push(a);
      if (type === 'Vec' && items.length > (block.capacity ?? 0)) {
        block.capacity = nextVecCapacity(items.length);
      }
    }
  } else if (method === 'insert' && items.length < MAX_ITEMS) {
    items.splice(Math.max(0, Math.min(items.length, Number(a) || 0)), 0, b);
    if (type === 'Vec' && items.length > (block.capacity ?? 0)) {
      block.capacity = nextVecCapacity(items.length);
    }
  } else if (method === 'pop_front' || (type === 'BinaryHeap' && method === 'pop')) {
    items.shift();
  } else if (method === 'pop' && type === 'String') {
    block.text = Array.from(block.text).slice(0, -1).join('');
  } else if (method === 'pop' || method === 'pop_back') {
    items.pop();
  } else if (method === 'reverse') {
    items.reverse();
  } else if (method === 'sort' || method === 'sort_unstable') {
    items.sort(compareValues);
  } else {
    return false;
  }
  if (type === 'BinaryHeap') items.sort((x, y) => compareValues(y, x));
  return true;
}

function normalizeRustExpr(raw) {
  return String(raw || '')
    .trim()
    .replace(/^std::(?:collections|vec|string|boxed|rc|sync|cell)::/, '')
    .replace(/::<[^()]+>/g, '')
    .replace(/^(?:Rc|Arc)::clone\(&([a-zA-Z_]\w*)\)$/, '$1.clone()');
}

function isSimpleLiteralOrOp(expr) {
  return /^[0-9a-zA-Z_+\-*/%().\s<>=!&|]+$/.test(expr);
}

/**
 * Safe recursive-descent evaluator for scalar arithmetic, comparisons, and boolean expressions.
 */
function evalScalarExpr(raw, lookupValue) {
  const tokens = [];
  const src = String(raw || '').trim();
  let i = 0;
  while (i < src.length) {
    if (/\s/.test(src[i])) { i++; continue; }
    if (src[i] === '"') {
      let j = i + 1;
      while (j < src.length && src[j] !== '"') { if (src[j] === '\\') j++; j++; }
      tokens.push({ t: 'str', v: src.slice(i, j + 1) });
      i = j + 1;
      continue;
    }
    const two = src.slice(i, i + 2);
    if (['&&', '||', '==', '!=', '<=', '>='].includes(two)) {
      tokens.push({ t: 'op', v: two });
      i += 2;
      continue;
    }
    if ('+-*/%()<>!'.includes(src[i])) {
      tokens.push({ t: src[i] === '(' || src[i] === ')' ? src[i] : 'op', v: src[i] });
      i++;
      continue;
    }
    if (/\d/.test(src[i])) {
      let j = i;
      while (j < src.length && /[\d._]/.test(src[j])) j++;
      tokens.push({ t: 'num', v: Number(src.slice(i, j).replace(/_/g, '')) });
      i = j;
      continue;
    }
    if (/[A-Za-z_]/.test(src[i])) {
      let j = i;
      while (j < src.length && /[\w.]/.test(src[j])) j++;
      if (src[j] === '(') {
        let p = 1;
        j++;
        while (j < src.length && p > 0) {
          if (src[j] === '(') p++;
          else if (src[j] === ')') p--;
          j++;
        }
      }
      const ident = src.slice(i, j);
      if (ident === 'true') tokens.push({ t: 'bool', v: true });
      else if (ident === 'false') tokens.push({ t: 'bool', v: false });
      else {
        const resolved = lookupValue(ident);
        if (resolved === undefined) return { ok: false };
        tokens.push(resolved);
      }
      i = j;
      continue;
    }
    return { ok: false };
  }
  if (!tokens.length) return { ok: false };
  let pos = 0;
  const peek = () => tokens[pos];
  const take = () => tokens[pos++];

  const parsePrimary = () => {
    const tok = peek();
    if (!tok) return undefined;
    if (tok.t === '(') {
      take();
      const val = parseOr();
      if (peek()?.t === ')') take();
      return val;
    }
    if (tok.t === 'op' && tok.v === '-') { take(); const v = parsePrimary(); return typeof v === 'number' ? -v : undefined; }
    if (tok.t === 'op' && tok.v === '!') { take(); const v = parsePrimary(); return typeof v === 'boolean' ? !v : undefined; }
    take();
    return tok.v;
  };
  const parseMul = () => {
    let left = parsePrimary();
    while (peek()?.t === 'op' && '*/%'.includes(peek().v)) {
      const op = take().v;
      const right = parsePrimary();
      if (typeof left !== 'number' || typeof right !== 'number') return undefined;
      if (op === '*') left *= right;
      else if (op === '/') left = right === 0 ? 0 : (Number.isInteger(left) && Number.isInteger(right) ? Math.trunc(left / right) : left / right);
      else left = right === 0 ? 0 : left % right;
    }
    return left;
  };
  const parseAdd = () => {
    let left = parseMul();
    while (peek()?.t === 'op' && '+-'.includes(peek().v)) {
      const op = take().v;
      const right = parseMul();
      if (typeof left !== 'number' || typeof right !== 'number') return undefined;
      left = op === '+' ? left + right : left - right;
    }
    return left;
  };
  const parseCmp = () => {
    let left = parseAdd();
    while (peek()?.t === 'op' && ['==', '!=', '<', '<=', '>', '>='].includes(peek().v)) {
      const op = take().v;
      const right = parseAdd();
      const lVal = typeof left === 'string' ? stripQuotes(left) : left;
      const rVal = typeof right === 'string' ? stripQuotes(right) : right;
      if (op === '==') left = lVal === rVal;
      else if (op === '!=') left = lVal !== rVal;
      else if (op === '<') left = lVal < rVal;
      else if (op === '<=') left = lVal <= rVal;
      else if (op === '>') left = lVal > rVal;
      else left = lVal >= rVal;
    }
    return left;
  };
  const parseAnd = () => {
    let left = parseCmp();
    while (peek()?.t === 'op' && peek().v === '&&') {
      take();
      const right = parseCmp();
      left = Boolean(left) && Boolean(right);
    }
    return left;
  };
  const parseOr = () => {
    let left = parseAnd();
    while (peek()?.t === 'op' && peek().v === '||') {
      take();
      const right = parseAnd();
      left = Boolean(left) || Boolean(right);
    }
    return left;
  };

  const result = parseOr();
  if (result === undefined || pos !== tokens.length) return { ok: false };
  return { ok: true, value: result };
}

export function traceRustCode(source) {
  const steps = [];
  const locals = new Map();
  const allocations = [];
  const previous = new Map();
  let stdout = '';
  let halted = false;
  const scopeStack = [];

  const formatVarForPrint = (entry, debug = false) => {
    if (!entry) return '';
    if (entry.block && !entry.borrowed) {
      if (entry.block.type === 'String') return debug ? JSON.stringify(entry.block.text) : entry.block.text;
      if (isSmartPtr(entry.block.type)) return entry.block.text;
      return blockSummary(entry.block);
    }
    if (entry.borrowed && entry.refTarget) {
      const target = locals.get(entry.refTarget);
      if (target) return formatVarForPrint(target, debug);
    }
    return debug ? String(entry.value) : stripQuotes(String(entry.value));
  };

  const rawValue = raw => {
    const text = String(raw || '').trim().replace(/^&(?=\w|")/, '');
    const v = locals.get(text);
    if (v) {
      if (v.block && !v.borrowed) return blockSummary(v.block).slice(0, 256);
      return String(v.value).slice(0, 256);
    }
    const idxMatch = /^(\w+)\[(.+)\]$/.exec(text);
    if (idxMatch) {
      const container = locals.get(idxMatch[1])?.block;
      const key = rawValue(idxMatch[2]);
      if (container) {
        if (isMapType(container.type)) {
          const hit = container.entries.find(e => e.key === key);
          if (hit) return hit.value;
        } else {
          const idx = Number(key);
          if (Number.isInteger(idx) && idx >= 0 && idx < container.items.length) return container.items[idx];
        }
      }
    }
    return text.slice(0, 256);
  };

  const resolveToken = ident => {
    if (ident === 'true') return { t: 'bool', v: true };
    if (ident === 'false') return { t: 'bool', v: false };
    const q = /^(\w+)\.(len|is_empty|capacity)\(\)$/.exec(ident);
    if (q) {
      const target = resolveBlock(q[1]);
      if (target) {
        if (q[2] === 'len') return { t: 'num', v: isMapType(target.type) ? target.entries.length : target.type === 'String' ? target.text.length : target.items.length };
        if (q[2] === 'is_empty') return { t: 'bool', v: (isMapType(target.type) ? target.entries.length : target.type === 'String' ? target.text.length : target.items.length) === 0 };
        if (q[2] === 'capacity') return { t: 'num', v: target.capacity ?? target.items.length };
      }
    }
    const has = /^(\w+)\.(contains|contains_key)\((.+)\)$/.exec(ident);
    if (has) {
      const target = resolveBlock(has[1]);
      if (target) {
        const needle = rawValue(has[3]);
        return { t: 'bool', v: isMapType(target.type) ? target.entries.some(e => e.key === needle) : target.items.includes(needle) };
      }
    }
    const entry = locals.get(ident);
    if (!entry) return undefined;
    if (entry.value === 'true') return { t: 'bool', v: true };
    if (entry.value === 'false') return { t: 'bool', v: false };
    const n = Number(entry.value);
    if (Number.isFinite(n) && String(entry.value).trim() !== '' && !String(entry.value).startsWith('"')) {
      return { t: 'num', v: n };
    }
    return { t: 'str', v: String(entry.value) };
  };

  const resolveBlock = name => {
    const v = locals.get(name);
    if (!v) return null;
    if (v.block) return v.block;
    if (v.borrowed && v.refTarget) return locals.get(v.refTarget)?.block || null;
    return null;
  };

  const evalToDisplay = raw => {
    const expr = normalizeRustExpr(raw);
    const fmt = /^format!\(([\s\S]+)\)$/.exec(expr);
    if (fmt) return JSON.stringify(formatMacro(fmt[1]));
    const idx = /^(\w+)\[(.+)\]$/.exec(expr);
    if (idx) {
      const block = resolveBlock(idx[1]);
      if (block) {
        const key = rawValue(idx[2]);
        if (isMapType(block.type)) {
          const hit = block.entries.find(e => e.key === key);
          return hit ? hit.value : '';
        }
        const i = Number(key);
        if (Number.isInteger(i) && i >= 0 && i < block.items.length) return block.items[i];
      }
    }
    const q = /^(\w+)\.(get|front|back|peek|len|is_empty|capacity|contains|contains_key)\(([\s\S]*)\)(\.unwrap(?:_or\(([\s\S]*)\))?\(\)?)?$/.exec(expr);
    if (q) {
      const block = resolveBlock(q[1]);
      if (block) {
        const arg = q[3].trim() ? rawValue(q[3]) : '';
        const unwrap = Boolean(q[4]);
        if (q[2] === 'len') return String(isMapType(block.type) ? block.entries.length : block.type === 'String' ? block.text.length : block.items.length);
        if (q[2] === 'capacity') return String(block.capacity ?? block.items.length);
        if (q[2] === 'is_empty') return String((isMapType(block.type) ? block.entries.length : block.type === 'String' ? block.text.length : block.items.length) === 0);
        if (q[2] === 'contains' || q[2] === 'contains_key') return String(isMapType(block.type) ? block.entries.some(e => e.key === arg) : block.items.includes(arg));
        let found;
        if (q[2] === 'get') found = isMapType(block.type) ? block.entries.find(e => e.key === arg)?.value : block.items[Number(arg)];
        else if (q[2] === 'front' || q[2] === 'peek') found = block.items[0];
        else if (q[2] === 'back') found = block.items.at(-1);
        if (unwrap) return found !== undefined ? found : (q[5] !== undefined ? rawValue(q[5]) : '');
        return found !== undefined ? `Some(${found})` : 'None';
      }
    }
    if (isSimpleLiteralOrOp(expr) && /[+\-*/%<>=!&|]/.test(expr)) {
      const evaluated = evalScalarExpr(expr, resolveToken);
      if (evaluated.ok) return typeof evaluated.value === 'string' ? evaluated.value : String(evaluated.value);
    }
    return rawValue(expr);
  };

  function formatMacro(rawArgs) {
    const args = splitTopLevel(rawArgs);
    if (!args.length) return '';
    const template = stripQuotes(args[0]);
    let argIdx = 1;
    return template
      .replace(/\{\{/g, '\u0000L')
      .replace(/\}\}/g, '\u0000R')
      .replace(/\{([A-Za-z_]\w*)?(:[#?]+)?\}/g, (_match, name, fmt) => {
        const debug = Boolean(fmt && fmt.includes('?'));
        if (name) {
          const entry = locals.get(name);
          return entry ? formatVarForPrint(entry, debug) : `{${name}}`;
        }
        const raw = args[argIdx++];
        if (raw === undefined) return '';
        const trimmed = raw.trim();
        const entry = locals.get(trimmed.replace(/^&/, ''));
        if (entry) return formatVarForPrint(entry, debug);
        const evaluated = evalToDisplay(trimmed);
        return debug ? String(evaluated) : stripQuotes(String(evaluated));
      })
      .replace(/\u0000L/g, '{')
      .replace(/\u0000R/g, '}');
  }

  function snapshot(line, note) {
    const vars = [];
    const structures = [];
    const counts = new Map();
    for (const v of locals.values()) {
      if (!v.borrowed && v.block) counts.set(v.block, (counts.get(v.block) || 0) + 1);
    }
    for (const v of locals.values()) {
      const b = v.block;
      const old = previous.get(v.name);
      const text = b && !v.borrowed ? blockSummary(b).slice(0, 512) : String(v.value);
      vars.push({
        name: v.name,
        type: v.type,
        value: text,
        ref: b?.addr || (v.borrowed && v.refTarget ? locals.get(v.refTarget)?.block?.addr : undefined),
        stackAddr: `slot#${vars.length + 1}`,
        prevValue: old,
        status: old === undefined ? 'new' : old === text ? 'same' : 'changed',
      });
      previous.set(v.name, text);
      if (!b || v.borrowed || !KINDS.has(b.type)) continue;
      const size = isMapType(b.type) ? b.entries.length : b.items.length;
      const structure = {
        name: v.name,
        typeLabel: v.type,
        kind: KINDS.get(b.type),
        addr: b.addr,
        size,
        items: [...b.items],
        entries: b.entries.map(e => ({ ...e })),
      };
      if (b.type === 'Vec' || b.capacity >= size) {
        if (b.capacity !== undefined && b.capacity >= size) structure.capacity = b.capacity;
      }
      if (b.type === 'LinkedList') {
        structure.doubly = true;
        structure.nodes = b.items.map((item, i) => ({
          value: item,
          addr: `${b.addr}.${i}`,
          nextAddr: i + 1 < size ? `${b.addr}.${i + 1}` : null,
        }));
      }
      structures.push(structure);
    }
    const heap = allocations.map(b => ({
      addr: b.addr,
      type: b.type,
      summary: blockSummary(b).slice(0, 512),
      freed: !counts.has(b),
      refCount: isShared(b.type) ? counts.get(b) || 0 : 0,
    }));
    steps.push({
      step: steps.length + 1,
      line,
      note,
      frames: [{ name: 'main()', line, vars }],
      structures,
      heap,
      stdout,
    });
  }

  function recordLocal(name) {
    if (scopeStack.length) scopeStack[scopeStack.length - 1].add(name);
  }

  function bind(name, expression, annotation) {
    const expr = normalizeRustExpr(expression);
    const refMatch = /^(&(?:mut\s+)?)?(\w+)(\.clone\(\))?$/.exec(expr);
    const from = refMatch && locals.get(refMatch[2]);
    const isNew = !locals.has(name);
    const entry = { name, type: annotation || '추론', value: rawValue(expr) };

    const popQuery = /^(\w+)\.(pop|pop_front|pop_back)\(\)(\.unwrap\(\))?$/.exec(expr);
    const query = /^(\w+)\.(len|is_empty|capacity|contains|contains_key|get|front|back|peek)\(([\s\S]*)\)(\.unwrap(?:_or\(([\s\S]*)\))?\(\)?)?$/.exec(expr);
    const popContainer = popQuery && resolveBlock(popQuery[1]);
    const qContainer = query && resolveBlock(query[1]);

    if (popContainer && KINDS.has(popContainer.type)) {
      const first = popQuery[2] === 'pop_front' || popContainer.type === 'BinaryHeap';
      const result = popContainer.items.at(first ? 0 : -1);
      mutateBlock(popContainer, popQuery[2], []);
      entry.type = popQuery[3] ? '추론' : 'Option';
      entry.value = result === undefined ? 'None' : popQuery[3] ? result : `Some(${result})`;
    } else if (popContainer && popContainer.type === 'String' && popQuery[2] === 'pop') {
      const ch = Array.from(popContainer.text).at(-1);
      mutateBlock(popContainer, 'pop', []);
      entry.type = popQuery[3] ? 'char' : 'Option<char>';
      entry.value = ch === undefined ? 'None' : popQuery[3] ? `'${ch}'` : `Some('${ch}')`;
    } else if (qContainer) {
      if (query[2] === 'len') {
        entry.type = 'usize';
        entry.value = String(isMapType(qContainer.type) ? qContainer.entries.length : qContainer.type === 'String' ? qContainer.text.length : qContainer.items.length);
      } else if (query[2] === 'capacity') {
        entry.type = 'usize';
        entry.value = String(qContainer.capacity ?? qContainer.items.length);
      } else if (query[2] === 'is_empty') {
        entry.type = 'bool';
        entry.value = String((isMapType(qContainer.type) ? qContainer.entries.length : qContainer.type === 'String' ? qContainer.text.length : qContainer.items.length) === 0);
      } else if (query[2] === 'contains' || query[2] === 'contains_key') {
        entry.type = 'bool';
        const arg = rawValue(query[3]);
        entry.value = String(isMapType(qContainer.type) ? qContainer.entries.some(e => e.key === arg) : qContainer.items.includes(arg));
      } else {
        entry.type = query[4] ? '추론' : 'Option';
        entry.value = evalToDisplay(expr);
      }
    } else if (from && !from.moved) {
      Object.assign(entry, from, { name });
      if (refMatch[1]) {
        entry.borrowed = true;
        entry.refTarget = from.name;
        entry.type = refMatch[1] + from.type;
        entry.value = refMatch[1] + from.name;
      } else if (from.block && !from.borrowed) {
        if (refMatch[3] || from.block.type === 'Array') {
          entry.block = isShared(from.block.type) ? from.block : structuredClone(from.block);
        } else {
          from.moved = true;
          from.block = null;
          from.value = `이동됨 → ${name}`;
        }
      }
    } else {
      const vector = /^vec!\s*\[([\s\S]*)\]$/.exec(expr);
      const ctor = /^(\w+)::(new|from|with_capacity)\(([\s\S]*)\)$/.exec(expr);
      const strMethod = /^("(?:\\.|[^"\\])*")\.(?:to_string|to_owned)\(\)$/.exec(expr);
      const fmtMacro = /^format!\(([\s\S]+)\)$/.exec(expr);
      const type = vector ? 'Vec' : expr.startsWith('[') ? 'Array' : (strMethod || fmtMacro) ? 'String' : ctor?.[1];

      if (KINDS.has(type) || isSmartPtr(type) || type === 'String') {
        const block = { type, items: [], entries: [], text: '' };
        entry.block = block;
        entry.type = annotation || type;
        const body = vector?.[1] ?? strMethod?.[1] ?? ctor?.[3] ?? expr;
        if (type === 'String') {
          block.text = fmtMacro ? formatMacro(fmtMacro[1]) : body.startsWith('"') ? stripQuotes(body) : '';
        } else if (isSmartPtr(type)) {
          block.text = evalToDisplay(body);
        } else if (ctor?.[2] === 'with_capacity') {
          block.capacity = Math.max(0, Number(rawValue(body)) || 0);
        } else if (vector || type === 'Array' || ctor?.[2] === 'from') {
          const inner = vector ? body : (type === 'Array' ? body.slice(1, -1) : body.replace(/^\s*\[|\]\s*$/g, ''));
          const repeat = splitTopLevel(inner, ';');
          const elements = repeat.length === 2 && /^\d+$/.test(repeat[1])
            ? Array(Math.min(MAX_ITEMS, Number(repeat[1]))).fill(repeat[0])
            : splitTopLevel(inner).slice(0, MAX_ITEMS);
          for (const el of elements) {
            if (isMapType(type)) {
              const pair = el.trim();
              const innerPair = pair.startsWith('(') && pair.endsWith(')') ? pair.slice(1, -1) : pair;
              mutateBlock(block, 'insert', splitTopLevel(innerPair).map(evalToDisplay));
            } else {
              mutateBlock(block, isSetType(type) ? 'insert' : 'push', [evalToDisplay(el)]);
            }
          }
          if (type === 'Vec' && block.items.length > 0 && block.capacity === undefined) {
            block.capacity = nextVecCapacity(block.items.length);
          }
        }
      } else {
        const evaluated = evalToDisplay(expr);
        entry.value = String(evaluated).slice(0, 256);
        if (!annotation) {
          if (/^-?\d+$/.test(entry.value)) entry.type = 'i32';
          else if (/^-?\d+\.\d+$/.test(entry.value)) entry.type = 'f64';
          else if (/^"/.test(entry.value)) entry.type = '&str';
          else if (/^'.'$/.test(entry.value)) entry.type = 'char';
          else if (/^(true|false)$/.test(entry.value)) entry.type = 'bool';
          else if (/^(Some|None)/.test(entry.value)) entry.type = 'Option';
          else if (/^(Ok|Err)/.test(entry.value)) entry.type = 'Result';
          else entry.type = '추론';
        }
      }
    }

    if (entry.block && entry.block.type !== 'Array' && !allocations.includes(entry.block)) {
      entry.block.addr = `heap#${allocations.length + 1}`;
      allocations.push(entry.block);
    }
    locals.set(name, entry);
    if (isNew) recordLocal(name);
  }

  function evalCondition(raw) {
    const cleaned = String(raw || '').trim().replace(/^\(|\)$/g, '');
    const res = evalScalarExpr(cleaned, resolveToken);
    if (res.ok) return Boolean(res.value);
    return false;
  }

  function evalIterable(raw) {
    const expr = normalizeRustExpr(raw);
    const range = /^(.+?)\.\.(=)?(.+)$/.exec(expr);
    if (range) {
      const startRes = evalScalarExpr(range[1], resolveToken);
      const endRes = evalScalarExpr(range[3], resolveToken);
      const start = startRes.ok ? Number(startRes.value) : Number(rawValue(range[1]));
      const end = endRes.ok ? Number(endRes.value) : Number(rawValue(range[3]));
      if (Number.isFinite(start) && Number.isFinite(end)) {
        const out = [];
        const stop = range[2] ? end : end - 1;
        for (let k = start; k <= stop && out.length < MAX_ITER; k++) out.push(String(k));
        return out;
      }
    }
    const refVec = /^&?(?:mut\s+)?(\w+)(?:\.iter(?:_mut)?\(\)|\.into_iter\(\))?$/.exec(expr);
    if (refVec) {
      const v = locals.get(refVec[1]);
      const block = resolveBlock(refVec[1]);
      if (block) {
        if (!expr.startsWith('&') && !expr.includes('.iter') && v?.block && block.type !== 'Array') {
          v.moved = true;
          v.block = null;
          v.value = '이동됨 → for';
        }
        return isMapType(block.type)
          ? block.entries.map(e => `(${e.key}, ${e.value})`)
          : [...block.items];
      }
    }
    if (expr.startsWith('[') && expr.endsWith(']')) {
      return splitTopLevel(expr.slice(1, -1)).map(evalToDisplay);
    }
    return null;
  }

  function execStmt(line, stmt) {
    if (!stmt || /^use\s/.test(stmt)) return 'ok';

    // Macros: println!, print!, dbg!, assert_eq!, assert_ne!, assert!
    const printMatch = /^(println|print)!\(([\s\S]*)\)$/.exec(stmt);
    if (printMatch) {
      const rendered = printMatch[2].trim() ? formatMacro(printMatch[2]) : '';
      const suffix = printMatch[1] === 'println' ? '\n' : '';
      stdout = (stdout + rendered + suffix).slice(-MAX_STDOUT);
      snapshot(line, stmt);
      return 'ok';
    }
    const dbgMatch = /^dbg!\(([\s\S]+)\)$/.exec(stmt);
    if (dbgMatch) {
      const inner = dbgMatch[1].trim();
      const val = evalToDisplay(inner);
      stdout = (stdout + `[src:${line}] ${inner} = ${val}\n`).slice(-MAX_STDOUT);
      snapshot(line, stmt);
      return 'ok';
    }
    const assertEq = /^(assert_eq|assert_ne)!\(([\s\S]+)\)$/.exec(stmt);
    if (assertEq) {
      const [lhs, rhs] = splitTopLevel(assertEq[2]);
      const lv = stripQuotes(String(evalToDisplay(lhs)));
      const rv = stripQuotes(String(evalToDisplay(rhs)));
      const ok = assertEq[1] === 'assert_eq' ? lv === rv : lv !== rv;
      snapshot(line, `${ok ? '✓' : '✗'} ${stmt} (${lv} ${ok ? '==' : '!='} ${rv})`);
      return 'ok';
    }
    const assertBool = /^assert!\(([\s\S]+)\)$/.exec(stmt);
    if (assertBool) {
      const cond = splitTopLevel(assertBool[1])[0];
      const ok = evalCondition(cond);
      snapshot(line, `${ok ? '✓' : '✗'} ${stmt}`);
      return 'ok';
    }

    // *map.entry(k).or_insert(init) += delta;
    const entryAssign = /^\*(\w+)\.entry\((.+?)\)\.or_insert\((.+?)\)\s*([+\-*/%])?=\s*([\s\S]+)$/.exec(stmt);
    if (entryAssign) {
      const block = resolveBlock(entryAssign[1]);
      if (block && isMapType(block.type)) {
        const key = evalToDisplay(entryAssign[2]);
        const init = evalToDisplay(entryAssign[3]);
        const op = entryAssign[4] || '';
        const rhs = evalToDisplay(entryAssign[5]);
        let item = block.entries.find(e => e.key === key);
        if (!item) {
          item = { key, value: String(init) };
          if (block.entries.length < MAX_ITEMS) block.entries.push(item);
        }
        if (!op) item.value = String(rhs);
        else {
          const cur = Number(item.value) || 0;
          const d = Number(rhs) || 0;
          item.value = String(op === '+' ? cur + d : op === '-' ? cur - d : op === '*' ? cur * d : op === '/' ? (d ? Math.trunc(cur / d) : 0) : (d ? cur % d : 0));
        }
        if (block.type === 'BTreeMap') block.entries.sort((x, y) => compareValues(x.key, y.key));
        snapshot(line, stmt);
        return 'ok';
      }
    }

    // Compound assignment: x += 1;
    const compound = /^(\w+)\s*([+\-*/%])=\s*([\s\S]+)$/.exec(stmt);
    if (compound && locals.has(compound[1])) {
      const v = locals.get(compound[1]);
      const cur = Number(v.value) || 0;
      const d = Number(evalToDisplay(compound[3])) || 0;
      v.value = String(compound[2] === '+' ? cur + d : compound[2] === '-' ? cur - d : compound[2] === '*' ? cur * d : compound[2] === '/' ? (d ? Math.trunc(cur / d) : 0) : (d ? cur % d : 0));
      snapshot(line, stmt);
      return 'ok';
    }

    // Index assignment: arr[i] = val;
    const idxAssign = /^(\w+)\[(.+?)\]\s*=\s*([\s\S]+)$/.exec(stmt);
    if (idxAssign) {
      const block = resolveBlock(idxAssign[1]);
      if (block) {
        const key = evalToDisplay(idxAssign[2]);
        const val = evalToDisplay(idxAssign[3]);
        if (isMapType(block.type)) {
          mutateBlock(block, 'insert', [key, val]);
        } else {
          const idx = Number(key);
          if (Number.isInteger(idx) && idx >= 0 && idx < block.items.length) block.items[idx] = val;
        }
        snapshot(line, stmt);
        return 'ok';
      }
    }

    const decl = /^let\s+(?:mut\s+)?(\w+)\s*(?::([^=]+))?=\s*([\s\S]+)$/.exec(stmt);
    const call = /^(\w+)\.(\w+)\(([\s\S]*)\)$/.exec(stmt);
    const drop = /^(?:std::mem::)?drop\((\w+)\)$/.exec(stmt);
    const assign = /^(\w+)\s*=\s*([^=][\s\S]*)$/.exec(stmt);

    if (stmt === 'break') return 'break';
    if (stmt === 'continue') return 'continue';

    if (decl) {
      bind(decl[1], decl[3].trim(), decl[2]?.trim());
      snapshot(line, stmt);
      return 'ok';
    }
    if (assign) {
      bind(assign[1], assign[2].trim());
      snapshot(line, stmt);
      return 'ok';
    }
    if (drop) {
      const v = locals.get(drop[1]);
      if (v?.block && !v.borrowed && v.block.addr) {
        v.block = null;
        v.moved = true;
        v.value = 'drop';
      }
      snapshot(line, stmt);
      return 'ok';
    }
    if (call && resolveBlock(call[1])) {
      const block = resolveBlock(call[1]);
      const args = splitTopLevel(call[3]).map(evalToDisplay);
      if (!mutateBlock(block, call[2], args)) {
        snapshot(line, `분석 미지원 · ${stmt}`);
        halted = true;
        return 'halt';
      }
      snapshot(line, stmt);
      return 'ok';
    }

    snapshot(line, `분석 미지원 · ${stmt}`);
    halted = true;
    return 'halt';
  }

  function execNodes(nodes, createScope = false) {
    const scopeVars = createScope ? new Set() : null;
    if (scopeVars) scopeStack.push(scopeVars);

    const dropScope = () => {
      if (!scopeVars) return;
      scopeStack.pop();
      for (const name of scopeVars) {
        locals.delete(name);
      }
    };

    for (const node of nodes) {
      if (halted || steps.length >= MAX_STEPS || locals.size >= MAX_VARS) {
        if (!halted) {
          snapshot(node.line, '시각화 한도에 도달했습니다.');
          halted = true;
        }
        dropScope();
        return 'halt';
      }

      if (node.kind === 'stmt') {
        const res = execStmt(node.line, node.text);
        if (res !== 'ok') {
          dropScope();
          return res;
        }
      } else if (node.kind === 'block') {
        const res = execNodes(node.body, true);
        if (res !== 'ok') { dropScope(); return res; }
      } else if (node.kind === 'if') {
        let matched = false;
        for (const branch of node.branches) {
          const ok = evalCondition(branch.cond);
          snapshot(branch.line, `if ${branch.cond} → ${ok}`);
          if (ok) {
            matched = true;
            const res = execNodes(branch.body, true);
            if (res !== 'ok') { dropScope(); return res; }
            break;
          }
        }
        if (!matched && node.elseBody) {
          const res = execNodes(node.elseBody, true);
          if (res !== 'ok') { dropScope(); return res; }
        }
      } else if (node.kind === 'for') {
        const items = evalIterable(node.iter);
        if (!items) {
          snapshot(node.line, `분석 미지원 · ${node.text}`);
          halted = true;
          dropScope();
          return 'halt';
        }
        for (let idx = 0; idx < items.length && steps.length < MAX_STEPS; idx++) {
          locals.set(node.name, { name: node.name, type: '추론', value: String(items[idx]) });
          snapshot(node.line, `for ${node.name} = ${items[idx]}`);
          const res = execNodes(node.body, true);
          if (res === 'break') break;
          if (res === 'halt') { dropScope(); return 'halt'; }
        }
        locals.delete(node.name);
      } else if (node.kind === 'while') {
        let iter = 0;
        while (iter < MAX_ITER && steps.length < MAX_STEPS) {
          const ok = evalCondition(node.cond);
          snapshot(node.line, `while ${node.cond} → ${ok}`);
          if (!ok) break;
          const res = execNodes(node.body, true);
          if (res === 'break') break;
          if (res === 'halt') { dropScope(); return 'halt'; }
          iter++;
        }
      } else if (node.kind === 'while-let-some') {
        const popCall = /^(\w+)\.(pop|pop_front|pop_back)\(\)$/.exec(normalizeRustExpr(node.expr));
        const block = popCall && resolveBlock(popCall[1]);
        if (!block || !KINDS.has(block.type)) {
          snapshot(node.line, `분석 미지원 · ${node.text}`);
          halted = true;
          dropScope();
          return 'halt';
        }
        let iter = 0;
        while (iter < MAX_ITER && steps.length < MAX_STEPS) {
          const first = popCall[2] === 'pop_front' || block.type === 'BinaryHeap';
          if (!block.items.length) {
            snapshot(node.line, `while let Some(${node.name}) → None`);
            break;
          }
          const popped = block.items.at(first ? 0 : -1);
          mutateBlock(block, popCall[2], []);
          locals.set(node.name, { name: node.name, type: '추론', value: String(popped) });
          snapshot(node.line, `while let Some(${node.name} = ${popped})`);
          const res = execNodes(node.body, true);
          if (res === 'break') break;
          if (res === 'halt') { dropScope(); return 'halt'; }
          iter++;
        }
        locals.delete(node.name);
      } else if (node.kind === 'loop') {
        let iter = 0;
        while (iter < MAX_ITER && steps.length < MAX_STEPS) {
          snapshot(node.line, `loop #${iter + 1}`);
          const res = execNodes(node.body, true);
          if (res === 'break') break;
          if (res === 'halt') { dropScope(); return 'halt'; }
          iter++;
        }
      } else {
        snapshot(node.line, `분석 미지원 · ${node.text || '구문'}`);
        halted = true;
        dropScope();
        return 'halt';
      }
    }

    dropScope();
    return 'ok';
  }

  const ast = parseProgram(source);
  execNodes(ast, false);
  if (!steps.length) snapshot(1, 'fn main() 안에 코드를 작성하세요.');
  return { ok: true, language: 'rust', sourceMode: 'builtin', steps, error: null };
}
