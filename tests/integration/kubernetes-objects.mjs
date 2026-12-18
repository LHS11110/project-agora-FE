// Deployment, Service and Pod objects: connected, deployed, scaled, healed, updated and removed.
// By default a small stand-in answers for the cluster. KUBE_BRIDGE=<url> sends every request to
// a server that runs it against a real cluster ({canvas, roles, body} in, {ok, result|code} out).
import assert from 'node:assert/strict';
const { chromium } = await import(process.env.AGORA_E2E_PLAYWRIGHT_MODULE || 'playwright-core');
const origin = process.env.AGORA_E2E_ORIGIN || 'https://localhost:5191', shots = process.env.AGORA_E2E_SCREENSHOTS || '/tmp';
// REQUIRE_GPU=1: draw with a software GPU and insist that idle objects leave the DOM.
const gpu = process.env.REQUIRE_GPU === '1', bridge = process.env.KUBE_BRIDGE || '';
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox', '--ignore-gpu-blocklist', ...(gpu ? ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] : ['--enable-unsafe-webgpu', '--enable-features=Vulkan'])] });
const user = { email: 'kube@example.invalid', nickname: 'Kube', tag_number: 1, role: 'ROLE_USER', status: 'ACTIVE' };
const token = 'eyJhbGciOiJIUzI1NiJ9.' + Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 1800 })).toString('base64url') + '.kube';
const permission = ['default'], policies = { default: { read: true, write: true, execute: true } };
const shape = (runtimeRole, x, y, width, height, extra) => ({ kind: 'shape', shapeType: 'rectangle', runtimeRole, x, y, width, height, permission, ...extra });
const run = Math.random().toString(36).slice(2, 7);
const ids = { web: `web-${run}`, svc: `svc-${run}`, pod: `pod-${run}`, img: 'img', idle: 'idle' };
const serve = 'mkdir -p /tmp/w; echo $NAME-`hostname` > /tmp/w/index.html; trap "exit 0" TERM; echo listening; httpd -f -p 8080 -h /tmp/w & wait';
const items = {
  [ids.img]: shape('container-image', .04, .1, .2, .24, { imageSource: 'registry', imageName: 'busybox:1.37', dockerfile: '' }),
  [ids.web]: shape('kube-deployment', .3, .13, .36, .41, { kubeName: 'web', kubeCommand: serve, kubeEnv: 'NAME=v1', kubeReplicas: 2, kubePort: 8080 }),
  [ids.svc]: shape('kube-service', .3, .56, .3, .36, { kubeName: `web-${run}`, kubePort: 80, kubeTargetPort: 8080 }),
  [ids.pod]: shape('kube-pod', .04, .42, .24, .36, { kubeName: 'job', kubeCommand: `wget -qO- -T 5 http://web-${run}; trap "exit 0" TERM; sleep 600 & wait`, kubeEnv: '', kubePort: 0 }),
  [ids.idle]: shape('kube-deployment', .62, .6, .18, .26, { kubeName: 'idle', kubeCommand: '', kubeEnv: '', kubeReplicas: 1, kubePort: 0 }),
  link: { kind: 'connector', from: ids.img, to: ids.web, permission }, route: { kind: 'connector', from: ids.svc, to: ids.web, permission },
};
const latest = structuredClone(items), errors = [], requests = [];

