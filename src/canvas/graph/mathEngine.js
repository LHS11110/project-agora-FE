/**
 * Mathematical evaluation, symbolic differentiation, adaptive Gauss-Kronrod
 * numerical integration, array/list broadcasting, and piecewise conditional engine.
 */

import { collectFreeVars, parseMathStatement } from './mathParser.js';
import { ui } from '../../i18n/locale.js';

const MAX_LIST_LENGTH = 2048;
const MAX_LOOP_ITERATIONS = 4096;
const MAX_CALL_DEPTH = 24;
const MAX_INTEGRAL_DEPTH = 9;

// 15-point Gauss-Kronrod quadrature nodes & weights on [-1, 1]
const GK15_X = [
  0.0,
  0.20778495500789848,
  0.4058451513773972,
  0.5860872354676911,
  0.7415311855993945,
  0.8648644233597691,
  0.9491079123427585,
  0.9914553711208126,
];
const GK15_WK = [
  0.20948214108472782,
  0.20443294007529889,
  0.19035057806478542,
  0.1690047266392679,
  0.14065325971552592,
  0.10479001032225018,
  0.06309209262997856,
  0.022935322010529224,
];
const GK15_WG = [
  0.4179591836734694,
  0.0,
  0.3818300505051189,
  0.0,
  0.27970539148927664,
  0.0,
  0.1294849661688697,
  0.0,
];

const CONSTANTS = {
  pi: Math.PI,
  e: Math.E,
  tau: Math.PI * 2,
  inf: Infinity,
  true: 1,
  false: 0,
};

// Lanczos approximation for Gamma(z)
function gammaFn(z) {
  if (!Number.isFinite(z)) return NaN;
  if (z < 0.5) return Math.PI / (Math.sin(Math.PI * z) * gammaFn(1 - z));
  z -= 1;
  const g = 7;
  const p = [
    0.99999999999980993, 676.5203681218851, -1259.1392167224028,
    771.32342877765313, -176.61502916214059, 12.507343278686905,
    -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7,
  ];
  let x = p[0];
  for (let i = 1; i < p.length; i++) x += p[i] / (z + i);
  const t = z + g + 0.5;
  return Math.sqrt(2 * Math.PI) * Math.pow(t, z + 0.5) * Math.exp(-t) * x;
}

function erfFn(x) {
  const sign = x < 0 ? -1 : 1;
  const ax = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * ax);
  const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-ax * ax);
  return sign * y;
}

function factorialFn(n) {
  if (!Number.isFinite(n)) return NaN;
  if (n < 0 && Number.isInteger(n)) return NaN;
  if (Number.isInteger(n) && n >= 0 && n <= 170) {
    let r = 1;
    for (let i = 2; i <= n; i++) r *= i;
    return r;
  }
  return gammaFn(n + 1);
}

function gcdFn(a, b) {
  a = Math.abs(Math.round(a));
  b = Math.abs(Math.round(b));
  while (b !== 0) { const t = a % b; a = b; b = t; }
  return a;
}

/** Tagged point tuple value so lists of points `[(t, t^2) for t = [1..5]]` work cleanly. */
export function makePointValue(coords) {
  return { __point: true, coords };
}
export function isPointValue(v) {
  return Boolean(v && typeof v === 'object' && v.__point === true);
}

// ---------- AST Simplification & Symbolic Differentiation ----------

const NUM = value => ({ type: 'Number', value });
const isNum = (n, val) => n && n.type === 'Number' && (val === undefined || n.value === val);

export function simplifyAst(node) {
  if (!node || typeof node !== 'object') return node;
  switch (node.type) {
    case 'Unary': {
      const arg = simplifyAst(node.arg);
      if (node.op === '-' && isNum(arg)) return NUM(-arg.value);
      if (node.op === '-' && arg.type === 'Unary' && arg.op === '-') return arg.arg;
      return { ...node, arg };
    }
    case 'Binary': {
      const l = simplifyAst(node.left);
      const r = simplifyAst(node.right);
      if (isNum(l) && isNum(r)) {
        const v = applyScalarBinary(node.op, l.value, r.value);
        if (Number.isFinite(v)) return NUM(v);
      }
      if (node.op === '+') {
        if (isNum(l, 0)) return r;
        if (isNum(r, 0)) return l;
      } else if (node.op === '-') {
        if (isNum(r, 0)) return l;
        if (isNum(l, 0)) return simplifyAst({ type: 'Unary', op: '-', arg: r });
      } else if (node.op === '*') {
        if (isNum(l, 0) || isNum(r, 0)) return NUM(0);
        if (isNum(l, 1)) return r;
        if (isNum(r, 1)) return l;
        if (isNum(l, -1)) return simplifyAst({ type: 'Unary', op: '-', arg: r });
        if (isNum(r, -1)) return simplifyAst({ type: 'Unary', op: '-', arg: l });
      } else if (node.op === '/') {
        if (isNum(l, 0)) return NUM(0);
        if (isNum(r, 1)) return l;
      } else if (node.op === '^') {
        if (isNum(r, 0)) return NUM(1);
        if (isNum(r, 1)) return l;
        if (isNum(l, 0)) return NUM(0);
        if (isNum(l, 1)) return NUM(1);
      }
      return { type: 'Binary', op: node.op, left: l, right: r };
    }
    case 'Call':
      return { ...node, args: node.args.map(simplifyAst) };
    case 'Piecewise':
      return {
        type: 'Piecewise',
        branches: node.branches.map(b => ({ cond: simplifyAst(b.cond), expr: simplifyAst(b.expr) })),
        fallback: node.fallback ? simplifyAst(node.fallback) : null,
      };
    default:
      return node;
  }
}

