// Assembler, conveyor belt and placer objects: an order is placed, an agent submits code for
// it (here the fixture, over the canvas socket as another client), a person approves it, and
// it rides the belt into the placer's next slot. A second order is sent back for changes.
import assert from 'node:assert/strict';
import { submitProduct } from '../../src/canvas/assembly/assemblyModel.js';
const { chromium } = await import(process.env.AGORA_E2E_PLAYWRIGHT_MODULE || 'playwright-core');
const origin = process.env.AGORA_E2E_ORIGIN || 'https://localhost:5191', shots = process.env.AGORA_E2E_SCREENSHOTS || '/tmp';
const gpu = process.env.REQUIRE_GPU === '1';
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox', '--ignore-gpu-blocklist', ...(gpu ? ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] : [])] });
const user = { email: 'assembly@example.invalid', nickname: 'Maker', tag_number: 1, role: 'ROLE_USER', status: 'ACTIVE' };
const token = 'eyJhbGciOiJIUzI1NiJ9.' + Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 1800 })).toString('base64url') + '.assembly';
const permission = ['default'], policies = { default: { read: true, write: true, execute: true } };
const shape = (runtimeRole, x, y, width, height, extra) => ({ kind: 'shape', shapeType: 'rectangle', runtimeRole, x, y, width, height, permission, ...extra });
const items = {
  asm: shape('assembler', 0.03, 0.15, 0.2, 0.5, { assemblyLanguage: 'python', assemblyOrders: [] }),
  belt: shape('conveyor', 0.27, 0.76, 0.3, 0.05, { conveyorSpeed: 300 }),
  place: shape('placer', 0.6, 0.15, 0.2, 0.55, { layoutMode: 'grid', layoutColumns: 1, layoutGap: 16, layoutFit: true }),
  in: { kind: 'connector', from: 'asm', to: 'belt', permission }, out: { kind: 'connector', from: 'belt', to: 'place', permission },
};
const latest = structuredClone(items), errors = [];
let socket = null, revision = 0;
const broadcast = (client, extra = {}) => socket.send(JSON.stringify({ type: 'canvas_commit', client_id: client, author_id: 8, request_count: 1, revision: ++revision, items: { ...latest }, ...extra }));
// The agent's part, as canvas_assembly submit does it: the item changes it commits.
const agentSubmits = (order, code, productId) => { Object.assign(latest, submitProduct(latest, 'asm', order, { code, filename: 'mean.py' }, { productId })); broadcast('agent-client'); };

