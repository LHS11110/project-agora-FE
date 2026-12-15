// Frames with functions: containers inside a frame are started and stopped together, objects
// locked and hidden, slides chosen; and the VM's lifetime is set in the runtime settings.
import assert from 'node:assert/strict';
const { chromium } = await import(process.env.AGORA_E2E_PLAYWRIGHT_MODULE || 'playwright-core');
const origin = process.env.AGORA_E2E_ORIGIN || 'https://localhost:5191', shots = process.env.AGORA_E2E_SCREENSHOTS || '/tmp';
// REQUIRE_GPU=1: draw with a software GPU and insist that the idle frame leaves the DOM.
const gpu = process.env.REQUIRE_GPU === '1';
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox', '--ignore-gpu-blocklist', ...(gpu ? ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] : ['--enable-unsafe-webgpu', '--enable-features=Vulkan'])] });
const user = { email: 'frames@example.invalid', nickname: 'Frames', tag_number: 1, role: 'ROLE_USER', status: 'ACTIVE' };
const token = 'eyJhbGciOiJIUzI1NiJ9.' + Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 600 })).toString('base64url') + '.frames';
const permission = ['default'], policies = { default: { read: true, write: true, execute: true } };
const box = (name, x, y) => ({ kind: 'shape', shapeType: 'rectangle', runtimeRole: 'container', containerName: name, containerCommand: '', containerEnv: '', x, y, width: .2, height: .2, permission });
const link = to => ({ kind: 'connector', from: 'img', to, permission });
const items = {
  f: { kind: 'frame', title: 'Servers', text: '', frameOrder: 0, fill: '#ffffff', rotation: 0, depth: -1000, x: .05, y: .08, width: .55, height: .5, permission },
  img: { kind: 'shape', shapeType: 'rectangle', runtimeRole: 'container-image', imageSource: 'registry', imageName: 'alpine:3', dockerfile: '', x: .68, y: .1, width: .2, height: .22, permission },
  a: box('web', .08, .2), b: box('db', .33, .2), out: box('outside', .68, .4),
  la: link('a'), lb: link('b'), lo: link('out'),
};
const errors = [], operations = [], managed = [];
const vm = {};
const containers = body => {
  if (body.operation !== 'status' && body.objectId) operations.push(`${body.operation} ${body.objectId}`);
  if (body.operation === 'start') { vm[body.objectId] = { status: 'running', job: { status: 'done' } }; return { container: body.objectId, job: { status: 'done' } }; }
  if (body.operation === 'stop') { vm[body.objectId] = { status: 'exited', exitCode: 0, job: { status: 'done' } }; return { stopped: true }; }
  if (body.operation === 'status') return { vm: 'running', containers: Object.fromEntries(body.containers.map(id => [id, vm[id] || { status: 'missing' }])), images: {} };
  return {};
};
let runtime = { revision: 3, resourceTemplate: 'small', resourceTemplates: { small: { label: 'Small', vcpus: 1, memoryMiB: 2048 } }, diskGiB: 6, diskSizesGiB: [6, 12],
  languages: { cpp: { engine: 'gcc', executionMode: 'session' } }, catalog: { cpp: { label: 'C++', engines: { gcc: { label: 'GCC', mode: 'session' } }, fields: {} } },
  lifetime: { mode: 'idle', idleMinutes: 30, until: null, keepContainers: true }, idleMinuteChoices: [10, 30, 60, 180, 360, 720, 1440] };
