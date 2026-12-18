import { ui } from '../../i18n/locale.js';
/**
 * Desmos-compatible mathematical expression lexer and recursive-descent parser.
 *
 * Supports:
 * - Standard & LaTeX notation (\frac, \sqrt, \int, \sum, \prod, \pi, \theta, \le, \ge, |x|)
 * - Implicit multiplication (2x, 3sin(x), (x+1)(x-1), 2pi)
 * - Arrays/lists ([1,2,3], [1...5], [0, 0.5...5], [x^2 for x = [1...5]], L[i], L[L > 0])
 * - Conditionals & piecewise ({x < 0: -x, x < 2: x^2, 4}, y = x^2 {-2 <= x <= 2}, if(c, a, b), c ? a : b)
 * - Chained comparisons (-2 <= x <= 2) and boolean operators (and/&&, or/||, not/!)
 * - Calculus notation: f'(x), f''(x), d/dx(expr), ∂/∂x(expr), diff(expr, x),
 *   ∫_a^b expr dx, \int_{a}^{b} expr dx, int(expr, x, a, b), sum/prod
 * - 2D & 3D equations, inequalities, polar curves, parametric curves & surfaces
 */

export const KNOWN_FUNCTIONS = new Set([
  'sin', 'cos', 'tan', 'csc', 'sec', 'cot',
  'asin', 'acos', 'atan', 'atan2', 'arcsin', 'arccos', 'arctan',
  'sinh', 'cosh', 'tanh', 'asinh', 'acosh', 'atanh',
  'exp', 'ln', 'log', 'log2', 'log10', 'sqrt', 'cbrt', 'nthroot',
  'abs', 'sign', 'sgn', 'floor', 'ceil', 'round', 'trunc', 'mod',
  'min', 'max', 'clamp', 'hypot', 'gcd', 'lcm', 'nCr', 'nPr', 'factorial', 'gamma', 'erf',
  'if', 'step', 'lerp', 'smoothstep', 'deg', 'rad',
  'diff', 'derivative', 'int', 'integrate', 'sum', 'prod', 'total',
  'length', 'count', 'mean', 'avg', 'median', 'sort', 'reverse', 'unique', 'join', 'stdev', 'var', 'quantile', 'cumsum',
]);

const RESERVED_KEYWORDS = new Set(['for', 'and', 'or', 'not']);
const COORD_VARS = new Set(['x', 'y', 'z', 't', 'u', 'v', 'r', 'theta', 'phi']);

const SUPERSCRIPT_MAP = {
  '⁰': '0', '¹': '1', '²': '2', '³': '3', '⁴': '4',
  '⁵': '5', '⁶': '6', '⁷': '7', '⁸': '8', '⁹': '9', '⁻': '-', '⁺': '+',
};

function readBalancedGroup(src, startIndex, openChar = '{', closeChar = '}') {
  if (src[startIndex] !== openChar) return null;
  let depth = 0;
  for (let i = startIndex; i < src.length; i++) {
    if (src[i] === openChar) depth++;
    else if (src[i] === closeChar) {
      depth--;
      if (depth === 0) return { content: src.slice(startIndex + 1, i), end: i + 1 };
    }
  }
  return null;
}

