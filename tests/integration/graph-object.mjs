// The graph object: its editor shows whenever it is selected, 2D and 3D apply at once,
// dragging moves the coordinates and the wheel zooms them.
import assert from 'node:assert/strict';
const { chromium } = await import(process.env.AGORA_E2E_PLAYWRIGHT_MODULE || 'playwright-core');
const origin = process.env.AGORA_E2E_ORIGIN || 'https://localhost:5191', shots = process.env.AGORA_E2E_SCREENSHOTS || '/tmp';
// REQUIRE_GPU=1: draw with a software GPU and insist that the idle frame leaves the DOM.
const gpu = process.env.REQUIRE_GPU === '1';
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox', '--ignore-gpu-blocklist', ...(gpu ? ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] : ['--enable-unsafe-webgpu', '--enable-features=Vulkan'])] });
const user = { email: 'graph@example.invalid', nickname: 'Graphs', tag_number: 1, role: 'ROLE_USER', status: 'ACTIVE' };
const token = 'eyJhbGciOiJIUzI1NiJ9.' + Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 600 })).toString('base64url') + '.graphs';
const permission = ['default'], policies = { default: { read: true, write: true, execute: true } };
const view = { xMin: -5, xMax: 5, yMin: -4, yMax: 4, zMin: -3, zMax: 3, yaw: .72, pitch: .56, distance: 15, showAxes: true, showGrid: true, showLabels: true, polarGrid: false, edgeFade: true, wireframe3d: false, surfaceQuality: 'balanced' };
const graph = (x, y, latex, mode = '2d', width = .24, height = .26) => ({ kind: 'shape', shapeType: 'rectangle', runtimeRole: 'graph', graphMode: mode, graphView: view, x, y, width, height, permission,
  graphExpressions: latex.map((text, index) => ({ id: 'e' + index, latex: text, color: ['#7c5ce6', '#c74440'][index % 2], visible: true })) });