try {
  const caps = { groups: permission, write_groups: permission, execute_groups: permission, is_admin: true };
  const context = await browser.newContext({ viewport: { width: 1600, height: 1000 }, locale: 'ko-KR', ignoreHTTPSErrors: process.env.AGORA_E2E_INSECURE_LOCAL_TLS === '1' });
  await context.addInitScript(({ token, user }) => { const f = window.fetch; window.fetch = function (input) { return String(input?.url ?? input).includes('/api/auth/session/refresh') ? Promise.resolve(new Response(JSON.stringify({ accessToken: token }), { status: 200, headers: { 'Content-Type': 'application/json' } })) : f.apply(this, arguments); }; localStorage.setItem('agora_user', JSON.stringify(user)); }, { token, user });
  if (gpu) await context.addInitScript(() => { for (const type of [window.WebGLRenderingContext, window.WebGL2RenderingContext]) { const read = type.prototype.getParameter; type.prototype.getParameter = function (name) { return name === 37446 ? 'Test GPU' : read.call(this, name); }; } });
  await context.route(url => url.pathname.startsWith('/api/'), async r => {
    const path = new URL(r.request().url()).pathname; let data = { canvas_id: 999013, canvas_name: 'Assembly' };
    if (path === '/api/auth/me') data = user; else if (path.endsWith('/access')) data = { ws_port: 8002, canvas_access_token: 'fixture' };
    else if (path.endsWith('/settings')) data = { canvas_name: 'Assembly', settings_revision: 0, visibility: 'private', participants: [], group_permissions: policies, can_manage: true };
    return r.fulfill({ json: data });
  });
  await context.routeWebSocket(/\/wss\/port\//, ws => {
    const rtc = ws.url().includes('/rtc/'), client = new URL(ws.url()).searchParams.get('client_id');
    if (!rtc) socket = ws;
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
  const page = await context.newPage(); page.on('pageerror', error => errors.push(error.message)); page.on('dialog', dialog => dialog.accept());
  await page.goto(origin + '/canvases/999013'); await page.waitForFunction(() => window.frelogCanvas?.read());
  await page.locator('.canvas-loading-status.is-overlay').waitFor({ state: 'hidden' });
  const until = async (what, check) => { for (let i = 0; i < 300; i++) { if (await check()) return; await page.waitForTimeout(100); } await page.screenshot({ path: `${shots}/assembly-failure.png` }); throw new Error(`Timed out: ${what}; ${JSON.stringify(latest.asm.assemblyOrders)}`); };
  const object = id => page.locator(`.canvas-depth-layer .canvas-object[data-item-id="${id}"]`);
  const stage = await page.locator('.canvas-stage').boundingBox();
  const at = id => ({ x: stage.x + stage.width * latest[id].x, y: stage.y + stage.height * latest[id].y });
  // A click on the header selects; the selected object is live DOM. The first click after
  // loading can come before the board takes input, so it is tried again.
  const selected = id => page.evaluate(id => { const node = document.querySelector(`.canvas-depth-layer .canvas-object[data-item-id="${id}"]`); return Boolean(node?.classList.contains('selected') && !node.classList.contains('gpu-shell')); }, id);
  const select = async id => {
    for (let attempt = 0; attempt < 5; attempt++) {
      await page.keyboard.press('Escape'); const point = at(id); await page.mouse.click(point.x + 60, point.y + 14);
      for (let i = 0; i < 20; i++) { if (await selected(id)) return object(id); await page.waitForTimeout(100); }
    }
    await page.screenshot({ path: `${shots}/assembly-failure.png` }); throw new Error(`${id} is not selected`);
  };
  const button = (scope, name) => scope.getByRole('button', { name, exact: true });
  const orders = () => latest.asm.assemblyOrders;

  const step = name => process.env.DEBUG && console.log(new Date().toISOString().slice(11, 19), name);
  step('loaded');
  // A person orders code.
  let asm = await select('asm');
  await asm.locator('textarea[name="assembly-task"]').fill('CSV의 열별 평균을 출력하는 함수');
  await button(asm, '주문').click();
  await until('the order is saved', () => orders().length === 1 && orders()[0].status === 'waiting');
  assert.equal(orders()[0].language, 'python');
  await asm.locator('.assembly-order[data-status="waiting"]').waitFor();

  step('ordered');
  // The agent submits; the product waits beside the assembler with a badge.
  agentSubmits(orders()[0].id, 'def mean(rows):\n    return [sum(c) / len(c) for c in zip(*rows)]\n', 'product1');
  await asm.locator('.assembly-order[data-status="review"]').waitFor();
  assert.match(await asm.locator('header .container-status').innerText(), /검증 대기 1/);
  await page.screenshot({ path: `${shots}/assembly-review.png` });
  await page.locator('.assembly-review-marker[data-stage="review"]').waitFor();
  const waitingAt = { x: latest.product1.x, y: latest.product1.y };
  assert.ok(waitingAt.x > latest.asm.x + latest.asm.width);
  await page.screenshot({ path: `${shots}/assembly-review.png` });

  step('submitted');
  // Approval: committed at once into the slot, drawn riding the belt meanwhile.
  asm = await select('asm');
  await button(asm, '승인 후 배치').click();
  await until('the product is placed', () => latest.product1?.assemblyProduct?.stage === 'placed');
  assert.equal(orders()[0].status, 'placed');
  const { transit } = latest.product1.assemblyProduct;
  assert.deepEqual(transit.via, ['belt']);
  assert.ok(latest.product1.x > latest.place.x && latest.product1.y > latest.place.y);
  // No waiting for DOM that may not be there: a resting code object is a raster.
  const dom = (id, read) => page.evaluate(([id, read]) => { const node = document.querySelector(`.canvas-depth-layer .canvas-object[data-item-id="${id}"]`); return node ? new Function('node', `return (${read})(node)`)(node) : null; }, [id, String(read)]);
  let rode = false, belted = false;
  for (let i = 0; i < 40 && !(rode && belted); i++) {
    await page.waitForTimeout(100);
    belted ||= Boolean(await dom('belt', node => node.classList.contains('is-conveying')));
    // Without the GPU the product is DOM while it rides, moved along; with it, a move group carries its picture.
    rode ||= gpu || Boolean(await dom('product1', node => node.style.translate !== '' && node.style.translate !== '0px 0px'));
  }
  assert.ok(belted, 'the belt runs while the product rides it');
  assert.ok(rode, 'the product is drawn along the route');
  await page.screenshot({ path: `${shots}/assembly-riding.png` });
  await page.waitForTimeout(transit.duration + 400);
  assert.equal(await dom('belt', node => node.classList.contains('is-conveying')), false);
  // At rest it is a raster again, or DOM with nothing left of the ride.
  assert.ok([null, ''].includes(await dom('product1', node => node.style.translate)));
  const placedBox = await dom('product1', node => node.getBoundingClientRect().toJSON()), placerBox = await dom('place', node => node.getBoundingClientRect().toJSON());
  if (placedBox && placerBox) assert.ok(placedBox.x >= placerBox.x && placedBox.y >= placerBox.y && placedBox.x + placedBox.width <= placerBox.x + placerBox.width + 1, 'the product lands inside the placer');
  await page.screenshot({ path: `${shots}/assembly-placed.png` });

  step('placed');
  // A second order is sent back with feedback, revised in place, then approved under the first.
  asm = await select('asm');
  await asm.locator('textarea[name="assembly-task"]').fill('중앙값 함수');
  await button(asm, '주문').click();
  await until('the second order is saved', () => orders().length === 2);
  agentSubmits(orders()[1].id, 'def median(xs):\n    return sorted(xs)[len(xs) // 2]\n', 'product2');
  await asm.locator('.assembly-order[data-status="review"]').waitFor();
  await button(asm.locator('.assembly-order[data-status="review"]'), '수정 요청').click();
  await asm.locator('textarea[name="assembly-feedback"]').fill('짝수 개일 때 가운데 두 값의 평균을 쓰세요');
  await button(asm, '수정 요청 보내기').click();
  await until('the order comes back', () => orders()[1].status === 'revise' && latest.product2.assemblyProduct.stage === 'revise');
  await page.locator('.assembly-review-marker[data-stage="revise"]').waitFor();
  assert.match(orders()[1].feedback, /짝수/);
  agentSubmits(orders()[1].id, 'def median(xs):\n    s = sorted(xs); n = len(s)\n    return s[n // 2] if n % 2 else (s[n // 2 - 1] + s[n // 2]) / 2\n', 'unused');
  assert.equal(latest.unused, undefined);
  await until('the revision waits again', () => orders()[1].status === 'review' && orders()[1].round === 2);
  asm = await select('asm');
  await button(asm.locator('.assembly-order[data-status="review"]'), '승인 후 배치').click();
  await until('the second product is placed', () => latest.product2?.assemblyProduct?.stage === 'placed');
  assert.ok(latest.product2.y > latest.product1.y, 'one column: the second lands under the first');
  await page.waitForTimeout(latest.product2.assemblyProduct.transit.duration + 400);

  step('revised');
  // The placer counts what it holds and lays it out again on request.
  latest.product1 = { ...latest.product1, x: latest.place.x + 0.03 }; broadcast('other-client');
  const place = await select('place');
  await until('the placer counts two', async () => /2개/.test(await place.locator('header').innerText()));
  await button(page.locator('.assembly-placer-tools'), '재정렬').click();
  await until('the first product is back in its slot', () => Math.abs(latest.product1.x - (latest.place.x + 16 / 1600)) < 1e-6);
  await page.screenshot({ path: `${shots}/assembly-arranged.png` });
  Object.assign(latest, {
    bin: shape('storage-bin', 0.06, 0.7, 0.18, 0.2),
    cargo: { kind: 'shape', shapeType: 'rectangle', x: 0.32, y: 0.24, width: 0.09, height: 0.08, permission },
    entry: shape('conveyor', 0.31, 0.59, 0.2, 0.05),
    feed: { kind: 'connector', from: 'bin', to: 'entry', permission },
    transfer: { kind: 'connector', from: 'entry', to: 'belt', permission },
  });
  broadcast('other-client');
  await select('bin');
  const cargo = at('cargo'), bin = at('bin');
  await page.mouse.move(cargo.x + 20, cargo.y + 20);
  await page.mouse.down();
  await page.mouse.move(bin.x + 70, bin.y + 65, { steps: 16 });
  await page.mouse.up();
  await until('manual delivery', () => latest.cargo.assemblyProduct?.transit);
  assert.deepEqual(latest.cargo.assemblyProduct.transit.via, ['entry', 'belt']);
  assert.ok(latest.cargo.x > latest.place.x);
  assert.deepEqual(errors, []);
  console.log('assembly objects: ok');
} finally {
  await browser.close();
}
