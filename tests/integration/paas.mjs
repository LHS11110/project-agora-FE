import { createConnection } from 'node:net';
import { createInterface } from 'node:readline';
import assert from 'node:assert/strict';
const { chromium } = await import(process.env.AGORA_E2E_PLAYWRIGHT_MODULE || 'playwright-core');
const origin = process.env.AGORA_E2E_ORIGIN || 'https://localhost:5191';
// Only use a disposable test guest. The VSOCK fixture substitutes for the Spring transport.
const vsock = process.env.PAAS_TEST_VSOCK;
assert.ok(vsock, 'Supply the VSOCK of a disposable test guest');
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const user = { email: 'paas@example.invalid', nickname: 'Paas', tag_number: 1, role: 'ROLE_USER', status: 'ACTIVE' };
const token = 'eyJhbGciOiJIUzI1NiJ9.' + Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 1800 })).toString('base64url') + '.paas';
const permission = ['default'], policies = { default: { read: true, write: true, execute: true } };
const shape = (runtimeRole, x, y, width, height, extra) => ({ kind: 'shape', shapeType: 'rectangle', runtimeRole, x, y, width, height, permission, ...extra });

const latest = {
  img: shape('container-image', .05, .15, .2, .28, { imageSource: 'registry', imageName: 'nginx:stable-alpine' }),
  app: shape('paas-app', .35, .15, .38, .5, { paasPort: 80, paasRoute: 38768, paasMemory: 128, paasInstances: 1, paasEnv: '' }),
  edge: { kind: 'connector', from: 'img', to: 'app', permission },
};
const errors = [];
async function guest({ operation, objectId, app }) {
  if (!operation.startsWith('paas_')) return { containers: {}, images: {} };
  assert.equal(objectId, 'app');
  const socket = createConnection(vsock);
  socket.setTimeout(30000, () => socket.destroy(Error('Guest timeout')));
  try {
    const lines = createInterface({ input: socket })[Symbol.asyncIterator]();
    socket.write('CONNECT 5004\n');
    assert.match((await lines.next()).value, /^OK /);
    socket.write(JSON.stringify({ operation, container: objectId, spec: app }) + '\n');
    const response = JSON.parse((await lines.next()).value);
    assert.ok(!response.error, JSON.stringify(response));
    return { ...response, vm: 'running' };
  } finally { socket.destroy(); }
}
try {
  let revision = 0; const caps = { groups: permission, write_groups: permission, execute_groups: permission, is_admin: true };
  const context = await browser.newContext({ viewport: { width: 1600, height: 1000 }, locale: 'ko-KR', ignoreHTTPSErrors: process.env.AGORA_E2E_INSECURE_LOCAL_TLS === '1' });
  await context.addInitScript(({ token, user }) => { const f = window.fetch; window.fetch = function (input) { return String(input?.url ?? input).includes('/api/auth/session/refresh') ? Promise.resolve(new Response(JSON.stringify({ accessToken: token }), { status: 200, headers: { 'Content-Type': 'application/json' } })) : f.apply(this, arguments); }; localStorage.setItem('agora_user', JSON.stringify(user)); }, { token, user });
  await context.route(url => url.pathname.startsWith('/api/'), async r => {
    const path = new URL(r.request().url()).pathname; let data = { canvas_id: 999013, canvas_name: 'PaaS' };
    if (path === '/api/auth/me') data = user; else if (path.endsWith('/access')) data = { ws_port: 8002, canvas_access_token: 'fixture' };
    else if (path.endsWith('/runtime/containers')) data = await guest(r.request().postDataJSON());
    else if (path.endsWith('/settings')) data = { canvas_name: 'PaaS', settings_revision: revision, visibility: 'private', participants: [], group_permissions: policies, can_manage: true };
    return r.fulfill({ json: data });
  });
  await context.routeWebSocket(/\/wss\/port\//, ws => {
    const rtc = ws.url().includes('/rtc/'), client = new URL(ws.url()).searchParams.get('client_id');
    setTimeout(() => ws.send(JSON.stringify(rtc ? { type: 'rtc_ready' } : { type: 'init_items', items: latest, ...caps, sync_protocol: 2, sync_user_id: 7, revision: 0, accepted_count: 0, rtc_canvas_connection_id: 'fixture', rtc_canvas_connection_hash: 'proof' })), 100);
    ws.onMessage(async raw => {
      const data = JSON.parse(String(raw)), reply = extra => ws.send(JSON.stringify({ type: 'runtime_result', request_id: data.request_id, ...extra }));
      if (data.type === 'runtime_execute' && data.service?.path === '/runtime/containers') {
        reply({ ok: true, result: await guest(data.service.body) });
        return;
      }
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
  page.on('dialog', dialog => dialog.accept());
  page.setDefaultTimeout(15000);
  await page.goto(origin + '/canvases/999013'); await page.waitForFunction(() => window.frelogCanvas?.read());
  await page.locator('.canvas-loading-status.is-overlay').waitFor({ state: 'hidden' });
  const app = page.locator('.canvas-depth-layer .paas-object').first();
  const click = name => app.getByRole('button', { name, exact: true }).click();
  await app.locator('header').click();
  await click('설정');
  await app.locator('[name=paasEnv]').fill('MODE=test');
  await click('저장');
  await click('배포');
  await app.getByText('실행 1 / 1').waitFor();
  assert.equal(latest.app.paasEnv, 'MODE=test');
  await click('GET / 응답 보기');
  await app.locator('pre').filter({ hasText: 'Welcome to nginx' }).waitFor();
  assert.match(await app.locator('pre').innerText(), /^HTTP 200/);
  await click('+');
  await app.getByText('실행 2 / 2').waitFor();
  if (process.env.PAAS_SCREENSHOT) {
    await page.keyboard.press('Escape');
    await page.mouse.move(0, 0);
    const image = await page.locator('.canvas-depth-layer [data-item-id="img"]').first().boundingBox();
    const box = await app.boundingBox();
    await page.screenshot({ path: process.env.PAAS_SCREENSHOT, clip: {
      x: image.x - 24, y: box.y - 24, width: box.x + box.width - image.x + 48, height: box.height + 48,
    } });
    await app.locator('header').click();
  }
  await click('로그');
  await app.locator('pre').waitFor();
  // The old route must still serve both instances after the new port fails its probe.
  await click('설정');
  await app.locator('[name=paasPort]').fill('8099');
  await click('저장');
  await click('배포');
  await app.getByRole('alert').filter({hasText:'앱 포트'}).waitFor({timeout:30000});
  await app.getByText('실행 2 / 2').waitFor();
  await click('GET / 응답 보기');
  await app.locator('pre').filter({ hasText: 'Welcome to nginx' }).waitFor();
  await click('재시작');
  await app.getByText('실행 2 / 2').waitFor();
  await click('중지');
  await app.getByText('중지됨').waitFor();
  await click('배포 삭제');
  await app.getByText('미배포').waitFor();
  assert.deepEqual(errors, []);
  console.log('Canvas Docker PaaS passed');
} finally {
  await browser.close();
}
