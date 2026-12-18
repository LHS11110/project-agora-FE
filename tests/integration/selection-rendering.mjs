// What draws a selected object: the GPU for several at once, its own DOM for a single one.
// Run with REQUIRE_GPU=1; without the GPU layer everything is DOM and nothing is checked.
import assert from 'node:assert/strict';
const { chromium } = await import(process.env.AGORA_E2E_PLAYWRIGHT_MODULE || 'playwright-core');
const origin = process.env.AGORA_E2E_ORIGIN || 'https://localhost:5191', shots = process.env.AGORA_E2E_SCREENSHOTS || '/tmp';
// REQUIRE_GPU=1: draw with a software GPU and insist that the idle frame leaves the DOM.
const gpu = process.env.REQUIRE_GPU === '1';
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox', '--ignore-gpu-blocklist', ...(gpu ? ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] : ['--enable-unsafe-webgpu', '--enable-features=Vulkan'])] });
const user = { email: 'selection@example.invalid', nickname: 'Selection', tag_number: 1, role: 'ROLE_USER', status: 'ACTIVE' };
const token = 'eyJhbGciOiJIUzI1NiJ9.' + Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 600 })).toString('base64url') + '.graphs';
const permission = ['default'], policies = { default: { read: true, write: true, execute: true } };
const base = { permission }, group = 'pair';
const items = {
  note: { ...base, kind: 'note', text: '포스트잇 **메모**', color: '#fff3bf', x: .1, y: .2, width: .16, height: .18, groupId: group },
  table: { ...base, kind: 'table', columns: ['가', '나'], rows: [['1', '2'], ['3', '4']], x: .3, y: .2, width: .2, height: .2, groupId: group },
  under: { ...base, kind: 'note', text: '아래 객체', color: '#d0ebff', x: .1, y: .55, width: .2, height: .2, depth: 0 },
  over: { ...base, kind: 'note', text: '위 객체', color: '#ffd8a8', x: .22, y: .62, width: .2, height: .2, depth: 1 },
  lone: { ...base, kind: 'note', text: '홀로', color: '#d3f9d8', x: .46, y: .55, width: .12, height: .16 },
};
const errors = [];
try {
  let revision = 0; const latest = structuredClone(items), caps = { groups: permission, write_groups: permission, execute_groups: permission, is_admin: true };
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: 'ko-KR', ignoreHTTPSErrors: process.env.AGORA_E2E_INSECURE_LOCAL_TLS === '1' });
  await context.addInitScript(({ token, user }) => { const f = window.fetch; window.fetch = function (input) { return String(input?.url ?? input).includes('/api/auth/session/refresh') ? Promise.resolve(new Response(JSON.stringify({ accessToken: token }), { status: 200, headers: { 'Content-Type': 'application/json' } })) : f.apply(this, arguments); }; localStorage.setItem('agora_user', JSON.stringify(user)); }, { token, user });
  // The app leaves drawing to the DOM when the GPU is emulated; here the emulated one will do.
  if (gpu) await context.addInitScript(() => { for (const type of [window.WebGLRenderingContext, window.WebGL2RenderingContext]) { const read = type.prototype.getParameter; type.prototype.getParameter = function (name) { return name === 37446 ? 'Test GPU' : read.call(this, name); }; } });
  await context.route(url => url.pathname.startsWith('/api/'), r => {
    const path = new URL(r.request().url()).pathname; let data = { canvas_id: 999013, canvas_name: 'Selection' };
    if (path === '/api/auth/me') data = user; else if (path.endsWith('/access')) data = { ws_port: 8002, canvas_access_token: 'fixture' };
    else if (path.endsWith('/settings')) data = { canvas_name: 'Selection', settings_revision: revision, visibility: 'private', participants: [], group_permissions: policies, can_manage: true };
    return r.fulfill({ json: data });
  });
  await context.routeWebSocket(/\/wss\/port\//, ws => {
    const rtc = ws.url().includes('/rtc/'), client = new URL(ws.url()).searchParams.get('client_id');
    setTimeout(() => ws.send(JSON.stringify(rtc ? { type: 'rtc_ready' } : { type: 'init_items', items: latest, ...caps, sync_protocol: 2, sync_user_id: 7, revision: 0, accepted_count: 0, rtc_canvas_connection_id: 'fixture', rtc_canvas_connection_hash: 'proof' })), 100);
    ws.onMessage(raw => {
      const data = JSON.parse(String(raw));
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
  await page.goto(origin + '/canvases/999013'); await page.waitForFunction(() => window.frelogCanvas?.read());
  await page.locator('.canvas-loading-status.is-overlay').waitFor({ state: 'hidden' });
  const read = (id, field) => page.evaluate(([id, field]) => window.frelogCanvas.read().items?.[id]?.[field] ?? null, [id, field]);
  const until = async (what, check) => { for (let i = 0; i < 60; i++) { if (await check()) return; await page.waitForTimeout(200); } throw new Error('Timed out: ' + what); };
  if (!gpu) { console.log('SKIP: needs REQUIRE_GPU=1'); process.exit(0); }
  const shown = id => page.evaluate(id => { const element = document.querySelector(`.canvas-depth-layer .canvas-object[data-item-id="${id}"]`); return !element ? 'gpu' : element.classList.contains('gpu-shell') ? 'shell' : 'dom'; }, id);
  const stage = await page.locator('.canvas-stage').boundingBox();
  await until('everything is drawn by the GPU', async () => (await Promise.all(Object.keys(items).map(shown))).every(state => state === 'gpu'));
  // The page opens at 90% with the world centred on the stage.
  const at = async (id, u = .5, v = .5) => {
    const item = latest[id], world = { width: stage.width, height: stage.height * .9 };
    return [stage.x + stage.width / 2 + (item.x + item.width * u - .5) * world.width, stage.y + stage.height / 2 + (item.y + item.height * v - .5) * world.height];
  };
  const away = () => page.mouse.move(stage.x + stage.width * .7, stage.y + stage.height * .6);
  const clear = async () => { await page.keyboard.press('Escape'); await until('nothing selected', () => page.evaluate(() => !document.querySelector('.canvas-floating-context-bar'))); };

  // Alone: DOM. Its picture is taken away only once that DOM is there, and comes back after.
  await page.evaluate(() => { const log = window.seen = []; const look = () => { const element = document.querySelector('.canvas-depth-layer .canvas-object[data-item-id="lone"]'); log.push(!element ? 'gpu' : element.classList.contains('gpu-shell') ? 'shell' : element.innerText.includes('홀로') ? 'dom' : 'blank'); if (log.length < 4000) requestAnimationFrame(look); }; look(); });
  await page.mouse.click(...await at('lone')); await away();
  await until('one selected object is DOM', async () => await shown('lone') === 'dom');
  await page.screenshot({ path: `${shots}/selection-one.png` });
  await clear();
  await until('and the GPU draws it again', async () => await shown('lone') === 'gpu');
  assert.ok(!(await page.evaluate(() => window.seen)).includes('blank'));

  // Under another object it stays under it, as DOM too.
  await page.mouse.click(...await at('under', .15, .15)); await away();
  await until('the lower object is DOM', async () => await shown('under') === 'dom');
  await page.waitForTimeout(500);
  const [ox, oy] = await at('under', .9, .9);
  const shot = await page.screenshot({ path: `${shots}/selection-under.png` });
  const color = await page.evaluate(async ([data, x, y]) => { const image = new Image(); image.src = 'data:image/png;base64,' + data; await image.decode(); const canvas = document.createElement('canvas'); canvas.width = image.width; canvas.height = image.height; const context = canvas.getContext('2d'); context.drawImage(image, 0, 0); return [...context.getImageData(x, y, 1, 1).data]; }, [shot.toString('base64'), ox, oy]);
  assert.ok(color[0] > color[2] + 30, `the upper, orange object covers it: ${color}`);

  // A second one joins: the GPU draws both, no DOM in the scene for either.
  await page.keyboard.down('Shift'); await page.mouse.click(...await at('lone')); await page.keyboard.up('Shift'); await away();
  await until('several selected objects are GPU', async () => await shown('under') === 'gpu' && await shown('lone') === 'gpu');
  await page.screenshot({ path: `${shots}/selection-several.png` });
  // At once: their pictures are still right.
  const before = [latest.under.x, latest.lone.x], [x, y] = await at('lone');
  await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + 30, y, { steps: 4 }); await page.mouse.move(x + 60, y, { steps: 4 }); await page.mouse.up();
  await until('both moved', () => latest.under.x > before[0] + .01 && latest.lone.x > before[1] + .01);
  await clear();
  // ... and once nothing is selected no picture has kept a selection ring.
  await page.waitForTimeout(1500);
  const ring = async id => { const [left, top] = await at(id, 0, .5), clip = { x: left - 5, y: top, width: 10, height: 1 }, shot = await page.screenshot({ clip });
    return page.evaluate(async data => { const image = new Image(); image.src = 'data:image/png;base64,' + data; await image.decode(); const canvas = document.createElement('canvas'); canvas.width = image.width; canvas.height = 1; const context = canvas.getContext('2d'); context.drawImage(image, 0, 0); const p = context.getImageData(0, 0, image.width, 1).data; let orange = 0; for (let i = 0; i < p.length; i += 4) if (p[i] > p[i + 2] + 50) orange++; return orange; }, shot.toString('base64')); };
  await page.screenshot({ path: `${shots}/selection-none.png` });
  assert.equal(await ring('under'), 0); assert.equal(await ring('lone'), 0);

  // A group turns as a whole without DOM.
  await page.mouse.click(...await at('note', .8, .8)); await away();
  await until('the group is GPU', async () => await page.locator('.group-rotation-frame').count() === 1 && await shown('note') === 'gpu' && await shown('table') === 'gpu');
  const handle = await page.locator('.group-rotation-frame .rotate-se').boundingBox();
  await page.mouse.move(handle.x + handle.width - 3, handle.y + handle.height - 3); await page.mouse.down(); await page.mouse.move(handle.x - 60, handle.y + 90, { steps: 6 }); await page.mouse.up();
  await until('the group turned', () => Math.abs(latest.note.rotation || 0) > 5 && Math.abs((latest.note.rotation || 0) - (latest.table.rotation || 0)) < .01);
  await page.screenshot({ path: `${shots}/selection-group.png` });
  assert.deepEqual(errors, []);
  console.log('PASS selection rendering');
} finally { await browser.close(); }
