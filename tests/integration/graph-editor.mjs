import assert from 'node:assert/strict';
const { chromium } = await import(process.env.AGORA_E2E_PLAYWRIGHT_MODULE || 'playwright-core');
const origin = process.env.AGORA_E2E_ORIGIN || 'https://localhost:5191';

const browser = await chromium.launch({
  executablePath: '/usr/bin/google-chrome',
  args: [
    '--no-sandbox',
    '--enable-unsafe-webgpu',
    ...(process.env.REQUIRE_GRAPH_CPU
      ? ['--disable-webgpu']
      : process.env.GRAPH_SWIFTSHADER
        ? [
            '--use-vulkan=swiftshader',
            '--enable-features=Vulkan',
            '--use-angle=swiftshader',
            '--enable-unsafe-swiftshader',
          ]
        : ['--enable-features=Vulkan']),
    '--ignore-gpu-blocklist',
    ...(process.env.AGORA_E2E_HOST_RESOLVER
      ? ['--host-resolver-rules=' + process.env.AGORA_E2E_HOST_RESOLVER]
      : []),
  ],
});
const user = {
  email: 'graph@example.invalid',
  nickname: 'Graph',
  tag_number: 1,
  role: 'ROLE_USER',
  status: 'ACTIVE',
};
const token =
  'eyJhbGciOiJIUzI1NiJ9.' +
  Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 600 })).toString('base64url') +
  '.containers';