/** Normalize LaTeX & Unicode math into clean parser-friendly source. */
export function normalizeMathSource(raw) {
  let s = String(raw || '').trim();
  if (!s) return '';

  // Strip LaTeX spacing/sizing directives
  s = s
    .replace(/\\left\s*/g, '')
    .replace(/\\right\s*/g, '')
    .replace(/\\,|\\;|\\:|\\!|\\quad|\\qquad|\\ /g, ' ')
    .replace(/\\\{/g, '{')
    .replace(/\\\}/g, '}')
    .replace(/\\cdot|\\times/g, '*')
    .replace(/\\div/g, '/')
    .replace(/\\leq(?![a-zA-Z])|\\le(?![a-zA-Z])/g, '<=')
    .replace(/\\geq(?![a-zA-Z])|\\ge(?![a-zA-Z])/g, '>=')
    .replace(/\\neq(?![a-zA-Z])|\\ne(?![a-zA-Z])/g, '!=')
    .replace(/\\pi(?![a-zA-Z])/g, ' pi ')
    .replace(/\\theta(?![a-zA-Z])/g, ' theta ')
    .replace(/\\phi(?![a-zA-Z])|\\varphi(?![a-zA-Z])/g, ' phi ')
    .replace(/\\tau(?![a-zA-Z])/g, ' tau ')
    .replace(/\\infty(?![a-zA-Z])/g, ' inf ')
    .replace(/\\int(?![a-zA-Z])/g, '∫')
    .replace(/\\sum(?![a-zA-Z])/g, 'Σ')
    .replace(/\\prod(?![a-zA-Z])/g, 'Π')
    .replace(/\\partial(?![a-zA-Z])/g, '∂')
    .replace(/\\(sin|cos|tan|csc|sec|cot|arcsin|arccos|arctan|asin|acos|atan|sinh|cosh|tanh|ln|log|exp|abs|floor|ceil|min|max|mod)(?![a-zA-Z])/g, ' $1 ')
    .replace(/[−–—]/g, '-')
    .replace(/[×·]/g, '*')
    .replace(/÷/g, '/')
    .replace(/≤/g, '<=')
    .replace(/≥/g, '>=')
    .replace(/≠/g, '!=')
    .replace(/π/g, ' pi ')
    .replace(/θ/g, ' theta ')
    .replace(/φ/g, ' phi ')
    .replace(/τ/g, ' tau ')
    .replace(/∞/g, ' inf ')
    .replace(/√\s*\(/g, 'sqrt(')
    .replace(/√([0-9]+(?:\.[0-9]+)?|[a-zA-Z]+)/g, 'sqrt($1)');

  // Replace Unicode superscripts (e.g. x² -> x^(2))
  s = s.replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹⁻⁺]+/g, match => {
    const digits = [...match].map(ch => SUPERSCRIPT_MAP[ch] || '').join('');
    return `^(${digits})`;
  });

  // Expand \frac{...}{...} and \sqrt[n]{...} / \sqrt{...} iteratively (handles nesting)
  for (let pass = 0; pass < 16; pass++) {
    let changed = false;

    const fracIdx = s.indexOf('\\frac');
    if (fracIdx >= 0) {
      let pos = fracIdx + 5;
      while (pos < s.length && /\s/.test(s[pos])) pos++;
      const num = readBalancedGroup(s, pos);
      if (num) {
        let pos2 = num.end;
        while (pos2 < s.length && /\s/.test(s[pos2])) pos2++;
        const den = readBalancedGroup(s, pos2);
        if (den) {
          const nTrim = num.content.trim();
          const dTrim = den.content.trim();
          // Recognize \frac{d}{dx}, \frac{d^2}{dx^2}, \frac{\partial}{\partial x}
          const derivMatch = nTrim.match(/^(?:d|∂)(?:\^(\d+))?$/) && dTrim.match(/^(?:d|∂)\s*([a-zA-Z_][a-zA-Z0-9_]*)(?:\^(\d+))?$/);
          let replacement;
          if (derivMatch) {
            const ord = nTrim.match(/\^(\d+)$/)?.[1] || dTrim.match(/\^(\d+)$/)?.[1] || '1';
            const vMatch = dTrim.match(/^(?:d|∂)\s*([a-zA-Z_][a-zA-Z0-9_]*)/);
            const vName = vMatch ? vMatch[1] : 'x';
            replacement = Number(ord) > 1 ? ` d^${ord}/d${vName}^${ord} ` : ` d/d${vName} `;
          } else {
            replacement = `((${nTrim})/(${dTrim}))`;
          }
          s = s.slice(0, fracIdx) + replacement + s.slice(den.end);
          changed = true;
        }
      }
    }

    const sqrtIdx = s.indexOf('\\sqrt');
    if (sqrtIdx >= 0) {
      let pos = sqrtIdx + 5;
      while (pos < s.length && /\s/.test(s[pos])) pos++;
      let rootOrder = null;
      if (s[pos] === '[') {
        const ordGrp = readBalancedGroup(s, pos, '[', ']');
        if (ordGrp) {
          rootOrder = ordGrp.content;
          pos = ordGrp.end;
          while (pos < s.length && /\s/.test(s[pos])) pos++;
        }
      }
      const arg = readBalancedGroup(s, pos);
      if (arg) {
        const repl = rootOrder ? `nthroot((${arg.content}), (${rootOrder}))` : `sqrt(${arg.content})`;
        s = s.slice(0, sqrtIdx) + repl + s.slice(arg.end);
        changed = true;
      }
    }

    if (!changed) break;
  }

  // Convert ^{...} to ^(...) when it's an exponent (not preceded by ∫, Σ, Π, _)
  let out = '';
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '^' && s[i + 1] === '{') {
      const grp = readBalancedGroup(s, i + 1);
      if (grp) {
        out += `^(${grp.content})`;
        i = grp.end - 1;
        continue;
      }
    }
    out += s[i];
  }
  return out.trim();
}