const manage = body => { managed.push(body); if (body.action === 'lifetime_set') runtime = { ...runtime, lifetime: body.lifetime, revision: runtime.revision + 1 }; return runtime; };
try {
  let revision = 0; const latest = structuredClone(items), caps = { groups: permission, write_groups: permission, execute_groups: permission, is_admin: true };
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: 'ko-KR', ignoreHTTPSErrors: process.env.AGORA_E2E_INSECURE_LOCAL_TLS === '1' });
  await context.addInitScript(({ token, user }) => { const f = window.fetch; window.fetch = function (input) { return String(input?.url ?? input).includes('/api/auth/session/refresh') ? Promise.resolve(new Response(JSON.stringify({ accessToken: token }), { status: 200, headers: { 'Content-Type': 'application/json' } })) : f.apply(this, arguments); }; localStorage.setItem('agora_user', JSON.stringify(user)); }, { token, user });
  // The app leaves drawing to the DOM when the GPU is emulated; here the emulated one will do.
  if (gpu) await context.addInitScript(() => { for (const type of [window.WebGLRenderingContext, window.WebGL2RenderingContext]) { const read = type.prototype.getParameter; type.prototype.getParameter = function (name) { return name === 37446 ? 'Test GPU' : read.call(this, name); }; } });
  await context.route(url => url.pathname.startsWith('/api/'), r => {
    const path = new URL(r.request().url()).pathname; let data = { canvas_id: 999011, canvas_name: 'Frame functions' };
    if (path === '/api/auth/me') data = user; else if (path.endsWith('/access')) data = { ws_port: 8002, canvas_access_token: 'fixture' };
    else if (path.endsWith('/runtime/containers')) data = containers(r.request().postDataJSON());
    else if (path.endsWith('/settings')) data = { canvas_name: 'Frame functions', settings_revision: revision, visibility: 'private', participants: [], group_permissions: policies, can_manage: true };
    return r.fulfill({ json: data });
  });
  await context.routeWebSocket(/\/wss\/port\//, ws => {
    const rtc = ws.url().includes('/rtc/'), client = new URL(ws.url()).searchParams.get('client_id');
    setTimeout(() => ws.send(JSON.stringify(rtc ? { type: 'rtc_ready' } : { type: 'init_items', items: latest, ...caps, sync_protocol: 2, sync_user_id: 7, revision: 0, accepted_count: 0, rtc_canvas_connection_id: 'fixture', rtc_canvas_connection_hash: 'proof' })), 100);
    ws.onMessage(raw => {
      const data = JSON.parse(String(raw)), reply = result => ws.send(JSON.stringify({ type: 'runtime_result', request_id: data.request_id, ok: true, result }));
      if (data.type === 'runtime_execute' && data.action === 'service' && data.service?.path === '/runtime/containers') return reply(containers(data.service.body));
      if (data.type === 'runtime_execute' && data.action === 'manage') return reply(manage(data.management));
      if (data.type === 'rtc_join') ws.send(JSON.stringify({ type: 'rtc_peers', self_peer_id: 'peer', peers: [] }));
      if (data.type === 'canvas_ops') {
        for (const op of data.operations) {
          if (op.action === 'delete') delete latest[op.id];
          else if (op.action === 'translate') for (const id of op.ids) latest[id] = { ...latest[id], x: latest[id].x + op.dx, y: latest[id].y + op.dy };
          else { latest[op.id] = { ...latest[op.id], ...op.patch }; for (const key of op.unset || []) delete latest[op.id][key]; }
        }
        revision++;
        ws.send(JSON.stringify({ type: 'canvas_commit', client_id: client, author_id: 7, request_count: data.request_count, revision, items: { ...latest, ...Object.fromEntries(data.operations.filter(o => o.action === 'delete').map(o => [o.id, null])) } }));
      }
    });
  });
  const page = await context.newPage(); page.on('pageerror', error => errors.push(error.message));
  await page.goto(origin + '/canvases/999011'); await page.waitForFunction(() => window.frelogCanvas?.read());
  await page.locator('.canvas-loading-status.is-overlay').waitFor({ state: 'hidden' });
  const read = (id, field) => page.evaluate(([id, field]) => window.frelogCanvas.read().items?.[id]?.[field] ?? null, [id, field]);
  const until = async (what, check) => { for (let i = 0; i < 60; i++) { if (await check()) return; await page.waitForTimeout(200); } throw new Error('Timed out: ' + what); };
  const controls = page.locator('.frame-role-controls'), role = name => controls.locator(`input[name="frame-role-${name}"]`);

  // The frame is only a slide until its functions are chosen.
  assert.equal(await page.locator('.frame-control-bar').count(), 0);
  // Its border takes a click; the inside is canvas.
  const caption = page.locator('.portfolio-frame-caption').first();
  await caption.click();
  await controls.waitFor();
  assert.equal(await role('presentation').isChecked(), true);
  await role('containers').check();
  await until('frameRoles saved', () => JSON.stringify(latest.f.frameRoles) === '["presentation","containers"]');
  await role('presentation').uncheck();
  await until('presentation off', () => JSON.stringify(latest.f.frameRoles) === '["containers"]');
  await page.screenshot({ path: `${shots}/frame-roles-selected.png` });
  assert.match(await controls.innerText(), /0\/2 실행 중/);

  // Drawn by the GPU from a capture once idle, like every other object.
  const place = await page.locator('.canvas-depth-layer .frame-control-bar').last().boundingBox(), spot = { x: place.x + 90, y: place.y + place.height / 2 };
  // A click on empty canvas ends the selection; a selected object is DOM.
  await page.mouse.click(600, 820); await controls.waitFor({ state: 'hidden' }); await page.mouse.move(700, 830); await page.waitForTimeout(1500);
  await page.screenshot({ path: `${shots}/frame-roles-idle.png` });
  const drawn = () => page.evaluate(() => { const element = document.querySelector('.canvas-depth-layer .canvas-object[data-item-id="f"]'); return !element || element.classList.contains('gpu-shell'); });
  if (gpu) await until('the idle frame is drawn by the GPU', drawn);

  // The bar on the canvas starts what is inside the frame, not what is outside it.
  const button = action => page.locator(`.canvas-scene .frame-control-bar [data-frame-action="${action}"]`).last();
  const toBar = async () => { await page.mouse.move(spot.x - 3, spot.y); await page.mouse.move(spot.x, spot.y); await button('start').waitFor(); };
  await toBar();
  await button('start').click();
  await until('both started', () => vm.a?.status === 'running' && vm.b?.status === 'running');
  assert.deepEqual(operations.filter(entry => entry.startsWith('start')).sort(), ['start a', 'start b']);
  await until('both shown as running', async () => (await read('a', 'containerState'))?.status === 'running' && (await read('b', 'containerState'))?.status === 'running');
  await page.mouse.move(1000, 900); await page.waitForTimeout(800);
  // The picture of the frame follows the containers inside it.
  if (gpu) { await until('the frame is drawn by the GPU again', drawn); await page.waitForTimeout(1500); }
  await page.screenshot({ path: `${shots}/frame-roles-running.png` });
  await toBar();
  await button('stop').click();
  await until('both stopped', () => vm.a?.status === 'exited' && vm.b?.status === 'exited');
  assert.ok(!operations.some(entry => entry.endsWith(' out')), 'a container outside the frame is left alone');

  // The state of the objects inside.
  if (!await controls.count()) await page.mouse.click(spot.x - 60, spot.y);
  await controls.waitFor(); await role('objects').check(); await until('objects on', () => latest.f.frameRoles.includes('objects'));
  await controls.locator('[data-frame-action="hide"]').click();
  await until('both hidden', () => ['a', 'b'].every(id => /hidden/.test(JSON.stringify(latest[id]))));
  assert.ok(!/hidden/.test(JSON.stringify(latest.out)));
  await controls.locator('[data-frame-action="show"]').click();
  await until('both shown', () => ['a', 'b'].every(id => !/"hidden\\*":true/.test(JSON.stringify(latest[id]))));
  await controls.locator('[data-frame-action="lock"]').click();
  await until('locked', () => latest.a.locked === true && latest.b.locked === true && !latest.out.locked && !latest.f.locked);

  // VM lifetime.
  await page.getByRole('button', { name: '실행 환경' }).first().click();
  const section = page.getByRole('region', { name: 'VM 유지 시간' }); await section.waitFor();
  const apply = section.getByRole('button', { name: 'VM 유지 시간 적용' });
  assert.equal(await apply.isDisabled(), true);
  await section.locator('input[value="until"]').check(); await section.getByRole('button', { name: /8시간/ }).click();
  await section.locator('select').selectOption('60');
  await section.screenshot({ path: `${shots}/vm-lifetime.png` });
  await apply.click(); await until('lifetime applied', () => runtime.lifetime.mode === 'until');
  const ahead = (runtime.lifetime.until - Date.now()) / 3600000;
  assert.ok(ahead > 7.9 && ahead < 8.1); assert.equal(runtime.lifetime.idleMinutes, 60);
  await section.locator('input[value="always"]').check(); await apply.click();
  await until('always', () => runtime.lifetime.mode === 'always' && runtime.lifetime.until === null);
  assert.equal(managed.at(-1).revision, 4);
  assert.deepEqual(errors, []);
  console.log('PASS frame functions and VM lifetime');
} finally { await browser.close(); }
