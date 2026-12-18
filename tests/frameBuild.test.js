import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { codeFileName, planBuild } from '../src/canvas/build/buildPlan.js';
import { buildSpec, dockerBuild, portableBuild } from '../src/canvas/build/dockerBuild.js';
import { createBuilds } from '../src/canvas/build/builds.js';
import { tarFile } from '../src/canvas/build/tarFile.js';
import { createContainerController } from '../src/canvas/containers/containerController.js';
import { buildPhase, connectedImageIds, dockerfileReference, errorText } from '../src/canvas/containers/containerModel.js';
import { createFrameControls } from '../src/canvas/portfolio/frameControl.js';
import { newFrame } from '../src/canvas/portfolio/frameModel.js';
import { exportManifest, planManifest } from '../src/canvas/asCode/manifest.js';
import CanvasSpatialBTree from '../src/components/CanvasSpatialBTree.js';

const code = (language, text, y, filename = 'script.js', x = .1) => ({ kind: 'code', language, code: text, filename, x, y, width: .1, height: .02 });
const out = y => ({ kind: 'shape', runtimeRole: 'output', x: .1, y, width: .1, height: .02 });
const executor = y => ({ kind: 'shape', runtimeRole: 'executor', x: .1, y, width: .1, height: .02 });
const value = (type, changes = {}) => ({ kind: 'value', title: '', valueType: type, valueMin: 0, valueMax: 10, valueStep: 1, valueNumber: 7, valueText: 'hi', valueOptions: ['A', 'B'], x: .1, y: .4, width: .1, height: .02, ...changes });
const edge = (from, to) => ({ kind: 'connector', from, to });
const connectorsOf = items => Object.entries(items).filter(([, item]) => item.kind === 'connector');
const plan = (items, members = Object.keys(items)) => planBuild(items, members, connectorsOf(items));
const order = (items, members) => plan(items, members).steps.map(step => step.id);
const roles = items => Object.fromEntries(plan(items).entries.map(entry => [entry.id, entry.role]));

test('codes are built in the order the canvas runs them', () => {
  const codes = { low: code('python', '1', .9), high: code('bash', 'true', .1), mid: code('javascript', '1', .5) };
  assert.deepEqual(order(codes), ['high', 'mid', 'low'], 'as they are read');
  assert.deepEqual(order({ ...codes, a: edge('low', 'mid'), b: edge('mid', 'high') }), ['low', 'mid', 'high'], 'along the connectors');
  // An object between two codes orders them even when it lies outside the frame.
  const passing = { ...codes, o: out(.3), a: edge('low', 'o'), b: edge('o', 'high') };
  assert.deepEqual(order(passing, ['low', 'high', 'mid']), ['mid', 'low', 'high']);
  assert.deepEqual(order({ ...codes, run: executor(.2), r: edge('run', 'low'), a: edge('low', 'high') }), ['low', 'high'], 'an executor runs only what it reaches');
  assert.match(plan({ ...codes, a: edge('low', 'mid'), b: edge('mid', 'low') }).problem, /순환/);
  assert.match(plan({ ...codes, r: executor(.2), s: executor(.3), a: edge('r', 'low'), b: edge('s', 'high') }).problem, /하나만/);
  assert.match(plan({}).problem, /코드 객체가 없습니다/);
});

test('every code object gets a role', () => {
  assert.deepEqual(roles({
    main: code('cpp', '#include <cstdio>\nint main(){ return twice(0); }', .5, 'main.cpp'), helper: code('cpp', 'int twice(int x){return 2*x;}', .1, 'helper.cpp'),
    page: code('html', '<p>', .2, 'index.html'), needs: code('text', 'numpy', .3, 'requirements.txt'), proof: code('lean4', 'theorem t : 1 = 1 := rfl', .35, 'p.lean'),
    mod: code('python', 'x = 1', .4, 'mod.py'), app: code('python', 'import mod', .45, 'app.py'),
  }), { main: 'step', helper: 'library', page: 'file', needs: 'packages', proof: 'check', mod: 'file', app: 'step' });
  assert.equal(plan({ c: code('c', 'int f(void){return 1;}', .1, 'f.c') }).problemValues.v0, 'f.c');
  assert.match(plan({ h: code('html', '<p>', .1, 'a.html') }).problem, /실행할 코드가 없습니다/);
  const own = { d: code('dockerfile', 'FROM nginx\nCOPY index.html /', .1), h: code('html', '<p>', .2, 'index.html') };
  assert.deepEqual(dockerBuild(plan(own)), { dockerfile: own.d.code, files: { 'index.html': '<p>' }, stages: [] });
  assert.match(plan({ ...own, e: code('dockerfile', 'FROM a', .3) }).problem, /하나만/);
});

test('file names follow the language, stay inside the folder and do not collide', () => {
  assert.equal(codeFileName({ language: 'python', filename: 'script.js' }), 'script.py');
  assert.equal(codeFileName({ language: 'cpp', filename: 'a.hpp' }), 'a.hpp');
  assert.equal(codeFileName({ language: 'python', filename: '../../etc/분석.py' }), '분석.py');
  assert.equal(codeFileName({ language: 'bash', filename: '' }), 'code.sh');
  const names = plan({ a: code('python', '1', .1, 'a.py'), b: code('python', '2', .2, 'A.py') }).entries.map(entry => entry.name);
  assert.deepEqual(names, ['a.py', 'A-2.py']);
});