function tokenize(source) {
  const tokens = [];
  let i = 0;
  const len = source.length;

  while (i < len) {
    const ch = source[i];
    if (/\s/.test(ch)) { i++; continue; }

    // Numbers
    if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(source[i + 1] || ''))) {
      let start = i;
      while (i < len && /[0-9]/.test(source[i])) i++;
      if (source[i] === '.' && source[i + 1] !== '.') {
        i++;
        while (i < len && /[0-9]/.test(source[i])) i++;
      }
      if ((source[i] === 'e' || source[i] === 'E') && /[0-9+-]/.test(source[i + 1] || '')) {
        const expStart = i;
        i++;
        if (source[i] === '+' || source[i] === '-') i++;
        if (/[0-9]/.test(source[i] || '')) {
          while (i < len && /[0-9]/.test(source[i])) i++;
        } else {
          i = expStart;
        }
      }
      tokens.push({ type: 'number', value: Number(source.slice(start, i)), raw: source.slice(start, i), pos: start });
      continue;
    }

    // Ellipsis range operators
    if (source.startsWith('...', i)) { tokens.push({ type: 'op', value: '...', pos: i }); i += 3; continue; }
    if (source.startsWith('..', i)) { tokens.push({ type: 'op', value: '..', pos: i }); i += 2; continue; }

    // Two-character operators
    const two = source.slice(i, i + 2);
    if (['<=', '>=', '!=', '==', '&&', '||'].includes(two)) {
      tokens.push({ type: 'op', value: two, pos: i });
      i += 2;
      continue;
    }

    // Calculus unicode operators
    if (ch === '∫' || ch === 'Σ' || ch === 'Π' || ch === '∂') {
      tokens.push({ type: 'calc', value: ch, pos: i });
      i++;
      continue;
    }

    // Identifiers
    if (/[a-zA-Z_]/.test(ch)) {
      let start = i;
      while (i < len && /[a-zA-Z0-9_]/.test(source[i])) i++;
      const word = source.slice(start, i);
      tokens.push({ type: 'ident', value: word, pos: start });
      continue;
    }

    // Punctuation & single-character operators
    if ('+-*/^%!=<>()[]{},:?|\''.includes(ch)) {
      tokens.push({ type: 'punc', value: ch, pos: i });
      i++;
      continue;
    }

    throw new SyntaxError(ui("인식할 수 없는 기호 '{v0}' (위치 {v1})", { v0: ch, v1: i + 1 }));
  }

  tokens.push({ type: 'eof', value: '', pos: len });
  return tokens;
}

class Parser {
  constructor(tokens, source) {
    this.tokens = tokens;
    this.source = source;
    this.pos = 0;
  }

  peek(offset = 0) {
    return this.tokens[Math.min(this.pos + offset, this.tokens.length - 1)];
  }

  next() {
    const tok = this.peek();
    if (this.pos < this.tokens.length - 1) this.pos++;
    return tok;
  }

  is(type, value) {
    const t = this.peek();
    return t.type === type && (value === undefined || t.value === value);
  }

  match(type, value) {
    if (this.is(type, value)) {
      this.next();
      return true;
    }
    return false;
  }

  expect(type, value) {
    const t = this.peek();
    if (t.type !== type || (value !== undefined && t.value !== value)) {
      throw new SyntaxError(ui("'{v0}' 기호가 필요하지만 '{v1}'이(가) 나왔습니다.", { v0: value ?? type, v1: t.value || ui('끝') }));
    }
    return this.next();
  }

  /** Split implicit multiplication check: does next token start a factor? */
  canStartImplicitMul() {
    const t = this.peek();
    if (t.type === 'number') return false;
    if (t.type === 'ident' && !RESERVED_KEYWORDS.has(t.value)) return true;
    if (t.type === 'punc' && (t.value === '(' || t.value === '{')) return true;
    if (t.type === 'calc') return true;
    return false;
  }

  /** Check if current position is a Leibniz derivative operator: d/dx, d^2/dx^2, ∂/∂x */
  matchLeibnizDeriv() {
    const save = this.pos;
    const t0 = this.peek(0);
    const isD = (t0.type === 'ident' && t0.value === 'd') || (t0.type === 'calc' && t0.value === '∂');
    if (!isD) return null;
    this.next();

    let order = 1;
    if (this.match('punc', '^')) {
      if (this.is('number') && Number.isInteger(this.peek().value) && this.peek().value >= 1 && this.peek().value <= 6) {
        order = this.next().value;
      } else {
        this.pos = save;
        return null;
      }
    }

    if (!this.match('punc', '/')) {
      this.pos = save;
      return null;
    }

    // Expect `dx` or `d x` or `∂x` or `∂ x`
    let varName = '';
    const td = this.peek();
    if (td.type === 'calc' && td.value === '∂') {
      this.next();
      if (!this.is('ident')) { this.pos = save; return null; }
      varName = this.next().value;
    } else if (td.type === 'ident' && td.value === 'd') {
      this.next();
      if (!this.is('ident')) { this.pos = save; return null; }
      varName = this.next().value;
    } else if (td.type === 'ident' && td.value.length >= 2 && td.value[0] === 'd') {
      varName = this.next().value.slice(1);
    } else {
      this.pos = save;
      return null;
    }

    if (order > 1 && this.match('punc', '^')) {
      if (this.is('number')) this.next();
    }
    return { varName, order };
  }

