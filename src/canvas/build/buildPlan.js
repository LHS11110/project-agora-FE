import MinHeap from '../MinHeap.js';
import { contentSource } from '../content/contentPresentation.js';
import { isBlueprintCode, isFlow, resolveBlueprint } from '../runtime/blueprintGraph.js';
import { runtimeLanguages } from '../runtime/runtimeLanguages.js';
import { displayedValue } from '../values/valueData.js';

export const MAX_BUILD_STEPS = 32, MAX_BUILD_FILES = 64, MAX_BUILD_BYTES = 256 * 1024;

const EXTENSIONS = {
  python: 'py', javascript: 'js', bash: 'sh', c: 'c', cpp: 'cpp', java: 'java', lean4: 'lean', typescript: 'ts', html: 'html', css: 'css',
  json: 'json', yaml: 'yaml', toml: 'toml', xml: 'xml', markdown: 'md', sql: 'sql', text: 'txt', go: 'go', rust: 'rs', ruby: 'rb', php: 'php',
};
const ALIASES = { python: ['pyw'], javascript: ['mjs', 'cjs'], c: ['h'], cpp: ['cc', 'cxx', 'h', 'hh', 'hpp', 'hxx'], html: ['htm'], yaml: ['yml'] };
const KNOWN = new Set([...Object.values(EXTENSIONS), ...Object.values(ALIASES).flat()]);
/** Files that say what to install, by name whatever their language. */
export const PACKAGE_FILES = ['requirements.txt', 'package.json', 'packages.txt', 'Cargo.toml', 'Cargo.lock'];

const extensionOf = name => /\.([A-Za-z0-9]+)$/.exec(name)?.[1].toLowerCase() || '';

/** A file name from what the header of a code object says. A name left over from another language follows the language. */
export function codeFileName(item) {
  const language = item.language || 'javascript', wanted = EXTENSIONS[language];
  const given = String(item.filename || '').split(/[\\/]/).pop().replace(/[^\p{L}\p{N}._ -]/gu, '').replace(/[\u{10000}-\u{10ffff}]/gu, '').replace(/^[. -]+|[. ]+$/g, '').slice(0, 80);
  if (PACKAGE_FILES.includes(given)) return given;
  if (language === 'dockerfile') return 'Dockerfile';
  const extension = extensionOf(given), stem = given.replace(/\.[A-Za-z0-9]+$/, '');
  if (!given) return `code.${wanted || 'txt'}`;
  if (!wanted || extension === wanted || ALIASES[language]?.includes(extension)) return given;
  return KNOWN.has(extension) ? `${stem}.${wanted}` : runtimeLanguages.has(language) ? `${given}.${wanted}` : given;
}

