// A frame that builds the code inside it into an image, and a container that runs that image.
import assert from 'node:assert/strict';
const { chromium } = await import(process.env.AGORA_E2E_PLAYWRIGHT_MODULE || 'playwright-core');
const origin = process.env.AGORA_E2E_ORIGIN || 'https://localhost:5191', shots = process.env.AGORA_E2E_SCREENSHOTS || '/tmp';
// REQUIRE_GPU=1: draw with a software GPU and insist that the idle frame leaves the DOM.
const gpu = process.env.REQUIRE_GPU === '1';
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox', '--ignore-gpu-blocklist', ...(gpu ? ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] : ['--enable-unsafe-webgpu', '--enable-features=Vulkan'])] });
const user = { email: 'frames@example.invalid', nickname: 'Frames', tag_number: 1, role: 'ROLE_USER', status: 'ACTIVE' };
const token = 'eyJhbGciOiJIUzI1NiJ9.' + Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 600 })).toString('base64url') + '.frames';
const permission = ['default'], policies = { default: { read: true, write: true, execute: true } };
const code = (language, text, filename, y) => ({ kind: 'code', language, code: text, filename, x: .08, y, width: .3, height: .12, permission });
const items = {
  f: { kind: 'frame', title: '매출 앱', text: '', frameOrder: 0, frameRoles: ['build', 'containers', 'objects'], fill: '#ffffff', rotation: 0, depth: -1000, x: .05, y: .08, width: .5, height: .6, permission },
  // Drawn bottom-up: the connector says which runs first.
  late: code('javascript', 'console.log("js " + require("fs").readFileSync(0, "utf8"))', 'report.js', .16),
  first: code('python', 'print(21 * 2)', 'sum.py', .5),
  o: { kind: 'shape', shapeType: 'rectangle', runtimeRole: 'output', x: .08, y: .34, width: .3, height: .1, permission },
  e1: { kind: 'connector', from: 'first', to: 'o', permission }, e2: { kind: 'connector', from: 'o', to: 'late', permission },
};
const errors = [], requests = [];
const images = {}, vm = {};
const languages = { python: { engine: 'py312' } };
// The build is reported as running until the test lets it end.
let building = null;
const containers = body => {
  if (body.operation !== 'status') requests.push(body);
  if (body.operation === 'image_prepare') { building = body.image; return { job: { status: 'queued' } }; }
  if (body.operation === 'image_remove') { building = null; for (const key in images) delete images[key]; return { removed: true }; }
  if (body.operation === 'start') { vm[body.objectId] = { status: 'running', job: { status: 'done' } }; return { container: body.objectId }; }
  if (body.operation === 'status') return { vm: 'running', languages, containers: Object.fromEntries(body.containers.map(id => [id, vm[id] || { status: 'missing' }])),
    images: Object.fromEntries(body.images.map(name => [name, images[name] || (building ? { status: 'missing', job: { status: 'building', log: 'STEP 1/9: FROM python\n' } } : { status: 'missing' })])) };
  return {};
};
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
  const section = page.getByRole('region', { name: '코드 빌드' }), action = name => section.locator(`[data-frame-action="${name}"]`);
  const state = () => read('f', 'imageState'), shown = phase => until(`phase ${phase}`, async () => await section.getAttribute('data-build-phase') === phase);

  // A frame at rest is a picture on the GPU: its title is clicked where it is drawn.
  const stage = await page.locator('.canvas-stage').boundingBox();
  // The first click after loading can come before the board takes input.
  for (let i = 0; i < 8 && !await section.isVisible(); i++) { await page.mouse.click(stage.x + stage.width * latest.f.x + 30, stage.y + stage.height / 2 + stage.width * (latest.f.y - .5) / 1.6 - 14); await page.waitForTimeout(700); }
  await section.waitFor({ timeout: 5000 });
  // The order of the connectors, not of the places.
  assert.deepEqual((await section.locator('ol li').allInnerTexts()).map(text => text.split(/\s+/).slice(0, 2).join(' ')), ['1 sum.py', '2 report.js']);
  await shown('missing');
  await page.screenshot({ path: `${shots}/frame-build-selected.png` });

  await action('build').click();
  await until('build requested', () => requests.some(body => body.operation === 'image_prepare'));
  const sent = requests.at(-1);
  assert.equal(sent.objectId, 'f'); assert.equal(sent.image.owner, 'f'); assert.equal(sent.image.files['app/sum.py'], 'print(21 * 2)');
  assert.ok(sent.image.files['agora/plan.sh'].indexOf('sum.py') < sent.image.files['agora/plan.sh'].indexOf('report.js'));
  await shown('building');
  await section.getByRole('button', { name: '빌드 로그' }).click();
  assert.match(await section.locator('pre').last().innerText(), /STEP 1\/9/);
  // Called off, and built again.
  await action('build-cancel').click(); await until('cancelled', () => requests.at(-1).operation === 'image_remove');
  await shown('missing'); await action('build').click(); await shown('building');
  const { dockerfileReference } = await import('../../src/canvas/containers/containerModel.js');
  images[await dockerfileReference(building)] = { status: 'ready', size: 180e6 }; building = null;
  await shown('ready');
  assert.equal((await state()).size, 180e6);

  // The Docker context to take elsewhere.
  const [file] = await Promise.all([page.waitForEvent('download'), action('build-download').click()]);
  assert.equal(file.suggestedFilename(), '매출-앱.tar');
  const { execFileSync } = await import('node:child_process');
  assert.match(execFileSync('tar', ['-tf', await file.path(), '--quoting-style=literal'], { encoding: 'utf8', env: { ...process.env, LC_ALL: 'C.UTF-8' } }), /매출-앱\/Dockerfile\n[^]*매출-앱\/app\/sum\.py/);
  await section.getByRole('button', { name: 'Dockerfile 보기' }).click();
  assert.match(await section.locator('pre').last().innerText(), /^# 1\. sum\.py {2}2\. report\.js/);
  await section.scrollIntoViewIfNeeded(); await page.screenshot({ path: `${shots}/frame-build-ready.png` });

  // A container that runs it.
  await action('build-container').click();
  const made = () => Object.entries(latest).find(([, item]) => item.runtimeRole === 'container');
  await until('container created', made);
  const [box] = made();
  assert.ok(Object.values(latest).some(item => item.kind === 'connector' && item.from === 'f' && item.to === box));
  assert.ok(latest[box].x > latest.f.x + latest.f.width, 'beside the frame');
  await page.mouse.click(600, 790); await section.waitFor({ state: 'hidden' }); await page.waitForTimeout(1500);
  await page.screenshot({ path: `${shots}/frame-build-idle.png` });
  // The container rests on the GPU too, until it is selected.
  const object = page.locator(`.canvas-object[data-item-id="${box}"]`).last(), start = object.getByRole('button', { name: '시작', exact: true }).first();
  const item = latest[box], onBoard = y => stage.y + stage.height / 2 + stage.width * (y - .5) / 1.6;
  for (let i = 0; i < 8 && !await start.isVisible(); i++) { await page.mouse.click(stage.x + stage.width * (item.x + item.width / 2), onBoard(item.y) + 14); await page.waitForTimeout(700); }
  await start.click();
  await until('started', () => requests.some(body => body.operation === 'start'));
  const request = requests.find(body => body.operation === 'start');
  assert.equal(await dockerfileReference(request.image), Object.keys(images)[0], 'the container runs the image that was built');
  await page.screenshot({ path: `${shots}/frame-build-container.png` });
  assert.deepEqual(errors, []);
  console.log('PASS a frame builds its code for containers');
} finally { await browser.close(); }