  /** Parse subscript/superscript bound on ∫, Σ, Π: e.g. _0^pi or _{0}^{pi} or _(0)^(pi) */
  parseBoundAtom() {
    if (this.match('punc', '(')) {
      const expr = this.parseExpr(true);
      this.expect('punc', ')');
      return expr;
    }
    if (this.match('punc', '{')) {
      const expr = this.parseExpr(true);
      this.expect('punc', '}');
      return expr;
    }
    if (this.match('punc', '-')) {
      return { type: 'Unary', op: '-', arg: this.parseBoundAtom() };
    }
    if (this.is('number')) {
      return { type: 'Number', value: this.next().value };
    }
    if (this.is('ident')) {
      return { type: 'Symbol', name: this.next().value };
    }
    throw new SyntaxError(ui('적분/합계 경계 식이 올바르지 않습니다.'));
  }

  parseStatement() {
    if (this.is('eof')) return null;

    // 1. Check function definition: `f(x) = expr` or `g(x, y) = expr`
    const save = this.pos;
    if (this.is('ident') && !RESERVED_KEYWORDS.has(this.peek().value) && !KNOWN_FUNCTIONS.has(this.peek().value)) {
      const name = this.next().value;
      if (this.match('punc', '(')) {
        const params = [];
        let validParams = true;
        if (!this.is('punc', ')')) {
          do {
            if (!this.is('ident') || RESERVED_KEYWORDS.has(this.peek().value)) { validParams = false; break; }
            params.push(this.next().value);
          } while (this.match('punc', ','));
        }
        if (validParams && params.length > 0 && params.length <= 4 && this.match('punc', ')') && this.match('punc', '=')) {
          const { body, restriction } = this.parseBodyWithOptionalRestriction();
          this.expect('eof');
          return { kind: 'func_def', name, params, expr: body, restriction };
        }
      }
      this.pos = save;
    }

    // 2. Parse left-hand expression (without consuming top-level `=` or comparison)
    const lhs = this.parseAddSub();

    // Check top-level equality `=`
    if (this.match('punc', '=')) {
      const { body: rhs, restriction } = this.parseBodyWithOptionalRestriction();
      this.expect('eof');
      if (lhs.type === 'Symbol') {
        if (lhs.name === 'y') return { kind: 'explicit_y', expr: rhs, restriction };
        if (lhs.name === 'x') return { kind: 'explicit_x', expr: rhs, restriction };
        if (lhs.name === 'z') return { kind: 'explicit_z', expr: rhs, restriction };
        if (lhs.name === 'r') return { kind: 'polar', expr: rhs, restriction };
        if (!hasFreeCoordinateVar(rhs)) {
          return { kind: 'assign', name: lhs.name, expr: rhs, restriction };
        }
      }
      return { kind: 'implicit', lhs, rhs, restriction };
    }

    // Check top-level inequality `<`, `<=`, `>`, `>=` (including chained `a < y < b`!)
    if (this.isComparisonOp(false)) {
      const parts = [lhs];
      const ops = [];
      while (this.isComparisonOp(false)) {
        ops.push(this.next().value);
        parts.push(this.parseAddSub());
      }
      const restriction = this.parseOptionalTrailingRestriction();
      this.expect('eof');
      return { kind: 'inequality', parts, ops, restriction };
    }

    // Check if there was a ternary or logical expression at top level
    this.pos = save;
    const { body, restriction } = this.parseBodyWithOptionalRestriction();
    this.expect('eof');

    if (body.type === 'Tuple') {
      if (body.items.length === 2) return { kind: 'tuple2', x: body.items[0], y: body.items[1], restriction };
      if (body.items.length === 3) return { kind: 'tuple3', x: body.items[0], y: body.items[1], z: body.items[2], restriction };
    }
    return { kind: 'expr', expr: body, restriction };
  }

  parseBodyWithOptionalRestriction() {
    const body = this.parseExpr(false);
    const restriction = this.parseOptionalTrailingRestriction();
    return { body, restriction };
  }

  parseOptionalTrailingRestriction() {
    if (!this.is('punc', '{')) return null;
    // Only treat `{...}` as a trailing restriction if it has no `:` (or is a domain guard)
    const save = this.pos;
    this.next(); // consume '{'
    const cond = this.parseExpr(true);
    if (this.match('punc', '}')) {
      return cond;
    }
    this.pos = save;
    return null;
  }

  isComparisonOp(allowSingleEq) {
    const t = this.peek();
    if (t.type === 'op' && ['<=', '>=', '==', '!='].includes(t.value)) return true;
    if (t.type === 'punc' && (t.value === '<' || t.value === '>')) return true;
    if (allowSingleEq && t.type === 'punc' && t.value === '=') return true;
    return false;
  }

  parseExpr(allowSingleEq = true) {
    return this.parseTernary(allowSingleEq);
  }

  parseTernary(allowSingleEq) {
    const cond = this.parseLogicalOr(allowSingleEq);
    if (this.match('punc', '?')) {
      const thenExpr = this.parseExpr(true);
      this.expect('punc', ':');
      const elseExpr = this.parseExpr(allowSingleEq);
      return { type: 'Piecewise', branches: [{ cond, expr: thenExpr }], fallback: elseExpr };
    }
    return cond;
  }

