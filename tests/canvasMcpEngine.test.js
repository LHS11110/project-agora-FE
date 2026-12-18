import test from 'node:test';
import assert from 'node:assert/strict';
import { exportManifest, planManifest } from '../src/canvas/asCode/manifest.js';
import { createCanvasMcpEngine } from '../src/canvas/mcp/canvasMcpEngine.js';

function makeHarness(overrides = {}) {
  let items = structuredClone(overrides.items || {
    note1: { kind: 'note', text: 'Initial Note', x: 0.1, y: 0.1, width: 0.15, height: 0.12, permission: ['default'] },
    code1: { kind: 'code', code: 'print(1)', language: 'python', filename: 'a.py', x: 0.3, y: 0.2, width: 0.2, height: 0.15, permission: ['default'] },
    locked1: { kind: 'shape', shapeType: 'rectangle', x: 0.5, y: 0.5, width: 0.1, height: 0.1, locked: true, permission: ['default'] },
  });
  let selectedIds = [];
  const highlights = [];
  const focused = [];
  const settingsCalls = [];
  const executed = [];
  let seq = 1;

  const canvasCodeApi = {
    read: () => exportManifest(items),
    plan: source => planManifest(source, items, 'default'),
    apply: preview => {
      for (const { id, item } of preview.creates) items[id] = { ...item };
      for (const { id, item } of preview.updates) items[id] = { ...items[id], ...item };
      for (const id of preview.deletes) delete items[id];
      selectedIds = [...preview.creates.map(e => e.id), ...preview.updates.map(e => e.id)].filter(id => items[id]);
      return {
        created: preview.creates.length,
        updated: preview.updates.length,
        deleted: preview.deletes.length,
        status: 'queued',
      };
    },
  };

  const settings = overrides.settings || {
    canvas_name: 'MCP Test Canvas',
    description: 'desc',
    visibility: 'private',
    initial_group: 'default',
    can_manage: true,
    settings_revision: 1,
    group_permissions: { default: { read: true, write: true, execute: true } },
    participants: [{ nickname: 'Tester', tag_number: 1 }],
  };

  const capabilities = overrides.capabilities || {
    groups: ['default'],
    write_groups: ['default'],
    execute_groups: ['default'],
    is_admin: true,
  };

  const engine = createCanvasMcpEngine(() => ({
    canvasId: '42',
    canvasName: settings.canvas_name,
    connection: 'connected',
    editable: overrides.editable ?? true,
    watching: overrides.watching ?? false,
    capabilities,
    settings,
    participants: settings.participants,
    onlineParticipants: settings.participants,
    getItems: () => items,
    getSelectedIds: () => selectedIds,
    permission: 'default',
    canvasCodeApi,
    createId: () => `obj-${seq++}`,
    canWriteCanvas: overrides.canWriteCanvas ?? true,
    canWriteItem: item => capabilities.write_groups.some(g => (item.permission || ['default']).includes(g)),
    canExecuteItem: item => capabilities.execute_groups.some(g => (item.permission || ['default']).includes(g)),
    selectItems: ids => { selectedIds = ids; },
    focusCanvasObject: (id, opts) => { focused.push({ id, opts }); },
    highlightObject: (id, mode) => { highlights.push({ id, mode }); },
    updateItemLocked: (ids, locked) => { for (const id of ids) if (items[id]) items[id] = { ...items[id], locked }; },
    updateItemHidden: (ids, hidden) => { for (const id of ids) if (items[id]) items[id] = { ...items[id], hidden }; },
    sendSettings: async (field, value) => {
      settingsCalls.push({ field, value });
      settings[field] = value;
    },
    runtimeStore: {
      run: async id => { executed.push({ mode: 'run', id }); },
      runCode: async id => { executed.push({ mode: 'runCode', id }); },
      get: id => ({ running: false, completed: true, status: 'success', id }),
    },
  }));

  return { engine, getItems: () => items, getSelectedIds: () => selectedIds, highlights, focused, settingsCalls, executed };
}