// --- The stand-in: pods start a moment after they are asked for -------------------------
const cluster = new Map(); let serial = 0, hits = 0;
const podsOf = entry => { for (const pod of entry.pods) if (pod.phase === 'starting' && Date.now() > pod.due) Object.assign(pod, { phase: 'running', ready: true }); entry.pods = entry.pods.filter(pod => pod.phase !== 'terminating' || Date.now() < pod.due); return entry.pods; };
const addPod = entry => entry.pods.push({ name: `workload-${entry.template}-p${++serial}`, phase: 'starting', ready: false, restarts: 0, ip: `10.42.0.${serial}`, node: 'agora', image: 'docker.io/library/' + entry.image, started: new Date().toISOString(), template: entry.template, due: Date.now() + 400 });
const endPod = pod => Object.assign(pod, { phase: 'terminating', ready: false, due: Date.now() + 600 });
const fail = (code, message) => { throw Object.assign(new Error(message), { code }); };
function standIn(body) {
  const id = body.objectId, entry = cluster.get(id), role = latest[id]?.runtimeRole;
  const state = key => {
    const entry = cluster.get(key); if (!entry) return { phase: 'missing', version: '', desired: 0, ready: 0, pods: [] };
    if (entry.service) { const endpoints = podsOf(cluster.get(entry.targetId) || { pods: [] }).filter(pod => pod.phase !== 'terminating').map(pod => ({ pod: pod.name, ip: pod.ip, ready: pod.ready })), ready = endpoints.filter(end => end.ready).length; return { phase: ready ? 'ready' : 'progressing', version: entry.version, revision: entry.revision, service: entry.name, clusterIP: '10.43.0.9', port: entry.port, targetPort: entry.targetPort, target: entry.targetId, ready, endpoints }; }
    const pods = podsOf(entry), ready = pods.filter(pod => pod.ready).length, live = pods.filter(pod => pod.phase !== 'terminating').length;
    return { phase: ready === entry.replicas && live === ready ? entry.replicas ? 'ready' : 'stopped' : 'progressing', version: entry.version, revision: entry.revision, desired: entry.replicas, ready, updated: live, image: 'docker.io/library/' + entry.image, pods: pods.map(({ due: _due, ...pod }) => pod) };
  };
  if (body.operation === 'overview') return { configured: true, objects: Object.fromEntries(body.ids.map(key => [key, state(key)])), unlisted: [...cluster.keys()].filter(key => !body.ids.includes(key)) };
  if (body.operation === 'prune') { for (const key of body.ids) if (!latest[key]) cluster.delete(key); return {}; }
  if (['apply', 'scale', 'restart', 'delete'].includes(body.operation)) {
    if ((entry?.version || '') !== body.version) fail('KUBE_002', 'conflict');
    if (body.operation === 'delete') { cluster.delete(id); return { phase: 'missing', version: '' }; }
    const next = entry || { pods: [], replicas: 1 }; next.version = `v${++serial}`; cluster.set(id, next);
    if (body.operation === 'apply') Object.assign(next, body, { version: next.version, service: role === 'kube-service' });
    if (body.replicas != null) next.replicas = body.replicas;
    if (body.operation !== 'scale' && !next.service) { next.template = `t${serial}`; next.pods.forEach(endPod); }
    if (!next.service) { const live = () => next.pods.filter(pod => pod.phase !== 'terminating'); while (live().length < next.replicas) addPod(next); while (live().length > next.replicas) endPod(live()[0]); }
  }
  if (body.operation === 'pod_delete') { endPod(entry.pods.find(pod => pod.name === body.pod)); addPod(entry); }
  if (body.operation === 'logs') return { pod: body.pod, available: true, output: role === 'kube-pod' ? 'v1-pod' : 'listening' };
  if (body.operation === 'request') { const target = cluster.get(entry.targetId), pods = podsOf(target).filter(pod => pod.ready), value = /NAME=(\S+)/.exec(target.env.join('\n'))[1]; return { status: 200, type: 'text/html', body: `${value}-${pods[hits++ % pods.length].name}\n`, truncated: false }; }
  return state(id);
}
async function kubernetes(body) {
  requests.push(body);
  if (!bridge) return standIn(body);
  const roles = Object.fromEntries(Object.entries(latest).filter(([, item]) => item.runtimeRole).map(([id, item]) => [id, item.runtimeRole]));
  const answer = await (await fetch(bridge, { method: 'POST', body: JSON.stringify({ canvas: 12, roles, body }) })).json();
  if (!answer.ok) fail(answer.code, answer.message);
  return answer.result;
}

