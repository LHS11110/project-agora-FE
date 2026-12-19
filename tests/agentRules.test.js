import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import readline from 'node:readline';
import {
  createRuleTemplate,
  formatJsonRule,
  nextMatrixRowId,
  parseJsonRule,
  parseMarkdownRule,
  parseRuleDocument,
  parseXmlRule,
  parseYamlRule,
  ruleFileFormat,
  serializeMarkdownMatrix,
  serializeMarkdownProse,
  serializeXmlRule,
  serializeYamlRule,
} from '../src/canvas/agentRules/agentRulesFormats.js';
import {
  buildRuleTree,
  createRuleFolder,
  deleteRuleEntry,
  isAgentRulesObject,
  newAgentRulesObject,
  readAgentRulesData,
  renameRuleEntry,
  searchRuleFiles,
  upsertRuleFile,
  validAgentRulesItem,
} from '../src/canvas/agentRules/agentRulesModel.js';
import { buildCreatedObject, isBoxCreationTool } from '../src/canvas/objectCreation.js';
import { CANVAS_ITEM_FIELDS, exportManifest, planManifest } from '../src/canvas/asCode/manifest.js';
import { canUseGpuObject, editsOnSingleSelect } from '../src/canvas/gpuObjects/gpuObjectStore.js';
import { richPreviewSignature } from '../src/canvas/richPreviewRaster.js';
import { createCanvasMcpEngine } from '../src/canvas/mcp/canvasMcpEngine.js';
import { buildOperation } from '../mcp/agentCanvas.mjs';

test('Markdown matrix round-trips custom columns, pipes, multiline cells, and frontmatter cleanly', () => {
  const md = serializeMarkdownMatrix({
    frontmatter: { title: 'API Contract Rules', trigger: 'always_on', scope: 'src/api/**' },
    heading: 'API Contract Rules',
    description: 'Strict rules for API endpoints',
    columns: ['규칙 ID', '규칙 내용', '우선순위', '검증 기준', '상태'],
    rows: [
      ['REQ-001', '모든 응답은 JSON | UTF-8 이어야 한다.', 'P0', '통합 테스트\n필수 통과', 'active'],
      ['REQ-002', '토큰을 쿼리스트링에 넣지 않는다.', 'P0', '보안 스캔', 'active'],
    ],
    trailingNotes: '## 참고\n- 변경 시 팀 리뷰 필수',
  });

  assert.match(md, /^---\n/);
  assert.match(md, /\| 규칙 ID \| 규칙 내용 \| 우선순위 \| 검증 기준 \| 상태 \|/);
  assert.match(md, /JSON \\\| UTF-8/);
  assert.match(md, /통합 테스트<br>필수 통과/);

  const parsed = parseMarkdownRule(md);
  assert.equal(parsed.mode, 'matrix');
  assert.equal(parsed.heading, 'API Contract Rules');
  assert.equal(parsed.frontmatter.scope, 'src/api/**');
  assert.equal(parsed.description, 'Strict rules for API endpoints');
  assert.deepEqual(parsed.matrix.columns, ['규칙 ID', '규칙 내용', '우선순위', '검증 기준', '상태']);
  assert.equal(parsed.matrix.rows.length, 2);
  assert.equal(parsed.matrix.rows[0][1], '모든 응답은 JSON | UTF-8 이어야 한다.');
  assert.equal(parsed.matrix.rows[0][3], '통합 테스트\n필수 통과');
  assert.equal(parsed.matrix.records[1]['규칙 ID'], 'REQ-002');
  assert.equal(parsed.matrix.records[1]['상태'], 'active');
  assert.equal(nextMatrixRowId(parsed.matrix.rows), 'REQ-003');
  assert.match(parsed.trailingNotes, /변경 시 팀 리뷰 필수/);
});

test('Markdown prose mode round-trips heading, metadata, and prose body', () => {
  const md = serializeMarkdownProse({
    frontmatter: { title: 'Style Guide', trigger: 'glob', scope: '**/*.jsx' },
    heading: 'Style Guide',
    description: 'React conventions',
    proseBody: '## Naming\n- Use PascalCase for components.\n- Keep hooks unconditional.',
  });
  const parsed = parseMarkdownRule(md);
  assert.equal(parsed.mode, 'prose');
  assert.equal(parsed.heading, 'Style Guide');
  assert.equal(parsed.frontmatter.trigger, 'glob');
  assert.match(parsed.proseBody, /Use PascalCase/);
});