  parseLogicalOr(allowSingleEq) {
    let left = this.parseLogicalAnd(allowSingleEq);
    while (this.match('op', '||') || this.match('ident', 'or')) {
      const right = this.parseLogicalAnd(allowSingleEq);
      left = { type: 'Logical', op: 'or', left, right };
    }
    return left;
  }

  parseLogicalAnd(allowSingleEq) {
    let left = this.parseLogicalNot(allowSingleEq);
    while (this.match('op', '&&') || this.match('ident', 'and')) {
      const right = this.parseLogicalNot(allowSingleEq);
      left = { type: 'Logical', op: 'and', left, right };
    }
    return left;
  }

  parseLogicalNot(allowSingleEq) {
    if (this.match('ident', 'not') || this.match('punc', '!')) {
      return { type: 'Unary', op: 'not', arg: this.parseLogicalNot(allowSingleEq) };
    }
    return this.parseComparison(allowSingleEq);
  }

  parseComparison(allowSingleEq) {
    const first = this.parseAddSub();
    if (!this.isComparisonOp(allowSingleEq)) return first;
    const parts = [first];
    const ops = [];
    while (this.isComparisonOp(allowSingleEq)) {
      const rawOp = this.next().value;
      ops.push(rawOp === '=' ? '==' : rawOp);
      parts.push(this.parseAddSub());
    }
    if (ops.length === 1) {
      return { type: 'Compare', op: ops[0], left: parts[0], right: parts[1] };
    }
    return { type: 'ChainedCompare', parts, ops };
  }

  parseAddSub() {
    let left = this.parseMulDiv();
    while (this.is('punc', '+') || this.is('punc', '-')) {
      const op = this.next().value;
      const right = this.parseMulDiv();
      left = { type: 'Binary', op, left, right };
    }
    return left;
  }

  parseMulDiv() {
    let left = this.parseUnary();
    while (true) {
      if (this.is('punc', '*') || this.is('punc', '/') || this.is('punc', '%')) {
        const op = this.next().value;
        const right = this.parseUnary();
        left = { type: 'Binary', op, left, right };
      } else if (this.canStartImplicitMul()) {
        // Stop implicit multiplication before a trailing restriction `{...}` if the brace contains a comparison
        if (this.is('punc', '{') && this.looksLikeRestrictionOnly()) break;
        // Stop before differential `dx`, `dt`, `dy`, `dz` inside ∫
        if (this.inIntegralBody && this.isDifferentialToken()) break;
        const right = this.parseUnary();
        left = { type: 'Binary', op: '*', left, right };
      } else {
        break;
      }
    }
    return left;
  }

  looksLikeRestrictionOnly() {
    // Peek inside `{ ... }`: if there's a `:` at depth 1, it's a piecewise expression, NOT a bare restriction.
    let depth = 0;
    for (let i = this.pos; i < this.tokens.length; i++) {
      const t = this.tokens[i];
      if (t.type === 'punc' && t.value === '{') depth++;
      else if (t.type === 'punc' && t.value === '}') {
        depth--;
        if (depth === 0) return i === this.tokens.length - 2; // only at very end of statement!
      } else if (depth === 1 && t.type === 'punc' && t.value === ':') {
        return false;
      }
    }
    return false;
  }

  isDifferentialToken() {
    const t = this.peek();
    if (t.type === 'ident' && t.value.length === 2 && t.value[0] === 'd' && /[a-zA-Z]/.test(t.value[1])) {
      return true;
    }
    if (t.type === 'ident' && t.value === 'd' && this.peek(1).type === 'ident' && this.peek(1).value.length === 1) {
      return true;
    }
    return false;
  }

  parseUnary() {
    // Leibniz derivative: d/dx(expr) or d/dx expr or ∂/∂x(expr)
    const deriv = this.matchLeibnizDeriv();
    if (deriv) {
      let body;
      if (this.match('punc', '(')) {
        body = this.parseExpr(true);
        this.expect('punc', ')');
      } else {
        body = this.parseUnary();
      }
      return { type: 'Deriv', expr: body, varName: deriv.varName, order: deriv.order };
    }

    // Unicode/LaTeX Integral: ∫_{a}^{b} body dx  OR  ∫(expr, x, a, b)
    if (this.match('calc', '∫')) {
      return this.parseIntegralOperator();
    }

    // Unicode/LaTeX Sum / Product: Σ_{k=a}^{b} body, Π_{k=a}^{b} body
    if (this.is('calc', 'Σ') || this.is('calc', 'Π')) {
      const kind = this.next().value === 'Σ' ? 'Sum' : 'Prod';
      return this.parseBigOperator(kind);
    }

    if (this.match('punc', '-')) {
      return { type: 'Unary', op: '-', arg: this.parseUnary() };
    }
    if (this.match('punc', '+')) {
      return this.parseUnary();
    }
    return this.parsePower();
  }