test('the image has the name the VM gives it', async () => {
  assert.equal(await dockerfileReference({ dockerfile: 'FROM debian\nCOPY app/ ./\n', files: { 'app/main.py': 'print("한글")\n', 'app/분석.py': 'x=1\n' } }), 'localhost/agora-dockerfile:16e368b21ec58660b8e0939688a964c6f34ccccb');
  const built = dockerBuild(plan({ a: code('c', 'int main(){}', .1, 'a.c') })), spec = await buildSpec(built);
  assert.equal(spec.requires.length, built.stages.length);
  assert.ok(spec.dockerfile.includes(`FROM ${await dockerfileReference(built.stages[0])} AS compiler`));
  // Elsewhere the stages are part of the one Dockerfile.
  const portable = portableBuild(built);
  assert.ok(!/localhost\/agora/.test(portable.Dockerfile)); assert.match(portable.Dockerfile, /^FROM \S+ AS compiler$/m); assert.equal(portable['native/a.c'], 'int main(){}');
});

/** Runs what an image would run, on this machine. */
function runLocally(items) {
  const built = dockerBuild(plan(items)), root = fs.mkdtempSync(path.join(os.tmpdir(), 'agora-build-'));
  try {
    for (const [name, text] of Object.entries(built.files)) {
      const file = path.join(root, name);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, text.replaceAll('/usr/local/lib/agora', `${root}/agora`).replaceAll("'/app/", `'${root}/app/`).replace(/\bexec python /g, 'exec python3 '));
    }
    return spawnSync('bash', [`${root}/agora/run`], { cwd: `${root}/app`, encoding: 'utf8', timeout: 30_000 });
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
}

test('a built run keeps variables, passes output on and stops at the first failure', { skip: spawnSync('python3', ['--version']).status !== 0 }, () => {
  const items = {
    v: value('integer'), a: code('python', 'import sys\nkept = int(sys.stdin.read())\nprint(kept * 2)', .9, 'a.py'), o: out(.8),
    b: code('javascript', 'let seen = require("fs").readFileSync(0, "utf8").trim(); console.log("js " + seen);', .7, 'b.js'),
    c: code('bash', 'X="한글"; echo "sh"', .6, 'c.sh'), d: code('python', 'print("kept", kept)', .5, 'd.py'), e: code('bash', 'echo "$X"; exit 3', .4, 'e.sh'), f: code('python', 'print("never")', .3, 'f.py'),
    1: edge('v', 'a'), 2: edge('a', 'o'), 3: edge('o', 'b'), 4: edge('b', 'c'), 5: edge('c', 'd'), 6: edge('d', 'e'), 7: edge('e', 'f'),
  };
  const result = runLocally(items);
  assert.equal(result.stdout, '14\njs 14\nsh\nkept 7\n한글\n', result.stderr);
  assert.equal(result.status, 3);
});

test('the download is an archive that tar reads, with long and Korean names', async () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'agora-tar-'));
  try {
    const files = { Dockerfile: 'FROM debian\n', 'app/분석.py': 'x = "한글"\n', [`app/${'n'.repeat(120)}.txt`]: 'long', 'app/empty': '' };
    fs.writeFileSync(`${folder}/a.tar`, Buffer.from(await tarFile(files, '내 빌드').arrayBuffer()));
    execFileSync('tar', ['-xf', 'a.tar'], { cwd: folder });
    for (const [name, text] of Object.entries(files)) assert.equal(fs.readFileSync(`${folder}/내 빌드/${name}`, 'utf8'), text);
  } finally { fs.rmSync(folder, { recursive: true, force: true }); }
});

const WORLD = { width: 1000, height: 1000 };
function canvas(changes = {}) {
  let items = { f: { ...newFrame(), title: 'App', x: 0, y: 0, width: .5, height: .99, frameRoles: ['build'] }, a: code('python', 'print(1)', .1, 'a.py'), b: code('python', 'print(2)', .2, 'b.py'),
    far: code('python', 'print(3)', .2, 'far.py', .8), box: { kind: 'shape', runtimeRole: 'container', containerName: 'box', x: .6, y: .5, width: .1, height: .1 }, link: edge('f', 'box'), ...changes };
  const index = new CanvasSpatialBTree(items, WORLD), sent = [], images = {}, languages = { python: { engine: 'py312' } };
  const query = area => index.query(area);
  let controls = null;
  const set = next => { items = { ...items, ...next }; index.update(items, WORLD, 0, null); controls?.update(items); };
  const controller = createContainerController({
    getItems: () => items, canExecute: () => true, visible: () => true, getBuild: id => builds.of(id), onLanguages: () => controls?.update(undefined, { again: true }),
    saveState: (id, field, state) => { const { [field]: _old, ...rest } = items[id]; set({ [id]: state ? { ...rest, [field]: state } : rest }); },
    request: async body => {
      sent.push(body);
      if (body.operation === 'status') return { vm: 'running', languages, containers: {}, images: Object.fromEntries(body.images.map(name => [name, images[name] || { status: 'missing' }])) };
      return {};
    },
  });
  const builds = createBuilds({ getItems: () => items, query, getRuntime: () => controller.languages });
  controls = createFrameControls({ getItems: () => items, query, controller, builds, setLocked() {}, setHidden() {} });
  controls.update(items);
  return { controls, controller, builds, sent, images, set, get items() { return items; } };
}