const items = { g: graph(.28, .2, ['y = sin(x)', 'y = x^2 / 4']), s: graph(.28, .6, ['z = sin(x) * cos(y)'], '3d') };
const errors = [];
try {
  let revision = 0; const latest = structuredClone(items), caps = { groups: permission, write_groups: permission, execute_groups: permission, is_admin: true };
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: 'ko-KR', ignoreHTTPSErrors: process.env.AGORA_E2E_INSECURE_LOCAL_TLS === '1' });
  await context.addInitScript(({ token, user }) => { const f = window.fetch; window.fetch = function (input) { return String(input?.url ?? input).includes('/api/auth/session/refresh') ? Promise.resolve(new Response(JSON.stringify({ accessToken: token }), { status: 200, headers: { 'Content-Type': 'application/json' } })) : f.apply(this, arguments); }; localStorage.setItem('agora_user', JSON.stringify(user)); }, { token, user });
  // The app leaves drawing to the DOM when the GPU is emulated; here the emulated one will do.
  if (gpu) await context.addInitScript(() => { for (const type of [window.WebGLRenderingContext, window.WebGL2RenderingContext]) { const read = type.prototype.getParameter; type.prototype.getParameter = function (name) { return name === 37446 ? 'Test GPU' : read.call(this, name); }; } });
  await context.route(url => url.pathname.startsWith('/api/'), r => {
    const path = new URL(r.request().url()).pathname; let data = { canvas_id: 999012, canvas_name: 'Graphs' };
    if (path === '/api/auth/me') data = user; else if (path.endsWith('/access')) data = { ws_port: 8002, canvas_access_token: 'fixture' };
    else if (path.endsWith('/settings')) data = { canvas_name: 'Graphs', settings_revision: revision, visibility: 'private', participants: [], group_permissions: policies, can_manage: true };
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
  await page.goto(origin + '/canvases/999012'); await page.waitForFunction(() => window.frelogCanvas?.read());
  await page.locator('.canvas-loading-status.is-overlay').waitFor({ state: 'hidden' });
  const read = (id, field) => page.evaluate(([id, field]) => window.frelogCanvas.read().items?.[id]?.[field] ?? null, [id, field]);
  const until = async (what, check) => { for (let i = 0; i < 60; i++) { if (await check()) return; await page.waitForTimeout(200); } throw new Error('Timed out: ' + what); };
  const canvasDom = id => page.locator(`.canvas-depth-layer .canvas-object[data-item-id="${id}"] .graph-webgpu-canvas`);
  const dock = page.locator('.graph-editor-dock'), bar = page.locator('.graph-floating-bar'), modeButton = name => bar.getByRole('button', { name, exact: true });
  const shown = id => page.evaluate(id => { const element = document.querySelector(`.canvas-depth-layer .canvas-object[data-item-id="${id}"]`); return !element ? 'gpu' : element.classList.contains('gpu-shell') ? 'shell' : 'dom'; }, id);
  const view = id => latest[id].graphView;
  const idle = () => Promise.all(['g', 's'].map(shown)).then(all => all.every(state => state !== 'dom'));
  if (gpu) await until('both graphs are drawn by the GPU', idle);
  await page.screenshot({ path: `${shots}/graph-idle.png` });
  const stage = await page.locator('.canvas-stage').boundingBox(), spots = { g: [.4, .33], s: [.4, .73] };
  const at = id => [stage.x + stage.width * spots[id][0], stage.y + stage.height * spots[id][1]];
  const select = id => page.mouse.click(...at(id));
  const deselect = async () => { await page.keyboard.press('Escape'); await dock.waitFor({ state: 'hidden' }); };
  // Really visible: drawn, opaque up to the page, in the window, and on top of what is there.
  const reachable = locator => locator.evaluate(element => {
    for (let node = element; node; node = node.parentElement) { const style = getComputedStyle(node); if (style.opacity === '0' || style.visibility === 'hidden') return `hidden by ${node.className}`; }
    const box = element.getBoundingClientRect();
    if (box.left < 0 || box.top < 0 || box.right > innerWidth || box.bottom > innerHeight) return `outside: ${[box.left, box.top, box.right, box.bottom]}`;
    return element.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)) || 'covered';
  });
  const checkEditor = async () => { await dock.waitFor(); await page.waitForTimeout(150); for (const part of [bar, dock, page.locator('.graph-expr-input').first()]) assert.equal(await reachable(part), true); };
  const drag = async (id, dx, dy, shift = false) => {
    const [x, y] = at(id);
    if (shift) await page.keyboard.down('Shift');
    await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + dx / 2, y + dy / 2, { steps: 4 }); await page.mouse.move(x + dx, y + dy, { steps: 4 }); await page.mouse.up();
    if (shift) await page.keyboard.up('Shift');
  };
  const span = v => v.xMax - v.xMin, close = (a, b, e = .02) => Math.abs(a - b) < e;

  // Selected from its GPU picture, again and again: the editor is there every time.
  for (let round = 0; round < 3; round++) {
    for (const id of ['g', 's']) { await select(id); await checkEditor(); await until('the graph is DOM', async () => await shown(id) === 'dom'); if (round === 1) await page.waitForTimeout(900); await deselect(); }
    if (round === 0 && gpu) await until('both graphs are pictures again', idle);
  }

  // Selected together, both stay what the GPU draws, without an editor.
  await select('g'); await page.keyboard.down('Shift'); await select('s'); await page.keyboard.up('Shift');
  await until('two selected', () => page.evaluate(() => document.querySelector('.canvas-inspector-panel, .canvas-panel-slot-inspector')?.innerText.includes('0 / 2')));
  assert.equal(await dock.count(), 0);
  if (gpu) {
    await page.mouse.move(stage.x + stage.width * .65, stage.y + stage.height * .55);
    await until('neither has DOM', async () => await shown('g') === 'gpu' && await shown('s') === 'gpu');
  }
  await page.screenshot({ path: `${shots}/graph-both.png` });
  const apart = { g: latest.g.x, s: latest.s.x };
  await drag('g', 50, 0);
  await until('both moved', () => latest.g.x > apart.g + .01 && latest.s.x > apart.s + .01);
  assert.ok(Math.abs((latest.g.x - apart.g) - (latest.s.x - apart.s)) < 1e-6);
  await drag('g', -50, 0);
  await until('both back', () => close(latest.g.x, apart.g, .003) && close(latest.s.x, apart.s, .003));
  await page.keyboard.press('Escape');

  // 2D: dragging moves the coordinates with the pointer, not the object.
  await select('g'); await checkEditor();
  const width = await canvasDom('g').evaluate(element => element.getBoundingClientRect().width), height = await canvasDom('g').evaluate(element => element.getBoundingClientRect().height);
  const place = { x: latest.g.x, y: latest.g.y }, first = { ...view('g') };
  await drag('g', 80, 40);
  await until('2D pan saved', () => view('g').xMin !== first.xMin);
  assert.ok(close(view('g').xMin, first.xMin - 80 / width * span(first), .05), JSON.stringify(view('g')));
  assert.ok(close(view('g').yMin, first.yMin + 40 / height * (first.yMax - first.yMin), .05), JSON.stringify(view('g')));
  assert.deepEqual({ x: latest.g.x, y: latest.g.y }, place);
  await page.screenshot({ path: `${shots}/graph-2d-panned.png` });

  // The wheel zooms around the pointer; the canvas stays where it is.
  const before = { ...view('g') }, boxBefore = await canvasDom('g').boundingBox();
  await page.mouse.move(boxBefore.x + boxBefore.width * .25, boxBefore.y + boxBefore.height * .5);
  await page.mouse.wheel(0, -240);
  await until('2D zoom saved', () => span(view('g')) < span(before) * .9);
  assert.ok(close(view('g').xMin + .25 * span(view('g')), before.xMin + .25 * span(before), .05));
  assert.deepEqual(await canvasDom('g').boundingBox(), boxBefore);
  const zoomedIn = span(view('g'));
  await page.mouse.wheel(0, 480);
  await until('2D zoom out saved', () => span(view('g')) > zoomedIn * 1.3);
  const buttons = span(view('g'));
  await modeButton('+').click();
  await until('+ saved', () => span(view('g')) < buttons * .8);

  // 3D applies at once and shows the 2D expressions.
  const picture = () => canvasDom('g').evaluate(element => element.toDataURL());
  const flat = await picture();
  await modeButton('3D').click();
  await until('3D saved', () => latest.g.graphMode === '3d');
  await until('3D drawn', async () => await picture() !== flat && await canvasDom('g').evaluate(element => !element.closest('[aria-busy]')));
  await checkEditor();
  await page.screenshot({ path: `${shots}/graph-3d.png` });

  // 3D: dragging moves the coordinates, Shift+drag turns, the wheel zooms.
  const solid = { ...view('g') };
  await drag('g', 60, 0);
  await until('3D pan saved', () => view('g').xMin !== solid.xMin && view('g').yMin !== solid.yMin);
  assert.equal(view('g').yaw, solid.yaw);
  const moved = { ...view('g') };
  await drag('g', 60, 20, true);
  await until('turn saved', () => view('g').yaw !== moved.yaw && view('g').pitch !== moved.pitch);
  assert.equal(view('g').xMin, moved.xMin);
  const turned = { ...view('g') };
  await page.mouse.wheel(0, -240);
  await until('3D zoom saved', () => span(view('g')) < span(turned) * .9);
  assert.deepEqual({ x: latest.g.x, y: latest.g.y }, place);
  await page.screenshot({ path: `${shots}/graph-3d-moved.png` });

  // After it is left, the picture drawn by the GPU is the 3D one.
  await deselect();
  if (gpu) await until('the 3D graph is a picture', idle);
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${shots}/graph-3d-idle.png` });

  // An expression being typed is kept when the graph is left.
  await select('g'); await checkEditor();
  const input = page.locator('.graph-expr-input').first();
  await input.click(); await input.press('End'); await input.pressSequentially('+1');
  await input.press('Enter');
  await until('the new row has the focus', () => page.evaluate(() => document.activeElement.classList.contains('graph-expr-input') && document.activeElement.value === ''));
  await until('typing saved', () => latest.g.graphExpressions.length === 3 && latest.g.graphExpressions[0].latex === 'y = sin(x)+1');
  await modeButton('2D').click();
  await until('2D saved', () => latest.g.graphMode === '2d');
  assert.equal(latest.g.graphExpressions[0].latex, 'y = sin(x)+1');
  assert.deepEqual(errors, []);
  console.log('PASS graph object');
} finally { await browser.close(); }
