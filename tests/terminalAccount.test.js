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