test('JSON, YAML, and XML parsers/serializers handle structured edits and diagnostics', () => {
  assert.equal(ruleFileFormat('/a/b.md'), 'markdown');
  assert.equal(ruleFileFormat('/a/b.json'), 'json');
  assert.equal(ruleFileFormat('/a/b.yaml'), 'yaml');
  assert.equal(ruleFileFormat('/a/b.yml'), 'yaml');
  assert.equal(ruleFileFormat('/a/b.xml'), 'xml');
  assert.equal(ruleFileFormat('/a/b.txt'), 'text');

  // JSON
  const jsonText = formatJsonRule({ agent: 'codex', maxRetries: 3, strict: true, tags: ['ci', 'mcp'] });
  const jsonOk = parseJsonRule(jsonText);
  assert.equal(jsonOk.ok, true);
  assert.equal(jsonOk.value.maxRetries, 3);
  assert.equal(parseJsonRule('{ broken').ok, false);

  // YAML
  const yamlInput = {
    name: 'Agent Policy',
    strict: true,
    limits: { maxFiles: 20, allowNetwork: false },
    rules: [
      { id: 'P-1', priority: 'P0', note: 'No secrets' },
      { id: 'P-2', priority: 'P1', note: 'Run tests' },
    ],
  };
  const yamlText = serializeYamlRule(yamlInput);
  const yamlParsed = parseYamlRule(yamlText);
  assert.equal(yamlParsed.ok, true);
  assert.deepEqual(yamlParsed.value, yamlInput);
  assert.equal(parseYamlRule('a:\n\tbad: 1').ok, false);

  // XML
  const xmlText = serializeXmlRule({
    root: {
      tag: 'agent-rules',
      attrs: { version: '2.0', env: 'prod & staging' },
      text: '',
      children: [
        { tag: 'rule', attrs: { id: 'X-1', level: 'must' }, text: 'Keep <diff> minimal', children: [] },
        { tag: 'empty', attrs: { flag: 'true' }, text: '', children: [] },
      ],
    },
  });
  const xmlParsed = parseXmlRule(xmlText);
  assert.equal(xmlParsed.ok, true);
  assert.equal(xmlParsed.root.tag, 'agent-rules');
  assert.equal(xmlParsed.root.attrs.env, 'prod & staging');
  assert.equal(xmlParsed.root.children[0].text, 'Keep <diff> minimal');
  assert.equal(xmlParsed.root.children[1].tag, 'empty');
  assert.equal(parseXmlRule('<root><child></root>').ok, false);

  // Unified dispatcher
  const unified = parseRuleDocument('/rules/policy.yaml', yamlText);
  assert.equal(unified.format, 'yaml');
  assert.equal(unified.ok, true);
  assert.equal(unified.parsed.name, 'Agent Policy');
});

test('Agent Rules directory tree CRUD preserves parent folders and validates bounds', () => {
  const base = { kind: 'shape', shapeType: 'rectangle', ...newAgentRulesObject({ title: 'Team Rules', root: '/.agents/rules' }) };
  assert.ok(validAgentRulesItem(base));
  assert.equal(base.format, 'agent-rules');
  assert.equal(base.runtimeRole, undefined);
  const data = readAgentRulesData(base);
  assert.equal(data.activePath, '/rules/requirements.md');

  let files = createRuleFolder(data.files, '/specs/api');
  files = upsertRuleFile(files, '/specs/api/auth.yaml', createRuleTemplate('yaml', 'Auth'), undefined);
  const tree = buildRuleTree(files);
  assert.ok(tree.some(node => node.name === 'specs' && node.kind === 'folder'));

  files = renameRuleEntry(files, '/specs', '/docs');
  assert.ok(files.some(e => e.path === '/docs/api/auth.yaml'));
  assert.ok(!files.some(e => e.path.startsWith('/specs')));

  const hits = searchRuleFiles(files, 'Auth');
  assert.ok(hits.some(h => h.path === '/docs/api/auth.yaml'));

  files = deleteRuleEntry(files, '/docs');
  assert.ok(!files.some(e => e.path.startsWith('/docs')));

  // Legacy runtimeRole items remain readable and valid for backwards compatibility.
  const legacy = {
    kind: 'shape',
    shapeType: 'rectangle',
    runtimeRole: 'agent-rules',
    agentRulesTitle: 'Legacy Rules',
    agentRulesRoot: '/.agents/rules',
    agentRulesDefaultMode: 'matrix',
    agentRulesActivePath: '/rules/requirements.md',
    agentRulesFiles: data.files,
  };
  assert.ok(isAgentRulesObject(legacy));
  assert.ok(validAgentRulesItem(legacy));
  assert.equal(readAgentRulesData(legacy).title, 'Legacy Rules');
});