function substituteVar(node, varName, replacement) {
  if (!node || typeof node !== 'object') return node;
  switch (node.type) {
    case 'Symbol':
      return node.name === varName ? replacement : node;
    case 'Unary':
      return { ...node, arg: substituteVar(node.arg, varName, replacement) };
    case 'Binary':
    case 'Logical':
    case 'Compare':
      return { ...node, left: substituteVar(node.left, varName, replacement), right: substituteVar(node.right, varName, replacement) };
    case 'ChainedCompare':
      return { ...node, parts: node.parts.map(p => substituteVar(p, varName, replacement)) };
    case 'Call':
    case 'PrimeCall':
      return { ...node, args: node.args.map(a => substituteVar(a, varName, replacement)) };
    case 'Tuple':
    case 'List':
      return { ...node, items: node.items.map(it => substituteVar(it, varName, replacement)) };
    case 'Range':
      return {
        type: 'Range',
        start: substituteVar(node.start, varName, replacement),
        second: node.second ? substituteVar(node.second, varName, replacement) : null,
        end: substituteVar(node.end, varName, replacement),
      };
    case 'Index':
      return { type: 'Index', target: substituteVar(node.target, varName, replacement), index: substituteVar(node.index, varName, replacement) };
    case 'Piecewise':
      return {
        type: 'Piecewise',
        branches: node.branches.map(b => ({ cond: substituteVar(b.cond, varName, replacement), expr: substituteVar(b.expr, varName, replacement) })),
        fallback: node.fallback ? substituteVar(node.fallback, varName, replacement) : null,
      };
    case 'ListComp':
      return {
        ...node,
        iterable: substituteVar(node.iterable, varName, replacement),
        expr: node.varName === varName ? node.expr : substituteVar(node.expr, varName, replacement),
      };
    case 'Integral':
    case 'Sum':
    case 'Prod':
      return {
        ...node,
        lower: substituteVar(node.lower, varName, replacement),
        upper: substituteVar(node.upper, varName, replacement),
        expr: node.varName === varName ? node.expr : substituteVar(node.expr, varName, replacement),
      };
    case 'Deriv':
      return node.varName === varName ? node : { ...node, expr: substituteVar(node.expr, varName, replacement) };
    default:
      return node;
  }
}

/**
 * Attempt exact symbolic differentiation of `node` with respect to `varName`.
 * Returns a simplified AST, or `null` when numerical differentiation fallback is needed.
 */
export function symbolicDiff(node, varName, funcs = {}, depth = 0) {
  if (!node || depth > 24) return null;
  const bin = (op, left, right) => ({ type: 'Binary', op, left, right });
  const call = (name, ...args) => ({ type: 'Call', name, args });
  const neg = arg => ({ type: 'Unary', op: '-', arg });
  const d = sub => symbolicDiff(sub, varName, funcs, depth + 1);

  switch (node.type) {
    case 'Number':
      return NUM(0);
    case 'Symbol':
      return NUM(node.name === varName ? 1 : 0);
    case 'Unary':
      if (node.op === '-') {
        const da = d(node.arg);
        return da ? simplifyAst(neg(da)) : null;
      }
      return null;
    case 'Binary': {
      const u = node.left;
      const v = node.right;
      const du = d(u);
      const dv = d(v);
      if (!du || !dv) return null;
      switch (node.op) {
        case '+': return simplifyAst(bin('+', du, dv));
        case '-': return simplifyAst(bin('-', du, dv));
        case '*': return simplifyAst(bin('+', bin('*', du, v), bin('*', u, dv)));
        case '/': return simplifyAst(bin('/', bin('-', bin('*', du, v), bin('*', u, dv)), bin('^', v, NUM(2))));
        case '^': {
          if (isNum(dv, 0)) {
            return simplifyAst(bin('*', bin('*', v, bin('^', u, bin('-', v, NUM(1)))), du));
          }
          if (isNum(du, 0)) {
            return simplifyAst(bin('*', bin('*', node, call('ln', u)), dv));
          }
          return simplifyAst(bin('*', node, bin('+', bin('*', dv, call('ln', u)), bin('/', bin('*', v, du), u))));
        }
        default:
          return null;
      }
    }
    case 'Piecewise': {
      const branches = [];
      for (const b of node.branches) {
        const de = d(b.expr);
        if (!de) return null;
        branches.push({ cond: b.cond, expr: de });
      }
      let fallback = null;
      if (node.fallback) {
        fallback = d(node.fallback);
        if (!fallback) return null;
      }
      return simplifyAst({ type: 'Piecewise', branches, fallback });
    }
    case 'Integral': {
      // Fundamental Theorem of Calculus (Leibniz rule when integrand is independent of varName)
      const integrandVars = collectFreeVars(node.expr, new Set([node.varName]));
      if (integrandVars.has(varName)) return null; // Fall back to numerical diff
      const dUpper = d(node.upper);
      const dLower = d(node.lower);
      if (!dUpper || !dLower) return null;
      const atUpper = substituteVar(node.expr, node.varName, node.upper);
      const atLower = substituteVar(node.expr, node.varName, node.lower);
      return simplifyAst(bin('-', bin('*', atUpper, dUpper), bin('*', atLower, dLower)));
    }
    case 'Deriv': {
      const inner = symbolicDiff(node.expr, node.varName, funcs, depth + 1);
      if (!inner) return null;
      let cur = inner;
      for (let i = 1; i < (node.order || 1); i++) {
        cur = symbolicDiff(cur, node.varName, funcs, depth + 1);
        if (!cur) return null;
      }
      return symbolicDiff(cur, varName, funcs, depth + 1);
    }
    case 'Call': {
      // User-defined function expansion via chain rule
      if (funcs[node.name] && node.args.length === funcs[node.name].params.length) {
        const fn = funcs[node.name];
        let body = fn.expr;
        for (let i = 0; i < fn.params.length; i++) {
          body = substituteVar(body, fn.params[i], node.args[i]);
        }
        return symbolicDiff(body, varName, funcs, depth + 1);
      }
      if (node.name === 'if' && node.args.length === 3) {
        const dt = d(node.args[1]);
        const df = d(node.args[2]);
        if (!dt || !df) return null;
        return simplifyAst({ type: 'Call', name: 'if', args: [node.args[0], dt, df] });
      }
      if (node.args.length !== 1) return null;
      const u = node.args[0];
      const du = d(u);
      if (!du) return null;
      let outer;
      switch (node.name) {
        case 'sin': outer = call('cos', u); break;
        case 'cos': outer = neg(call('sin', u)); break;
        case 'tan': outer = bin('/', NUM(1), bin('^', call('cos', u), NUM(2))); break;
        case 'csc': outer = neg(bin('*', call('csc', u), call('cot', u))); break;
        case 'sec': outer = bin('*', call('sec', u), call('tan', u)); break;
        case 'cot': outer = neg(bin('/', NUM(1), bin('^', call('sin', u), NUM(2)))); break;
        case 'asin':
        case 'arcsin': outer = bin('/', NUM(1), call('sqrt', bin('-', NUM(1), bin('^', u, NUM(2))))); break;
        case 'acos':
        case 'arccos': outer = neg(bin('/', NUM(1), call('sqrt', bin('-', NUM(1), bin('^', u, NUM(2)))))); break;
        case 'atan':
        case 'arctan': outer = bin('/', NUM(1), bin('+', NUM(1), bin('^', u, NUM(2)))); break;
        case 'sinh': outer = call('cosh', u); break;
        case 'cosh': outer = call('sinh', u); break;
        case 'tanh': outer = bin('/', NUM(1), bin('^', call('cosh', u), NUM(2))); break;
        case 'exp': outer = call('exp', u); break;
        case 'ln': outer = bin('/', NUM(1), u); break;
        case 'log':
        case 'log10': outer = bin('/', NUM(1), bin('*', u, NUM(Math.LN10))); break;
        case 'log2': outer = bin('/', NUM(1), bin('*', u, NUM(Math.LN2))); break;
        case 'sqrt': outer = bin('/', NUM(1), bin('*', NUM(2), call('sqrt', u))); break;
        case 'cbrt': outer = bin('/', NUM(1), bin('*', NUM(3), bin('^', call('cbrt', u), NUM(2)))); break;
        case 'abs': outer = call('sign', u); break;
        default: return null;
      }
      return simplifyAst(bin('*', outer, du));
    }
    default:
      return null;
  }
}