  parseIntegralOperator() {
    // Form 1: ∫(expr, x, a, b)
    if (this.match('punc', '(')) {
      const args = this.parseArgList(')');
      if (args.length !== 4 || args[1].type !== 'Symbol') {
        throw new SyntaxError(ui('적분은 ∫(수식, 변수, 하한, 상한) 형식이어야 합니다.'));
      }
      return { type: 'Integral', expr: args[0], varName: args[1].name, lower: args[2], upper: args[3] };
    }

    // Form 2: ∫_a^b body dx  or  ∫_{a}^{b} body dx
    let lower = null;
    let upper = null;
    for (let k = 0; k < 2; k++) {
      if (this.is('ident') && this.peek().value.startsWith('_')) {
        // Handle tokenizer gluing `_0` into identifier `_0` or `_a`
        const rawSub = this.next().value.slice(1);
        if (rawSub) {
          lower = /^[0-9.]+$/.test(rawSub) ? { type: 'Number', value: Number(rawSub) } : { type: 'Symbol', name: rawSub };
        } else {
          lower = this.parseBoundAtom();
        }
      } else if (this.match('punc', '^')) {
        upper = this.parseBoundAtom();
      }
    }
    if (!lower || !upper) {
      throw new SyntaxError(ui('정적분 기호(∫)에는 하한과 상한(예: ∫_0^pi sin(x) dx)이 필요합니다.'));
    }

    const prevInInt = this.inIntegralBody;
    this.inIntegralBody = true;
    let body;
    try {
      body = this.parseAddSub();
    } finally {
      this.inIntegralBody = prevInInt;
    }

    let varName = 'x';
    if (this.isDifferentialToken()) {
      const tok = this.next();
      varName = tok.value === 'd' ? this.next().value : tok.value.slice(1);
    } else if (this.match('punc', ',')) {
      if (this.is('ident')) varName = this.next().value;
    }
    return { type: 'Integral', expr: body, varName, lower, upper };
  }

  parseBigOperator(nodeType) {
    // Form 1: Σ(expr, k, a, b)
    if (this.match('punc', '(')) {
      const args = this.parseArgList(')');
      if (args.length !== 4 || args[1].type !== 'Symbol') {
        throw new SyntaxError(ui(nodeType === 'Sum' ? '합계(Σ)는 (수식, 변수, 시작, 끝) 형식이어야 합니다.' : '곱(Π)은 (수식, 변수, 시작, 끝) 형식이어야 합니다.'));
      }
      return { type: nodeType, expr: args[0], varName: args[1].name, lower: args[2], upper: args[3] };
    }

    let varName = 'k';
    let lower = null;
    let upper = null;
    for (let k = 0; k < 2; k++) {
      if (this.is('ident') && this.peek().value.startsWith('_')) {
        const subTok = this.next().value.slice(1);
        if (subTok) {
          if (this.match('punc', '=')) {
            varName = subTok;
            lower = this.parseBoundAtom();
          } else {
            lower = /^[0-9.]+$/.test(subTok) ? { type: 'Number', value: Number(subTok) } : { type: 'Symbol', name: subTok };
          }
        } else if (this.match('punc', '{') || this.match('punc', '(')) {
          const close = this.tokens[this.pos - 1].value === '{' ? '}' : ')';
          if (this.is('ident') && this.peek(1).type === 'punc' && this.peek(1).value === '=') {
            varName = this.next().value;
            this.next(); // '='
          }
          lower = this.parseExpr(true);
          this.expect('punc', close);
        }
      } else if (this.match('punc', '^')) {
        upper = this.parseBoundAtom();
      }
    }
    if (!lower || !upper) {
      throw new SyntaxError(ui(nodeType === 'Sum' ? '합계(Σ)에는 시작과 끝 범위(예: Σ_{k=1}^{10} k^2)가 필요합니다.' : '곱(Π)에는 시작과 끝 범위(예: Π_{k=1}^{5} k)가 필요합니다.'));
    }
    const body = this.parseMulDiv();
    return { type: nodeType, expr: body, varName, lower, upper };
  }

  parsePower() {
    const base = this.parsePostfix();
    if (this.match('punc', '^')) {
      // Right-associative; unary minus allowed in exponent: e^-x, 2^-3
      const exp = this.parseUnary();
      return { type: 'Binary', op: '^', left: base, right: exp };
    }
    return base;
  }

