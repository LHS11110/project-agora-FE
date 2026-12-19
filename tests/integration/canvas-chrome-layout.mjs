// The editor's own chrome: bars never overlap or spill out of their cards in any size and language,
// and every dialog opened from it has a solid surface in the canvas theme.
import assert from 'node:assert/strict';
const { chromium } = await import(process.env.AGORA_E2E_PLAYWRIGHT_MODULE || 'playwright-core');
const origin = process.env.AGORA_E2E_ORIGIN || 'https://localhost:5191', shots = process.env.AGORA_E2E_SCREENSHOTS || '/tmp';
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const user = { email: 'chrome@example.invalid', nickname: 'Chrome', tag_number: 1, role: 'ROLE_USER', status: 'ACTIVE' };
const token = 'eyJhbGciOiJIUzI1NiJ9.' + Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 1800 })).toString('base64url') + '.chrome';
const permission = ['default'], name = 'A canvas with a rather long name that has to give way';
const items = {
  text: { kind: 'text', text: '# Heading', format: 'markdown', renderMode: 'markdown', x: .3, y: .1, width: .2, height: .2, permission },
  box: { kind: 'shape', shapeType: 'rectangle', runtimeRole: 'container', containerName: 'web', containerCommand: '', containerEnv: '', x: .3, y: .45, width: .25, height: .3, permission },
};
const runtime = { revision: 1, resourceTemplate: 'small', resourceTemplates: { small: { label: 'Small', vcpus: 1, memoryMiB: 2048 } }, diskGiB: 6, diskSizesGiB: [6], languages: { cpp: { engine: 'gcc', executionMode: 'session' } }, catalog: { cpp: { label: 'C++', engines: { gcc: { label: 'GCC', mode: 'session' } }, fields: {} } }, lifetime: { mode: 'idle', idleMinutes: 30, until: null, keepContainers: true }, idleMinuteChoices: [30] };
async function open(width, height, locale, theme = 'light') {
  const context = await browser.newContext({ viewport: { width, height }, ignoreHTTPSErrors: process.env.AGORA_E2E_INSECURE_LOCAL_TLS === '1' });
  await context.addInitScript(({ token, user, locale, theme }) => { const f = window.fetch; window.fetch = function (input) { return String(input?.url ?? input).includes('/api/auth/session/refresh') ? Promise.resolve(new Response(JSON.stringify({ accessToken: token }), { status: 200, headers: { 'Content-Type': 'application/json' } })) : f.apply(this, arguments); }; localStorage.setItem('agora_user', JSON.stringify(user)); localStorage.setItem('frelog_locale', locale); localStorage.setItem('agora_canvas_theme', theme); }, { token, user, locale, theme });
  await context.route(url => url.pathname.startsWith('/api/'), r => {
    const path = new URL(r.request().url()).pathname; let data = { canvas_id: 999014, canvas_name: name };
    if (path === '/api/auth/me') data = user; else if (path.endsWith('/access')) data = { ws_port: 8002, canvas_access_token: 'fixture' };
    else if (path.endsWith('/settings')) data = { canvas_name: name, settings_revision: 0, visibility: 'private', participants: [], group_permissions: { default: { read: true, write: true, execute: true } }, can_manage: true };
    return r.fulfill({ json: data });
  });
  await context.routeWebSocket(/\/wss\/port\//, ws => {
    const rtc = ws.url().includes('/rtc/');
    setTimeout(() => ws.send(JSON.stringify(rtc ? { type: 'rtc_ready' } : { type: 'init_items', items, groups: permission, write_groups: permission, execute_groups: permission, is_admin: true, sync_protocol: 2, sync_user_id: 7, revision: 0, accepted_count: 0, rtc_canvas_connection_id: 'fixture', rtc_canvas_connection_hash: 'proof' })), 100);
    ws.onMessage(raw => {
      const data = JSON.parse(String(raw));
      if (data.type === 'rtc_join') ws.send(JSON.stringify({ type: 'rtc_peers', self_peer_id: 'peer', peers: [] }));
      if (data.type === 'runtime_execute') ws.send(JSON.stringify({ type: 'runtime_result', request_id: data.request_id, ok: true, result: data.action === 'manage' ? runtime : /kubernetes/.test(data.service?.path) ? { phase: 'missing', version: '', desired: 0, ready: 0, pods: [] } : { vm: 'stopped', containers: {}, images: {} } }));
    });
  });
  const page = await context.newPage();
  await page.goto(origin + '/canvases/999014'); await page.waitForFunction(() => window.frelogCanvas?.read());
  await page.locator('.canvas-loading-status.is-overlay').waitFor({ state: 'hidden' }); await page.waitForTimeout(700);
  return page;
}
const layout = page => page.evaluate(() => {
  const rect = selector => { const box = document.querySelector(selector)?.getBoundingClientRect(); return box?.width ? { x: box.x, y: box.y, right: box.right, bottom: box.bottom } : null; };
  const bars = Object.fromEntries(['.canvas-title-group', '.workspace-service-switcher', '.canvas-header-right', '.canvas-quick-dock', '.board-topline', '.canvas-panel-slot-tools', '.canvas-panel-slot-inspector', '.canvas-panel-slot-chat .canvas-panel-heading'].map(selector => [selector, rect(selector)]));
  const problems = [], names = Object.keys(bars).filter(key => bars[key]);
  names.forEach((a, i) => { for (const b of names.slice(i + 1)) {
    if (a === '.canvas-title-group' && b === '.workspace-service-switcher') continue;
    const [p, q] = [bars[a], bars[b]];
    if (Math.min(p.right, q.right) - Math.max(p.x, q.x) > 1 && Math.min(p.bottom, q.bottom) - Math.max(p.y, q.y) > 1) problems.push(`${a} overlaps ${b}`);
  } if (bars[a].x < 0 || bars[a].right > innerWidth) problems.push(`${a} leaves the window`); });
  const card = bars['.canvas-title-group'], tabs = bars['.workspace-service-switcher'];
  if (innerWidth > 650 && tabs.right > card.right) problems.push('the service tabs leave their card');
  if (rect('.canvas-title-copy h1')?.right - rect('.canvas-title-copy h1')?.x < 40 || !rect('.canvas-title-copy h1')) problems.push('the canvas name is not visible');
  return problems;
});
try {
  for (const locale of ['ko', 'en', 'fr', 'ja', 'zh']) {
    const page = await open(1920, 1080, locale);
    if (locale === 'ko') {
      const timer = page.locator('.inspector-timer-section');
      assert.equal(await timer.evaluate(el => el.open), false);
      for (const expected of [true, false]) {
        await timer.locator('summary').click();
        await page.waitForFunction(value => localStorage.getItem('agora_canvas_personal_timer_open') === String(value), expected);
        await page.reload();
        await timer.waitFor();
        assert.equal(await timer.evaluate(el => el.open), expected);
      }
    }
    for (const [width, height] of [[1920, 1080], [1680, 950], [1600, 900], [1440, 900], [1280, 800], [1024, 768], [820, 1180], [390, 844]]) {
      await page.setViewportSize({ width, height }); await page.waitForTimeout(250);
      const problems = await layout(page);
      if (problems.length) await page.screenshot({ path: `${shots}/chrome-failed.png` });
      assert.deepEqual(problems, [], `${locale} ${width}x${height}`);
    }
    await page.locator('.canvas-topbar > .canvas-chrome-toggle').click();
    const folded = page.locator('.canvas-topbar.is-collapsed');
    await folded.waitFor();
    for (const width of [320, 390, 820, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      assert.ok(await folded.evaluate(bar => {
        const rect = bar.getBoundingClientRect();
        return rect.right <= innerWidth && [...bar.querySelectorAll('.canvas-chrome-label, .canvas-folded-language, .canvas-chrome-toggle')]
          .filter(el => el.offsetWidth).every(el => {
            const box = el.getBoundingClientRect();
            return box.right <= rect.right && Math.abs(box.top + box.height / 2 - rect.top - rect.height / 2) < 2;
          });
      }), `collapsed toolbar ${locale} ${width}`);
    }
    await page.context().close();
  }
  for (const theme of ['light', 'dark']) {
    const page = await open(1440, 900, 'ko', theme);
    // The selection toolbar keeps clear of the top cards and the dock; the handle leaves the text readable.
    const stage = await page.locator('.canvas-stage').boundingBox(), at = id => [stage.x + stage.width * (items[id].x + .05), stage.y + stage.height * (items[id].y + .02)];
    await page.mouse.click(...at('text'));
    const bar = await page.locator('.canvas-floating-context-bar').boundingBox(), top = await page.locator('.canvas-topbar').boundingBox(), dock = await page.locator('.canvas-quick-dock').boundingBox();
    assert.ok(bar.y >= top.y + top.height && bar.y + bar.height <= dock.y, 'the selection toolbar covers the chrome');
    const handle = await page.locator('.canvas-object.selected .object-move-handle').boundingBox(), text = await page.locator('.canvas-object.text-object.selected').boundingBox();
    assert.ok(handle.x + handle.width <= text.x, 'the move handle covers the text');
    await page.keyboard.press('Escape');
    const dialogs = { MCP: '.ide-tools', '실행 환경': '.runtime-settings-dialog', '캔버스 코드': '.canvas-as-code-dialog', '변경 이력': '.canvas-version-dialog' };
    const solid = async (label, dialog) => {
      await dialog.waitFor(); await page.waitForTimeout(350);
      const [r, g, b, a = 1] = (await dialog.evaluate(node => getComputedStyle(node).backgroundColor)).match(/[\d.]+/g).map(Number);
      await page.screenshot({ path: `${shots}/chrome-${theme}-${label}.png` });
      assert.equal(a, 1, `${label} is transparent`);
      assert.ok(theme === 'dark' ? r + g + b < 250 : r + g + b > 700, `${label} ignores the ${theme} theme`);
    };
    for (const [label, selector] of Object.entries(dialogs)) {
      await page.getByRole('button', { name: label, exact: true }).first().click();
      const dialog = page.locator(selector).last(); await solid(label, dialog);
      await dialog.getByRole('button', { name: /닫기/ }).first().click(); await dialog.waitFor({ state: 'hidden' });
    }
    await page.mouse.click(...at('box')); await page.locator('.canvas-object.selected').getByRole('button', { name: /Kubernetes|쿠버네티스/ }).click();
    await solid('kubernetes', page.locator('.kube-dialog'));
    await page.context().close();
  }
  console.log('PASS canvas chrome: no overlap in 5 languages and 8 sizes, solid dialogs in light and dark');
} finally { await browser.close(); }