// ---------- Scalar & Broadcasting Arithmetic Helpers ----------

function applyScalarBinary(op, a, b) {
  switch (op) {
    case '+': return a + b;
    case '-': return a - b;
    case '*': return a * b;
    case '/': return a / b;
    case '%': return ((a % b) + b) % b;
    case '^': return Math.pow(a, b);
    default: return NaN;
  }
}

function applyScalarCompare(op, a, b) {
  if (Number.isNaN(a) || Number.isNaN(b)) return 0;
  switch (op) {
    case '<': return a < b ? 1 : 0;
    case '<=': return a <= b ? 1 : 0;
    case '>': return a > b ? 1 : 0;
    case '>=': return a >= b ? 1 : 0;
    case '==': return Math.abs(a - b) <= 1e-12 ? 1 : 0;
    case '!=': return Math.abs(a - b) > 1e-12 ? 1 : 0;
    default: return 0;
  }
}

function broadcast1(v, fn) {
  if (Array.isArray(v)) {
    const out = new Array(v.length);
    for (let i = 0; i < v.length; i++) out[i] = broadcast1(v[i], fn);
    return out;
  }
  return fn(v);
}

function broadcast2(a, b, fn) {
  const aArr = Array.isArray(a);
  const bArr = Array.isArray(b);
  if (!aArr && !bArr) return fn(a, b);
  if (aArr && bArr) {
    const len = Math.min(a.length, b.length, MAX_LIST_LENGTH);
    const out = new Array(len);
    for (let i = 0; i < len; i++) out[i] = broadcast2(a[i], b[i], fn);
    return out;
  }
  if (aArr) {
    const len = Math.min(a.length, MAX_LIST_LENGTH);
    const out = new Array(len);
    for (let i = 0; i < len; i++) out[i] = broadcast2(a[i], b, fn);
    return out;
  }
  const len = Math.min(b.length, MAX_LIST_LENGTH);
  const out = new Array(len);
  for (let i = 0; i < len; i++) out[i] = broadcast2(a, b[i], fn);
  return out;
}

function broadcastN(args, fn) {
  let maxLen = -1;
  for (const a of args) {
    if (Array.isArray(a)) {
      maxLen = maxLen < 0 ? a.length : Math.min(maxLen, a.length);
    }
  }
  if (maxLen < 0) return fn(...args);
  const len = Math.min(maxLen, MAX_LIST_LENGTH);
  const out = new Array(len);
  const slice = new Array(args.length);
  for (let i = 0; i < len; i++) {
    for (let j = 0; j < args.length; j++) slice[j] = Array.isArray(args[j]) ? args[j][i] : args[j];
    out[i] = fn(...slice);
  }
  return out;
}

function toFlatNumbers(val) {
  if (Array.isArray(val)) return val.flatMap(toFlatNumbers).filter(Number.isFinite);
  return typeof val === 'number' && Number.isFinite(val) ? [val] : [];
}

function applyUnaryFunc(name, x) {
  switch (name) {
    case 'sin': return Math.sin(x);
    case 'cos': return Math.cos(x);
    case 'tan': return Math.tan(x);
    case 'csc': return 1 / Math.sin(x);
    case 'sec': return 1 / Math.cos(x);
    case 'cot': return 1 / Math.tan(x);
    case 'asin':
    case 'arcsin': return Math.asin(x);
    case 'acos':
    case 'arccos': return Math.acos(x);
    case 'atan':
    case 'arctan': return Math.atan(x);
    case 'sinh': return Math.sinh(x);
    case 'cosh': return Math.cosh(x);
    case 'tanh': return Math.tanh(x);
    case 'asinh': return Math.asinh(x);
    case 'acosh': return Math.acosh(x);
    case 'atanh': return Math.atanh(x);
    case 'exp': return Math.exp(x);
    case 'ln': return Math.log(x);
    case 'log':
    case 'log10': return Math.log10(x);
    case 'log2': return Math.log2(x);
    case 'sqrt': return Math.sqrt(x);
    case 'cbrt': return Math.cbrt(x);
    case 'abs': return Math.abs(x);
    case 'sign':
    case 'sgn': return Math.sign(x);
    case 'floor': return Math.floor(x);
    case 'ceil': return Math.ceil(x);
    case 'round': return Math.round(x);
    case 'trunc': return Math.trunc(x);
    case 'factorial': return factorialFn(x);
    case 'gamma': return gammaFn(x);
    case 'erf': return erfFn(x);
    case 'deg': return x * (180 / Math.PI);
    case 'rad': return x * (Math.PI / 180);
    default: return NaN;
  }
}

// ---------- Adaptive Gauss-Kronrod Quadrature ----------

