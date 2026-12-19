import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runtimeLanguages } from '../src/canvas/runtime/runtimeLanguages.js';
import { inferLanguageFromPath, isRunnableLanguage } from '../src/canvas/ide/ideModel.js';
import { planBuild } from '../src/canvas/build/buildPlan.js';
import { dockerBuild, portableBuild } from '../src/canvas/build/dockerBuild.js';
import { CODE_VIZ_PRESETS, findConnectedCodeSource, newCodeVizObject, validCodeVizItem } from '../src/canvas/codeViz/codeVizModel.js';
import { buildVmTraceRequest, detectVizLanguageFromPath, parseVmExecutionTrace, traceCode } from '../src/canvas/codeViz/codeVizEngine.js';

const presets = CODE_VIZ_PRESETS.rust;
const hasRustc = spawnSync('rustc', ['--version']).status === 0;
const hasCargo = spawnSync('cargo', ['--version']).status === 0;

test('Rust canvas and IDE use the same runtime and visualization language', () => {
  assert.ok(runtimeLanguages.has('rust'));
  assert.equal(inferLanguageFromPath('/src/main.rs'), 'rust');
  assert.ok(isRunnableLanguage('rust'));
  assert.equal(detectVizLanguageFromPath('/main.rs'), 'rust');
  const viz = { kind: 'shape', ...newCodeVizObject({ language: 'rust' }) };
  assert.ok(validCodeVizItem(viz));
  const connected = findConnectedCodeSource(
    { viz, src: { kind: 'text', renderMode: 'code', text: viz.code, language: 'rust' }, edge: { kind: 'connector', from: 'src', to: 'viz' } },
    'viz',
  );
  assert.equal(connected.language, 'rust');
  assert.equal(buildVmTraceRequest('rust', connected.code).code, viz.code);
});

test('Rust collection snapshots are immutable and support ordered collections', () => {
  const trace = traceCode('rust', presets[0].code);
  assert.deepEqual(trace.steps[0].structures[0].items, ['2', '4']);
  const [v, q, map, set, heap] = trace.steps.at(-1).structures;
  assert.deepEqual(v.items, ['2', '4', '6']);
  assert.equal(v.capacity, 4);
  assert.deepEqual(q.items, ['5', '10']);
  assert.deepEqual(map.entries, [{ key: '"rust"', value: '3' }]);
  assert.deepEqual(set.items, ['7']);
  assert.equal(heap.items[0], '12');
  const extra = traceCode('rs', `fn main() {
    let mut s = BTreeSet::from([4, 1, 4]);
    let mut m = BTreeMap::from([(3, "three"), (1, "one")]);
    m.insert(1, "first");
    let mut l = LinkedList::new();
    l.push_front(2);
    let nums = [0; 4];
  }`).steps.at(-1).structures;
  assert.deepEqual(extra[0].items, ['1', '4']);
  assert.equal(extra[1].entries[0].value, '"first"');
  assert.equal(extra[2].nodes[0].value, '2');
  assert.equal(extra[3].size, 4);
});

test('move, clone, borrow, and drop use symbolic allocation identities', () => {
  const steps = traceCode('rust', presets[1].code).steps;
  const last = steps.at(-1);
  const vars = Object.fromEntries(last.frames[0].vars.map(v => [v.name, v]));
  assert.match(vars.text.value, /이동/);
  assert.equal(vars.owner.ref, vars.borrowed.ref);
  assert.deepEqual(steps.flatMap(s => s.heap.filter(b => b.type === 'Rc').map(b => b.refCount)).slice(0, 4), [1, 2, 1, 0]);
  assert.notEqual(vars.owner.ref, vars.copy.ref);
  assert.equal(last.heap.find(b => b.type === 'Box').freed, true);
  assert.equal(steps.at(-2).heap.find(b => b.type === 'Box').freed, false);
  // Truly unsupported constructs still report clearly.
  assert.match(traceCode('rust', 'fn main() { unsafe { foo(); } }').steps.at(-1).note, /미지원/);
});

test('Rust step tracer executes control flow, entry counters, Vec capacity, and stdout', () => {
  const trace = traceCode('rust', presets[2].code);
  const last = trace.steps.at(-1);
  const vars = Object.fromEntries(last.frames[0].vars.map(v => [v.name, v]));
  // a(10) + b(1) + a(10) + c(1) = 22, plus for i in 1..=3 (+1+2+3=6) => 28
  assert.equal(vars.total.value, '28');
  assert.match(last.stdout, /^total=28 counts=/);
  const counts = last.structures.find(s => s.name === 'counts');
  assert.deepEqual(counts.entries, [
    { key: '"a"', value: '2' },
    { key: '"b"', value: '1' },
    { key: '"c"', value: '1' },
  ]);

  const capTrace = traceCode('rust', `fn main() {
    let mut v = Vec::with_capacity(2);
    v.push(10);
    v.push(20);
    v.push(30);
    assert_eq!(v.len(), 3);
    println!("cap={}", v.len());
  }`);
  assert.equal(capTrace.steps.at(-1).structures[0].capacity, 4);
  assert.match(capTrace.steps.at(-2).note, /✓ assert_eq!/);
  assert.equal(capTrace.steps.at(-1).stdout, 'cap=3\n');

  const loopTrace = traceCode('rust', 'fn main() { for n in 0..3 { println!("{n}"); } }');
  assert.equal(loopTrace.steps.at(-1).stdout, '0\n1\n2\n');
});

