import test from 'node:test';
import assert from 'node:assert/strict';
import { IdeYjsFileSession } from '../src/canvas/ide/ideYjsDoc.js';
import { createIdeStagingStore } from '../src/canvas/ide/ideStagingStore.js';
import {
  inferLanguageFromPath,
  isValidWorkspacePath,
  normalizeIdePath,
  formatCountdown,
} from '../src/canvas/ide/ideModel.js';

test('deterministic Yjs seed merges concurrent initial edits without duplicating base text', () => {
  const base = 'const x = 1;\nconst y = 2;\n';
  const updatesA = [];
  const updatesB = [];

  const sessionA = new IdeYjsFileSession({
    path: '/app.js',
    stageId: 'stage-1',
    baseContent: base,
    onLocalUpdate: b64 => updatesA.push(b64),
  });
  const sessionB = new IdeYjsFileSession({
    path: '/app.js',
    stageId: 'stage-1',
    baseContent: base,
    onLocalUpdate: b64 => updatesB.push(b64),
  });

  // Both peers edit concurrently BEFORE receiving each other's updates.
  sessionA.applyLocalSplice(0, 0, '// Header\n');
  sessionB.applyLocalSplice(base.length, 0, 'console.log(x + y);\n');

  assert.equal(updatesA.length, 1);
  assert.equal(updatesB.length, 1);

  // Deliver in opposite orders.
  sessionA.applyRemoteUpdate(updatesB[0]);
  sessionB.applyRemoteUpdate(updatesA[0]);

  const expected = '// Header\nconst x = 1;\nconst y = 2;\nconsole.log(x + y);\n';
  assert.equal(sessionA.getText(), expected);
  assert.equal(sessionB.getText(), expected);

  // A 3rd late joiner hydrating from baseContent + both updates converges identically.
  const sessionC = new IdeYjsFileSession({
    path: '/app.js',
    stageId: 'stage-1',
    baseContent: base,
    yjsUpdates: [updatesA[0], updatesB[0]],
  });
  assert.equal(sessionC.getText(), expected);

  // A 4th late joiner hydrating from compacted snapshot also converges identically.
  const snapshot = sessionA.encodeSnapshot();
  const sessionD = new IdeYjsFileSession({
    path: '/app.js',
    stageId: 'stage-1',
    yjsSnapshot: snapshot,
  });
  assert.equal(sessionD.getText(), expected);

  // Local undo only reverts local peer's change.
  assert.equal(sessionA.undo(), true);
  assert.equal(sessionA.getText(), 'const x = 1;\nconst y = 2;\nconsole.log(x + y);\n');

  sessionA.destroy();
  sessionB.destroy();
  sessionC.destroy();
  sessionD.destroy();
});

test('createIdeStagingStore deduplicates concurrent openFile calls, syncs Yjs updates, and handles save and eviction', async () => {
  const sent = [];
  let visuals = 0;
  const store = createIdeStagingStore({
    sendRaw: frame => {
      sent.push(frame);
      return true;
    },
    canWrite: () => true,
    onVisualChange: () => { visuals += 1; },
  });

  // Two views open /src/main.py at the exact same tick -> strictly 1 ide_stage_open frame sent.
  const p1 = store.openFile('/src/main.py');
  const p2 = store.openFile('/src/main.py');
  assert.equal(sent.length, 1);
  assert.equal(sent[0].type, 'ide_stage_open');
  assert.equal(sent[0].path, '/src/main.py');

  // Server responds with staged file loaded from VM.
  store.receiveMessage({
    type: 'ide_stage_open_result',
    request_id: sent[0].request_id,
    ok: true,
    path: '/src/main.py',
    stage_id: 's1',
    file_id: 'f1',
    etag: 'e1',
    base_content: 'print(1)\n',
    current_content: 'print(1)\n',
    yjs_snapshot: null,
    yjs_updates: [],
    dirty: false,
    version: 1,
    staged_at: 1000,
    last_activity_at: 1000,
    idle_timeout_ms: 300_000,
    expires_at: 301_000,
    editors: [{ connection_id: 'c1', nickname: 'Alice', tag_number: 1 }],
    awareness: [],
    loaded_from_vm: true,
  });

  const [r1, r2] = await Promise.all([p1, p2]);
  assert.equal(r1.session, r2.session);
  assert.equal(r1.session.getText(), 'print(1)\n');
  assert.equal(store.getSnapshot().openFiles['/src/main.py'].dirty, false);

  // Local edit emits ide_stage_update and marks dirty without saving to disk.
  r1.session.applyLocalText('print(42)\n');
  const updateFrame = sent.find(f => f.type === 'ide_stage_update');
  assert.ok(updateFrame);
  assert.equal(updateFrame.content, 'print(42)\n');
  assert.equal(store.getSnapshot().openFiles['/src/main.py'].dirty, true);

  // Explicit save sends ide_stage_save and clears dirty on success.
  const savePromise = store.saveFile('/src/main.py');
  const saveFrame = sent.find(f => f.type === 'ide_stage_save');
  assert.ok(saveFrame);
  assert.equal(saveFrame.content, 'print(42)\n');
  store.receiveMessage({
    type: 'ide_stage_save_result',
    request_id: saveFrame.request_id,
    ok: true,
    path: '/src/main.py',
    stage_id: 's1',
    etag: 'e2',
    file_id: 'f1',
    dirty: false,
    saved: true,
    unstaged: false,
  });
  await savePromise;
  assert.equal(store.getSnapshot().openFiles['/src/main.py'].dirty, false);
  assert.equal(store.getSnapshot().openFiles['/src/main.py'].etag, 'e2');

  // Server idle eviction removes staged entry cleanly.
  store.receiveMessage({
    type: 'ide_stage_evicted',
    path: '/src/main.py',
    stage_id: 's1',
    reason: 'idle_autosave',
    saved: true,
  });
  assert.equal(store.getSnapshot().openFiles['/src/main.py'], undefined);
  assert.equal(store.getSnapshot().stagedSummary['/src/main.py'], undefined);
  assert.ok(visuals > 0);
  store.dispose();
});

test('IDE model helpers validate canonical paths, infer languages, and format countdown', () => {
  assert.equal(normalizeIdePath('src//app/../main.py'), '/src/main.py');
  assert.equal(isValidWorkspacePath('/src/main.py'), true);
  assert.equal(isValidWorkspacePath('/../etc/passwd'), false);
  assert.equal(isValidWorkspacePath('/a\\b'), false);
  assert.equal(inferLanguageFromPath('/src/proof.lean'), 'lean4');
  assert.equal(inferLanguageFromPath('/src/server.cpp'), 'cpp');
  assert.equal(inferLanguageFromPath('/Dockerfile'), 'dockerfile');
  assert.equal(formatCountdown(275_000), '4:35');
  assert.equal(formatCountdown(0), '0:00');
});