const isHeader = name => ['h', 'hh', 'hpp', 'hxx'].includes(extensionOf(name));
const withoutComments = code => code.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, ' ');
const withoutRustStringsAndComments = code => code.replace(
  /r(#*)"[\s\S]*?"\1|"(?:\\.|[^"\\])*"|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g,
  token => token.replace(/[^\n]/g, ' '),
);
const rustModuleRefs = code => {
  const refs = new Set();
  for (const [, name] of withoutRustStringsAndComments(code).matchAll(/\b(?:pub(?:\s*\([^)]*\))?\s+)?mod\s+([A-Za-z_]\w*)\s*;/g)) {
    refs.add(name);
  }
  return refs;
};
const MAIN = {
  rust: code => /\bfn\s+main\s*\(/.test(withoutRustStringsAndComments(code)),
  c: code => /\bmain\s*\([^;{]*\)\s*\{/.test(withoutComments(code)),
  cpp: code => /\bmain\s*\([^;{]*\)\s*(?:->\s*int\s*)?(?:try\s*)?\{/.test(withoutComments(code)),
  java: code => /\bstatic\b[\w\s]*\bvoid\s+main\s*\(/.test(withoutComments(code)),
  // As the canvas's Lean worker decides it (lean_worker.py).
  lean4: code => /^[ \t]*(?:@\[[^\]\n]*\][ \t]*)?(?:(?:private|protected|partial|unsafe|noncomputable)[ \t]+)*def[ \t]+main\b/m.test(code),
};
/** Languages whose code becomes a program of its own, so that a step needs a `main`. */
export const isCompiled = language => language in MAIN;

/** The class a Java file is named after and started by. */
export function javaClass(code) {
  const text = withoutComments(code);
  const name = (/\bpublic\s+(?:(?:final|abstract|sealed|strictfp)\s+)*(?:class|record|enum|interface)\s+(\w+)/.exec(text) || /\b(?:class|record|enum|interface)\s+(\w+)/.exec(text))?.[1];
  if (!name) return null;
  const packageName = /^\s*package\s+([\w.]+)\s*;/m.exec(text)?.[1];
  return { name, main: packageName ? `${packageName}.${name}` : name };
}

const escape = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Whether `code` takes in the file `name` itself, which then is a module rather than something to run. */
function uses(language, code, name) {
  const stem = escape(name.replace(/\.[^.]+$/, ''));
  if (language === 'rust') return new RegExp(`\\b(?:pub(?:\\s*\\([^)]*\\))?\\s+)?mod\\s+${stem}\\s*;`).test(withoutRustStringsAndComments(code));
  if (language === 'python') return new RegExp(`^\\s*(?:import\\s+(?:[\\w.]+\\s*,\\s*)*${stem}\\b|from\\s+${stem}\\b)`, 'm').test(code);
  if (language === 'javascript') return new RegExp(`(?:require\\(|from|import)\\s*\\(?\\s*['"]\\./${stem}(?:\\.[cm]?js)?['"]`).test(code);
  if (language === 'bash') return new RegExp(`(?:^|[;&|\\s])(?:source|\\.|bash|sh)\\s+["']?(?:\\./)?${escape(name)}\\b`, 'm').test(code);
  if (language === 'c' || language === 'cpp') return new RegExp(`#\\s*include\\s*["']${escape(name)}["']`).test(code);
  return false;
}

const byPlace = items => (a, b) => (items[a].y || 0) - (items[b].y || 0) || (items[a].x || 0) - (items[b].x || 0) || String(a).localeCompare(String(b));

/** Code ids in the order the canvas runs them, each with the result objects it writes to. */
function orderCodes(items, codes, flows, executors) {
  const inside = new Set(codes);
  if (executors.length) {
    if (executors.length > 1) throw new Error('실행 객체는 하나만 연결하세요. 어느 순서로 빌드할지 정할 수 없습니다.');
    return resolveBlueprint(items, executors[0]).filter(step => inside.has(step.codeId));
  }
  // Without an executor: connectors first, then reading order.
  const next = new Map();
  for (const [from, to] of flows) (next.get(from) || next.set(from, new Set()).get(from)).add(to);
  const reached = new Set(), pending = [...codes];
  while (pending.length) { const id = pending.pop(); if (reached.has(id)) continue; reached.add(id); pending.push(...(next.get(id) || [])); }
  const waiting = new Map([...reached].map(id => [id, 0]));
  for (const id of reached) for (const to of next.get(id) || []) waiting.set(to, waiting.get(to) + 1);
  const ready = new MinHeap(byPlace(items)), order = [];
  for (const [id, count] of waiting) if (!count) ready.push(id);
  while (ready.length) {
    const id = ready.pop();
    order.push(id);
    for (const to of next.get(id) || []) { waiting.set(to, waiting.get(to) - 1); if (!waiting.get(to)) ready.push(to); }
  }
  if (order.length < reached.size) throw new Error('블루프린트에 순환 연결이 있습니다.');
  return order.filter(id => inside.has(id)).map(codeId => {
    const outputs = new Set(), open = [codeId];
    while (open.length) for (const to of next.get(open.pop()) || []) if (!isBlueprintCode(items[to]) && !outputs.has(to)) { outputs.add(to); open.push(to); }
    return { codeId, outputIds: [...outputs] };
  });
}

/**
 * What a build of some code objects consists of and in which order it runs them: the
 * order of the canvas (an executor's, else along the connectors, else as they are read),
 * with what connected result and value objects pass on.
 *
 * `members`: ids of the objects to build (others in between still order them);
 * `connectors`: [id, item] entries. `entries` lists every code object with its role:
 * `step` (runs), `library` (compiled into later steps), `check` (verified while building),
 * `file` (copied), `packages` (installed) or `dockerfile` (the user's own build).
 */
export function planBuild(items, members, connectors) {
  const plan = { entries: [], steps: [], problem: '', notes: [] };
  const fail = (text, values) => { plan.problem ||= text; if (values) plan.problemValues ||= values; return plan; };
  const ids = [...new Set(members.map(String))], codes = ids.filter(id => isBlueprintCode(items[id])).sort(byPlace(items));
  if (!codes.length) return fail('빌드할 코드 객체가 없습니다.');
  const flows = [], executors = new Set(), member = new Set(ids);
  for (const [, edge] of connectors) {
    const from = String(edge.from), to = String(edge.to);
    if (isFlow(items[from], items[to])) flows.push([from, to]);
    else if (items[from]?.runtimeRole === 'executor' && member.has(to) && isBlueprintCode(items[to])) executors.add(from);
  }
  // An executor of the frame decides; one outside it only when the frame has none.
  const within = [...executors].filter(id => member.has(id)), starting = within.length ? within : [...executors];
  let order = [], cannotOrder = '';
  try { order = orderCodes(items, codes, flows, starting); } catch (error) { cannotOrder = error.message; }
  const names = new Map(), taken = new Set();
  for (const id of new Set([...order.map(({ codeId }) => codeId), ...codes])) {
    const wanted = codeFileName(items[id]), dot = wanted.lastIndexOf('.'), stem = dot > 0 ? wanted.slice(0, dot) : wanted, tail = dot > 0 ? wanted.slice(dot) : '';
    let name = wanted;
    for (let count = 2; taken.has(name.toLowerCase()); count++) name = `${stem}-${count}${tail}`;
    taken.add(name.toLowerCase()); names.set(id, name);
  }
  const info = id => ({ id, name: names.get(id), language: items[id].language || 'javascript', code: contentSource(items[id]) });
  const own = codes.map(info), bytes = own.reduce((sum, { code }) => sum + new TextEncoder().encode(code).length, 0);
  const add = (entry, role) => plan.entries.push({ ...entry, role });
  const dockerfiles = own.filter(entry => entry.language === 'dockerfile');
  if (own.length > MAX_BUILD_FILES) return fail('한 번에 빌드할 코드 객체는 {v0}개 이하여야 합니다.', { v0: MAX_BUILD_FILES });
  if (bytes > MAX_BUILD_BYTES) return fail('빌드할 코드는 모두 합쳐 256KB 이하여야 합니다.');
  if (dockerfiles.length) {
    for (const entry of own) add(entry, entry.language === 'dockerfile' ? 'dockerfile' : 'file');
    if (dockerfiles.length > 1) return fail('Dockerfile 코드 객체는 하나만 두세요.');
    if (!/^\s*FROM\s+\S/im.test(dockerfiles[0].code)) return fail('Dockerfile에는 FROM 명령이 필요합니다.');
    return plan;
  }
  if (cannotOrder) { for (const entry of own) add(entry, 'file'); return fail(cannotOrder); }
  const connected = new Set(flows.flat()), runnable = entry => runtimeLanguages.has(entry.language) && !PACKAGE_FILES.includes(entry.name) && !isHeader(entry.name);
  const hasCargo = own.some(entry => entry.name === 'Cargo.toml');
  // Collect Rust files reachable via `mod foo;` / `pub mod foo;` from main files (or lib.rs in Cargo projects).
  const rustByStem = new Map();
  for (const entry of own) if (entry.language === 'rust') rustByStem.set(entry.name.replace(/\.[^.]+$/, ''), entry);
  const rustModules = new Set();
  const rustQueue = own.filter(entry => entry.language === 'rust' && (MAIN.rust(entry.code) || (hasCargo && entry.name === 'lib.rs')));
  const rustVisited = new Set(rustQueue.map(entry => entry.id));
  while (rustQueue.length) {
    const current = rustQueue.shift();
    for (const ref of rustModuleRefs(current.code)) {
      const target = rustByStem.get(ref);
      if (!target || rustVisited.has(target.id)) continue;
      rustVisited.add(target.id);
      if (!MAIN.rust(target.code)) rustModules.add(target.id);
      rustQueue.push(target);
    }
  }
  const running = new Map();
  for (const { codeId, outputIds } of order) {
    const entry = own.find(({ id }) => id === codeId);
    if (!runnable(entry)) continue;
    // Beside the flow and taken in by another file: a module of it.
    if (!starting.length && !connected.has(codeId) && own.some(other => other.id !== codeId && other.language === entry.language && uses(other.language, other.code, entry.name))) continue;
    running.set(codeId, { ...entry, outputIds });
  }
  for (const entry of own) if (!running.has(entry.id)) {
    const isRustMod = entry.language === 'rust' && (rustModules.has(entry.id) || (hasCargo && entry.name === 'lib.rs'));
    add(entry, PACKAGE_FILES.includes(entry.name) ? 'packages' : isRustMod ? 'library' : 'file');
  }

  const sequence = [...running.values()];
  for (const [index, entry] of sequence.entries()) {
    const compiled = isCompiled(entry.language);
    if (compiled && !MAIN[entry.language](entry.code)) {
      if (entry.language === 'lean4') { add(entry, 'check'); continue; }
      if (entry.language === 'rust') {
        if (rustModules.has(entry.id) || (hasCargo && entry.name === 'lib.rs')) { add(entry, 'library'); continue; }
        return fail('{v0}: Rust 실행 코드에 fn main()이 필요합니다.', { v0: entry.name });
      }
      const later = sequence.slice(index + 1).some(other => other.language === entry.language && MAIN[entry.language](other.code));
      if (!later) return fail('{v0}: main이 없어 실행 파일로 만들 수 없습니다. 이미지에서는 C·C++·Java 코드가 main부터 실행됩니다.', { v0: entry.name });
      if (entry.language === 'java' && !javaClass(entry.code)) return fail('{v0}: Java 코드에는 클래스가 필요합니다.', { v0: entry.name });
      add(entry, 'library');
      continue;
    }
    plan.steps.push(entry);
    add(entry, 'step');
  }
  if (!plan.steps.length) return fail(plan.entries.some(({ role }) => role === 'check') ? '실행할 코드가 없습니다. Lean 코드에는 main 정의가 필요합니다.' : '실행할 코드가 없습니다. Python, JavaScript, Bash, C, C++, Rust, Java 또는 Lean 코드를 넣으세요.');
  if (plan.steps.length > MAX_BUILD_STEPS) return fail('한 번에 실행할 코드 객체는 32개 이하여야 합니다.');

  const written = new Map();
  for (const [index, step] of plan.steps.entries()) {
    const sources = [...new Set(connectors.filter(([, edge]) => String(edge.to) === step.id && items[String(edge.from)] && !isBlueprintCode(items[String(edge.from)]) && isFlow(items[String(edge.from)], items[step.id])).map(([, edge]) => String(edge.from)))].sort(byPlace(items));
    step.inputs = [];
    for (const id of sources) {
      const item = items[id], writers = written.get(id) || [];
      if (item.kind === 'value') step.inputs.push(writers.length ? { from: writers.at(-1), value: valueRule(item) } : { text: String(displayedValue(item)) });
      else if (writers.length) step.inputs.push(...writers.map(from => ({ from })));
      else plan.notes.push({ text: '{v0}에 연결된 결과는 함께 빌드하지 않는 코드의 것이어서 빈 입력으로 실행합니다.', values: { v0: step.name } });
    }
    step.given = sources.length > 0;
    for (const id of step.outputIds) (written.get(id) || written.set(id, []).get(id)).push(index);
  }
  const read = new Set(plan.steps.flatMap(step => step.inputs.map(input => input.from)).filter(from => from !== undefined));
  for (const [index, step] of plan.steps.entries()) { step.captured = read.has(index); delete step.outputIds; }
  return plan;
}

/** What the canvas accepts as a new value of a value object (runBlueprint.js). */
function valueRule(item) {
  const type = item.valueType, options = type === 'select' ? item.valueOptions.map(String) : [];
  return { type, min: type === 'select' || type === 'button' ? 0 : item.valueMin, max: type === 'select' ? options.length - 1 : type === 'button' ? 1 : item.valueMax, options };
}
