// Connecting objects: the line follows the pointer, only what can be joined is marked, and
// afterwards nothing of it is left and no object is replaced by a stand-in picture.
import assert from 'node:assert/strict';
import { writeObjectVisibilityPatch } from '../../src/canvas/styling/objectStyleModel.js';
const { chromium } = await import(process.env.AGORA_E2E_PLAYWRIGHT_MODULE || 'playwright-core');
const origin = process.env.AGORA_E2E_ORIGIN || 'https://localhost:5191', shots = process.env.AGORA_E2E_SCREENSHOTS || '/tmp';
// REQUIRE_GPU=1: draw with a software GPU and insist that the idle objects leave the DOM.
const gpu = process.env.REQUIRE_GPU === '1';
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox', '--ignore-gpu-blocklist', ...(gpu ? ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] : ['--enable-unsafe-webgpu', '--enable-features=Vulkan'])] });
const user = { email: 'connect@example.invalid', nickname: 'Connect', tag_number: 1, role: 'ROLE_USER', status: 'ACTIVE' };
const token = 'eyJhbGciOiJIUzI1NiJ9.' + Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 600 })).toString('base64url') + '.connect';
const permission = ['default'], policies = { default: { read: true, write: true, execute: true } };
const shape = extra => ({ kind: 'shape', shapeType: 'rectangle', permission, ...extra });
const ghost = shape({ fill: '#fecaca', color: '#b91c1c', x: .32, y: .4, width: .06, height: .1 });
const latest = {
  img: shape({ runtimeRole: 'container-image', imageSource: 'registry', imageName: 'python:3.12-slim', dockerfile: '', x: .1, y: .08, width: .2, height: .24 }),
  box: shape({ runtimeRole: 'container', containerName: 'web', containerCommand: '', containerEnv: '', x: .4, y: .08, width: .22, height: .26 }),
  idle: shape({ runtimeRole: 'container', containerName: 'other', containerCommand: '', containerEnv: '', x: .64, y: .08, width: .2, height: .24 }),
  code: { kind: 'code', language: 'python', code: 'print(1)\nprint(2)', x: .1, y: .4, width: .2, height: .2, permission },
  md: { kind: 'text', renderMode: 'markdown', text: '# Title\n- a\n- b', x: .1, y: .68, width: .2, height: .16, permission },
  note: { kind: 'note', text: 'memo', x: .4, y: .6, width: .14, height: .16, permission },
  ghost: { ...ghost, ...writeObjectVisibilityPatch(ghost, { hidden: true }) },
};
const errors = [];
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: 'ko-KR', ignoreHTTPSErrors: process.env.AGORA_E2E_INSECURE_LOCAL_TLS === '1' });
  if (gpu) await context.addInitScript(() => { for (const type of [window.WebGLRenderingContext, window.WebGL2RenderingContext]) { const read = type.prototype.getParameter; type.prototype.getParameter = function (name) { return name === 37446 ? 'Test GPU' : read.call(this, name); }; } });
  await context.addInitScript(({ token, user }) => { const f = window.fetch; window.fetch = function (input) { return String(input?.url ?? input).includes('/api/auth/session/refresh') ? Promise.resolve(new Response(JSON.stringify({ accessToken: token }), { status: 200, headers: { 'Content-Type': 'application/json' } })) : f.apply(this, arguments); }; localStorage.setItem('agora_user', JSON.stringify(user)); }, { token, user });
  let revision = 0;
  const answer = body => (body?.operation === 'status' ? { vm: 'stopped', containers: {}, images: {} } : {});
  await context.route(url => url.pathname.startsWith('/api/'), route => {
    const path = new URL(route.request().url()).pathname;
    let data = { canvas_id: 999014, canvas_name: 'Connect fixture' };
    if (path === '/api/auth/me') data = user;
    else if (path.endsWith('/access')) data = { ws_port: 8002, canvas_access_token: 'fixture' };
    else if (path.endsWith('/runtime/containers')) data = answer(route.request().postDataJSON());
    else if (path.endsWith('/settings')) data = { canvas_name: 'Connect fixture', settings_revision: 0, visibility: 'private', participants: [], group_permissions: policies, can_manage: true };
    return route.fulfill({ json: data });
  });
  await context.routeWebSocket(/\/wss\/port\//, ws => {
    const rtc = ws.url().includes('/rtc/'), client = new URL(ws.url()).searchParams.get('client_id');
    setTimeout(() => ws.send(JSON.stringify(rtc ? { type: 'rtc_ready' } : { type: 'init_items', items: latest, groups: ['default'], write_groups: ['default'], execute_groups: ['default'], is_admin: true, sync_protocol: 2, sync_user_id: 7, revision: 0, accepted_count: 0, rtc_canvas_connection_id: 'fixture', rtc_canvas_connection_hash: 'proof' })), 100);
    ws.onMessage(raw => {
      const data = JSON.parse(String(raw));
      if (data.type === 'rtc_join') ws.send(JSON.stringify({ type: 'rtc_peers', self_peer_id: 'peer', peers: [] }));
      if (data.type === 'runtime_execute') ws.send(JSON.stringify({ type: 'runtime_result', request_id: data.request_id, ok: true, result: answer(data.service?.body) }));
      if (data.type === 'canvas_ops') {
        const items = {};
        for (const op of data.operations) { if (op.action === 'delete') { delete latest[op.id]; items[op.id] = null; } else if (op.id) items[op.id] = latest[op.id] = { ...latest[op.id], ...op.patch }; }
        ws.send(JSON.stringify({ type: 'canvas_commit', client_id: client, author_id: 7, request_count: data.request_count, revision: ++revision, items }));
      }
    });
  });
  const page = await context.newPage();
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(origin + '/canvases/999014');
  await page.waitForFunction(() => window.frelogCanvas?.read());
  await page.locator('.canvas-loading-status.is-overlay').waitFor({ state: 'hidden' });

  const away = () => page.mouse.move(1000, 900);
  const at = async (id, fx = .5, fy = .5) => {
    const { x, y, width, height } = latest[id];
    return page.evaluate(([x, y]) => { const box = document.querySelector('.canvas-scene').getBoundingClientRect(); return [box.left + x * box.width, box.top + y * box.height]; }, [x + width * fx, y + height * fy]);
  };
  const over = async (id, fx, fy) => { await page.mouse.move(...await at(id, fx, fy), { steps: 4 }); await page.waitForTimeout(250); };
  const press = async (id, fx, fy) => { await over(id, fx, fy); await page.mouse.down(); await page.mouse.up(); };
  const tool = name => page.locator(`.canvas-quick-dock button[aria-label^="${name}"], .canvas-quick-dock button[aria-label^="오브젝트 ${name}"]`).first().click();
  // What is drawn of a pending connection: its line, whether a target is marked, the prompt.
  const pending = () => page.evaluate(() => ({
    line: document.querySelector('.connector-creation-preview-shaft')?.getAttribute('d') || '',
    target: document.querySelector('.connector-creation-preview-target')?.getAttribute('opacity') === '1',
    source: document.querySelector('.canvas-scene .connection-source')?.dataset.itemId ?? null,
    prompt: [...document.querySelectorAll('.toast-message')].some(node => node.textContent.includes('도착 오브젝트')),
  }));
  const NOTHING = { line: '', target: false, source: null, prompt: false };
  const standIns = () => page.evaluate(() => { const { scene } = document.querySelector('.canvas-stage').__agoraDiagnostics; return [...scene.representations].filter(([, value]) => value.result.standIn).map(([id]) => id).filter(id => id !== 'ghost'); });
  const shownAsDom = () => page.evaluate(() => [...document.querySelectorAll('.canvas-depth-layer .canvas-object:not(.gpu-shell)')].map(node => node.dataset.itemId));
  const settled = async label => {
    if (!gpu) return;
    await away();
    await page.waitForFunction(() => !document.querySelector('.canvas-depth-layer .canvas-object:not(.gpu-shell)'), null, { timeout: 20_000 }).catch(async () => assert.fail(`${label}: still DOM: ${await shownAsDom()}`));
    assert.deepEqual(await standIns(), [], `${label}: every object shows its own picture`);
  };
  await settled('opened');

  const connectors = () => Object.values(latest).filter(item => item.kind === 'connector').map(item => `${item.from}>${item.to}`);
  for (const [from, to] of [['img', 'box'], ['code', 'note'], ['md', 'code']]) {
    await tool('연결');
    await press(from);
    await page.waitForTimeout(150);
    assert.equal((await pending()).source, from, 'the starting object is outlined');
    if (gpu) assert.deepEqual(await shownAsDom(), [], `${from} keeps its GPU picture while it is being connected`);
    assert.deepEqual(await standIns(), []);
    await over(to);
    const marked = await pending();
    assert.ok(marked.target && marked.line, 'the object under the pointer is marked');
    // On to empty canvas, where a hidden object lies: the line follows, nothing is marked.
    await over('ghost');
    const free = await pending();
    assert.equal(free.target, false, 'a hidden object is not offered as a target');
    assert.ok(free.line && free.line !== marked.line, 'the line follows the pointer over empty canvas');
    await over(from);
    assert.equal((await pending()).line, '', 'no line into the starting object itself');
    await press(to);
    await page.waitForTimeout(60);
    assert.deepEqual(await standIns(), [], `${from} > ${to}: no stand-in right after connecting`);
    assert.deepEqual(await pending(), NOTHING, 'nothing of the pending connection is left');
    if (to === 'box') {
      // What the viewer sees of the container: its DOM where that shows, else the GPU's picture of it.
      const read = () => page.evaluate(() => {
        const node = document.querySelector('.canvas-depth-layer .canvas-object[data-item-id="box"]:not(.gpu-shell)');
        const { gpu } = document.querySelector('.canvas-stage').__agoraDiagnostics, entry = gpu.peek('box');
        return node ? node.textContent : entry && !entry.stale ? entry.html : 'outdated picture';
      });
      assert.match(await read(), /python:3\.12-slim/, 'the container names the connected image at once');
      assert.doesNotMatch(await read(), /연결된 이미지 없음/);
      if (gpu) assert.ok(!(await shownAsDom()).includes('idle'), 'a container that nothing was connected to is left alone');
    }
    await page.screenshot({ path: `${shots}/connect-${from}-${to}.png` });
    await settled(`${from} > ${to}`);
  }
  assert.deepEqual(connectors(), ['img>box', 'code>note', 'md>code']);

  // Leaving it half way, by Escape or another tool, leaves nothing either.
  for (const leave of [() => page.keyboard.press('Escape'), () => tool('선택')]) {
    await tool('연결'); await press('note'); await over('box');
    assert.ok((await pending()).line);
    await leave();
    await page.waitForTimeout(150);
    assert.deepEqual(await pending(), NOTHING);
    await settled('left half way');
  }
  await tool('선택');

  // The same handover after editing without a change.
  await page.mouse.dblclick(...await at('note', .5, .7));
  await page.waitForTimeout(500);
  if (gpu) assert.deepEqual(await shownAsDom(), ['note'], 'the note is being edited');
  await page.keyboard.press('Escape');
  await page.mouse.click(1000, 620);
  await page.waitForTimeout(100);
  if (gpu) assert.deepEqual(await standIns(), [], 'an edited object shows its DOM until captured');
  await settled('edited');

  assert.deepEqual(errors, []);
  console.log(`PASS: connecting objects${gpu ? ' (GPU)' : ''}`);
} finally { await browser.close(); }