const policies = { default: { read: true, write: true, execute: true } };
const items = {
  graph: {
    kind: 'shape',
    shapeType: 'rectangle',
    runtimeRole: 'graph',
    graphMode: '2d',
    graphExpressions: [
      { id: 'a', latex: 'y=x^2' },
      { id: 'b', latex: 'y=sin(x)' },
    ],
    x: 0.42,
    y: 0.15,
    width: 0.3,
    height: 0.28,
    permission: ['default'],
  },
};
const errors = [];
try {
  let revision = 0;
  const latest = structuredClone(items);
  const caps = {
    groups: ['default'],
    write_groups: ['default'],
    execute_groups: ['default'],
    is_admin: true,
  };
  const context = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
    locale: 'ko-KR',
    ignoreHTTPSErrors: process.env.AGORA_E2E_INSECURE_LOCAL_TLS === '1',
  });
  await context.addInitScript(
    ({ token, user }) => {
      const f = window.fetch;
      window.fetch = function (input) {
        return String(input?.url ?? input).includes('/api/auth/session/refresh')
          ? Promise.resolve(
              new Response(JSON.stringify({ accessToken: token }), {
                status: 200,
                headers: { 'Content-Type': 'application/json' },
              }),
            )
          : f.apply(this, arguments);
      };
      localStorage.setItem('agora_user', JSON.stringify(user));
    },
    { token, user },
  );
  const settings = () => ({
    canvas_name: 'Graph fixture',
    settings_revision: revision,
    visibility: 'private',
    participants: [],
    group_permissions: policies,
    can_manage: true,
  });
  await context.route(
    (url) => url.pathname.startsWith('/api/'),
    (r) => {
      const path = new URL(r.request().url()).pathname;
      let data = { canvas_id: 999010, canvas_name: 'Graph fixture' };
      if (path === '/api/auth/me') data = user;
      else if (path.endsWith('/access')) data = { ws_port: 8002, canvas_access_token: 'fixture' };
      else if (path.endsWith('/settings')) data = settings();
      return r.fulfill({ json: data });
    },
  );
  await context.routeWebSocket(/\/wss\/port\//, (ws) => {
    const rtc = ws.url().includes('/rtc/'),
      client = new URL(ws.url()).searchParams.get('client_id');
    setTimeout(
      () =>
        ws.send(
          JSON.stringify(
            rtc
              ? { type: 'rtc_ready' }
              : {
                  type: 'init_items',
                  items: latest,
                  ...caps,
                  sync_protocol: 2,
                  sync_user_id: 7,
                  revision: 0,
                  accepted_count: 0,
                  rtc_canvas_connection_id: 'fixture',
                  rtc_canvas_connection_hash: 'proof',
                },
          ),
        ),
      100,
    );
    ws.onMessage((raw) => {
      const data = JSON.parse(String(raw));
      if (data.type === 'rtc_join')
        ws.send(JSON.stringify({ type: 'rtc_peers', self_peer_id: 'peer', peers: [] }));
      if (data.type === 'canvas_ops') {
        for (const op of data.operations) {
          if (op.action === 'delete') {
            delete latest[op.id];
            continue;
          }
          if (op.action === 'translate') {
            for (const id of op.ids)
              latest[id] = { ...latest[id], x: latest[id].x + op.dx, y: latest[id].y + op.dy };
            continue;
          }
          latest[op.id] = { ...latest[op.id], ...op.patch };
          for (const field of op.unset || []) delete latest[op.id][field];
        }
        const deleted = Object.fromEntries(
          data.operations.filter((o) => o.action === 'delete').map((o) => [o.id, null]),
        );
        revision++;
        ws.send(
          JSON.stringify({
            type: 'canvas_commit',
            client_id: client,
            author_id: 7,
            request_count: data.request_count,
            revision,
            items: { ...latest, ...deleted },
          }),
        );
      }
    });
  });
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  if (process.env.REQUIRE_GRAPH_CPU)
    await page.addInitScript(() => Object.defineProperty(navigator, 'gpu', { value: undefined }));
  await page.addInitScript(() => {
    window.calls = 0;
    if (window.GPUComputePassEncoder) {
      const proto = GPUComputePassEncoder.prototype,
        old = proto.dispatchWorkgroups;
      proto.dispatchWorkgroups = function (...args) {
        window.calls++;
        return old.apply(this, args);
      };
    }
  });
  await page.goto(origin + '/canvases/999010');
  await page.waitForFunction(() => window.frelogCanvas?.read());
  await page.locator('.canvas-loading-status.is-overlay').waitFor({ state: 'hidden' });

  page.setDefaultTimeout(6000);
  await page.locator('.canvas-object[data-item-id="graph"]').first().click();
  const rows = page.locator('.graph-expr-input');
  await rows.first().waitFor();
  const pixels = () => document.querySelector('.graph-webgpu-canvas').toDataURL();
  await page.waitForFunction(() => document.querySelector('.graph-webgpu-canvas')?.width > 300);
  if (process.env.REQUIRE_GRAPH_GPU) await page.waitForFunction(() => window.calls > 0);
  if (process.env.REQUIRE_GRAPH_CPU)
    await page.waitForFunction(
      () => document.querySelector('.graph-object-surface').dataset.graphRenderer === 'canvas2d',
    );
  const initialCalls = await page.evaluate(() => window.calls);
  const before = await page.evaluate(pixels);
  await rows.first().press('Enter');
  await page.keyboard.type('y=cos(2x)');
  const values = () => rows.evaluateAll((els) => els.map((el) => el.value));
  assert.deepEqual(await values(), ['y=x^2', 'y=cos(2x)', 'y=sin(x)']);
  await page.waitForFunction(
    (old) => document.querySelector('.graph-webgpu-canvas').toDataURL() !== old,
    before,
  );
  if (process.env.REQUIRE_GRAPH_GPU) assert.ok((await page.evaluate(() => window.calls)) > initialCalls);
  await page.keyboard.press('Enter');
  await page.keyboard.press('Backspace');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('End');
  await page.keyboard.type('+1');
  assert.deepEqual(await values(), ['y=x^2+1', 'y=cos(2x)', 'y=sin(x)']);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await page.evaluate(() => {
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/plain', 'y=2x\nx=3y');
    document.activeElement.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }),
    );
  });
  const expected = ['y=x^2+1', 'y=cos(2x)', 'y=2x', 'x=3y', 'y=sin(x)'];
  assert.deepEqual(await values(), expected);
  await page.waitForFunction(() => window.frelogCanvas.read().items.graph.graphExpressions.length === 5);
  assert.deepEqual(
    await page.evaluate(() => window.frelogCanvas.read().items.graph.graphExpressions.map((e) => e.latex)),
    expected,
  );
  assert.deepEqual(errors, []);
  console.log('PASS graph editing and live rendering');
} finally {
  await browser.close();
}
