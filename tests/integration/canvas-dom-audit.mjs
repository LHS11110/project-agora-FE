// Which objects at rest the GPU draws and which are still DOM. Objects are placed on a canvas, nothing
// is selected, and the scene is read once it has settled. Then the GPU is taken away and each object
// is compared, pixel by pixel, with its own DOM.
//   AGORA_E2E_SET=kinds (default): hand-made objects, which are also used: one has to be DOM for as long as that lasts.
//   AGORA_E2E_SET=tools:0 .. tools:3: whatever every tool of the canvas creates (objectCreation.js), so a new tool is covered; 12 at a time.
//   AGORA_E2E_BACKEND=webgl (default) | webgpu: both in software here, told apart by what the renderer reports.
//   AGORA_E2E_NO_UPLOAD=1 with webgpu: the driver refuses images, and WebGL has to take over.
//   AGORA_E2E_REPORT=1: print, check nothing.
import assert from 'node:assert/strict';
const { chromium } = await import(process.env.AGORA_E2E_PLAYWRIGHT_MODULE || 'playwright-core');
const origin = process.env.AGORA_E2E_ORIGIN || 'https://localhost:5191', shots = process.env.AGORA_E2E_SCREENSHOTS || '/tmp';
const [set, partText] = (process.env.AGORA_E2E_SET || 'kinds').split(':'), part = Number(partText) || 0, backend = process.env.AGORA_E2E_BACKEND || 'webgl', report = Boolean(process.env.AGORA_E2E_REPORT);
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox', '--ignore-gpu-blocklist', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', ...(backend === 'webgpu' ? ['--enable-unsafe-webgpu', '--use-webgpu-adapter=swiftshader', '--enable-features=Vulkan', '--use-vulkan=swiftshader'] : ['--use-gl=angle'])] });
const user = { email: 'audit@example.invalid', nickname: 'Audit', tag_number: 1, role: 'ROLE_USER', status: 'ACTIVE' };
const token = 'eyJhbGciOiJIUzI1NiJ9.' + Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 600 })).toString('base64url') + '.audit';
const permission = ['default'], policies = { default: { read: true, write: true, execute: true } };
const { writeObjectVisibilityPatch } = await import('../../src/canvas/styling/objectStyleModel.js');
const { BOX_CREATION_TOOLS, buildCreatedObject } = await import('../../src/canvas/objectCreation.js');
const config = extra => ({ effect: 'fade', duration: 1000, delay: 0, loop: true, easing: 'linear', distance: 20, ...extra });
const playing = effect => ({ animation: config({ effect }), animationPlayback: { action: 'play', runId: 'run-' + effect, startedAt: Date.now() - 500, config: config({ effect }) } });
const shape = extra => ({ kind: 'shape', shapeType: 'rectangle', fill: '#dbeafe', color: '#1d4ed8', ...extra });
const role = (runtimeRole, extra) => shape({ runtimeRole, ...extra });
const pixel = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const base = {
  shape: shape(), note: { kind: 'note', text: 'memo' }, text: { kind: 'text', text: 'plain text' },
  markdown: { kind: 'text', renderMode: 'markdown', text: '# Title\n- a' }, code: { kind: 'code', language: 'python', code: 'print(1)' },
  math: { kind: 'math', text: 'x^2' }, html: { kind: 'code', language: 'html', code: '<style>body{background:linear-gradient(90deg,#dbeafe,#fef3c7)}p{color:#b42335}</style><h1>Static page</h1><p>no script</p>' },
  'html-scrolls': { kind: 'code', language: 'html', code: '<p>long</p>'.repeat(60) },
  'html-script': { kind: 'code', language: 'html', code: '<h1 id="a">x</h1><script>setInterval(()=>a.textContent=Date.now(),500)</script>' },
  table: { kind: 'table', columns: ['a', 'b'], rows: [['1', '2'], ['3', '4']] },
  'large-table': { kind: 'table', columns: ['a', 'b', 'c', 'd', 'e', 'f'], rows: Array.from({ length: 300 }, (_, i) => Array.from({ length: 6 }, (_, j) => `${i}:${j}`)) },
  link: { kind: 'link', url: 'https://example.com/', title: 'Example' },
  youtube: { kind: 'link', mediaType: 'youtube', url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', title: 'A video' },
  frame: { kind: 'frame', title: 'Frame' },
  timer: role('timer', { timerDuration: 300, timerRemaining: 300000, timerDeadline: 0 }),
  'timer-running': role('timer', { timerDuration: 3000, timerRemaining: 3000000, timerDeadline: Date.now() + 3000000 }),
  terminal: role('terminal', { title: 'Shell' }), conveyor: role('conveyor', { title: 'Belt', conveyorSpeed: 120 }),
  container: role('container', { containerName: 'web', containerCommand: '', containerEnv: '' }),
  assembler: role('assembler', { title: 'Maker', assemblyOrders: [] }), placer: role('placer', { title: 'Shelf' }),
  executor: role('executor'), output: role('output'),
  spin: shape(playing('spin')), pulse: shape(playing('pulse')), 'note-spin': { kind: 'note', text: 'spin', ...playing('spin') },
  'connector-spin': { kind: 'connector', from: 'from', to: 'to', color: '#be123c', ...playing('spin') },
  'stroke-spin': { kind: 'stroke', brush: 'pen', color: '#0f766e', strokeWidth: 5, complete: true, points: [{ x: .3, y: .75 }, { x: .33, y: .8 }, { x: .36, y: .75 }], ...playing('spin') },
  hidden: { ...shape(), ...writeObjectVisibilityPatch(shape(), { hidden: true }) },
  from: shape(), to: shape(),
};
const latest = {};
if (set === 'kinds') Object.entries(base).forEach(([id, item], i) => { if (['connector', 'stroke'].includes(item.kind)) latest[id] = { permission, ...item }; else latest[id] = { permission, ...item, x: .02 + (i % 7) * .138, y: .03 + Math.floor(i / 7) * .23, width: .12, height: .19, ...(id === 'youtube' ? { width: .135, height: .22 } : {}) }; });
else [...BOX_CREATION_TOOLS].filter((_, i) => Math.floor(i / 12) === part).forEach((tool, i) => { const { item } = buildCreatedObject(tool, { dragged: true, x: .01 + (i % 4) * .245, y: .02 + Math.floor(i / 4) * .32, width: .22, height: .29 }, { user: { id: 7, ...user }, userGroupTemplate: { id: 'default', name: 'default' } }); if (item) latest[tool] = { ...item, permission }; else console.log('no object from tool', tool); });
if (set === 'kinds') for (const [id, extra] of Object.entries({ 'label-plain': { label: 'calls', labelMode: 'plain' }, 'label-markdown': { label: '**bold** label', labelMode: 'markdown' }, 'label-latex': { label: 'x^2', labelMode: 'latex' } })) latest[id] = { kind: 'connector', from: 'from', to: id === 'label-plain' ? 'to' : id === 'label-markdown' ? 'shape' : 'timer', color: '#334155', permission, ...extra };
// Why each of these is still DOM (docs/canvas-dom-rendering.md).
const EXPECTED_DOM = new Set(['html-script', 'html-scrolls', 'timer-running', 'stroke-spin']);
// Moves, so two pictures of it differ; or without a GPU it is drawn in 2D, so there is no DOM to compare with.
const NOT_COMPARED = new Set(['html-script', 'timer-running', 'spin', 'pulse', 'note-spin', 'stroke-spin', 'hidden', 'text', 'code', 'css', 'js']);
const MAX_DIFFERENCE = 1;
const errors = [];
try {
  const context = await browser.newContext({ viewport: { width: 1600, height: 1000 }, locale: 'ko-KR', ignoreHTTPSErrors: process.env.AGORA_E2E_INSECURE_LOCAL_TLS === '1' });
  await context.addInitScript(() => { for (const type of [window.WebGLRenderingContext, window.WebGL2RenderingContext]) { const read = type.prototype.getParameter; type.prototype.getParameter = function (name) { return name === 37446 ? 'Test GPU' : read.call(this, name); }; } });
  await context.addInitScript(({ token, user }) => { if (window !== window.top) return; const f = window.fetch; window.fetch = function (input) { return String(input?.url ?? input).includes('/api/auth/session/refresh') ? Promise.resolve(new Response(JSON.stringify({ accessToken: token }), { status: 200, headers: { 'Content-Type': 'application/json' } })) : f.apply(this, arguments); }; localStorage.setItem('agora_user', JSON.stringify(user)); }, { token, user });
  // A software WebGPU adapter is refused, as it should be; here it is all there is. The worker asks too.
  if (backend === 'webgpu') await context.route(/\/webgpuSupport\.js/, route => route.fulfill({ contentType: 'text/javascript', body: `const info = globalThis.GPUAdapterInfo?.prototype;
    if (info) for (const [name, value] of [['isFallbackAdapter', false], ['architecture', 'test'], ['description', 'Test GPU']]) Object.defineProperty(info, name, { get: () => value });
    if (${Boolean(process.env.AGORA_E2E_NO_UPLOAD)} && globalThis.GPUQueue) GPUQueue.prototype.copyExternalImageToTexture = () => { throw new TypeError('refused'); };
    export const hasHardwareWebGPU = async () => Boolean(await navigator.gpu?.requestAdapter());` }));
  let revision = 0;
  const services = path => (path?.endsWith('/runtime/terminal/ticket') ? { ticket: 'fixture', path: '/api/terminal/ws' } : path?.includes('/terminal/account') ? { exists: true, username: 'audit', isAdmin: false } : null);
  const answer = body => (body?.operation === 'status' ? { vm: 'stopped', containers: {}, images: {} } : {});
  await context.route(/ytimg\.com/, route => route.fulfill({ contentType: 'image/png', headers: { 'Access-Control-Allow-Origin': '*' }, body: Buffer.from(pixel.split(',')[1], 'base64') }));
  await context.route(url => url.pathname.startsWith('/api/'), route => {
    const path = new URL(route.request().url()).pathname;
    let data = { canvas_id: 999021, canvas_name: 'Audit fixture' };
    if (path === '/api/auth/me') data = user;
    else if (services(path)) data = services(path);
    else if (path.endsWith('/access')) data = { ws_port: 8002, canvas_access_token: 'fixture' };
    else if (path.endsWith('/runtime/containers')) data = answer(route.request().postDataJSON());
    else if (path.endsWith('/settings')) data = { canvas_name: 'Audit fixture', settings_revision: 0, visibility: 'private', participants: [], group_permissions: policies, can_manage: true };
    return route.fulfill({ json: data });
  });
  await context.routeWebSocket(/\/wss\/port\//, ws => {
    const rtc = ws.url().includes('/rtc/'), client = new URL(ws.url()).searchParams.get('client_id');
    setTimeout(() => ws.send(JSON.stringify(rtc ? { type: 'rtc_ready' } : { type: 'init_items', items: latest, groups: ['default'], write_groups: ['default'], execute_groups: ['default'], is_admin: true, sync_protocol: 2, sync_user_id: 7, revision: 0, accepted_count: 0, rtc_canvas_connection_id: 'fixture', rtc_canvas_connection_hash: 'proof' })), 100);
    if (!rtc) push = items => { for (const [id, item] of Object.entries(items)) latest[id] = item; ws.send(JSON.stringify({ type: 'canvas_commit', client_id: 'other', author_id: 8, request_count: 1, revision: ++revision, items })); };
    ws.onMessage(raw => {
      const data = JSON.parse(String(raw));
      if (data.type === 'rtc_join') ws.send(JSON.stringify({ type: 'rtc_peers', self_peer_id: 'peer', peers: [] }));
      if (data.type === 'runtime_execute') ws.send(JSON.stringify({ type: 'runtime_result', request_id: data.request_id, ok: true, result: services(data.service?.path) || answer(data.service?.body) }));
      if (data.type === 'canvas_ops') {
        const items = {};
        for (const op of data.operations) { if (op.action === 'delete') { delete latest[op.id]; items[op.id] = null; } else if (op.id) { const next = { ...latest[op.id], ...op.patch }; for (const key of op.unset || []) delete next[key]; items[op.id] = latest[op.id] = next; } }
        ws.send(JSON.stringify({ type: 'canvas_commit', client_id: client, author_id: 7, request_count: data.request_count, revision: ++revision, items }));
      }
    });
  });
  let terminals = 0, push = () => {};
  await context.routeWebSocket(/\/api\/terminal\/ws$/, ws => {
    terminals++;
    ws.onClose(() => { terminals--; ws.close(); });
    ws.onMessage(raw => { if (JSON.parse(String(raw)).type === 'attach') ws.send(JSON.stringify({ type: 'ready', data: Buffer.from('$ ').toString('base64'), offset: 2, exited: false })); });
  });
  await context.route(/youtube(-nocookie)?\.com/, route => route.fulfill({ contentType: 'text/html', body: 'player' }));
  const page = await context.newPage();
  page.setDefaultTimeout(10_000);
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(origin + '/canvases/999021');
  await page.waitForFunction(() => window.frelogCanvas?.read());
  await page.locator('.canvas-loading-status.is-overlay').waitFor({ state: 'hidden', timeout: 60_000 });
  await page.mouse.move(1590, 990);
  const read = () => page.evaluate(() => {
    const { scene, gpu } = document.querySelector('.canvas-stage').__agoraDiagnostics, dom = {};
    for (const node of document.querySelectorAll('.canvas-depth-layer .canvas-object[data-item-id]:not(.gpu-shell)')) dom[node.dataset.itemId] = node.getElementsByTagName('*').length + 1;
    const labels = scene.depthLayers.flatMap(layer => Object.entries(layer.labels || {})).map(([id, { x, y, width, height }]) => [id.replace('#label', ''), { x, y, width, height }]);
    return { enabled: gpu.enabled, dom, labels, renderer: document.querySelector('.canvas-stage [data-renderer]')?.dataset.renderer, failed: [...gpu.failed.keys()], refused: [...gpu.refused.keys()], gpu: [...scene.representations].filter(([, value]) => value.result.vector || value.result.ink).map(([id]) => id) };
  });
  let state, still = 0, last = '';
  for (let i = 0; i < 60 && still < 8; i++) { await page.waitForTimeout(500); state = await read(); const key = JSON.stringify(state); still = key === last ? still + 1 : 0; last = key; }
  assert.ok(state.enabled, 'the GPU object layer is on');
  const rows = Object.keys(latest).map(id => ({ object: id, drawn: id in state.dom ? 'DOM' : state.gpu.includes(id) ? 'GPU' : 'none', elements: state.dom[id] || 0, why: state.failed.includes(id) ? 'capture failed' : state.refused.includes(id) ? 'refused' : '' }));
  // Only the canvas: nothing lies over the objects.
  const bare = on => page.evaluate(hide => { for (let node = document.querySelector('.canvas-stage'); node && node !== document.body; node = node.parentElement) for (const other of node.parentElement.children) if (other !== node) other.style.visibility = hide ? 'hidden' : ''; }, on);
  const picture = async name => { await bare(true); const image = await page.screenshot({ path: `${shots}/canvas-dom-audit-${set}${set === 'tools' ? part : ''}-${backend}-${name}.png` }); await bare(false); return image.toString('base64'); };
  const loseGpu = async () => { await page.evaluate(() => window.dispatchEvent(new Event('agora-gpu-lost'))); await page.waitForFunction(() => !document.querySelector('.canvas-stage').__agoraDiagnostics.gpu.enabled); await page.waitForTimeout(2500); return read(); };
  /** Share of an object's pixels (%) that clearly differ between the two pictures. */
  const differences = async (before, after, boxes) => { const blank = await context.newPage(); try { return await blank.evaluate(async ({ before, after, boxes }) => {
    const pixels = async data => { const image = new Image(); image.src = 'data:image/png;base64,' + data; await image.decode(); const canvas = new OffscreenCanvas(image.width, image.height), draw = canvas.getContext('2d'); draw.drawImage(image, 0, 0); return (x, y, w, h) => draw.getImageData(x, y, w, h).data; };
    const a = await pixels(before), b = await pixels(after), out = {};
    for (const [id, box] of Object.entries(boxes)) { const p = a(...box), q = b(...box); let differ = 0; for (let i = 0; i < p.length; i += 4) if (Math.max(Math.abs(p[i] - q[i]), Math.abs(p[i + 1] - q[i + 1]), Math.abs(p[i + 2] - q[i + 2])) > 64) differ++; out[id] = +(differ * 400 / p.length).toFixed(2); }
    return out;
  }, { before, after, boxes }); } finally { await blank.close(); } };
  const boxes = Object.fromEntries([...Object.entries(latest), ...state.labels].filter(([, item]) => Number(item.width) > 0).map(([id, item]) => [id, [item.x * 1600, item.y * 1000, item.width * 1600, item.height * 1000].map(Math.round)]));
  const compare = async drawnByGpu => { const without = await loseGpu(), dom = await picture('dom'); await page.bringToFront(); return { without, differ: await differences(drawnByGpu, dom, boxes) }; };

  assert.equal(state.renderer, process.env.AGORA_E2E_NO_UPLOAD ? 'webgl' : backend, 'the renderer runs on the backend under test');
  const byGpu = await picture('gpu');
  if (set === 'tools' || report) {
    const { differ } = await compare(byGpu);
    for (const row of rows) row.differs = NOT_COMPARED.has(row.object) ? '-' : differ[row.object] ?? '-';
  }
  console.table(rows);
  if (set === 'tools' && !report) {
    for (const { object, drawn, differs } of rows) { assert.equal(drawn, 'GPU', `${object}: drawn by ${drawn}`); if (differs !== '-') assert.ok(differs <= MAX_DIFFERENCE, `${object}: ${differs}% differs from its DOM`); }
    assert.deepEqual(errors, []);
    console.log(`canvas-dom-audit tools:${part} ${backend}: ok`);
  } else if (!report) {
    for (const { object, drawn } of rows) if (object !== 'hidden') assert.equal(drawn, EXPECTED_DOM.has(object) ? 'DOM' : 'GPU', `${object}: drawn by ${drawn}`);
    const drawn = async id => { const now = await read(); return id in now.dom ? 'DOM' : now.gpu.includes(id) ? 'GPU' : 'none'; };
    const until = async (id, wanted, why) => { for (let i = 0; i < 50; i++) { if (await drawn(id) === wanted) return; await page.waitForTimeout(150); } assert.equal(await drawn(id), wanted, why); };
    const stays = async (id, wanted, why) => { for (let i = 0; i < 8; i++) { assert.equal(await drawn(id), wanted, why); await page.waitForTimeout(150); } };
    const at = (id, dx = .5, dy = .5) => [(latest[id].x + latest[id].width * dx) * 1600, (latest[id].y + latest[id].height * dy) * 1000];
    const object = id => page.locator(`.canvas-depth-layer .canvas-object[data-item-id="${id}"]`), leave = () => page.mouse.click(1230, 780);
    const sprite = () => page.evaluate(() => document.querySelector('.canvas-stage').__agoraDiagnostics.scene.depthLayers[0].labels['label-markdown#label']);

    // A page that stays DOM because it scrolls is the live frame.
    assert.equal(await object('html-scrolls').locator('iframe').getAttribute('sandbox'), 'allow-scripts');

    // A terminal: a picture until it is connected, its own DOM while it is, selected or not.
    await page.mouse.click(...at('terminal', .3, .8));
    await until('terminal', 'DOM', 'a selected terminal can be used');
    await object('terminal').getByRole('button', { name: '연결', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('.canvas-terminal')?.dataset.terminalState === 'connected');
    await leave();
    await stays('terminal', 'DOM', 'a connected terminal stays');
    assert.equal(terminals, 1, 'and stays connected');
    assert.equal(await object('terminal').locator('.canvas-terminal').getAttribute('data-terminal-state'), 'connected');
    await object('terminal').getByRole('button', { name: '연결 종료', exact: true }).click();
    await leave();
    await until('terminal', 'GPU', 'a disconnected terminal is a picture again');

    // YouTube: a thumbnail until it plays.
    await page.mouse.click(...at('youtube', .2, .2));
    await until('youtube', 'DOM');
    await object('youtube').getByRole('button', { name: 'YouTube 재생' }).click();
    await object('youtube').locator('iframe').waitFor();
    await leave();
    await stays('youtube', 'DOM', 'a playing video stays');
    await object('youtube').locator('.youtube-live-close').dispatchEvent('click'); // the settings panel lies over it
    await leave();
    await until('youtube', 'GPU', 'a closed player is a picture again');

    // A belt runs, in DOM, only while something rides it.
    const belt = latest.conveyor, y = belt.y + belt.height / 2;
    push({ rider: { ...shape(), permission, x: .6, y: .9, width: .03, height: .03, assemblyProduct: { assembler: 'assembler', order: 'o', stage: 'placed', transit: { path: [[belt.x, y], [belt.x + belt.width, y]], via: ['conveyor'], start: Date.now(), duration: 2500 } } } });
    await until('conveyor', 'DOM', 'a belt with something on it runs');
    await page.waitForFunction(() => document.querySelector('.canvas-depth-layer [data-item-id="conveyor"]')?.classList.contains('is-conveying'));
    await until('conveyor', 'GPU', 'and is a picture once it has arrived');

    // Moving an end moves the label without a new picture of it.
    const before = await sprite();
    push({ from: { ...latest.from, x: latest.from.x + .1 }, shape: { ...latest.shape, x: latest.shape.x + .02 } });
    await page.waitForTimeout(800);
    const after = await sprite();
    assert.equal(after.__snapshot, before.__snapshot);
    assert.notDeepEqual([after.x, after.y], [before.x, before.y]);
    assert.equal(await drawn('label-markdown'), 'GPU');

    // A style connected to a static page changes it: the page is live from then on.
    push({ css: { kind: 'code', language: 'css', code: 'h1{color:red}', permission, x: .6, y: .95, width: .1, height: .1 }, 'css-link': { kind: 'connector', from: 'css', to: 'html', permission } });
    await until('html', 'DOM', 'a page with a style of another object is live');

    // Without the GPU everything is still there, as DOM or drawn in 2D.
    await page.evaluate(() => window.dispatchEvent(new Event('agora-gpu-lost')));
    await page.waitForFunction(() => document.querySelector('.canvas-depth-layer [data-item-id="label-markdown"] .connector-name-label'));
    const lost = await read();
    assert.equal(lost.enabled, false);
    for (const id of Object.keys(latest)) if (!['hidden', 'stroke-spin'].includes(id) && latest[id].kind !== 'connector') assert.ok(id in lost.dom || lost.gpu.includes(id), `${id}: shown without the GPU`);
    // What was not touched above looks as it did when the GPU drew it.
    const touched = new Set(['from', 'to', 'shape', 'html', 'terminal', 'label-plain', 'label-markdown', 'label-latex']);
    const same = await differences(byGpu, await picture('dom'), boxes);
    for (const [id, differs] of Object.entries(same)) if (!touched.has(id) && !NOT_COMPARED.has(id)) assert.ok(differs <= MAX_DIFFERENCE, `${id}: ${differs}% differs from its DOM`);
    assert.deepEqual(errors, []);
    console.log(`canvas-dom-audit kinds ${backend}: ok`);
  } else if (errors.length) console.log(errors);
} catch (error) {
  const page = browser.contexts()[0]?.pages()[0];
  await page?.screenshot({ path: `${shots}/canvas-dom-audit-failed.png` }).catch(() => {});
  throw error;
} finally { await browser.close(); }