test('canvasMcpEngine handles MCP JSON-RPC initialize, ping, tools/list, and resources', async () => {
  const { engine } = makeHarness();
  const init = await engine.handleJsonRpc({
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: { protocolVersion: '2025-03-26', clientInfo: { name: 'test', version: '1.0' } },
  });
  assert.equal(init.result.protocolVersion, '2025-03-26');
  assert.equal(init.result.serverInfo.name, 'agora-canvas-mcp');

  const notif = await engine.handleJsonRpc({ jsonrpc: '2.0', method: 'notifications/initialized' });
  assert.equal(notif, null);

  const toolsRes = await engine.handleJsonRpc({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
  assert.ok(toolsRes.result.tools.length >= 20);

  const resourcesRes = await engine.handleJsonRpc({ jsonrpc: '2.0', id: 3, method: 'resources/list' });
  assert.equal(resourcesRes.result.resources.length, 6);
  assert.ok(resourcesRes.result.resources.some(r => r.uri === 'canvas://agent-rules'));

  const summaryRes = await engine.handleJsonRpc({
    jsonrpc: '2.0',
    id: 4,
    method: 'resources/read',
    params: { uri: 'canvas://summary' },
  });
  const summary = JSON.parse(summaryRes.result.contents[0].text);
  assert.equal(summary.canvasId, '42');
  assert.equal(summary.objectCount, 3);
});

test('canvasMcpEngine creates, updates, moves, connects, locks, highlights, executes, and deletes objects', async () => {
  const { engine, getItems, highlights, focused, settingsCalls, executed } = makeHarness();

  const created = await engine.callTool('canvas_create_object', {
    id: 'box1',
    kind: 'shape',
    fields: { shapeType: 'rectangle', x: 100, y: 100, width: 200, height: 100, fill: '#ddeeff' },
  });
  assert.equal(created.id, 'box1');
  assert.equal(getItems().box1.kind, 'shape');

  await engine.callTool('canvas_update_object', { id: 'box1', fields: { fill: '#aabbcc' } });
  assert.equal(getItems().box1.fill, '#aabbcc');

  await engine.callTool('canvas_move_objects', { ids: ['box1'], dx: 160, dy: 100 });
  assert.ok(Math.abs(getItems().box1.x - (100 + 160) / 1600) < 1e-6);

  const conn = await engine.callTool('canvas_connect_objects', { id: 'edge1', from: 'box1', to: 'note1', label: 'link' });
  assert.equal(conn.id, 'edge1');
  assert.equal(getItems().edge1.kind, 'connector');

  await engine.callTool('canvas_focus_object', { id: 'box1' });
  assert.equal(focused[0].id, 'box1');

  await engine.callTool('canvas_highlight_object', { id: 'note1', mode: 'pulse' });
  assert.deepEqual(highlights[0], { id: 'note1', mode: 'pulse' });

  await engine.callTool('canvas_set_lock', { ids: ['locked1'], locked: false });
  assert.equal(getItems().locked1.locked, false);

  await engine.callTool('canvas_update_settings', { field: 'canvas_name', value: 'Updated Name' });
  assert.deepEqual(settingsCalls, [{ field: 'canvas_name', value: 'Updated Name' }]);

  const execRes = await engine.callTool('canvas_execute_code', { id: 'code1' });
  assert.equal(execRes.executed, true);
  assert.deepEqual(executed, [{ mode: 'runCode', id: 'code1' }]);

  await engine.callTool('canvas_delete_objects', { ids: ['box1', 'edge1'] });
  assert.equal(getItems().box1, undefined);
  assert.equal(getItems().edge1, undefined);
});

test('canvasMcpEngine enforces permissions, locks, and watch mode', async () => {
  const lockedHarness = makeHarness();
  await assert.rejects(() => lockedHarness.engine.callTool('canvas_update_object', {
    id: 'locked1',
    fields: { fill: '#112233' },
  }));

  const readOnlyHarness = makeHarness({
    canWriteCanvas: false,
    capabilities: { groups: ['default'], write_groups: [], execute_groups: [], is_admin: false },
    settings: { canvas_name: 'RO', can_manage: false },
  });
  const rpcDenied = await readOnlyHarness.engine.handleJsonRpc({
    jsonrpc: '2.0',
    id: 10,
    method: 'tools/call',
    params: { name: 'canvas_create_object', arguments: { kind: 'note' } },
  });
  assert.equal(rpcDenied.result.isError, true);

  await assert.rejects(() => readOnlyHarness.engine.callTool('canvas_update_settings', {
    field: 'canvas_name',
    value: 'Hack',
  }));
  await assert.rejects(() => readOnlyHarness.engine.callTool('canvas_execute_code', { id: 'code1' }));

  const watchHarness = makeHarness({ watching: true });
  await assert.rejects(() => watchHarness.engine.callTool('canvas_delete_objects', { ids: ['note1'] }));
});
