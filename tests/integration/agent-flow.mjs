import assert from 'node:assert/strict';
import { newFlow, newNode } from '../../src/canvas/flow/model.js';
const { chromium } = await import(process.env.AGORA_E2E_PLAYWRIGHT_MODULE || 'playwright-core');
const origin = process.env.AGORA_E2E_ORIGIN || 'https://localhost:5191', shots = process.env.AGORA_E2E_SCREENSHOTS || '/tmp';
const gpu = process.env.REQUIRE_GPU === '1';
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox', '--ignore-gpu-blocklist', ...(gpu ? ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] : [])] });
const user = { email: 'assembly@example.invalid', nickname: 'Maker', tag_number: 1, role: 'ROLE_USER', status: 'ACTIVE' };
const token = 'eyJhbGciOiJIUzI1NiJ9.' + Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 1800 })).toString('base64url') + '.assembly';
const permission = ['default'], policies = { default: { read: true, write: true, execute: true } };
const items = { graph: { ...newFlow(), x: 0.16, y: 0.14, width: 0.56, height: 0.54, permission } };
const latest = structuredClone(items), errors = [];
let socket = null, revision = 0;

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
  const until = async (what, check) => { for (let i = 0; i < 300; i++) { if (await check()) return; await page.waitForTimeout(100); } await page.screenshot({ path: `${shots}/flow-failure.png` }); throw new Error(`Timed out: ${what}; ${JSON.stringify(latest.graph)}`); };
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
    await page.screenshot({ path: `${shots}/flow-failure.png` }); throw new Error(`${id} is not selected`);
  };
  page.setDefaultTimeout(6500);
  await select('graph');
  const editor = object('graph').locator('.flow-editor');
  // Exercise all 276 edges of a maximal DAG without sharing local view state.
  const original = latest.graph.text;
  const publish = text => {
    latest.graph.text = text;
    socket.send(JSON.stringify({type:'canvas_commit',client_id:'worker',author_id:8,request_count:1,revision:++revision,items:{...latest}}));
  };
  const nodes = [];
  for (let i=0;i<24;i++) {
    nodes.push({ ...newNode('n'+i,'Stage '+i,24+i%6*206,40+Math.floor(i/6)*130,'Task'), after:nodes.map(n=>n.id) });
  }
  publish(JSON.stringify({goal:'dense',run:'',nodes}));
  const paths = editor.locator('svg > path');
  await until('dense graph',async()=>await paths.count()===276);
  const target = editor.locator('.flow-card').nth(8);
  await target.scrollIntoViewIfNeeded();
  const card = await target.boundingBox();
  const curves = () => paths.evaluateAll(list=>list.map(p=>p.getAttribute('d')));
  const before = await curves();
  await page.mouse.move(card.x+30,card.y+23);
  await page.mouse.down();
  await page.mouse.move(card.x+48,card.y+26,{steps:12});
  await until('preview',async()=> (await curves()).filter((d,i)=>before[i]!==d).length===23);
  assert.equal(JSON.parse(latest.graph.text).nodes[8].x,nodes[8].x);
  await page.mouse.up();
  await until('committed drag',()=>JSON.parse(latest.graph.text).nodes[8].x>nodes[8].x);
  await editor.locator('.flow-card').nth(9).click();
  const scroller = editor.locator('.flow-scroll');
  await scroller.evaluate(el=>el.scrollTo(210,120));
  await page.waitForTimeout(150);
  const local = latest.graph.text;
  await page.mouse.click(stage.x+stage.width*.8,stage.y+stage.height*.78);
  if (gpu) await until('idle GPU',()=>page.evaluate(()=>{
    const {gpu} = document.querySelector('.canvas-stage').__agoraDiagnostics;
    return gpu.enabled && gpu.peek('graph')?.phase==='gpu' && !document.querySelector('.canvas-depth-layer [data-item-id="graph"] .flow-editor');
  }));
  await select('graph');
  assert.equal(await editor.getByLabel('단계 이름').inputValue(),'Stage 9');
  assert.deepEqual(await scroller.evaluate(el=>[el.scrollLeft,el.scrollTop]),[210,120]);
  assert.equal(latest.graph.text, local);
  publish(original);
  await until('restored graph',async()=>await paths.count()===2);
  await editor.getByLabel('실행 목표').fill('릴리스 계획');
  await until('saved goal', () => JSON.parse(latest.graph.text).goal === '릴리스 계획');
  await editor.getByText('＋ 작업',{exact:true}).click();
  await until('new task',()=>JSON.parse(latest.graph.text).nodes.length === 4);
  const plan = editor.locator('.flow-card').first();
  const box = await plan.boundingBox();
  await page.mouse.move(box.x+18,box.y+22);
  await page.mouse.down();
  await page.mouse.move(box.x+22,box.y+54,{steps:6});
  await page.mouse.up();
  await until('moved',()=>JSON.parse(latest.graph.text).nodes[0].y > 60);
  await editor.getByText('연결 →').click();
  await editor.locator('.flow-card').last().click();
  await until('linked',()=>JSON.parse(latest.graph.text).nodes[3].after[0] === 'plan');
  await editor.getByText('단계 삭제').click();
  await editor.getByText('▶ 실행').click();
  await until('running',()=>JSON.parse(latest.graph.text).run);
  await editor.getByText('IDE에서 열기').click();
  const ide = page.locator('.flow-workspace');
  assert.equal(await ide.getByLabel('실행 목표').inputValue(), '릴리스 계획');
  const flow = JSON.parse(latest.graph.text);
  for (const n of flow.nodes.slice(0,2)) Object.assign(n,{state:'done',output:'검토 완료'});
  latest.graph.text = JSON.stringify(flow);
  socket.send(JSON.stringify({type:'canvas_commit',client_id:'worker',author_id:8,request_count:1,revision:++revision,items:{...latest}}));
  await ide.locator('.flow-card').last().click();
  await ide.getByText('승인',{exact:true}).click();
  await until('approved',()=>JSON.parse(latest.graph.text).nodes[2].state === 'done');
  await ide.getByText('종료 · 초기화').click();
  await until('reset',()=>!JSON.parse(latest.graph.text).run);
  await ide.getByText('＋ 새 워크플로').click();
  await until('created in IDE',()=>Object.keys(latest).length===2);
  assert.deepEqual(errors, []);
  console.log('agent flow: ok');
} catch(error) {
  console.log(errors);
  throw error;
} finally { await browser.close(); }
