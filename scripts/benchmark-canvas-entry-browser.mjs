// Canvas entry benchmark: how long the loading screen stays, what is on screen when it
// lifts, and what a pan right after it shows. The real editor page runs against a mocked
// API and broker, so no backend or account is required.
//
//   npx vite build --outDir /tmp/dist-after
//   PLAYWRIGHT_MODULE_PATH=/path/to/playwright-core/index.mjs DIST=/tmp/dist-after \
//   node scripts/benchmark-canvas-entry-browser.mjs
//
// Environment: DIST (built site), OBJECTS (default 384), SHOTS (screenshot folder),
// BENCHMARK_OUTPUT (json). Three visits share one browser profile: the first, a reload,
// and one after a deploy (the same site served with another build id).
import fs from 'node:fs';
import https from 'node:https';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const modulePath = process.env.PLAYWRIGHT_MODULE_PATH;
const { chromium } = await import(modulePath ? pathToFileURL(modulePath).href : 'playwright-core');
const dist = path.resolve(process.env.DIST || 'dist'), count = Number(process.env.OBJECTS || 384), shots = process.env.SHOTS;
const CANVAS_ID = 999089, WORLD = { width: 1600, height: 1000 };

const b64 = value => Buffer.from(JSON.stringify(value)).toString('base64url');
const token = `${b64({ alg: 'HS256' })}.${b64({ exp: Math.floor(Date.now() / 1000) + 7200, sid: 'bench', tokenUse: 'access' })}.bench`;
const user = { user_id: 7, email: 'bench@example.invalid', nickname: 'Bench', tag_number: 1, role: 'ROLE_USER', status: 'ACTIVE' };

// A board of mixed objects around the middle of the world; about 40 are in the opening view.
const kinds = [
  i => ({ kind: 'text', renderMode: 'markdown', text: `## 항목 ${i}\n- 첫째 줄 ${i * 7}\n- **둘째** 줄\n\n설명 문장이 이어집니다.` }),
  i => ({ kind: 'text', renderMode: 'markdown', text: `### 제목 ${i}\n본문 텍스트 ${i} 와 \`code\` 그리고 *강조*.` }),
  i => ({ kind: 'note', text: `메모 ${i}\n두 번째 줄`, color: '#fff3bf' }),
  i => ({ kind: 'table', columns: ['이름', '값', '상태'], rows: Array.from({ length: 4 }, (_, r) => [`항목 ${r}`, String(i * r), r % 2 ? '완료' : '진행']) }),
  i => ({ kind: 'text', renderMode: 'markdown', text: `1. 하나 ${i}\n2. 둘\n3. 셋\n\n> 인용 ${i}` }),
  i => ({ kind: 'text', renderMode: 'code', language: 'python', filename: `m${i}.py`, text: `def f${i}(x):\n    return x * ${i}\n\nprint(f${i}(3))` }),
  i => ({ kind: 'shape', shapeType: 'rectangle', runtimeRole: 'timer', timerDuration: 60 + i, timerRemaining: (60 + i) * 1000, timerDeadline: 0 }),
  i => ({ kind: 'value', title: `값 ${i}`, valueType: 'select', valueMin: 0, valueMax: 100, valueStep: 1, valueNumber: 0, valueText: '', valueOptions: ['A', 'B', 'C'] }),
];
const items = {}, columns = Math.ceil(Math.sqrt(count * 1.5)), rows = Math.ceil(count / columns), cell = { width: 300, height: 210 };
for (let i = 0; i < count; i++) {
  const column = i % columns, row = Math.floor(i / columns);
  items[`o${i}`] = { ...kinds[(i * 5 + row) % kinds.length](i), permission: ['default'],
    x: .5 + (column - columns / 2) * cell.width / WORLD.width, y: .5 + (row - rows / 2) * cell.height / WORLD.height, width: 260 / WORLD.width, height: 170 / WORLD.height };
}