test('agent-rules object integrates cleanly with objectCreation, manifest, and WebGPU policy', () => {
  assert.equal(isBoxCreationTool('agent-rules'), true);
  const created = buildCreatedObject('agent-rules', { point: { x: 0.5, y: 0.5 } }, { permission: ['default'] });
  assert.ok(isAgentRulesObject(created.item));
  assert.equal(created.item.format, 'agent-rules');
  assert.equal(created.item.runtimeRole, undefined);
  for (const key of Object.keys(created.item)) {
    assert.ok(CANVAS_ITEM_FIELDS.has(key), `Unexpected field on agent-rules item: ${key}`);
  }
  assert.equal(canUseGpuObject(created.item), true);
  assert.equal(editsOnSingleSelect(created.item), true);
  assert.ok(richPreviewSignature(created.item).includes('runtime:agent-rules'));

  const manifest = exportManifest({ rules1: created.item });
  const plan = planManifest(manifest, {}, ['default']);
  assert.equal(plan.creates.length, 1);
  assert.equal(plan.creates[0].item.format, 'agent-rules');
  assert.equal(plan.creates[0].item.runtimeRole, undefined);
});

test('canvasMcpEngine exposes canvas_agent_rules CRUD, matrix upsert, search, and canvas://agent-rules resource', async () => {
  let items = {};
  let seq = 1;
  const engine = createCanvasMcpEngine(() => ({
    canvasId: '77',
    canvasName: 'Rules Canvas',
    connection: 'connected',
    editable: true,
    watching: false,
    capabilities: { groups: ['default'], write_groups: ['default'], execute_groups: ['default'], is_admin: true },
    settings: { canvas_name: 'Rules Canvas', can_manage: true },
    getItems: () => items,
    permission: ['default'],
    createId: () => `rules-${seq++}`,
    canWriteCanvas: true,
    canvasCodeApi: {
      read: () => exportManifest(items),
      plan: source => planManifest(source, items, ['default']),
      apply: preview => {
        for (const { id, item } of preview.creates) items[id] = { ...item };
        for (const { id, item } of preview.updates) items[id] = { ...items[id], ...item };
        for (const id of preview.deletes) delete items[id];
        return { created: preview.creates.length, updated: preview.updates.length, deleted: preview.deletes.length };
      },
    },
  }));

  const created = await engine.callTool('canvas_agent_rules', {
    operation: 'create_set',
    id: 'team-rules',
    title: 'CLI Rules',
    root: '/.agents/rules',
  });
  assert.equal(created.id, 'team-rules');
  assert.equal(created.created, 1);

  const sets = await engine.callTool('canvas_agent_rules', { operation: 'list_sets' });
  assert.equal(sets.count, 1);
  assert.equal(sets.ruleSets[0].title, 'CLI Rules');

  await engine.callTool('canvas_agent_rules', { operation: 'create_folder', id: 'team-rules', path: '/backend' });
  const upsertedMatrix = await engine.callTool('canvas_agent_rules', {
    operation: 'upsert_file',
    id: 'team-rules',
    path: '/backend/security.md',
    matrix: {
      heading: 'Security Matrix',
      columns: ['ID', 'Requirement', 'Priority', 'Owner'],
      rows: [['SEC-1', 'Validate all JWT scopes', 'P0', 'Backend']],
    },
  });
  assert.equal(upsertedMatrix.file.parsed.mode, 'matrix');
  assert.equal(upsertedMatrix.file.parsed.matrix.records[0].Owner, 'Backend');

  await engine.callTool('canvas_agent_rules', {
    operation: 'upsert_file',
    id: 'team-rules',
    path: '/backend/limits.json',
    data: { timeoutMs: 5000, maxConcurrency: 4 },
  });

  const got = await engine.callTool('canvas_agent_rules', { operation: 'get_file', path: '/backend/limits.json' });
  assert.equal(got.workspacePath, '/.agents/rules/backend/limits.json');
  assert.equal(got.file.parsed.timeoutMs, 5000);

  const searched = await engine.callTool('canvas_agent_rules', { operation: 'search', query: 'JWT scopes' });
  assert.equal(searched.count, 1);
  assert.equal(searched.matches[0].path, '/backend/security.md');

  const renamed = await engine.callTool('canvas_agent_rules', {
    operation: 'rename_entry',
    id: 'team-rules',
    path: '/backend/limits.json',
    newPath: '/backend/rate-limits.json',
  });
  assert.equal(renamed.to, '/backend/rate-limits.json');

  const resource = await engine.readResource('canvas://agent-rules');
  assert.equal(resource.count, 1);
  assert.ok(resource.filesByWorkspacePath['/.agents/rules/backend/security.md'].includes('SEC-1'));
  assert.ok(resource.filesByWorkspacePath['/.agents/rules/backend/rate-limits.json'].includes('timeoutMs'));

  await engine.callTool('canvas_agent_rules', { operation: 'delete_entry', id: 'team-rules', path: '/backend' });
  const afterDelete = await engine.callTool('canvas_agent_rules', { operation: 'list_files', id: 'team-rules', prefix: '/backend' });
  assert.equal(afterDelete.ruleSets[0].entries.length, 0);
});

