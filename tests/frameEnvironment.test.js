import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createFrameControls } from '../src/canvas/portfolio/frameControl.js';
import { environmentOf, parseFrameEnv, READ_VARIABLE } from '../src/canvas/portfolio/frameEnvironment.js';
import { hasFrameControls, newFrame, validFrame } from '../src/canvas/portfolio/frameModel.js';
import { buildCreatedObject } from '../src/canvas/objectCreation.js';
import { runtimeLanguages } from '../src/canvas/runtime/runtimeLanguages.js';
import { exportManifest, planManifest } from '../src/canvas/asCode/manifest.js';
import { hitTestVector } from '../src/canvas/vectorHitTest.js';
import CanvasSpatialBTree from '../src/components/CanvasSpatialBTree.js';

const WORLD = { width: 1000, height: 1000 };
const frame = (frameEnv, box = {}, frameRoles = ['env']) => ({ ...newFrame(), x: 0, y: 0, width: .6, height: .6, frameRoles, frameEnv, title: 'Env', ...box });
const code = (x, y, language = 'python') => ({ kind: 'code', code: '', language, x, y, width: .1, height: .1 });
const read = (items, id) => { const index = new CanvasSpatialBTree(items, WORLD); return environmentOf(id, items, area => index.query(area)); };

test('.env text becomes variables', () => {
  assert.deepEqual(parseFrameEnv('# site\n\n API_URL = https://a.b/?x=1 \r\nexport MODE="dev mode"\nONE=\'\nEMPTY=\n_x=\'a "b"\''), { variables: { API_URL: 'https://a.b/?x=1', MODE: 'dev mode', ONE: "'", EMPTY: '', _x: 'a "b"' }, problem: '' });
  for (const [text, line] of [['A=1\nnoequals', 2], ['=x', 1], ['1A=x', 1], ['A-B=x', 1], ['PATH=/x', 1], ['AGORA_X=1', 1], ['A=1\n\nA=2', 3]]) assert.match(parseFrameEnv(text).problem, new RegExp(`^${line}번째 줄`), text);
  assert.match(parseFrameEnv(Array.from({ length: 65 }, (_, n) => `A${n}=`).join('\n')).problem, /64개/);
  assert.match(parseFrameEnv('A=' + '한'.repeat(6000)).problem, /16KB/);
  assert.equal(parseFrameEnv(undefined).problem, '');
});

test('only code inside an environment frame gets its variables, and the inner frame wins', () => {
  const items = {
    inner: frame('MODE=inner\nDEEP=1', { x: .05, y: .05, width: .2, height: .2 }), outer: frame('MODE=outer\nURL=u'),
    off: frame('OFF=1', {}, ['objects']), deep: code(.1, .1), shallow: code(.4, .4), outside: code(.8, .8),
  };
  assert.deepEqual(read(items, 'deep'), { MODE: 'inner', URL: 'u', DEEP: '1' });
  assert.deepEqual(read(items, 'shallow'), { MODE: 'outer', URL: 'u' });
  assert.deepEqual(read(items, 'outside'), {});
  items.outer = frame('bad line');
  assert.throws(() => read(items, 'shallow'), /Env.*1번째 줄/);
  assert.deepEqual(read(items, 'outside'), {});
});

test('the frame shows names, never values, and what is wrong', () => {
  let items = { f: frame('TOKEN=s3cret'), a: code(.1, .1), b: code(.3, .3, 'cpp'), c: code(.8, .8) };
  const index = new CanvasSpatialBTree(items, WORLD), controls = createFrameControls({ getItems: () => items, query: area => index.query(area) });
  controls.update(items);
  assert.deepEqual(controls.getView('f').env, { names: ['TOKEN'], problem: '', codes: 2, languages: ['cpp', 'python'] });
  assert.ok(!JSON.stringify(controls.getView('f')).includes('s3cret'));
  items = { ...items, f: frame('TOKEN') }; index.update(items, WORLD, 0, null); controls.update(items);
  assert.match(controls.getView('f').env.problem, /1번째 줄/);
});

test('the tool makes one, and it survives a manifest', () => {
  const { item } = buildCreatedObject('env-frame', { x: .5, y: .5 }, { permission: 'default' });
  assert.deepEqual([item.kind, item.frameRoles, item.frameEnv], ['frame', ['env'], '']);
  assert.ok(hasFrameControls(item) && validFrame(item));
  assert.equal(validFrame({ ...newFrame(), frameEnv: 1 }), false); assert.equal(validFrame({ ...newFrame(), frameEnv: 'x'.repeat(20001) }), false);
  const manifest = exportManifest({ f: frame('A=1') });
  assert.equal(manifest.items.f.frameEnv, 'A=1');
  assert.ok(planManifest(JSON.stringify(manifest), {}, ['default']));
  assert.throws(() => planManifest(JSON.stringify({ ...manifest, items: { s: { kind: 'shape', shapeType: 'rectangle', x: 0, y: 0, width: .1, height: .1, frameEnv: 'A=1' } } }), {}, ['default']), /프레임 설정/);
});

test('every language that runs has a way to read them, with the names the VM keeps', () => {
  for (const language of runtimeLanguages) assert.ok(READ_VARIABLE[language]?.('A'), language);
  let vm; try { vm = readFileSync(new URL('../../hypervisor-for-agora/runtime/runtime_options.py', import.meta.url), 'utf8'); } catch { return; }
  for (const [, name] of vm.match(/ENV_RESERVED=frozenset\(([^]*?)\)\)/)[1].matchAll(/'(\w+)'/g)) assert.notEqual(parseFrameEnv(`${name}=x`).problem, '', name);
});

test('a frame at rest is picked by the title above it', () => {
  const items = { f: frame('', { x: .2, y: .2, title: '개발 환경' }) }, index = new CanvasSpatialBTree(items, WORLD);
  const hit = (x, y) => hitTestVector(index, { x: x / 1000, y: y / 1000 }, WORLD, 1, new Map(), 1, () => ({ width: 600, height: 600 }))?.id;
  assert.equal(hit(230, 182), 'f');
  assert.equal(hit(230, 168), undefined); assert.equal(hit(500, 182), undefined); assert.equal(hit(500, 500), undefined);
});