function gaussKronrodRule(fn, a, b) {
  const half = 0.5 * (b - a);
  const mid = 0.5 * (a + b);
  const fMid = fn(mid);
  if (!Number.isFinite(fMid)) return { value: NaN, err: Infinity };

  let resK = GK15_WK[0] * fMid;
  let resG = GK15_WG[0] * fMid;
  for (let i = 1; i < GK15_X.length; i++) {
    const dx = half * GK15_X[i];
    const f1 = fn(mid - dx);
    const f2 = fn(mid + dx);
    if (!Number.isFinite(f1) || !Number.isFinite(f2)) {
      return { value: NaN, err: Infinity };
    }
    const fSum = f1 + f2;
    resK += GK15_WK[i] * fSum;
    if (GK15_WG[i] !== 0) resG += GK15_WG[i] * fSum;
  }
  const value = resK * half;
  const err = Math.abs((resK - resG) * half);
  return { value, err };
}

export function adaptiveIntegrate(fn, a, b, tol = 1e-6, depth = 0) {
  if (!Number.isFinite(a) || !Number.isFinite(b)) return NaN;
  if (a === b) return 0;
  if (a > b) return -adaptiveIntegrate(fn, b, a, tol, depth);

  const { value, err } = gaussKronrodRule(fn, a, b);
  if (Number.isFinite(value) && (err <= tol * Math.max(1, Math.abs(value)) || depth >= MAX_INTEGRAL_DEPTH)) {
    return value;
  }
  if (depth >= MAX_INTEGRAL_DEPTH) {
    // Fallback midpoint composite rule for piecewise/discontinuous regions
    const steps = 16;
    const h = (b - a) / steps;
    let sum = 0;
    for (let i = 0; i < steps; i++) {
      const v = fn(a + (i + 0.5) * h);
      if (Number.isFinite(v)) sum += v;
    }
    return sum * h;
  }
  const mid = 0.5 * (a + b);
  return adaptiveIntegrate(fn, a, mid, tol * 0.5, depth + 1) + adaptiveIntegrate(fn, mid, b, tol * 0.5, depth + 1);
}

/** High-accuracy Richardson-extrapolated numerical derivative (supports orders 1..4). */
function numericalDerivative(fn, x, order = 1) {
  const baseH = Math.max(1e-4, Math.abs(x) * 1e-4);
  if (order === 1) {
    const h = baseH;
    const fm2 = fn(x - 2 * h), fm1 = fn(x - h), fp1 = fn(x + h), fp2 = fn(x + 2 * h);
    if (Number.isFinite(fm2) && Number.isFinite(fm1) && Number.isFinite(fp1) && Number.isFinite(fp2)) {
      return (fm2 - 8 * fm1 + 8 * fp1 - fp2) / (12 * h);
    }
    const f0 = fn(x);
    if (Number.isFinite(fp1) && Number.isFinite(f0)) return (fp1 - f0) / h;
    if (Number.isFinite(fm1) && Number.isFinite(f0)) return (f0 - fm1) / h;
    return NaN;
  }
  const h = Math.max(1e-3, Math.abs(x) * 1e-3);
  return (numericalDerivative(fn, x + h, order - 1) - numericalDerivative(fn, x - h, order - 1)) / (2 * h);
}

// ---------- AST Evaluator ----------