try {
  let revision = 0; const caps = { groups: permission, write_groups: permission, execute_groups: permission, is_admin: true };
  const context = await browser.newContext({ viewport: { width: 1600, height: 1000 }, locale: 'ko-KR', ignoreHTTPSErrors: process.env.AGORA_E2E_INSECURE_LOCAL_TLS === '1' });
  await context.addInitScript(({ token, user }) => { const f = window.fetch; window.fetch = function (input) { return String(input?.url ?? input).includes('/api/auth/session/refresh') ? Promise.resolve(new Response(JSON.stringify({ accessToken: token }), { status: 200, headers: { 'Content-Type': 'application/json' } })) : f.apply(this, arguments); }; localStorage.setItem('agora_user', JSON.stringify(user)); }, { token, user });
  // The app leaves drawing to the DOM when the GPU is emulated; here the emulated one will do.
  if (gpu) await context.addInitScript(() => { for (const type of [window.WebGLRenderingContext, window.WebGL2RenderingContext]) { const read = type.prototype.getParameter; type.prototype.getParameter = function (name) { return name === 37446 ? 'Test GPU' : read.call(this, name); }; } });
  await context.route(url => url.pathname.startsWith('/api/'), async r => {
    const path = new URL(r.request().url()).pathname; let data = { canvas_id: 999012, canvas_name: 'Kubernetes' };
    if (path === '/api/auth/me') data = user; else if (path.endsWith('/access')) data = { ws_port: 8002, canvas_access_token: 'fixture' };
    else if (path.endsWith('/runtime/kubernetes')) { try { data = await kubernetes(r.request().postDataJSON()); } catch (error) { return r.fulfill({ status: 409, json: { code: error.code, message: error.message } }); } }
    else if (path.endsWith('/settings')) data = { canvas_name: 'Kubernetes', settings_revision: revision, visibility: 'private', participants: [], group_permissions: policies, can_manage: true };
    return r.fulfill({ json: data });
  });
  await context.routeWebSocket(/\/wss\/port\//, ws => {
    const rtc = ws.url().includes('/rtc/'), client = new URL(ws.url()).searchParams.get('client_id');
    setTimeout(() => ws.send(JSON.stringify(rtc ? { type: 'rtc_ready' } : { type: 'init_items', items: latest, ...caps, sync_protocol: 2, sync_user_id: 7, revision: 0, accepted_count: 0, rtc_canvas_connection_id: 'fixture', rtc_canvas_connection_hash: 'proof' })), 100);
    ws.onMessage(async raw => {
      const data = JSON.parse(String(raw)), reply = extra => ws.send(JSON.stringify({ type: 'runtime_result', request_id: data.request_id, ...extra }));
      if (data.type === 'runtime_execute' && data.action === 'service' && data.service?.path === '/runtime/kubernetes') { try { reply({ ok: true, result: await kubernetes(data.service.body) }); } catch (error) { reply({ ok: false, code: error.code, message: error.message }); } return; }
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
  await page.goto(origin + '/canvases/999012'); await page.waitForFunction(() => window.frelogCanvas?.read());
  await page.locator('.canvas-loading-status.is-overlay').waitFor({ state: 'hidden' });
  const state = id => latest[id]?.kubeState || null;
  const until = async (what, check) => { for (let i = 0; i < 600; i++) { if (await check()) return; await page.waitForTimeout(200); } throw new Error(`Timed out: ${what}; ${JSON.stringify(state(ids.web))}`); };
  const object = id => page.locator(`.canvas-depth-layer .canvas-object[data-item-id="${id}"]`);
  // Idle objects have no DOM of their own: their place follows from the board.
  const stage = await page.locator('.canvas-stage').boundingBox();
  const place = id => ({ x: stage.x + stage.width * latest[id].x, y: stage.y + stage.height * latest[id].y });
  // A click on the header selects; the selected object is live DOM.
  const select = async id => { await page.keyboard.press('Escape'); const at = place(id); await page.mouse.click(at.x + 60, at.y + 14); await until(`${id} is selected`, () => object(id).evaluate(node => node.classList.contains('selected') && !node.classList.contains('gpu-shell')).catch(() => false)); return object(id); };
  const button = (scope, name) => scope.getByRole('button', { name, exact: true });
  const idle = async () => { await page.keyboard.press('Escape'); await page.mouse.click(150, 870); await page.mouse.move(160, 880); };

  // Nothing runs yet; the image and the service are read from the connectors.
  let web = await select(ids.web);
  assert.equal(await web.locator('.canvas-kube-object').getAttribute('data-kube-phase'), 'missing');
  assert.match(await web.innerText(), /busybox:1\.37/);
  await button(web, '배포').click();
  await until('two pods run', () => state(ids.web)?.phase === 'ready' && state(ids.web).ready === 2);
  await web.locator('.kube-pod-tile[data-phase="running"]').nth(1).waitFor();
  await page.screenshot({ path: `${shots}/kube-deployed.png` });

  // Presses in a row become one change.
  const scales = () => requests.filter(body => body.operation === 'scale');
  await button(web, '복제본 늘리기').click(); await button(web, '복제본 늘리기').click();
  await until('four pods run', () => state(ids.web)?.ready === 4 && state(ids.web).phase === 'ready');
  assert.deepEqual(scales().map(body => body.replicas), [4]);
  await until('the setting follows', () => latest[ids.web].kubeReplicas === 4);

  // The service finds the pods and spreads requests over them.
  const svc = await select(ids.svc);
  await button(svc, '서비스 만들기').click();
  await until('the service has endpoints', () => state(ids.svc)?.ready === 4);
  await until('the endpoints are listed', async () => await svc.locator('.network-health[data-health="up"]').count() === 4);
  const answers = new Set();
  for (let i = 0; i < 30 && answers.size < 3; i++) {
    const before = requests.length; await button(svc, 'GET 요청').click();
    await until('an answer', async () => requests.length > before && /HTTP 200/.test(await svc.getByLabel('응답', { exact: true }).innerText().catch(() => '')) && await button(svc, 'GET 요청').isEnabled());
    answers.add((await svc.getByLabel('응답', { exact: true }).innerText()).split('\n')[1]);
  }
  assert.ok(answers.size >= 3 && [...answers].every(answer => answer.startsWith('v1-')), [...answers].join());
  await page.screenshot({ path: `${shots}/kube-service.png` });

  // Read a pod's log, delete it and see it replaced.
  web = await select(ids.web);
  const victim = state(ids.web).pods.find(pod => pod.phase === 'running').name;
  await web.locator(`.kube-pod-tile[data-pod="${victim}"]`).click();
  await button(web, '로그').click();
  await web.getByLabel('Pod 로그', { exact: true }).getByText('listening').waitFor();
  await page.screenshot({ path: `${shots}/kube-pod.png` });
  await button(web, 'Pod 삭제').click();
  await until('the pod is replaced', () => state(ids.web)?.ready === 4 && state(ids.web).phase === 'ready' && !state(ids.web).pods.some(pod => pod.name === victim));

  // A changed setting waits for "apply", keeps the scale and rolls over.
  await button(web, '설정').click();
  await web.locator('textarea[name=kubeEnv]').fill('NAME=v2');
  await button(web, '저장').click();
  await web.getByText(/적용하면 반영됩니다/).waitFor();
  const v1 = state(ids.web).revision;
  await button(web, '적용').click();
  await until('v2 runs', () => { const now = state(ids.web); return now?.revision !== v1 && now?.phase === 'ready' && now.ready === 4 && now.pods.length === 4; });
  assert.equal(requests.filter(body => body.operation === 'apply' && body.objectId === ids.web).at(-1).replicas, 4);
  await web.getByText(/적용하면 반영됩니다/).waitFor({ state: 'detached' });

  // Connect the image to the pod object with the connect tool and run it: it reaches the service by name.
  await idle(); await page.keyboard.press('Control+8');
  for (const id of [ids.img, ids.pod]) { const at = place(id); await page.mouse.click(at.x + 60, at.y + 14); }
  await until('the image is connected', () => Object.values(latest).some(item => item.kind === 'connector' && [item.from, item.to].includes(ids.pod)));
  await page.keyboard.press('Control+1');
  const pod = await select(ids.pod);
  await button(pod, '실행').click();
  await until('the pod runs', () => state(ids.pod)?.phase === 'ready');
  await until('the pod read the service', async () => { if (await button(pod, '로그').isEnabled()) await button(pod, '로그').click(); return /v[12]-/.test(await pod.getByLabel('Pod 로그', { exact: true }).innerText().catch(() => '')); });

  // Idle objects are GPU pictures, also right after the cluster changed them.
  await idle();
  const shells = () => page.evaluate(all => all.every(id => document.querySelector(`.canvas-depth-layer .canvas-object[data-item-id="${id}"]`)?.classList.contains('gpu-shell') ?? true), [ids.web, ids.svc, ids.pod, ids.idle]);
  const drawn = await until('', shells).then(() => true, () => false);
  if (gpu) assert.ok(drawn, 'Kubernetes objects are drawn by the GPU layer');
  await page.waitForTimeout(800); await page.screenshot({ path: `${shots}/kube-gpu.png` });

  // Scale to zero, remove the service, and delete the objects: the cluster follows.
  web = await select(ids.web);
  for (let i = 0; i < 4; i++) await button(web, '복제본 줄이기').click();
  await until('nothing runs', () => state(ids.web)?.phase === 'stopped' && !state(ids.web).pods.length);
  const service = await select(ids.svc);
  await service.getByText('받을 Pod 없음').waitFor();
  await button(service, '삭제').click();
  await until('the service is gone', () => !state(ids.svc));
  for (const id of [ids.web, ids.pod]) { await select(id); await page.keyboard.press('Delete'); await until(`${id} is deleted`, () => !latest[id]); }
  await until('the cluster is asked to clean up', () => [ids.web, ids.pod].every(id => requests.some(body => body.operation === 'prune' && body.ids.includes(id))));
  await page.waitForTimeout(500);
  const rest = await kubernetes({ operation: 'overview', ids: [] });
  assert.ok(![ids.web, ids.pod, ids.svc].some(id => rest.unlisted.includes(id)), 'nothing is left running');
  assert.deepEqual(errors, []);
  console.log(`PASS Kubernetes objects (${bridge ? 'real cluster' : 'stand-in cluster'}, ${drawn ? 'GPU drawn' : 'DOM'}): deploy, scale, service requests, logs, self-healing, rolling update, pod by connector, clean-up`);
} catch (error) {
  await browser.contexts()[0]?.pages()[0]?.screenshot({ path: `${shots}/kube-failed.png` }).catch(() => {});
  throw error;
} finally { await browser.close(); }