  parsePostfix() {
    let node = this.parsePrimary();
    while (true) {
      // Prime derivative notation: f'(x), f''(x), f'''(x)
      if (node.type === 'Symbol' && this.is('punc', '\'')) {
        let order = 0;
        while (this.match('punc', '\'')) order++;
        if (order > 4) throw new SyntaxError(ui('고계 미분은 4계 도함수까지 지원합니다.'));
        if (this.match('punc', '(')) {
          const args = this.parseArgList(')');
          node = { type: 'PrimeCall', name: node.name, order, args };
          continue;
        }
        node = { type: 'PrimeCall', name: node.name, order, args: [{ type: 'Symbol', name: 'x' }] };
        continue;
      }

      // Function call: f(a, b) — distinguish built-ins & non-coordinate identifiers from implicit mul like x(x+1)
      if (node.type === 'Symbol' && this.is('punc', '(') && !COORD_VARS.has(node.name)) {
        this.next();
        const args = this.parseArgList(')');
        node = this.buildCallNode(node.name, args);
        continue;
      }

      // Array indexing / filtering: L[1], L[L > 0]
      if (this.match('punc', '[')) {
        const index = this.parseExpr(true);
        this.expect('punc', ']');
        node = { type: 'Index', target: node, index };
        continue;
      }

      // Factorial: n! (note: `!=` is tokenized as `op`, so `punc` `!` here is factorial)
      if (this.match('punc', '!')) {
        node = { type: 'Call', name: 'factorial', args: [node] };
        continue;
      }

      break;
    }
    return node;
  }

  buildCallNode(name, args) {
    if (name === 'diff' || name === 'derivative') {
      if (args.length < 2 || args.length > 3 || args[1].type !== 'Symbol') {
        throw new SyntaxError(ui('diff(수식, 변수[, 차수]) 형식으로 입력해주세요.'));
      }
      let order = 1;
      if (args.length === 3) {
        if (args[2].type !== 'Number' || !Number.isInteger(args[2].value) || args[2].value < 1 || args[2].value > 4) {
          throw new SyntaxError(ui('미분 차수는 1~4 사이의 정수여야 합니다.'));
        }
        order = args[2].value;
      }
      return { type: 'Deriv', expr: args[0], varName: args[1].name, order };
    }
    if (name === 'int' || name === 'integrate') {
      if (args.length !== 4 || args[1].type !== 'Symbol') {
        throw new SyntaxError(ui('int(수식, 변수, 하한, 상한) 형식으로 입력해주세요.'));
      }
      return { type: 'Integral', expr: args[0], varName: args[1].name, lower: args[2], upper: args[3] };
    }
    if ((name === 'sum' || name === 'prod') && args.length === 4 && args[1].type === 'Symbol') {
      return { type: name === 'sum' ? 'Sum' : 'Prod', expr: args[0], varName: args[1].name, lower: args[2], upper: args[3] };
    }
    return { type: 'Call', name, args };
  }

  parseArgList(closeChar) {
    const args = [];
    if (!this.is('punc', closeChar)) {
      do {
        args.push(this.parseExpr(true));
      } while (this.match('punc', ','));
    }
    this.expect('punc', closeChar);
    return args;
  }

  parsePrimary() {
    const t = this.peek();

    if (t.type === 'number') {
      this.next();
      return { type: 'Number', value: t.value };
    }

    if (t.type === 'ident') {
      if (RESERVED_KEYWORDS.has(t.value)) {
        throw new SyntaxError(ui("예약어 '{v0}'는 여기서 사용할 수 없습니다.", { v0: t.value }));
      }
      this.next();
      return { type: 'Symbol', name: t.value };
    }

    // Parenthesized expression or tuple `(x, y)` / `(x, y, z)`
    if (this.match('punc', '(')) {
      const first = this.parseExpr(true);
      if (this.match('punc', ',')) {
        const items = [first];
        do {
          items.push(this.parseExpr(true));
        } while (this.match('punc', ','));
        this.expect('punc', ')');
        return { type: 'Tuple', items };
      }
      this.expect('punc', ')');
      return first;
    }

    // Absolute value: |expr|
    if (this.match('punc', '|')) {
      const inner = this.parseExpr(true);
      this.expect('punc', '|');
      return { type: 'Call', name: 'abs', args: [inner] };
    }

    // Array / List / Range / List Comprehension: [...]
    if (this.match('punc', '[')) {
      return this.parseListLiteral();
    }

    // Piecewise / Conditional braces: {c1: e1, c2: e2, default}
    if (this.match('punc', '{')) {
      return this.parsePiecewise();
    }

    throw new SyntaxError(ui("수식이 예기치 않게 '{v0}'에서 중단되었습니다.", { v0: t.value || ui('끝') }));
  }