test('a frame builds the code inside it and tells when the code changed', async () => {
  const page = canvas(), view = () => page.controls.getView('f').build;
  assert.deepEqual(view().entries.map(({ name, order: place }) => [place, name]), [[1, 'a.py'], [2, 'b.py']]);
  assert.equal(view().phase, 'missing');
  await page.controls.build('f', 'start');
  const request = page.sent.find(body => body.operation === 'image_prepare');
  assert.equal(request.objectId, 'f'); assert.equal(request.image.owner, 'f');
  assert.match(request.image.dockerfile, /python:3\.12/, 'built for the engine of the VM');
  assert.equal(view().phase, 'queued');
  page.images[await dockerfileReference(request.image)] = { status: 'ready', size: 5 };
  await page.controller.poll();
  assert.deepEqual([view().phase, view().size], ['ready', 5]);
  // Someone who may not execute does not know the engines, yet sees the same.
  const other = createBuilds({ getItems: () => page.items, query: () => [], getRuntime: () => null });
  assert.equal(buildPhase({ status: 'ready', key: other.of('a').key.split('.')[0] + '.x' }, other.of('a')), 'ready');
  page.set({ a: { ...page.items.a, x: .11 } });
  assert.equal(view().phase, 'ready', 'moving a code without changing the order is no change');
  page.set({ a: { ...page.items.a, code: 'print(10)' } });
  assert.equal(view().phase, 'changed');
  page.set({ a: { ...page.items.a, y: .3 } });
  assert.deepEqual(view().entries.map(entry => entry.name), ['b.py', 'a.py']);
  page.set({ far: { ...page.items.far, x: .1, y: .6 } });
  assert.equal(view().entries.length, 3, 'a code moved in joins the build');
});

test('a container starts from a connected frame or code, and an image object wins over a code', async () => {
  const page = canvas();
  assert.deepEqual(connectedImageIds(page.items, 'box'), ['f']);
  await page.controller.start('box');
  const start = page.sent.find(body => body.operation === 'start');
  assert.equal(start.image.source, 'dockerfile'); assert.ok(start.image.files['app/a.py']);
  page.set({ link: edge('far', 'box') });
  await page.controller.start('box');
  assert.deepEqual(Object.keys(page.sent.filter(body => body.operation === 'start')[1].image.files).filter(name => name.startsWith('app/')), ['app/far.py']);
  page.set({ img: { kind: 'shape', runtimeRole: 'container-image', imageSource: 'registry', imageName: 'alpine' }, more: edge('img', 'box') });
  assert.deepEqual(connectedImageIds(page.items, 'box'), ['img']);
});

test('a frame without runnable code says why, and is not sent', async () => {
  const page = canvas({ a: code('html', '<p>', .1, 'a.html'), b: out(.2) });
  assert.equal(page.controls.getView('f').build.phase, 'invalid');
  await assert.rejects(page.controls.build('f', 'start'), /실행할 코드가 없습니다/);
  assert.match(page.controls.getView('f').message, /실행할 코드가 없습니다/);
  assert.ok(!page.sent.some(body => body.operation === 'image_prepare'));
  assert.equal(errorText('이미지 빌드에 실패했습니다.\nx.c:1: error'), '이미지 빌드에 실패했습니다.\nx.c:1: error');
});

test('a build that was edited meanwhile is called off as it was sent', async () => {
  const page = canvas();
  await page.controls.build('f', 'start');
  const sent = page.sent.find(body => body.operation === 'image_prepare').image;
  page.set({ a: { ...page.items.a, code: 'changed' } });
  await page.controls.build('f', 'cancel');
  assert.deepEqual(page.sent.find(body => body.operation === 'image_remove').image, sent);
});

test('the build state belongs to frames and images only', () => {
  const frame = { ...newFrame(), x: 0, y: 0, width: .5, height: .5, frameRoles: ['build'], imageState: { status: 'ready', key: 'k' }, permission: 'default' };
  const manifest = exportManifest({ f: frame });
  assert.deepEqual(manifest.items.f.frameRoles, ['build']);
  const planned = changes => planManifest({ ...manifest, items: { f: { ...manifest.items.f, ...changes } } }, {});
  assert.doesNotThrow(() => planned({ imageState: { status: 'error', error: 'x'.repeat(3000) } }));
  for (const changes of [{ imageState: 'ready' }, { imageState: { error: 'x'.repeat(5000) } }, { containerState: { status: 'running' } }]) assert.throws(() => planned(changes));
});