test('Rust frame builds transitive multi-file modules and ignores fn main inside strings', () => {
  const item = (filename, code, y) => ({ kind: 'code', code, filename, y, x: .1, language: 'rust' });
  const items = {
    main: item('main.rs', 'mod a; fn main() { println!("{}", a::hello()); }', .1),
    a: item('a.rs', 'mod b; pub fn hello() -> i32 { b::value() }', .2),
    b: item('b.rs', 'pub fn value() -> i32 { let _s = "fn main() {}"; 42 }', .3),
  };
  const plan = planBuild(items, Object.keys(items), []);
  assert.equal(plan.problem, '');
  assert.equal(plan.steps.length, 1);
  assert.equal(plan.entries.find(e => e.id === 'a').role, 'library');
  assert.equal(plan.entries.find(e => e.id === 'b').role, 'library');
  const files = portableBuild(dockerBuild(plan));
  assert.equal(files['rust/a.rs'], items.a.code);
  assert.equal(files['rust/b.rs'], items.b.code);
  assert.match(files.Dockerfile, /rustc.*--edition=2021.*main\.rs/);
  assert.match(files.Dockerfile, /COPY --from=rustbuild/);

  // Standalone module without any main caller still reports an error.
  const orphan = planBuild({ only: item('helper.rs', 'pub fn x() {}', .1) }, ['only'], []);
  assert.match(orphan.problem, /fn main\(\)/);

  // Connected helper module referenced by `mod helper;` still compiles as library.
  const connectedItems = {
    h: item('helper.rs', 'pub fn k() -> i32 { 7 }', .1),
    m: item('main.rs', 'mod helper; fn main() { println!("{}", helper::k()); }', .2),
  };
  const connPlan = planBuild(connectedItems, ['h', 'm'], [['e1', { kind: 'connector', from: 'h', to: 'm' }]]);
  assert.equal(connPlan.problem, '');
  assert.equal(connPlan.steps.length, 1);
  assert.equal(connPlan.entries.find(e => e.id === 'h').role, 'library');
});

test('Rust frame builds Cargo.toml projects with rustcargo stage', { skip: !hasCargo }, () => {
  const cargoToml = `[package]
name = "agora_demo"
version = "0.1.0"
edition = "2021"
`;
  const items = {
    cargo: { kind: 'code', language: 'toml', filename: 'Cargo.toml', code: cargoToml, x: .1, y: .05 },
    lib: { kind: 'code', language: 'rust', filename: 'math.rs', code: 'pub fn add(a: i32, b: i32) -> i32 { a + b }\n', x: .1, y: .15 },
    main: { kind: 'code', language: 'rust', filename: 'app.rs', code: 'mod math;\nfn main() { println!("sum={}", math::add(19, 23)); }\n', x: .1, y: .25 },
  };
  const plan = planBuild(items, Object.keys(items), []);
  assert.equal(plan.problem, '');
  assert.equal(plan.entries.find(e => e.id === 'cargo').role, 'packages');
  assert.equal(plan.entries.find(e => e.id === 'lib').role, 'library');
  assert.equal(plan.steps.length, 1);

  const built = dockerBuild(plan, { rust: { edition: '2021', optimization: '2', warningsAsErrors: false } });
  const files = portableBuild(built);
  assert.equal(files['rust/Cargo.toml'], cargoToml);
  assert.equal(files['rust/src/main.rs'], items.main.code);
  assert.equal(files['rust/src/math.rs'], items.lib.code);
  assert.equal(files['app/Cargo.toml'], undefined);
  assert.match(files.Dockerfile, /AS rustcargo/);
  assert.match(files.Dockerfile, /cargo build --release/);
  assert.match(files.Dockerfile, /\/src\/target\/release\/agora_demo/);

  // Compile and execute the exact Cargo layout locally.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agora-cargo-'));
  try {
    for (const [rel, content] of Object.entries(files)) {
      if (!rel.startsWith('rust/')) continue;
      const full = path.join(dir, rel.slice('rust/'.length));
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, content);
    }
    execFileSync('cargo', ['build', '--release', '--offline'], { cwd: dir, stdio: 'pipe' });
    const out = execFileSync(path.join(dir, 'target/release/agora_demo'), { encoding: 'utf8' });
    assert.equal(out, 'sum=42\n');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('all Rust visualizer examples compile and merge real output into the final step', { skip: !hasRustc }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agora-rust-'));
  try {
    for (const { code } of presets) {
      const binary = path.join(dir, 'main');
      execFileSync('rustc', ['--edition=2021', '-', '-o', binary], { input: code });
      const output = execFileSync(binary, { encoding: 'utf8' });
      const result = parseVmExecutionTrace('rust', code, { output, exitCode: 0 });
      assert.equal(result.steps.at(-1).stdout, output);
      assert.equal(result.sourceMode, 'vm');
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