test('Node MCP server exposes canvas_agent_rules and canvas://agent-rules over stdio and broker buildOperation', async () => {
  // 1. Verify buildOperation reads and mutates agent-rules via broker snapshot
  const starter = buildCreatedObject('agent-rules', { point: { x: 0.4, y: 0.4 } }, { permission: ['a'] }).item;
  const snapshot = {
    type: 'init_items', canvas_id: 11, sync_protocol: 2, sync_user_id: 7, client_id: 'c1', accepted_count: 5,
    groups: ['a'], member_groups: ['a'], write_groups: ['a'],
    items: { rulesA: { ...starter, __broker_revision: 3 } },
  };
  const resRead = await buildOperation(snapshot, null, {}, 'canvas://agent-rules');
  assert.equal(resRead.result.count, 1);
  assert.ok(resRead.result.filesByWorkspacePath['/.agents/rules/rules/requirements.md']);

  const resUpsert = await buildOperation(snapshot, 'canvas_agent_rules', {
    operation: 'upsert_file',
    id: 'rulesA',
    path: '/config/cli.yaml',
    data: { model: 'gemini-2.5', autoApprove: false },
  });
  assert.equal(resUpsert.message.type, 'canvas_ops');
  assert.equal(resUpsert.message.operations[0].action, 'patch');
  const patchedItem = { ...starter, ...resUpsert.message.operations[0].patch };
  assert.equal('agentRulesFiles' in resUpsert.message.operations[0].patch, false);
  assert.ok(readAgentRulesData(patchedItem).files.some(e => e.path === '/config/cli.yaml'));

  // 2. Verify actual stdio MCP server lists canvas_agent_rules tool and canvas://agent-rules resource
  const child = spawn(process.execPath, ['mcp/canvas-mcp-server.mjs'], { stdio: ['pipe', 'pipe', 'pipe'] });
  const lines = readline.createInterface({ input: child.stdout });
  const received = [];
  lines.on('line', line => { if (line.trim()) received.push(JSON.parse(line)); });
  const waitCount = async count => {
    const deadline = Date.now() + 5000;
    while (received.length < count) {
      if (Date.now() > deadline) throw new Error('Timed out waiting for stdio responses');
      await new Promise(r => setTimeout(r, 15));
    }
  };
  try {
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' })}\n`);
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'resources/list' })}\n`);
    await waitCount(2);
    assert.ok(received[0].result.tools.some(t => t.name === 'canvas_agent_rules'));
    assert.ok(received[1].result.resources.some(r => r.uri === 'canvas://agent-rules'));
  } finally {
    child.stdin.end();
    child.kill();
  }
});