export function evalAst(node, env, scope = Object.create(null), depth = 0) {
  if (!node || depth > MAX_CALL_DEPTH) return NaN;

  switch (node.type) {
    case 'Number':
      return node.value;

    case 'Symbol': {
      if (Object.prototype.hasOwnProperty.call(scope, node.name)) return scope[node.name];
      if (Object.prototype.hasOwnProperty.call(env.vars, node.name)) return env.vars[node.name];
      if (Object.prototype.hasOwnProperty.call(CONSTANTS, node.name)) return CONSTANTS[node.name];
      return NaN;
    }

    case 'Unary': {
      const val = evalAst(node.arg, env, scope, depth + 1);
      if (node.op === '-') return broadcast1(val, v => -v);
      if (node.op === 'not') return broadcast1(val, v => (v ? 0 : 1));
      return NaN;
    }

    case 'Binary': {
      const l = evalAst(node.left, env, scope, depth + 1);
      const r = evalAst(node.right, env, scope, depth + 1);
      return broadcast2(l, r, (a, b) => applyScalarBinary(node.op, a, b));
    }

    case 'Compare': {
      const l = evalAst(node.left, env, scope, depth + 1);
      const r = evalAst(node.right, env, scope, depth + 1);
      return broadcast2(l, r, (a, b) => applyScalarCompare(node.op, a, b));
    }

    case 'ChainedCompare': {
      const vals = node.parts.map(p => evalAst(p, env, scope, depth + 1));
      let acc = broadcast2(vals[0], vals[1], (a, b) => applyScalarCompare(node.ops[0], a, b));
      for (let i = 1; i < node.ops.length; i++) {
        const next = broadcast2(vals[i], vals[i + 1], (a, b) => applyScalarCompare(node.ops[i], a, b));
        acc = broadcast2(acc, next, (a, b) => (a && b ? 1 : 0));
      }
      return acc;
    }

    case 'Logical': {
      const l = evalAst(node.left, env, scope, depth + 1);
      const r = evalAst(node.right, env, scope, depth + 1);
      return node.op === 'and'
        ? broadcast2(l, r, (a, b) => (a && b ? 1 : 0))
        : broadcast2(l, r, (a, b) => (a || b ? 1 : 0));
    }

    case 'Tuple': {
      const evaluated = node.items.map(it => evalAst(it, env, scope, depth + 1));
      return broadcastN(evaluated, (...coords) => makePointValue(coords));
    }

    case 'List': {
      const out = [];
      for (const item of node.items) {
        if (out.length >= MAX_LIST_LENGTH) break;
        out.push(evalAst(item, env, scope, depth + 1));
      }
      return out;
    }

    case 'Range': {
      const start = evalAst(node.start, env, scope, depth + 1);
      const end = evalAst(node.end, env, scope, depth + 1);
      if (typeof start !== 'number' || typeof end !== 'number' || !Number.isFinite(start) || !Number.isFinite(end)) return [];
      let step;
      if (node.second) {
        const second = evalAst(node.second, env, scope, depth + 1);
        if (typeof second !== 'number' || !Number.isFinite(second)) return [];
        step = second - start;
      } else {
        step = start <= end ? 1 : -1;
      }
      if (Math.abs(step) < 1e-12) return [start];
      if ((end - start) * step < 0) return [];
      const count = Math.floor((end - start) / step + 1e-9) + 1;
      if (count > MAX_LIST_LENGTH) {
        throw new RangeError(ui('배열 크기가 최대 제한({v0}개)을 초과했습니다.', { v0: MAX_LIST_LENGTH }));
      }
      const out = new Array(count);
      for (let i = 0; i < count; i++) out[i] = start + i * step;
      return out;
    }

    case 'ListComp': {
      const iterVal = evalAst(node.iterable, env, scope, depth + 1);
      const items = Array.isArray(iterVal) ? iterVal : [iterVal];
      const len = Math.min(items.length, MAX_LIST_LENGTH);
      const out = new Array(len);
      for (let i = 0; i < len; i++) {
        const child = Object.create(scope);
        child[node.varName] = items[i];
        out[i] = evalAst(node.expr, env, child, depth + 1);
      }
      return out;
    }

    case 'Index': {
      const target = evalAst(node.target, env, scope, depth + 1);
      if (!Array.isArray(target)) return NaN;
      const idxVal = evalAst(node.index, env, scope, depth + 1);
      // Boolean mask filtering: e.g. L[L > 0] -> when index is a 0/1 array of same length and node.index is comparison/logical
      if (Array.isArray(idxVal)) {
        const isMask = ['Compare', 'ChainedCompare', 'Logical', 'Unary'].includes(node.index.type);
        if (isMask && idxVal.length === target.length) {
          const filtered = [];
          for (let i = 0; i < target.length; i++) if (idxVal[i]) filtered.push(target[i]);
          return filtered;
        }
        return idxVal.map(k => {
          const pos = Math.round(k) - 1; // 1-based Desmos indexing
          return pos >= 0 && pos < target.length ? target[pos] : NaN;
        });
      }
      if (typeof idxVal === 'number' && Number.isFinite(idxVal)) {
        const pos = Math.round(idxVal) - 1;
        return pos >= 0 && pos < target.length ? target[pos] : NaN;
      }
      return NaN;
    }

    case 'Piecewise': {
      // Evaluate conditions; support broadcasting if any condition or value returns a list
      const condVals = node.branches.map(b => evalAst(b.cond, env, scope, depth + 1));
      const anyList = condVals.some(Array.isArray);
      if (!anyList) {
        for (let i = 0; i < node.branches.length; i++) {
          if (condVals[i]) return evalAst(node.branches[i].expr, env, scope, depth + 1);
        }
        return node.fallback ? evalAst(node.fallback, env, scope, depth + 1) : NaN;
      }
      const exprVals = node.branches.map(b => evalAst(b.expr, env, scope, depth + 1));
      const fbVal = node.fallback ? evalAst(node.fallback, env, scope, depth + 1) : NaN;
      const lens = [...condVals, ...exprVals, fbVal].filter(Array.isArray).map(a => a.length);
      const len = Math.min(...lens, MAX_LIST_LENGTH);
      const out = new Array(len);
      for (let idx = 0; idx < len; idx++) {
        let picked = Array.isArray(fbVal) ? fbVal[idx] : fbVal;
        for (let b = 0; b < node.branches.length; b++) {
          const c = Array.isArray(condVals[b]) ? condVals[b][idx] : condVals[b];
          if (c) {
            picked = Array.isArray(exprVals[b]) ? exprVals[b][idx] : exprVals[b];
            break;
          }
        }
        out[idx] = picked;
      }
      return out;
    }

    case 'PrimeCall': {
      const fn = env.funcs[node.name];
      if (!fn || fn.params.length !== 1) return NaN;
      const argVal = evalAst(node.args[0], env, scope, depth + 1);
      const derivKey = `${node.name}'${node.order}`;
      if (!Object.prototype.hasOwnProperty.call(env.derivCache, derivKey)) {
        let cur = fn.expr;
        for (let k = 0; k < node.order; k++) {
          cur = cur ? symbolicDiff(cur, fn.params[0], env.funcs) : null;
        }
        env.derivCache[derivKey] = cur;
      }
      const symAst = env.derivCache[derivKey];
      const evalAt = xVal => {
        if (symAst) {
          const child = Object.create(null);
          child[fn.params[0]] = xVal;
          const v = evalAst(symAst, env, child, depth + 1);
          if (fn.restriction) {
            const ok = evalAst(fn.restriction, env, child, depth + 1);
            if (!ok) return NaN;
          }
          return v;
        }
        return numericalDerivative(t => {
          const child = Object.create(null);
          child[fn.params[0]] = t;
          if (fn.restriction && !evalAst(fn.restriction, env, child, depth + 1)) return NaN;
          return evalAst(fn.expr, env, child, depth + 1);
        }, xVal, node.order);
      };
      return broadcast1(argVal, evalAt);
    }

    case 'Deriv': {
      if (!Object.prototype.hasOwnProperty.call(node, '__symChecked')) {
        let cur = node.expr;
        for (let k = 0; k < (node.order || 1); k++) {
          cur = cur ? symbolicDiff(cur, node.varName, env.funcs) : null;
        }
        node.__symAst = cur;
        node.__symChecked = true;
      }
      if (node.__symAst) {
        return evalAst(node.__symAst, env, scope, depth + 1);
      }
      const currentVal = Object.prototype.hasOwnProperty.call(scope, node.varName)
        ? scope[node.varName]
        : env.vars[node.varName];
      if (typeof currentVal !== 'number' && !Array.isArray(currentVal)) return NaN;
      return broadcast1(currentVal, v => numericalDerivative(t => {
        const child = Object.create(scope);
        child[node.varName] = t;
        const r = evalAst(node.expr, env, child, depth + 1);
        return typeof r === 'number' ? r : NaN;
      }, v, node.order || 1));
    }

    case 'Integral': {
      const lowerVal = evalAst(node.lower, env, scope, depth + 1);
      const upperVal = evalAst(node.upper, env, scope, depth + 1);
      return broadcast2(lowerVal, upperVal, (a, b) => {
        if (typeof a !== 'number' || typeof b !== 'number' || !Number.isFinite(a) || !Number.isFinite(b)) return NaN;
        return adaptiveIntegrate(t => {
          const child = Object.create(scope);
          child[node.varName] = t;
          const r = evalAst(node.expr, env, child, depth + 1);
          return typeof r === 'number' ? r : NaN;
        }, a, b);
      });
    }

    case 'Sum':
    case 'Prod': {
      const lowerVal = evalAst(node.lower, env, scope, depth + 1);
      const upperVal = evalAst(node.upper, env, scope, depth + 1);
      const isSum = node.type === 'Sum';
      return broadcast2(lowerVal, upperVal, (a, b) => {
        if (!Number.isFinite(a) || !Number.isFinite(b)) return NaN;
        const start = Math.ceil(a);
        const end = Math.floor(b);
        if (end < start) return isSum ? 0 : 1;
        if (end - start + 1 > MAX_LOOP_ITERATIONS) {
          throw new RangeError(ui('반복 횟수가 최대 제한({v0})을 초과했습니다.', { v0: MAX_LOOP_ITERATIONS }));
        }
        let acc = isSum ? 0 : 1;
        for (let k = start; k <= end; k++) {
          const child = Object.create(scope);
          child[node.varName] = k;
          const v = evalAst(node.expr, env, child, depth + 1);
          if (typeof v !== 'number') return NaN;
          acc = isSum ? acc + v : acc * v;
        }
        return acc;
      });
    }

    case 'Call':
      return evalCall(node, env, scope, depth + 1);

    default:
      return NaN;
  }
}

