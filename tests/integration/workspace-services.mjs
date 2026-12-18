import assert from 'node:assert/strict';
const { chromium } = await import(process.env.AGORA_E2E_PLAYWRIGHT_MODULE || 'playwright-core');
const origin = process.env.AGORA_E2E_ORIGIN || 'https://localhost:5191';

const browser = await chromium.launch({
  executablePath: '/usr/bin/google-chrome',
  args: [
    '--no-sandbox', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream',
    ...(process.env.AGORA_E2E_HOST_RESOLVER
      ? ['--host-resolver-rules=' + process.env.AGORA_E2E_HOST_RESOLVER]
      : []),
  ],
});
const user = {
  email: 'workspace@example.invalid',
  nickname: 'Tester',
  tag_number: 1,
  role: 'ROLE_USER',
  status: 'ACTIVE',
};
const token =
  'eyJhbGciOiJIUzI1NiJ9.' +
  Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 600 })).toString('base64url') +
  '.workspace';
const policies = { default: { read: true, write: true, execute: true } };
const channel = {kind:'channel', permission:['default'], x:0, y:0, width:.01, height:.01};
const items = {
  team: {...channel, channelType:'category', name:'Team', order:1},
  discussion: {...channel, channelType:'text', name:'Discussion', categoryId:'team', order:1},
  meeting: {...channel, channelType:'voice', name:'Meeting', categoryId:'team', order:2},
};
const errors = [];
const contexts = [];
const gitActions = [];
let githubCommit;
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
    canvas_name: 'Workspace',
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
      let data = { canvas_id: 999010, canvas_name: 'Workspace' };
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
      if (data.type.startsWith('ide_context_')) contexts.push(data);
      if (data.type === 'runtime_execute' && data.service?.path?.startsWith('/github')) {
        const { body } = data.service;
        if (body?.action) gitActions.push(body.action);
        ws.send(
          JSON.stringify({
            type: 'runtime_result',
            request_id: data.request_id,
            ok: true,
            result: {
              project: { target: { owner: 'dev', repo: 'code', path: 'scene.json' } },
              currentBranch: 'main',
            },
          }),
        );
      }
      if (data.type === 'workspace_files')
        ws.send(
          JSON.stringify({
            type: 'workspace_files_result',
            request_id: data.request_id,
            ok: true,
            result: {
              entries: [['example.py', 'file'], ...(data.path === '/' ? [['src', 'directory']] : data.path === '/src' ? [['lib', 'directory']] : [])],
            },
          }),
        );
      if (data.type === 'ide_stage_open')
        ws.send(
          JSON.stringify({
            type: 'ide_stage_open_result',
            request_id: data.request_id,
            ok: true,
            path: data.path,
            stage_id: 'session',
            base_content: 'print(1)',
          }),
        );
      if (data.type === 'ide_stage_list')
        ws.send(
          JSON.stringify({ type: 'ide_stage_list_result', request_id: data.request_id, ok: true, files: [] }),
        );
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

  page.setDefaultTimeout(10000);
  await page.goto(origin + '/canvases/999010/channels');
  const shell = page.locator('.workspace-service-shell');
  const click = async (selector) => shell.locator(selector).first().click();
  const fits = async (selector) => {
    const el = shell.locator(selector).first();
    await el.waitFor();
    assert.ok(await el.evaluate((node) => node.scrollWidth <= node.clientWidth + 1), selector + ' overflows');
  };
  await fits('.channel-main-header');
  const team = shell.locator('[data-category-id="team"]');
  await team.locator('[data-channel-type="voice"]').click();
  assert.equal(await team.count(), 1);
  await click('.voice-stage-primary-btn');
  const solo = shell.locator('.voice-stage-card.is-self');
  await solo.locator('.voice-profile').waitFor();
  const card = await solo.boundingBox();
  const grid = await shell.locator('.channel-voice-grid').boundingBox();
  assert.ok(card.width <= 260 && card.height < 300);
  assert.ok(Math.abs(card.x + card.width/2 - grid.x - grid.width/2) < 2);
  await click(".voice-stage-round-btn.is-danger");
  await team.locator('[data-channel-type="text"]').click();
  for (const width of [1440, 900, 665, 390, 320]) {
    await page.setViewportSize({ width, height: 750 });
    await page.waitForFunction(
      (compact) => Boolean(document.querySelector('.channel-main-header > button')) === compact,
      width < 800,
    );
    await fits('.workspace-service-topbar');
    await fits('.channel-main-header');
    await fits('.mention-composer-row');
    assert.ok(
      await shell.locator('.workspace-service-tab').evaluateAll((tabs) =>
        tabs.every((tab) => {
          const r = tab.getBoundingClientRect();
          return tab.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
        }),
      ),
    );
  }
  await click('.channel-main-header > button');
  await fits('dialog .channel-service-sidebar');
  await page.keyboard.press('Escape');
  await click('.channel-main-actions button:last-child');
  await fits('dialog .channel-service-members');
  await page.keyboard.press('Escape');
  await click('.channel-main-actions button');
  await fits('.channel-voice-stage');
  await click('.workspace-service-tab[data-service=projects]');
  await click('.jira-empty-state button');
  await fits('.jira-kpi-row');
  await click('.jira-header-actions .is-primary');
  await fits('.jira-modal-card');
  await click('.jira-modal-header button');
  await click('.jira-mobile-nav');
  await shell.locator('.jira-nav-item').nth(1).click();
  await fits('.jira-filter-bar');
  await fits('.jira-kanban-col');
  await click('.workspace-service-tab[data-service=ide]');
  await click('.ide-activity-rail button');
  await page.keyboard.press('Escape');
  await click('[title="폴더 열기"]');
  await click('.ide-tools .entry');
  assert.equal(await shell.locator('.ide-tools .entry[aria-pressed=true]').count(), 1);
  assert.equal(await shell.locator('[name=workspacePath]').inputValue(), '/src');
  await click('.ide-tools .primary');
  await shell.locator('.ide-sidebar-header strong').filter({ hasText: '/src' }).waitFor();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+p');
  await shell.locator('.ide-tools .entry').filter({ hasText: 'example.py' }).click();
  await shell.locator('.ide-tab').filter({ hasText: 'example.py' }).waitFor();
  await click('[title="MCP 공유"]');
  await shell.locator('[name=targetId]').fill('45');
  await click('.ide-tools .primary');
  await page.waitForTimeout(250);
  assert.ok(contexts.some((msg) => msg.recipient === '45' && msg.active === '/src/example.py'));
  const editor = shell.locator('.monaco-editor .view-lines, .ide-monaco-fallback').first();
  await editor.click({ timeout: 20000 });
  await page.keyboard.press('Control+a');
  await page.waitForTimeout(250);
  assert.ok(contexts.some((msg) => msg.excerpt === 'print(1)' && msg.selection.startLine === 1));
  await page.evaluate(() => {
    // Synthetic browser surface. The test must never sample the developer's desktop.
    const sample = document.createElement('canvas');
    sample.width = 160;
    sample.height = 90;
    Object.defineProperty(navigator.mediaDevices, 'getDisplayMedia', {
      value: async () => {
        const stream = sample.captureStream(15);
        window.testStream = stream;
        requestAnimationFrame(() => sample.getContext('2d').fillRect(0, 0, 100, 50));
        return stream;
      },
    });
  });
  await click('.is-sharing');
  await click('.ide-tools section > button:last-child');
  await fits('.ide-tools img');
  assert.ok(
    await page.evaluate(() => window.testStream.getTracks().every((track) => track.readyState === 'ended')),
  );
  assert.ok(!contexts.some((msg) => msg.type === 'ide_context_image'));
  await click('.ide-tools .primary');
  await page.waitForTimeout(100);
  assert.ok(contexts.some((msg) => msg.type === 'ide_context_image' && msg.image.startsWith('/9j/')));
  await click('.is-sharing');
  await click('.ide-tools section > button');
  assert.equal(contexts.at(-1).recipient, undefined);
  await page.route('https://api.github.com/**', (route) => {
    const req = route.request();
    if (req.method() === 'PUT') {
      githubCommit = req.postDataJSON();
      return route.fulfill({ json: { commit: { sha: 'abc123' } } });
    }
    return route.fulfill({
      json: req.url().includes('/commits?')
        ? []
        : { type: 'file', source: '', size: 1, encoding: 'base64', content: 'YQ==', sha: 'before' },
    });
  });
  await click('[title="GitHub 커밋 및 이력"]');
  await shell.locator('.ide-tools input[type=password]').fill('fixture-not-a-key');
  await click('.ide-tools fieldset button');
  await shell.locator('[placeholder="커밋 메시지"]').fill('Test commit');
  page.once('dialog', (d) => d.accept());
  await click('.ide-tools .primary');
  await shell.locator('.ide-tools output').filter({ hasText: '푸시 완료' }).waitFor();
  assert.deepEqual(gitActions, ['commit', 'push']);
  assert.equal(githubCommit.sha, 'before');
  assert.equal(Buffer.from(githubCommit.content, 'base64').toString(), 'print(1)');
  await page.keyboard.press('Escape');
  await fits('.ide-toolbar-actions');
  await fits('.ide-editor-toolbar');
  await shell.locator('.ide-activity-rail button').nth(1).click();
  await fits('dialog .ide-sidebar');
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 1280, height: 820 });
  await fits('.ide-sidebar');
  await click('.ide-activity-rail button');
  const folder = shell.locator('.ide-tree-select').filter({ hasText: 'lib' });
  await folder.click();
  assert.equal(await folder.getAttribute('aria-pressed'), 'true');
  await click('.ide-tree-toggle');
  assert.equal(await folder.getAttribute('aria-pressed'), 'true');
  await shell.locator('.ide-tab').filter({ hasText: 'example.py' }).waitFor();
  for (const kind of ['새 파일', '새 폴더']) {
    await click('.ide-sidebar-header [title="' + kind + '"]');
    assert.match(await shell.locator('.ide-inline-form label').innerText(), /\/src\/lib/);
    await click('.ide-inline-form [type=button]');
  }
  await click('.ide-root-select');
  assert.equal(await folder.getAttribute('aria-pressed'), 'false');
  const terminal = await shell.locator('.ide-terminal-slot .canvas-terminal').boundingBox();
  assert.ok(terminal.width > 850);
  await click('.ide-terminal-slot [data-object-action="terminal-title"]');
  const titleDialog = page.getByRole('dialog', { name: '터미널 이름 변경' });
  await titleDialog.getByRole('textbox').fill('Dev VM');
  await titleDialog.getByRole('button', { name: '🐳' }).click();
  await titleDialog.getByRole('button', { name: '저장' }).click();
  await shell.locator('.ide-terminal-title', { hasText: '🐳 Dev VM' }).waitFor();
  await shell.locator('.ide-terminal-slot header strong').dblclick();
  await titleDialog.getByRole('textbox').fill('Discard');
  await page.keyboard.press('Escape');
  assert.equal(await shell.locator('.ide-terminal-title').innerText(), '🐳 Dev VM');
  await click('.ide-activity-rail button.is-active');
  await shell.locator('.ide-sidebar').waitFor({ state: 'hidden' });
  await page.reload();
  await shell.locator('.ide-terminal-title', { hasText: '🐳 Dev VM' }).waitFor();
  await click('.ide-terminal-slot [data-object-action="terminal-title"]');
  await titleDialog.getByRole('button', { name: '없음' }).click();
  await titleDialog.getByRole('button', { name: '저장' }).click();
  assert.equal(await shell.locator('.ide-terminal-title').innerText(), 'Dev VM');
  await click('.ide-terminal-slot [data-object-action="terminal-title"]');
  await titleDialog.getByRole('textbox').fill('');
  await titleDialog.getByRole('button', { name: '저장' }).click();
  assert.equal(await shell.locator('.ide-terminal-title').innerText(), 'VM 터미널');
  assert.deepEqual(errors, []);
  console.log('PASS workspace service layouts');
} finally {
  await browser.close();
}
