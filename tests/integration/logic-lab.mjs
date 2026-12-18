import { newCircuit } from '../../src/canvas/logic/simulator.js';
import assert from 'node:assert/strict';
const { chromium } = await import(process.env.AGORA_E2E_PLAYWRIGHT_MODULE || 'playwright-core');
const origin = process.env.AGORA_E2E_ORIGIN || 'https://localhost:5191', shots = process.env.AGORA_E2E_SCREENSHOTS || '/tmp';
// REQUIRE_GPU=1: draw with a software GPU and insist that the idle frame leaves the DOM.
const gpu = process.env.REQUIRE_GPU === '1';
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox', '--ignore-gpu-blocklist', ...(gpu ? ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] : ['--enable-unsafe-webgpu', '--enable-features=Vulkan'])] });
const user = { email: 'logic@example.invalid', nickname: 'Logic', tag_number: 1, role: 'ROLE_USER', status: 'ACTIVE' };
const token = 'eyJhbGciOiJIUzI1NiJ9.' + Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 600 })).toString('base64url') + '.graphs';
const permission = ['default'], policies = { default: { read: true, write: true, execute: true } };

const items = { lab:{ kind:'shape', shapeType:'rectangle', runtimeRole:'logic-lab', permission, circuit:newCircuit(), x:.1, y:.13, width:.66, height:.7 } };
const errors = [];
try {
  let revision = 0; const latest = structuredClone(items), caps = { groups: permission, write_groups: permission, execute_groups: permission, is_admin: true };
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: 'ko-KR', ignoreHTTPSErrors: process.env.AGORA_E2E_INSECURE_LOCAL_TLS === '1' });
  await context.addInitScript(({ token, user }) => { const f = window.fetch; window.fetch = function (input) { return String(input?.url ?? input).includes('/api/auth/session/refresh') ? Promise.resolve(new Response(JSON.stringify({ accessToken: token }), { status: 200, headers: { 'Content-Type': 'application/json' } })) : f.apply(this, arguments); }; localStorage.setItem('agora_user', JSON.stringify(user)); }, { token, user });
  // The app leaves drawing to the DOM when the GPU is emulated; here the emulated one will do.
  if (gpu) await context.addInitScript(() => { for (const type of [window.WebGLRenderingContext, window.WebGL2RenderingContext]) { const read = type.prototype.getParameter; type.prototype.getParameter = function (name) { return name === 37446 ? 'Test GPU' : read.call(this, name); }; } });
  await context.route(url => url.pathname.startsWith('/api/'), r => {
    const path = new URL(r.request().url()).pathname; let data = { canvas_id: 999018, canvas_name: 'Logic' };
    if (path === '/api/auth/me') data = user; else if (path.endsWith('/access')) data = { ws_port: 8002, canvas_access_token: 'fixture' };
    else if (path.endsWith('/settings')) data = { canvas_name: 'Logic', settings_revision: revision, visibility: 'private', participants: [], group_permissions: policies, can_manage: true };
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
  await page.goto(origin + '/canvases/999018'); await page.waitForFunction(() => window.frelogCanvas?.read());
  await page.locator('.canvas-loading-status.is-overlay').waitFor({ state: 'hidden' });
  const read = (id, field) => page.evaluate(([id, field]) => window.frelogCanvas.read().items?.[id]?.[field] ?? null, [id, field]);
  const until = async (what, check) => { for (let i = 0; i < 60; i++) { if (await check()) return; await page.waitForTimeout(200); } throw new Error('Timed out: ' + what); };
  const lab = page.locator('.canvas-depth-layer .logic-lab-object').first();
  const click = name => lab.getByRole('button',{name,exact:true}).click();
  page.setDefaultTimeout(6000);
  await lab.locator('header').click();
  await lab.locator('[data-input="B"]').click();
  await until('carry',()=>lab.locator('[data-output=Carry]').innerText().then(v=>v==='1'));
  await click('진리표');
  assert.equal(await lab.locator('tbody tr').count(),4);
  await lab.locator('tbody tr').first().getByRole('button').click();
  await until('apply truth table',()=>latest.lab.circuit.nodes[0].value===0);
  await lab.locator('tbody tr').last().getByRole('button').click();
  await until('apply truth table',()=>latest.lab.circuit.nodes[0].value===1);
  await click('파형');
  await page.mouse.move(0,0);
  await lab.screenshot({path:shots+'/logic-lab.png'});
  await click('명령어');
  await lab.locator('textarea').fill('clear; add IN A 40 110; add NOT N 255 110; add OUT Y 496 110; wire A N');
  await click('명령 실행');
  await lab.locator('[data-pin="N.out"]').click();
  await lab.locator('[data-pin="Y.in"]').click();
  await until('NOT Y',()=>lab.locator('[data-output=Y]').innerText().then(v=>v==='1'));
  await lab.locator('[data-input=A]').click();
  await until('NOT A',()=>lab.locator('[data-output=Y]').innerText().then(v=>v==='0'));
  const position=await lab.locator('[data-node=N]').boundingBox();
  await page.mouse.move(position.x+46,position.y+43);
  await page.mouse.down();
  await page.mouse.move(position.x+65,position.y+80,{steps:5});
  await page.mouse.up();
  await until('move',()=>latest.lab.circuit.nodes[1].y!==110);
  await lab.locator('textarea').fill('demo register; set D 0; tick; assert Q 0; wave');
  await click('명령 실행');
  await until('register',()=>latest.lab.circuit.nodes.some(n=>n.type==='DFF') && latest.lab.circuit.time===5);
  await click('한 스텝');
  await until('step',()=>latest.lab.circuit.time===6);
  await click('▶ 연속'); await until('clock',()=>latest.lab.circuit.time>6); await click('Ⅱ 정지');
  await lab.locator('[aria-label="소자 종류"]').selectOption('XOR');
  await click('+ 추가');
  await until('new XOR',()=>latest.lab.circuit.nodes.some(n=>n.type==='XOR'));
  page.on('dialog',dialog=>dialog.accept());
  await lab.locator('[aria-label="회로 불러오기"]').selectOption('demo adder');
  await lab.locator('[data-input=A]').fill('0x35');
  await lab.locator('[data-input=A]').press('Enter');
  await lab.locator('[data-input=B]').fill('0b11011');
  await lab.locator('[data-input=B]').press('Enter');
  await until('53+27',()=>lab.locator('[data-output=Sum]').innerText().then(v=>v==='80'));
  await lab.screenshot({path:shots+'/logic-bus.png'});
  assert.deepEqual(errors,[]);
  console.log('Logic lab browser test passed');
} finally { await browser.close(); }