function evalCall(node, env, scope, depth) {
  const { name, args } = node;

  // User-defined function
  const userFn = env.funcs[name];
  if (userFn && args.length === userFn.params.length) {
    const evalArgs = args.map(a => evalAst(a, env, scope, depth));
    return broadcastN(evalArgs, (...vals) => {
      const child = Object.create(null);
      for (let i = 0; i < userFn.params.length; i++) child[userFn.params[i]] = vals[i];
      if (userFn.restriction && !evalAst(userFn.restriction, env, child, depth)) return NaN;
      return evalAst(userFn.expr, env, child, depth);
    });
  }

  // Lazy conditional `if(cond, thenExpr, elseExpr)`
  if (name === 'if' && args.length === 3) {
    const cond = evalAst(args[0], env, scope, depth);
    if (!Array.isArray(cond)) {
      return cond ? evalAst(args[1], env, scope, depth) : evalAst(args[2], env, scope, depth);
    }
    const tVal = evalAst(args[1], env, scope, depth);
    const fVal = evalAst(args[2], env, scope, depth);
    return broadcastN([cond, tVal, fVal], (c, t, f) => (c ? t : f));
  }

  const evalArgs = args.map(a => evalAst(a, env, scope, depth));

  // Array / list aggregate & transformation functions
  switch (name) {
    case 'length':
    case 'count':
      return Array.isArray(evalArgs[0]) ? evalArgs[0].length : (Number.isFinite(evalArgs[0]) ? 1 : 0);
    case 'total':
    case 'sum': {
      const nums = evalArgs.flatMap(toFlatNumbers);
      return nums.reduce((acc, v) => acc + v, 0);
    }
    case 'prod': {
      const nums = evalArgs.flatMap(toFlatNumbers);
      return nums.reduce((acc, v) => acc * v, 1);
    }
    case 'mean':
    case 'avg': {
      const nums = evalArgs.flatMap(toFlatNumbers);
      return nums.length ? nums.reduce((a, b) => a + b, 0) / nums.length : NaN;
    }
    case 'median': {
      const nums = evalArgs.flatMap(toFlatNumbers).sort((a, b) => a - b);
      if (!nums.length) return NaN;
      const m = Math.floor(nums.length / 2);
      return nums.length % 2 === 1 ? nums[m] : 0.5 * (nums[m - 1] + nums[m]);
    }
    case 'stdev':
    case 'var': {
      const nums = evalArgs.flatMap(toFlatNumbers);
      if (nums.length < 2) return NaN;
      const mean = nums.reduce((a, b) => a + b, 0) / nums.length;
      const variance = nums.reduce((acc, v) => acc + (v - mean) ** 2, 0) / (nums.length - 1);
      return name === 'var' ? variance : Math.sqrt(variance);
    }
    case 'sort': {
      const nums = toFlatNumbers(evalArgs[0]);
      return [...nums].sort((a, b) => a - b);
    }
    case 'reverse':
      return Array.isArray(evalArgs[0]) ? [...evalArgs[0]].reverse() : evalArgs[0];
    case 'unique': {
      if (!Array.isArray(evalArgs[0])) return [evalArgs[0]];
      const seen = new Set();
      return evalArgs[0].filter(v => {
        const key = isPointValue(v) ? v.coords.join(',') : String(v);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
    }
    case 'join': {
      const out = [];
      for (const a of evalArgs) {
        if (Array.isArray(a)) out.push(...a);
        else out.push(a);
        if (out.length >= MAX_LIST_LENGTH) break;
      }
      return out.slice(0, MAX_LIST_LENGTH);
    }
    case 'cumsum': {
      const nums = toFlatNumbers(evalArgs[0]);
      let acc = 0;
      return nums.map(v => (acc += v));
    }
    case 'min':
      if (evalArgs.length === 1 && Array.isArray(evalArgs[0])) {
        const nums = toFlatNumbers(evalArgs[0]);
        return nums.length ? Math.min(...nums) : NaN;
      }
      return broadcastN(evalArgs, (...vs) => Math.min(...vs));
    case 'max':
      if (evalArgs.length === 1 && Array.isArray(evalArgs[0])) {
        const nums = toFlatNumbers(evalArgs[0]);
        return nums.length ? Math.max(...nums) : NaN;
      }
      return broadcastN(evalArgs, (...vs) => Math.max(...vs));
    case 'quantile': {
      const nums = toFlatNumbers(evalArgs[0]).sort((a, b) => a - b);
      const q = evalArgs[1];
      if (!nums.length || typeof q !== 'number' || q < 0 || q > 1) return NaN;
      const idx = q * (nums.length - 1);
      const lo = Math.floor(idx), hi = Math.ceil(idx);
      return nums[lo] + (nums[hi] - nums[lo]) * (idx - lo);
    }
    default:
      break;
  }

  // Multi-arg scalar math functions
  if (evalArgs.length === 2) {
    switch (name) {
      case 'atan2': return broadcast2(evalArgs[0], evalArgs[1], Math.atan2);
      case 'mod': return broadcast2(evalArgs[0], evalArgs[1], (a, b) => ((a % b) + b) % b);
      case 'hypot': return broadcast2(evalArgs[0], evalArgs[1], Math.hypot);
      case 'log': return broadcast2(evalArgs[0], evalArgs[1], (x, base) => Math.log(x) / Math.log(base));
      case 'nthroot': return broadcast2(evalArgs[0], evalArgs[1], (x, n) => (x < 0 && Math.abs(n % 2) === 1 ? -Math.pow(-x, 1 / n) : Math.pow(x, 1 / n)));
      case 'step': return broadcast2(evalArgs[0], evalArgs[1], (edge, x) => (x < edge ? 0 : 1));
      case 'gcd': return broadcast2(evalArgs[0], evalArgs[1], gcdFn);
      case 'lcm': return broadcast2(evalArgs[0], evalArgs[1], (a, b) => { const g = gcdFn(a, b); return g ? Math.abs(Math.round(a * b)) / g : 0; });
      case 'nCr': return broadcast2(evalArgs[0], evalArgs[1], (n, r) => (r < 0 || r > n ? 0 : Math.round(factorialFn(n) / (factorialFn(r) * factorialFn(n - r)))));
      case 'nPr': return broadcast2(evalArgs[0], evalArgs[1], (n, r) => (r < 0 || r > n ? 0 : Math.round(factorialFn(n) / factorialFn(n - r))));
      default: break;
    }
  }

  if (evalArgs.length === 3) {
    switch (name) {
      case 'clamp': return broadcastN(evalArgs, (v, lo, hi) => Math.max(lo, Math.min(hi, v)));
      case 'lerp': return broadcastN(evalArgs, (a, b, t) => a + (b - a) * t);
      case 'smoothstep': return broadcastN(evalArgs, (e0, e1, x) => {
        const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
        return t * t * (3 - 2 * t);
      });
      default: break;
    }
  }

  if (evalArgs.length === 1) {
    return broadcast1(evalArgs[0], v => applyUnaryFunc(name, v));
  }

  return NaN;
}

// ---------- Compile Expression List into Shared Graph Environment ----------

export function formatEvalReadout(val) {
  if (val == null) return '';
  if (typeof val === 'number') {
    if (!Number.isFinite(val)) return Number.isNaN(val) ? '' : (val > 0 ? '∞' : '-∞');
    if (Math.abs(val) < 1e-11) return '0';
    return Number(val.toPrecision(6)).toString();
  }
  if (isPointValue(val)) {
    return `(${val.coords.map(c => formatEvalReadout(c) || 'NaN').join(', ')})`;
  }
  if (Array.isArray(val)) {
    if (!val.length) return '[]';
    if (val.length <= 4) {
      return `[${val.map(v => formatEvalReadout(v) || 'NaN').join(', ')}]`;
    }
    return `[${val.slice(0, 3).map(v => formatEvalReadout(v) || 'NaN').join(', ')}, …] (${val.length})`;
  }
  return '';
}

/**
 * Parses and compiles an entire expression list, resolving variables, arrays,
 * user-defined functions, and constant readouts (such as definite integrals).
 */
export function compileGraphExpressions(expressions = [], mode = '2d') {
  const env = {
    vars: Object.create(null),
    funcs: Object.create(null),
    derivCache: Object.create(null),
  };

  const parsed = expressions.map(item => {
    const raw = String(item?.latex || '').trim();
    if (!raw) return { item, stmt: null, error: '', readout: '', isSlider: false, sliderName: '', sliderValue: null };
    try {
      const stmt = parseMathStatement(raw);
      return { item, stmt, error: '', readout: '', isSlider: false, sliderName: '', sliderValue: null };
    } catch (err) {
      return { item, stmt: null, error: err.message || ui('수식 문법 오류'), readout: '', isSlider: false, sliderName: '', sliderValue: null };
    }
  });

  // Pass 1: Register all user function definitions
  for (const entry of parsed) {
    if (entry.stmt?.kind === 'func_def') {
      env.funcs[entry.stmt.name] = {
        params: entry.stmt.params,
        expr: entry.stmt.expr,
        restriction: entry.stmt.restriction || null,
      };
    }
  }

  // Pass 2: Evaluate scalar/list assignments (two passes handle out-of-order references like b = a + 1)
  const assignEntries = parsed.filter(e => e.stmt?.kind === 'assign');
  for (let pass = 0; pass < 3; pass++) {
    for (const entry of assignEntries) {
      try {
        const val = evalAst(entry.stmt.expr, env, Object.create(null));
        env.vars[entry.stmt.name] = val;
        if (pass === 2) {
          entry.readout = formatEvalReadout(val);
          if (typeof val === 'number' && Number.isFinite(val)) {
            entry.isSlider = true;
            entry.sliderName = entry.stmt.name;
            entry.sliderValue = val;
          }
        }
      } catch (err) {
        if (pass === 2) entry.error = err.message || ui('계산 오류');
      }
    }
  }

  // Pass 3: Classify plottable expressions & compute constant readouts (e.g. ∫_0^pi sin(x) dx = 2)
  const plotEntries = [];
  for (const entry of parsed) {
    if (!entry.stmt || entry.error) continue;
    const { stmt, item } = entry;
    const expr = stmt.expr;

    // Function definitions with 1 var (2D) or 2 vars (3D) are ALSO plotted automatically like Desmos!
    if (stmt.kind === 'func_def') {
      // In 3D, f(x) is the surface y = f(x), like the equation.
      if (stmt.params.length === 1) {
        const p = stmt.params[0];
        const normalizedAst = p === 'x' ? expr : substituteVar(expr, p, { type: 'Symbol', name: 'x' });
        const normalizedRestr = stmt.restriction && p !== 'x'
          ? substituteVar(stmt.restriction, p, { type: 'Symbol', name: 'x' })
          : stmt.restriction;
        if (item.visible !== false) {
          plotEntries.push({
            id: item.id,
            item,
            plotKind: 'explicit_y',
            ast: normalizedAst,
            restriction: normalizedRestr,
          });
        }
      } else if (mode === '3d' && stmt.params.length === 2) {
        let body = expr;
        let restr = stmt.restriction;
        if (stmt.params[0] !== 'x') {
          body = substituteVar(body, stmt.params[0], { type: 'Symbol', name: 'x' });
          if (restr) restr = substituteVar(restr, stmt.params[0], { type: 'Symbol', name: 'x' });
        }
        if (stmt.params[1] !== 'y') {
          body = substituteVar(body, stmt.params[1], { type: 'Symbol', name: 'y' });
          if (restr) restr = substituteVar(restr, stmt.params[1], { type: 'Symbol', name: 'y' });
        }
        if (item.visible !== false) {
          plotEntries.push({
            id: item.id,
            item,
            plotKind: 'explicit_z',
            ast: body,
            restriction: restr,
          });
        }
      }
      continue;
    }

    if (stmt.kind === 'assign') {
      // If a user assigns a list of points `P = [(1,2), (3,4)]`, plot them!
      const val = env.vars[stmt.name];
      if (item.visible !== false && (isPointValue(val) || (Array.isArray(val) && val.some(isPointValue)))) {
        plotEntries.push({ id: item.id, item, plotKind: 'points_value', value: val });
      }
      continue;
    }

    if (stmt.kind === 'expr') {
      const free = collectFreeVars(expr);
      const hasCoord2d = free.has('x') || free.has('y') || free.has('t') || free.has('theta');
      const hasCoord3d = hasCoord2d || free.has('z') || free.has('u') || free.has('v');

      // Check for bare constant definite integral: evaluate readout AND shade area under curve in 2D!
      if (expr.type === 'Integral' && !hasCoord2d) {
        try {
          const val = evalAst(expr, env, Object.create(null));
          entry.readout = formatEvalReadout(val);
          const a = evalAst(expr.lower, env, Object.create(null));
          const b = evalAst(expr.upper, env, Object.create(null));
          if (item.visible !== false && typeof a === 'number' && typeof b === 'number' && Number.isFinite(a) && Number.isFinite(b)) {
            const integrandX = expr.varName === 'x'
              ? expr.expr
              : substituteVar(expr.expr, expr.varName, { type: 'Symbol', name: 'x' });
            plotEntries.push({
              id: item.id,
              item,
              plotKind: 'integral_area',
              ast: integrandX,
              a,
              b,
              value: val,
            });
          }
        } catch (err) {
          entry.error = err.message || ui('적분 계산 오류');
        }
        continue;
      }

      // Constant / list / point-list expression with no free coordinate variables
      if ((mode === '2d' && !hasCoord2d) || (mode === '3d' && !hasCoord3d)) {
        try {
          const val = evalAst(expr, env, Object.create(null));
          entry.readout = formatEvalReadout(val);
          if (item.visible !== false && (isPointValue(val) || (Array.isArray(val) && val.some(isPointValue)))) {
            plotEntries.push({ id: item.id, item, plotKind: 'points_value', value: val });
          }
        } catch (err) {
          entry.error = err.message || ui('계산 오류');
        }
        continue;
      }

      if (item.visible !== false) {
        plotEntries.push({
          id: item.id,
          item,
          plotKind: mode === '3d' ? 'explicit_z' : 'explicit_y',
          ast: expr,
          restriction: stmt.restriction,
        });
      }
      continue;
    }

    if (item.visible === false) continue;

    if (stmt.kind === 'explicit_y') {
      plotEntries.push({ id: item.id, item, plotKind: 'explicit_y', ast: expr, restriction: stmt.restriction });
    } else if (stmt.kind === 'explicit_x') {
      plotEntries.push({ id: item.id, item, plotKind: 'explicit_x', ast: expr, restriction: stmt.restriction });
    } else if (stmt.kind === 'explicit_z') {
      plotEntries.push({ id: item.id, item, plotKind: 'explicit_z', ast: expr, restriction: stmt.restriction });
    } else if (stmt.kind === 'polar') {
      plotEntries.push({ id: item.id, item, plotKind: 'polar', ast: expr, restriction: stmt.restriction });
    } else if (stmt.kind === 'implicit') {
      const diffAst = { type: 'Binary', op: '-', left: stmt.lhs, right: stmt.rhs };
      plotEntries.push({
        id: item.id,
        item,
        plotKind: mode === '3d' ? 'implicit_3d' : 'implicit_2d',
        ast: diffAst,
        restriction: stmt.restriction,
      });
    } else if (stmt.kind === 'inequality') {
      plotEntries.push({
        id: item.id,
        item,
        plotKind: mode === '3d' ? 'inequality_3d' : 'inequality_2d',
        parts: stmt.parts,
        ops: stmt.ops,
        restriction: stmt.restriction,
      });
    } else if (stmt.kind === 'tuple2') {
      const free = new Set([...collectFreeVars(stmt.x), ...collectFreeVars(stmt.y)]);
      if (free.has('t')) {
        plotEntries.push({ id: item.id, item, plotKind: 'parametric_2d', xAst: stmt.x, yAst: stmt.y, restriction: stmt.restriction });
      } else {
        try {
          const xv = evalAst(stmt.x, env, Object.create(null));
          const yv = evalAst(stmt.y, env, Object.create(null));
          const pts = broadcast2(xv, yv, (a, b) => makePointValue([a, b]));
          entry.readout = formatEvalReadout(pts);
          plotEntries.push({ id: item.id, item, plotKind: 'points_value', value: pts });
        } catch (err) {
          entry.error = err.message || ui('좌표 계산 오류');
        }
      }
    } else if (stmt.kind === 'tuple3') {
      const free = new Set([...collectFreeVars(stmt.x), ...collectFreeVars(stmt.y), ...collectFreeVars(stmt.z)]);
      if (free.has('u') && free.has('v')) {
        plotEntries.push({ id: item.id, item, plotKind: 'parametric_surface_3d', xAst: stmt.x, yAst: stmt.y, zAst: stmt.z, restriction: stmt.restriction });
      } else if (free.has('t')) {
        plotEntries.push({ id: item.id, item, plotKind: 'parametric_curve_3d', xAst: stmt.x, yAst: stmt.y, zAst: stmt.z, restriction: stmt.restriction });
      } else {
        try {
          const xv = evalAst(stmt.x, env, Object.create(null));
          const yv = evalAst(stmt.y, env, Object.create(null));
          const zv = evalAst(stmt.z, env, Object.create(null));
          const pts = broadcastN([xv, yv, zv], (a, b, c) => makePointValue([a, b, c]));
          entry.readout = formatEvalReadout(pts);
          plotEntries.push({ id: item.id, item, plotKind: 'points_value', value: pts });
        } catch (err) {
          entry.error = err.message || ui('3D 좌표 계산 오류');
        }
      }
    }
  }

  return { mode, env, parsed, plotEntries };
}
