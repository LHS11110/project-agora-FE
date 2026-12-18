// A frame whose environment variables the code inside it runs with.
import assert from 'node:assert/strict';
const { chromium } = await import(process.env.AGORA_E2E_PLAYWRIGHT_MODULE || 'playwright-core');
const origin = process.env.AGORA_E2E_ORIGIN || 'https://localhost:5191', shots = process.env.AGORA_E2E_SCREENSHOTS || '/tmp';
// REQUIRE_GPU=1: draw with a software GPU and insist that the idle frame leaves the DOM.
const gpu = process.env.REQUIRE_GPU === '1';
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox', '--ignore-gpu-blocklist', ...(gpu ? ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] : ['--enable-unsafe-webgpu', '--enable-features=Vulkan'])] });
const user = { email: 'frames@example.invalid', nickname: 'Frames', tag_number: 1, role: 'ROLE_USER', status: 'ACTIVE' };
const token = 'eyJhbGciOiJIUzI1NiJ9.' + Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 600 })).toString('base64url') + '.frames';
const permission = ['default'], policies = { default: { read: true, write: true, execute: true } };
const code = (language, text, filename, x, y) => ({ kind: 'code', language, code: text, filename, x, y, width: .28, height: .12, permission });
const items = {
  inside: code('python', 'import os; print(os.environ["API_URL"])', 'inside.py', .08, .28),
  outside: code('python', 'print("outside")', 'outside.py', .5, .28),
};
const errors = [], requests = [];
try {
  let revision = 0; const latest = structuredClone(items), caps = { groups: permission, write_groups: permission, execute_groups: permission, is_admin: true };
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: 'ko-KR', ignoreHTTPSErrors: process.env.AGORA_E2E_INSECURE_LOCAL_TLS === '1' });
  await context.addInitScript(({ token, user }) => { const f = window.fetch; window.fetch = function (input) { return String(input?.url ?? input).includes('/api/auth/session/refresh') ? Promise.resolve(new Response(JSON.stringify({ accessToken: token }), { status: 200, headers: { 'Content-Type': 'application/json' } })) : f.apply(this, arguments); }; localStorage.setItem('agora_user', JSON.stringify(user)); }, { token, user });
  // The app leaves drawing to the DOM when the GPU is emulated; here the emulated one will do.
  if (gpu) await context.addInitScript(() => { for (const type of [window.WebGLRenderingContext, window.WebGL2RenderingContext]) { const read = type.prototype.getParameter; type.prototype.getParameter = function (name) { return name === 37446 ? 'Test GPU' : read.call(this, name); }; } });
  await context.route(url => url.pathname.startsWith('/api/'), r => {
    const path = new URL(r.request().url()).pathname; let data = { canvas_id: 999011, canvas_name: 'Frame functions' };
    if (path === '/api/auth/me') data = user; else if (path.endsWith('/access')) data = { ws_port: 8002, canvas_access_token: 'fixture' };
    else if (path.endsWith('/settings')) data = { canvas_name: 'Frame functions', settings_revision: revision, visibility: 'private', participants: [], group_permissions: policies, can_manage: true };
    return r.fulfill({ json: data });
  });
  await context.routeWebSocket(/\/wss\/port\//, ws => {
    const rtc = ws.url().includes('/rtc/'), client = new URL(ws.url()).searchParams.get('client_id');
    setTimeout(() => ws.send(JSON.stringify(rtc ? { type: 'rtc_ready' } : { type: 'init_items', items: latest, ...caps, sync_protocol: 2, sync_user_id: 7, revision: 0, accepted_count: 0, rtc_canvas_connection_id: 'fixture', rtc_canvas_connection_hash: 'proof' })), 100);
    ws.onMessage(raw => {
      const data = JSON.parse(String(raw)), reply = result => ws.send(JSON.stringify({ type: 'runtime_result', request_id: data.request_id, ok: true, result }));
      if (data.type === 'runtime_execute' && data.action === 'service') return reply({});
      if (data.type === 'runtime_execute') { requests.push(data); return reply({ exitCode: 0, output: data.env?.API_URL || 'none', timedOut: false, truncated: false, environmentReset: false }); }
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
  const page = await context.newPage(); page.setDefaultTimeout(8000); page.on('pageerror', error => errors.push(error.message));
  await page.goto(origin + '/canvases/999011'); await page.waitForFunction(() => window.frelogCanvas?.read());
  await page.locator('.canvas-loading-status.is-overlay').waitFor({ state: 'hidden' });
  const until = async (what, check) => { for (let i = 0; i < 60; i++) { if (await check()) return; await page.waitForTimeout(200); } throw new Error('Timed out: ' + what); };
  const section = page.locator('[data-frame-env]'), bar = page.locator('.frame-control-count');
  let id;
  const find = check => Object.entries(latest).find(([, item]) => check(item));
  const stage = await page.locator('.canvas-stage').boundingBox(), place = (x, y) => ({ x: stage.x + stage.width * x, y: stage.y + stage.height / 2 + stage.width * (y - .5) / 1.6 });
  // A frame at rest is a picture on the GPU: its title is clicked where it is drawn.
  const title = async () => { const at = place(latest[id].x, latest[id].y); await page.mouse.click(at.x + 30, at.y - 14); };
  const run = async id => {
    const before = requests.length, box = latest[id], at = place(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.click(at.x, at.y); await page.waitForTimeout(400); await page.keyboard.press('Shift+Enter');
    await until(`${id} ran`, () => requests.length > before); return requests.at(-1);
  };
  // Without a frame nothing is sent.
  assert.equal((await run('inside')).env, undefined);
  await page.keyboard.press('Escape');
  await page.locator('.canvas-quick-dock button[title="환경 변수 프레임"]').or(page.getByRole('button', { name: '다음 도구 페이지' })).first().waitFor();
  const tool = page.locator('.canvas-quick-dock button[title="환경 변수 프레임"]');
  for (let i = 0; i < 6 && !await tool.count(); i++) await page.getByRole('button', { name: '다음 도구 페이지' }).click();
  await tool.click();
  const from = place(.05, .2), to = place(.42, .55);
  await page.mouse.move(from.x, from.y); await page.mouse.down(); await page.mouse.move(to.x, to.y, { steps: 8 }); await page.mouse.up();
  await until('frame created', () => find(item => item.kind === 'frame'));
  id = find(item => item.kind === 'frame')[0];
  assert.deepEqual([latest[id].frameRoles, latest[id].frameEnv], [['env'], '']);
  await title(); await section.waitFor();
  await section.locator('[data-frame-action="env-edit"]').click();
  await section.locator('textarea').fill('API_URL=https://dev.example.com\nTOKEN=hunter2');
  // Selecting something else at once keeps what was typed.
  const elsewhere = place(.64, .34); await page.mouse.click(elsewhere.x, elsewhere.y);
  await until('variables saved', () => latest[id].frameEnv === 'API_URL=https://dev.example.com\nTOKEN=hunter2');
  assert.deepEqual((await run('inside')).env, { API_URL: 'https://dev.example.com', TOKEN: 'hunter2' });
  assert.equal((await run('outside')).env, undefined);
  // Selected: names and how to read them, the values covered until opened.
  await title(); await section.waitFor();
  await until('bar', async () => /2/.test(await bar.first().innerText()));
  assert.deepEqual(await section.locator('.frame-container-list span').allInnerTexts(), ['API_URL', 'TOKEN']);
  assert.match(await section.locator('code').first().innerText(), /os\.environ\["API_URL"\]/);
  assert.ok(!(await page.content()).includes('hunter2'), 'the values stay covered');
  await page.screenshot({ path: `${shots}/frame-env-selected.png` });
  await section.locator('[data-frame-action="env-edit"]').click(); await section.locator('textarea').fill('API_URL=https://dev.example.com\n1BAD=x');
  await section.locator('[data-frame-action="env-edit"]').click();
  await section.getByRole('alert').waitFor(); assert.match(await section.getByRole('alert').innerText(), /2번째 줄/);
  await page.screenshot({ path: `${shots}/frame-env-problem.png` });
  // Code does not run without variables it may depend on.
  const sent = requests.length, box = latest.inside, at = place(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.click(at.x, at.y); await page.waitForTimeout(400); await page.keyboard.press('Shift+Enter'); await page.waitForTimeout(800);
  assert.equal(requests.length, sent);
  assert.match(await page.locator('body').innerText(), /환경 변수를 확인하세요/);
  await page.screenshot({ path: `${shots}/frame-env-refused.png` });
  assert.deepEqual(errors, []);
  console.log('PASS code in an environment frame runs with its variables');
} finally { await browser.close(); }
