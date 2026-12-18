// Connector waypoints: after the start object, clicks on empty canvas are points the line passes
// through in order; Backspace takes the last back; the handles move them; the inspector clears them.
import assert from 'node:assert/strict';
import { writeObjectVisibilityPatch } from '../../src/canvas/styling/objectStyleModel.js';
const { chromium } = await import(process.env.AGORA_E2E_PLAYWRIGHT_MODULE || 'playwright-core');
const origin = process.env.AGORA_E2E_ORIGIN || 'https://localhost:5191', shots = process.env.AGORA_E2E_SCREENSHOTS || '/tmp';
// REQUIRE_GPU=1: draw with a software GPU and insist that the idle objects leave the DOM.
const gpu = process.env.REQUIRE_GPU === '1';
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox', '--ignore-gpu-blocklist', ...(gpu ? ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] : ['--enable-unsafe-webgpu', '--enable-features=Vulkan'])] });
const user = { email: 'waypoints@example.invalid', nickname: 'Connect', tag_number: 1, role: 'ROLE_USER', status: 'ACTIVE' };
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
        for (const op of data.operations) { if (op.action === 'delete') { delete latest[op.id]; items[op.id] = null; } else if (op.id) { const next = { ...latest[op.id], ...op.patch }; for (const key of op.unset || []) delete next[key]; items[op.id] = latest[op.id] = next; } }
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


  const scenePoint = (x, y) => page.evaluate(([x, y]) => { const box = document.querySelector('.canvas-scene').getBoundingClientRect(); return [box.left + x * box.width, box.top + y * box.height]; }, [x, y]);
  const clicked = [];
  const clickAt = async (x, y) => { const point = await scenePoint(x, y); clicked.push(point); await page.mouse.move(...point, { steps: 4 }); await page.waitForTimeout(120); await page.mouse.down(); await page.mouse.up(); await page.waitForTimeout(120); };
  // Where something is drawn on screen, to compare with where the pointer was.
  const centres = selector => page.evaluate(selector => [...document.querySelectorAll(selector)].map(node => { const box = node.getBoundingClientRect(); return [box.left + box.width / 2, box.top + box.height / 2]; }), selector);
  const under = (drawn, wanted, label) => { assert.equal(drawn.length, wanted.length, label); drawn.forEach((point, index) => assert.ok(Math.hypot(point[0] - wanted[index][0], point[1] - wanted[index][1]) < 3, `${label} ${index + 1}: drawn at ${point}, pointer at ${wanted[index]}`)); };
  const dots = () => page.evaluate(() => [...document.querySelectorAll('.connector-creation-preview-waypoint')].map(node => node.textContent));
  // Empty spots on the scene, away from every object and from the tool dock at the bottom.
  const route = [{ x: .35, y: .58 }, { x: .62, y: .8 }, { x: .76, y: .48 }];

  await tool('연결');
  // The first click after the page opens is sometimes not delivered; pick the start again then.
  for (let attempt = 0; attempt < 3 && (await pending()).source !== 'code'; attempt++) { await press('code'); await page.waitForTimeout(200); }
  assert.equal((await pending()).source, 'code');
  await clickAt(route[0].x, route[0].y);
  await clickAt(.5, .5);                        // a mistake...
  assert.deepEqual(await dots(), ['1', '2']);
  await page.keyboard.press('Backspace');       // ...taken back
  await page.waitForTimeout(100);
  assert.deepEqual(await dots(), ['1'], 'Backspace removes only the last waypoint');
  assert.equal((await pending()).source, 'code', 'the connection is still pending');
  for (const point of route.slice(1)) await clickAt(point.x, point.y);
  assert.deepEqual(await dots(), ['1', '2', '3'], 'each click on empty canvas adds a numbered waypoint');
  const route_ = [clicked[0], ...clicked.slice(2)];
  under(await centres('.connector-creation-preview-waypoint circle'), route_, 'waypoint dot');
  await over('note');
  const preview = await pending();
  assert.ok(preview.target && preview.line, 'the target is still offered');
  await page.screenshot({ path: `${shots}/waypoints-pending.png` });
  await press('note');
  await page.waitForTimeout(150);
  assert.deepEqual(await pending(), NOTHING, 'nothing of the pending connection is left');
  assert.deepEqual(await dots(), []);
  const [id, found] = Object.entries(latest).find(([, item]) => item.kind === 'connector' && item.from === 'code' && item.to === 'note') || [];
  assert.ok(found?.waypoints?.length === 3, `the connector keeps 3 waypoints: ${JSON.stringify(found)}`);
  const link = structuredClone(found);

  // Select it: the waypoints are its handles, and the inspector says how many there are.
  await tool('선택');
  await page.evaluate(id => window.frelogCanvas.select?.([id]), id);
  if (!(await page.locator('.shape-arrow-bend-handle[data-waypoint]').count())) {
    // Select by clicking on the line next to the second waypoint.
    await clickAt(route[1].x, route[1].y);
  }
  await page.locator('.shape-arrow-bend-handle[data-waypoint="2"]').waitFor({ timeout: 5000 });
  under(await centres('.shape-arrow-bend-handle[data-waypoint]'), route_, 'waypoint handle');
  assert.ok(await page.getByText('경유점 3개').count(), 'the inspector counts the waypoints');
  await page.screenshot({ path: `${shots}/waypoints-selected.png` });
  const handle = await page.locator('.shape-arrow-bend-handle[data-waypoint="2"]').boundingBox();
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
  await page.mouse.down();
  const target = await scenePoint(.66, .7);
  await page.mouse.move(target[0], target[1], { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(600);
  under(await centres('.shape-arrow-bend-handle[data-waypoint]'), [route_[0], target, route_[2]], 'after dragging the second, handle');
  assert.notDeepEqual(latest[id].waypoints[1], link.waypoints[1], 'the drag is saved');
  assert.deepEqual([latest[id].waypoints[0], latest[id].waypoints[2]], [link.waypoints[0], link.waypoints[2]], 'the other waypoints stay');

  await page.getByRole('button', { name: '경유점 지우기' }).click();
  await page.waitForTimeout(400);
  assert.equal('waypoints' in latest[id], false, 'clearing removes the waypoints');
  assert.equal(await page.locator('.shape-arrow-bend-handle[data-waypoint]').count(), 0);

  assert.deepEqual(errors, []);
  console.log(`PASS: connector waypoints${gpu ? ' (GPU)' : ''}`);
} finally { await browser.close(); }