  parseListLiteral() {
    if (this.match('punc', ']')) {
      return { type: 'List', items: [] };
    }
    const first = this.parseExpr(true);

    // List comprehension: [expr for v = iterable]
    if (this.match('ident', 'for')) {
      const varTok = this.expect('ident');
      if (!this.match('punc', '=') && !this.match('ident', 'in')) {
        throw new SyntaxError(ui('배열 조건제시법은 [수식 for 변수 = 배열] 형식이어야 합니다.'));
      }
      const iterStart = this.parseExpr(true);
      let iterable = iterStart;
      if (this.match('op', '...') || this.match('op', '..')) {
        const iterEnd = this.parseExpr(true);
        iterable = { type: 'Range', start: iterStart, second: null, end: iterEnd };
      }
      this.expect('punc', ']');
      return { type: 'ListComp', expr: first, varName: varTok.value, iterable };
    }

    // Range: [a ... b] or [a .. b]
    if (this.match('op', '...') || this.match('op', '..')) {
      const end = this.parseExpr(true);
      this.expect('punc', ']');
      return { type: 'Range', start: first, second: null, end };
    }

    const items = [first];
    while (this.match('punc', ',')) {
      if (this.is('punc', ']')) break;
      const nextItem = this.parseExpr(true);
      // Step range: [a, b ... c] or [a, b .. c]
      if (items.length === 1 && (this.match('op', '...') || this.match('op', '..'))) {
        const end = this.parseExpr(true);
        this.expect('punc', ']');
        return { type: 'Range', start: first, second: nextItem, end };
      }
      items.push(nextItem);
    }
    this.expect('punc', ']');
    return { type: 'List', items };
  }

  parsePiecewise() {
    const branches = [];
    let fallback = null;
    while (!this.is('punc', '}') && !this.is('eof')) {
      const part = this.parseExpr(true);
      if (this.match('punc', ':')) {
        const val = this.parseExpr(true);
        branches.push({ cond: part, expr: val });
      } else {
        // Either a fallback expression (if we already have branches) or a standalone condition guard `{x > 0}`
        if (branches.length === 0 && !this.is('punc', ',')) {
          branches.push({ cond: part, expr: { type: 'Number', value: 1 } });
        } else {
          fallback = part;
        }
      }
      if (!this.match('punc', ',')) break;
    }
    this.expect('punc', '}');
    return { type: 'Piecewise', branches, fallback };
  }
}

export function collectFreeVars(node, bound = new Set(), out = new Set()) {
  if (!node || typeof node !== 'object') return out;
  switch (node.type) {
    case 'Symbol':
      if (!bound.has(node.name) && !KNOWN_FUNCTIONS.has(node.name) && !['pi', 'e', 'tau', 'inf', 'true', 'false'].includes(node.name)) {
        out.add(node.name);
      }
      break;
    case 'Unary':
      collectFreeVars(node.arg, bound, out);
      break;
    case 'Binary':
    case 'Logical':
    case 'Compare':
      collectFreeVars(node.left, bound, out);
      collectFreeVars(node.right, bound, out);
      break;
    case 'ChainedCompare':
      for (const p of node.parts) collectFreeVars(p, bound, out);
      break;
    case 'Call':
    case 'PrimeCall':
      for (const a of node.args) collectFreeVars(a, bound, out);
      break;
    case 'Tuple':
    case 'List':
      for (const it of node.items) collectFreeVars(it, bound, out);
      break;
    case 'Range':
      collectFreeVars(node.start, bound, out);
      if (node.second) collectFreeVars(node.second, bound, out);
      collectFreeVars(node.end, bound, out);
      break;
    case 'ListComp': {
      collectFreeVars(node.iterable, bound, out);
      const next = new Set(bound);
      next.add(node.varName);
      collectFreeVars(node.expr, next, out);
      break;
    }
    case 'Index':
      collectFreeVars(node.target, bound, out);
      collectFreeVars(node.index, bound, out);
      break;
    case 'Piecewise':
      for (const b of node.branches) {
        collectFreeVars(b.cond, bound, out);
        collectFreeVars(b.expr, bound, out);
      }
      if (node.fallback) collectFreeVars(node.fallback, bound, out);
      break;
    case 'Deriv':
      // Free variable includes varName itself since d/dx(x^2) = 2x still depends on x!
      collectFreeVars(node.expr, bound, out);
      break;
    case 'Integral':
    case 'Sum':
    case 'Prod': {
      collectFreeVars(node.lower, bound, out);
      collectFreeVars(node.upper, bound, out);
      const next = new Set(bound);
      next.add(node.varName);
      collectFreeVars(node.expr, next, out);
      break;
    }
    default:
      break;
  }
  return out;
}

function hasFreeCoordinateVar(ast) {
  const vars = collectFreeVars(ast);
  for (const v of vars) {
    if (COORD_VARS.has(v)) return true;
  }
  return false;
}

export function parseMathStatement(raw) {
  const normalized = normalizeMathSource(raw);
  if (!normalized) return null;
  const tokens = tokenize(normalized);
  const parser = new Parser(tokens, normalized);
  return parser.parseStatement();
}

export function parseMathExpression(raw) {
  const normalized = normalizeMathSource(raw);
  if (!normalized) return null;
  const tokens = tokenize(normalized);
  const parser = new Parser(tokens, normalized);
  const expr = parser.parseExpr(true);
  parser.expect('eof');
  return expr;
}