// The site, with its build id replaced by `build`: what a deploy changes.
let build = null;
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.json': 'application/json', '.png': 'image/png' };
// The client only talks HTTPS: serve with the development certificate (scripts/create-local-https.sh).
const tls = path.resolve('.local-https/internal/frontend');
const server = https.createServer({ key: fs.readFileSync(path.join(tls, 'privkey.pem')), cert: fs.readFileSync(path.join(tls, 'fullchain.pem')) }, (request, response) => {
  const name = decodeURIComponent(new URL(request.url, 'http://x').pathname);
  let file = path.join(dist, name);
  if (!file.startsWith(dist) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(dist, 'index.html');
  let body = fs.readFileSync(file);
  if (build && /\.js$/.test(file)) body = body.toString().replace(/"1[789]\d{11}"/g, `"${build}"`);
  response.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' }).end(body);
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const origin = `https://localhost:${server.address().port}`;

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome', headless: true,
  args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const context = await browser.newContext({ viewport: { width: 1800, height: 1100 }, locale: 'ko-KR', ignoreHTTPSErrors: true });
await context.addInitScript(({ user }) => {
  sessionStorage.setItem('frelog.home-intro.v1', 'seen');
  localStorage.setItem('agora_user', JSON.stringify(user));
  // Software GL stands in for a GPU: report it as one, so that the GPU path runs.
  for (const type of [WebGL2RenderingContext, WebGLRenderingContext]) {
    const read = type.prototype.getParameter;
    type.prototype.getParameter = function (name) { return name === 37446 ? 'Benchmark GPU' : read.call(this, name); };
  }
  const open = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (type, options) { return open.call(this, type, options?.failIfMajorPerformanceCaveat ? { ...options, failIfMajorPerformanceCaveat: false } : options); };
  Object.defineProperty(navigator, 'gpu', { value: undefined });
  const log = window.__entry = { seeded: null, lifted: null, captured: null, standInsAtLift: null, standInFrames: 0, peakStandIns: 0, longTasks: 0, longTaskCount: 0, longestTask: 0, pan: false, panPeak: 0, panFrames: 0, captures: 0, capturesAtLift: null };
  new PerformanceObserver(list => { for (const entry of list.getEntries()) if (log.lifted) { log.longTasks += entry.duration; log.longTaskCount++; log.longestTask = Math.max(log.longestTask, entry.duration); } }).observe({ entryTypes: ['longtask'] });
  const frame = () => {
    requestAnimationFrame(frame);
    const now = performance.now();
    if (!log.seeded && Object.keys(window.frelogCanvas?.read()?.items || {}).length) log.seeded = now;
    const board = document.querySelector('.canvas-stage'), diagnostics = board?.__agoraDiagnostics;
    if (!diagnostics || !log.seeded) return;
    if (!log.lifted && !document.querySelector('.canvas-loading-status.is-overlay')) log.lifted = now;
    // Fresh captures, and when the last of them arrived.
    const fresh = [...diagnostics.gpu.getSnapshot().values()].filter(entry => !entry.stale).length;
    if (fresh !== log.captures) { log.captures = fresh; log.captured = now; }
    if (!log.lifted) return;
    // Stand-ins whose box is really in the viewport (the scene holds a margin around it).
    const { x, y, scale } = window.__camera?.() || {};
    let standIns = 0;
    for (const [id, representation] of diagnostics.scene.representations) {
      if (!representation.result.standIn) continue;
      const item = representation.item;
      if (scale) {
        const left = item.x * 1600 * scale + x, top = item.y * 1000 * scale + y;
        if (left > innerWidth || top > innerHeight || left + item.width * 1600 * scale < 0 || top + item.height * 1000 * scale < 0) continue;
      }
      standIns++;
    }
    log.standInsAtLift ??= standIns; log.capturesAtLift ??= fresh;
    log.peakStandIns = Math.max(log.peakStandIns, standIns); if (standIns) log.standInFrames++;
    if (log.pan) { log.panPeak = Math.max(log.panPeak, standIns); log.panFrames += standIns ? 1 : 0; }
  };
  requestAnimationFrame(frame);
  addEventListener('agora-camera', event => { const camera = event.detail?.camera; if (camera) window.__camera = () => camera; }, true);
}, { user });
await context.route(url => url.pathname.startsWith('/api/'), route => {
  const name = new URL(route.request().url()).pathname;
  let data = { canvas_id: CANVAS_ID, canvas_name: 'bench' };
  if (name === '/api/auth/session/refresh') data = { tokenType: 'Bearer', accessToken: token, user };
  else if (name === '/api/auth/me') data = user;
  else if (name.endsWith('/access')) data = { ws_port: 8002, canvas_access_token: 'fixture' };
  else if (name.endsWith('/settings')) data = { canvas_name: 'bench', settings_revision: 0, visibility: 'private', participants: [], can_manage: true };
  return route.fulfill({ json: data });
});
const snapshot = { items, groups: ['default'], write_groups: ['default'], execute_groups: ['default'], is_admin: true, sync_protocol: 2, sync_user_id: 7, revision: 0, accepted_count: 0 };
await context.routeWebSocket(/\/wss\/port\//, socket => {
  const rtc = socket.url().includes('/rtc/');
  setTimeout(() => socket.send(JSON.stringify(rtc ? { type: 'rtc_ready' } : { type: 'init_items', ...snapshot, rtc_canvas_connection_id: 'f', rtc_canvas_connection_hash: 'p' })), 50);
  socket.onMessage(raw => {
    const data = JSON.parse(String(raw));
    if (data.type === 'ping') socket.send(JSON.stringify({ type: 'pong' }));
    if (data.type === 'canvas_sync') socket.send(JSON.stringify({ type: 'canvas_snapshot', client_id: data.client_id, ...snapshot }));
    if (data.type === 'rtc_join') socket.send(JSON.stringify({ type: 'rtc_peers', self_peer_id: 'peer', peers: [] }));
  });
});

const results = {}, errors = [];
async function visit(name, buildId) {
  build = buildId;
  const page = await context.newPage();
  page.on('pageerror', error => errors.push(`${name}: ${error.message}`));
  await page.goto(`${origin}/canvases/${CANVAS_ID}`);
  await page.waitForFunction(() => window.__entry?.lifted, null, { timeout: 120_000, polling: 50 }).catch(async error => { if (shots) await page.screenshot({ path: `${shots}/entry-${name}-stuck.png` }); console.log(page.url(), errors, await page.evaluate(() => JSON.stringify(window.__entry))); throw error; });
  if (shots) await page.screenshot({ path: `${shots}/entry-${name}.png` });
  if (process.env.PAN) {
    // Drag the board sideways by about one screen at once, like an impatient visitor.
    await page.evaluate(() => { window.__entry.pan = true; });
    await page.mouse.move(900, 550);
    for (let i = 0; i < 20; i++) { await page.mouse.wheel(80, 0); await page.waitForTimeout(30); if (shots && i === 12) await page.screenshot({ path: `${shots}/entry-${name}-panning.png` }); }
    await page.waitForTimeout(1500);
    if (shots) await page.screenshot({ path: `${shots}/entry-${name}-panned.png` });
    await page.evaluate(() => { window.__entry.pan = false; });
  }
  await page.waitForFunction(() => window.__entry.captured && performance.now() - Math.max(window.__entry.captured, window.__entry.lifted) > 8000, null, { timeout: 150_000, polling: 250 }).catch(() => {});
  if (shots) await page.screenshot({ path: `${shots}/entry-${name}-settled.png` });
  const log = await page.evaluate(() => window.__entry);
  results[name] = Object.fromEntries(Object.entries(log).filter(([key]) => key !== 'pan').map(([key, value]) => [key, typeof value === 'number' ? Math.round(value) : value]));
  console.log(name, JSON.stringify(results[name]));
  await page.close();
}
try {
  await visit('first', '1700000000001');
  await visit('reload', '1700000000001');
  await visit('deploy', '1700000000002');
} finally { await browser.close(); server.close(); }
if (errors.length) console.log('page errors:', errors);
if (process.env.BENCHMARK_OUTPUT) fs.writeFileSync(process.env.BENCHMARK_OUTPUT, `${JSON.stringify({ date: new Date().toISOString(), objects: count, results }, null, 2)}\n`);
