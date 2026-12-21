import assert from 'node:assert/strict';
const { chromium } = await import(process.env.AGORA_E2E_PLAYWRIGHT_MODULE || 'playwright-core');
const origin = process.env.AGORA_E2E_ORIGIN || 'https://localhost:5191';
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox', '--ignore-gpu-blocklist'] });
const user = { email: 'assembly@example.invalid', nickname: 'Maker', tag_number: 1, role: 'ROLE_USER', status: 'ACTIVE' };
const token = 'eyJhbGciOiJIUzI1NiJ9.' + Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 1800 })).toString('base64url') + '.assembly';
const permission = ['default'], policies = { default: { read: true, write: true, execute: true } };
const errors = [];
const peer = {peer_id:'other',nickname:'Tester',tag_number:42,connected:true,id:'target'};
const requests = [];
let socket = null;

try {
  const caps = { groups: permission, write_groups: permission, execute_groups: permission, is_admin: true };
  const context = await browser.newContext({ viewport: { width: 1600, height: 1000 }, locale: 'ko-KR', ignoreHTTPSErrors: process.env.AGORA_E2E_INSECURE_LOCAL_TLS === '1' });
  await context.addInitScript(({ token, user }) => { const f = window.fetch; window.fetch = function (input) { return String(input?.url ?? input).includes('/api/auth/session/refresh') ? Promise.resolve(new Response(JSON.stringify({ accessToken: token }), { status: 200, headers: { 'Content-Type': 'application/json' } })) : f.apply(this, arguments); }; localStorage.setItem('agora_user', JSON.stringify(user)); }, { token, user });
  await context.route(url => url.pathname.startsWith('/api/'), async r => {
    const path = new URL(r.request().url()).pathname; let data = { canvas_id: 999013, canvas_name: 'Assembly' };
    if (path === '/api/auth/me') data = user; else if (path.endsWith('/access')) data = { ws_port: 8002, canvas_access_token: 'fixture' };
    else if (path.endsWith('/settings')) data = { canvas_name: 'Assembly', settings_revision: 0, visibility: 'private', participants: [], group_permissions: policies, can_manage: true };
    return r.fulfill({ json: data });
  });
  await context.routeWebSocket(/\/wss\/port\//, ws => {
    const rtc = ws.url().includes('/rtc/');
    if (!rtc) socket = ws;
    setTimeout(() => ws.send(JSON.stringify(rtc ? { type: 'rtc_ready' } : { type: 'init_items', items: {}, ...caps, sync_protocol: 2, sync_user_id: 7, revision: 0, accepted_count: 0, rtc_canvas_connection_id: 'fixture', rtc_canvas_connection_hash: 'proof' })), 100);
    ws.onMessage(raw => {
      const data = JSON.parse(String(raw));
      if (data.type === 'canvas_watch') {
        if(data.action==='list')ws.send(JSON.stringify({type:'canvas_watch_state',users:[peer],self_id:'me',watching_id:null}));
        if(data.action==='locate')requests.push(data);
        assert.notEqual(data.action, 'follow');
      }
      if (data.type === 'rtc_join') ws.send(JSON.stringify({ type: 'rtc_peers', self_peer_id: 'peer', peers: [peer] }));
    });
  });
  const page = await context.newPage(); page.on('pageerror', error => errors.push(error.message)); page.on('dialog', dialog => dialog.accept());
  await page.goto(origin + '/canvases/999013'); await page.waitForFunction(() => window.frelogCanvas?.read());
  page.setDefaultTimeout(6000);
  await page.evaluate(() => document.addEventListener('agora-camera', e => window.lastCamera=e.detail,true));
  const trigger=page.locator('.presence-stack-trigger:visible').first();
  const search=page.locator('.presence-search:visible').first();
  await trigger.click();
  await search.fill('test');
  await page.locator('.presence-jump:visible').first().click();
  await trigger.click();
  await search.fill('#42');
  await search.press('Enter');
  for (let i = 0; i < 50 && requests.length < 2; i++) await page.waitForTimeout(40);
  assert.deepEqual(requests.map(r => r.target_id), ["target", "target"]);
  assert.notEqual(requests[0].query_id, requests[1].query_id);
  const reply=(request,cx)=>socket.send(JSON.stringify({type:'canvas_watch_location',source_id:'target',query_id:request.query_id,cx,cy:-234}));
  reply(requests[1],1234);
  reply(requests[0],9999);
  await page.waitForFunction(()=>window.lastCamera && window.lastCamera.viewport.width/2-window.lastCamera.camera.x===1234);
  const {camera,viewport}=await page.evaluate(()=>window.lastCamera);
  assert.equal(camera.scale,1);
  assert.equal(viewport.height/2-camera.y,-234);
  assert.deepEqual(errors,[]);
} finally { await browser.close(); }
