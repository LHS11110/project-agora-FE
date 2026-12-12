import assert from 'node:assert/strict';
import test from 'node:test';
import {
  romanizeKorean,
  suggestLinuxUsername,
  validateTerminalAccountForm,
} from '../src/canvas/terminal/terminalAccountModel.js';

test('romanizeKorean converts Hangul syllables and preserves ASCII', () => {
  assert.equal(romanizeKorean('홍길동'), 'honggildong');
  assert.equal(romanizeKorean('Alice 01'), 'Alice 01');
});

test('suggestLinuxUsername normalizes nicknames and avoids reserved names', () => {
  assert.equal(suggestLinuxUsername('홍길동', 7), 'honggildong');
  assert.equal(suggestLinuxUsername('Alice Kim', 8), 'alice-kim');
  assert.equal(suggestLinuxUsername('root', 9), 'user9');
  assert.equal(suggestLinuxUsername('1234', 15), 'user15');
  assert.equal(suggestLinuxUsername('', 22), 'user22');
});

test('validateTerminalAccountForm enforces password on creation and allows optional edit', () => {
  const missingPassword = validateTerminalAccountForm(
    { username: 'alice', password: '', confirmPassword: '', displayName: 'Alice' },
    { isNew: true },
  );
  assert.equal(missingPassword.valid, false);
  assert.ok(missingPassword.errors.password);

  const mismatch = validateTerminalAccountForm(
    { username: 'alice', password: 'secret', confirmPassword: 'other', displayName: 'Alice' },
    { isNew: true },
  );
  assert.equal(mismatch.valid, false);
  assert.ok(mismatch.errors.confirmPassword);

  const validCreate = validateTerminalAccountForm(
    {
      username: 'Alice_01',
      password: 'secret-password',
      confirmPassword: 'secret-password',
      displayName: '홍길동',
      shell: '/bin/bash',
      startDir: 'home',
      promptMode: 'displayName',
    },
    { isNew: true },
  );
  assert.equal(validCreate.valid, true);
  assert.equal(validCreate.payload.username, 'alice_01');
  assert.equal(validCreate.payload.password, 'secret-password');
  assert.equal(validCreate.payload.startDir, 'home');
  assert.equal(validCreate.payload.promptMode, 'displayName');

  const validEditNoPassword = validateTerminalAccountForm(
    {
      username: 'alice_01',
      password: '',
      confirmPassword: '',
      displayName: 'Alice',
      shell: '/bin/sh',
      startDir: 'workspace',
      promptMode: 'username',
    },
    { isNew: false },
  );
  assert.equal(validEditNoPassword.valid, true);
  assert.equal('password' in validEditNoPassword.payload, false);
  assert.equal(validEditNoPassword.payload.shell, '/bin/sh');
});

test('getTerminalAccount retries while the canvas VM is starting', async t => {
  const { getTerminalAccount } = await import('../src/canvas/runtime/terminalApi.js');
  globalThis.window ??= { location: { href: 'https://example.test/', origin: 'https://example.test' } };
  const responses = [
    { status: 503, body: { code: 'VM_002', message: 'VM unavailable' } },
    { status: 200, body: { exists: true, username: 'alice' } },
  ];
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async url => {
    if (!String(url).includes('/runtime/terminal/account')) return new Response('{}', { status: 401, headers: { 'Content-Type': 'application/json' } });
    const next = responses[calls++];
    return new Response(JSON.stringify(next.body), { status: next.status, headers: { 'Content-Type': 'application/json' } });
  });
  t.mock.method(globalThis, 'setTimeout', callback => { callback(); return 0; });
  const account = await getTerminalAccount({ canvasId: 2132, token: 'token', user: { id: 1 } });
  assert.equal(calls, 2);
  assert.equal(account.username, 'alice');
});

test('getTerminalAccount gives up after repeated VM failures and does not retry other errors', async t => {
  const { getTerminalAccount } = await import('../src/canvas/runtime/terminalApi.js');
  globalThis.window ??= { location: { href: 'https://example.test/', origin: 'https://example.test' } };
  let status = 503, code = 'VM_002', calls = 0;
  t.mock.method(globalThis, 'fetch', async url => {
    if (!String(url).includes('/runtime/terminal/account')) return new Response('{}', { status: 401, headers: { 'Content-Type': 'application/json' } });
    calls++;
    return new Response(JSON.stringify({ code, message: 'failed' }), { status, headers: { 'Content-Type': 'application/json' } });
  });
  t.mock.method(globalThis, 'setTimeout', callback => { callback(); return 0; });
  await assert.rejects(getTerminalAccount({ canvasId: 2132, token: 'token', user: { id: 1 } }), { code: 'VM_002' });
  assert.equal(calls, 3);
  calls = 0; status = 403; code = 'ACCESS_DENIED';
  await assert.rejects(getTerminalAccount({ canvasId: 2132, token: 'token', user: { id: 1 } }), { code: 'ACCESS_DENIED' });
  assert.equal(calls, 1);
});
