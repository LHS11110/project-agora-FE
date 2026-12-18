import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CODE_VIZ_PRESETS,
  findConnectedCodeSource,
  isCodeVizObject,
  newCodeVizObject,
  validCodeVizItem,
} from '../src/canvas/codeViz/codeVizModel.js';
import {
  buildVmTraceRequest,
  parseVmExecutionTrace,
  traceCode,
} from '../src/canvas/codeViz/codeVizEngine.js';
import { buildCreatedObject, isBoxCreationTool } from '../src/canvas/objectCreation.js';
import { CANVAS_ITEM_FIELDS, exportManifest, planManifest } from '../src/canvas/asCode/manifest.js';
import { canUseGpuObject, editsOnSingleSelect, hasOutsideContent } from '../src/canvas/gpuObjects/gpuObjectStore.js';
import { richPreviewSignature } from '../src/canvas/richPreviewRaster.js';
import { createCanvasMcpEngine } from '../src/canvas/mcp/canvasMcpEngine.js';

test('Python tracer recognizes list, deque, heapq min-heap, Counter, set, graph BFS, linked list, and call stack', () => {
  // 1. stdlib preset
  const stdlib = traceCode('python', CODE_VIZ_PRESETS.python[0].code);
  assert.equal(stdlib.ok, true);
  assert.ok(stdlib.steps.length >= 10);
  const last = stdlib.steps.at(-1);
  assert.ok(last.structures.some(s => s.name === 'scores' && s.kind === 'list' && s.items[0] === '10'));
  assert.ok(last.structures.some(s => s.name === 'queue' && s.kind === 'deque'));
  assert.ok(last.structures.some(s => s.name === 'heap' && s.kind === 'min-heap' && s.items[0] === '15'));
  assert.ok(last.structures.some(s => s.name === 'counts' && s.kind === 'dict'));
  assert.ok(last.structures.some(s => s.name === 'visited' && s.kind === 'set'));
  assert.match(last.stdout, /min: 8 first: A/);

  // 2. Graph BFS preset
  const bfs = traceCode('python', CODE_VIZ_PRESETS.python[1].code);
  assert.equal(bfs.ok, true);
  const bfsLast = bfs.steps.at(-1);
  assert.ok(bfsLast.structures.some(s => s.name === 'graph' && s.kind === 'graph' && s.graph.nodes.includes('T')));
  assert.match(bfsLast.stdout, /BFS:/);

  // 3. Linked List + Recursive Call Stack preset
  const ll = traceCode('python', CODE_VIZ_PRESETS.python[2].code);
  assert.equal(ll.ok, true);
  assert.ok(ll.steps.some(s => s.frames.length >= 4), 'Captures nested recursive call stack frames');
  const llLast = ll.steps.at(-1);
  assert.ok(llLast.structures.some(s => s.name === 'head' && s.kind === 'linked-list' && s.nodes.length === 3));
  assert.match(llLast.stdout, /fact\(4\) = 24/);
});

test('C++ tracer recognizes STL containers, stack/heap addresses, raw pointers, delete, and smart pointers', () => {
  // 1. STL preset
  const stl = traceCode('cpp', CODE_VIZ_PRESETS.cpp[0].code);
  assert.equal(stl.ok, true);
  const last = stl.steps.at(-1);
  assert.ok(last.structures.some(s => s.name === 'vec' && s.kind === 'vector' && s.items[1] === '25' && s.capacity >= 4));
  assert.ok(last.structures.some(s => s.name === 'st' && s.kind === 'stack' && s.size === 2));
  assert.ok(last.structures.some(s => s.name === 'pq' && s.kind === 'max-heap' && s.items[0] === '42'));
  assert.ok(last.structures.some(s => s.name === 'freq' && s.kind === 'hash-map' && s.entries.length === 3));
  assert.match(last.stdout, /top=3/);

  // 2. Memory & Pointers preset
  const mem = traceCode('cpp', CODE_VIZ_PRESETS.cpp[1].code);
  assert.equal(mem.ok, true);
  const memLast = mem.steps.at(-1);
  const countVar = memLast.frames[0].vars.find(v => v.name === 'count');
  assert.equal(countVar.value, '25', 'Dereferenced pointer write updated stack variable count');
  assert.ok(memLast.heap.some(b => b.freed === true), 'Tracks deleted heap allocation as FREED');
  assert.ok(memLast.heap.some(b => b.kind === 'shared_ptr' && b.refCount === 2), 'Tracks shared_ptr reference count');
  assert.ok(memLast.structures.some(s => s.name === 'chain' && s.kind === 'linked-list' && s.doubly && s.nodes.length === 4));
});

test('Java tracer recognizes JCF collections and JVM Stack vs Heap references', () => {
  const jcf = traceCode('java', CODE_VIZ_PRESETS.java[0].code);
  assert.equal(jcf.ok, true);
  const last = jcf.steps.at(-1);
  assert.ok(last.structures.some(s => s.name === 'list' && s.kind === 'vector' && s.items[1] === '25'));
  assert.ok(last.structures.some(s => s.name === 'deque' && s.kind === 'deque' && s.size === 2));
  assert.ok(last.structures.some(s => s.name === 'minHeap' && s.kind === 'min-heap' && s.items[0] === '5'));
  assert.ok(last.structures.some(s => s.name === 'scores' && s.kind === 'hash-map' && s.size === 3));
  assert.ok(last.structures.some(s => s.name === 'tags' && s.kind === 'set' && s.size === 2));
  assert.ok(last.heap.length >= 5);
  assert.match(last.stdout, /done=Task1/);

  const linked = traceCode('java', CODE_VIZ_PRESETS.java[1].code);
  assert.equal(linked.ok, true);
  const linkedLast = linked.steps.at(-1);
  assert.ok(linkedLast.structures.some(s => s.name === 'path' && s.kind === 'linked-list' && s.nodes.length === 4));
  assert.ok(linkedLast.structures.some(s => s.name === 'callStack' && s.kind === 'stack' && s.size === 2));
  assert.ok(linkedLast.structures.some(s => s.name === 'rank' && s.kind === 'tree-map' && s.entries[0].key === 'C++'));
});

test('Lean 4 proof tracer steps through induction, cases, constructor, tactic goals, proof tree, and #eval', () => {
  // 1. Nat induction + def + #eval
  const nat = traceCode('lean4', CODE_VIZ_PRESETS.lean4[0].code);
  assert.equal(nat.ok, true);
  assert.ok(nat.steps.some(s => s.proof?.goals?.length === 2), 'Splits induction into base and inductive subgoals');
  const natLast = nat.steps.at(-1);
  assert.equal(natLast.proof.completed, true);
  assert.ok(natLast.proof.tree.every(n => n.status === 'solved'));
  assert.match(natLast.stdout, /12/);

  // 2. List append_assoc
  const listAssoc = traceCode('lean4', CODE_VIZ_PRESETS.lean4[1].code);
  assert.equal(listAssoc.ok, true);
  assert.equal(listAssoc.steps.at(-1).proof.completed, true);

  // 3. Propositional logic (cases + constructor + exact)
  const prop = traceCode('lean4', CODE_VIZ_PRESETS.lean4[2].code);
  assert.equal(prop.ok, true);
  assert.ok(prop.steps.some(s => s.proof?.goals?.some(g => g.hyps.some(h => h.name === 'hp' && h.type === 'P'))));
  assert.equal(prop.steps.at(-1).proof.completed, true);
});

test('VM trace wrapper and parser round-trip real VM output cleanly', () => {
  const req = buildVmTraceRequest('python', 'x = [1, 2]', 'v1');
  assert.equal(req.language, 'python');
  assert.match(req.code, /sys\.settrace/);
  const mockVmStdout = '__AGORA_TRACE_JSON__' + JSON.stringify([
    { step: 1, line: 1, note: 'line 1', frames: [{ name: '<module>', line: 1, vars: [{ name: 'x', type: 'list', value: '[1, 2]', ref: '0x10' }] }], structures: [{ name: 'x', kind: 'list', typeLabel: 'list', items: ['1', '2'], size: 2 }], heap: [], stdout: '' },
  ]);
  const parsed = parseVmExecutionTrace('python', 'x = [1, 2]', { output: mockVmStdout, exitCode: 0 });
  assert.equal(parsed.sourceMode, 'vm');
  assert.equal(parsed.steps[0].frames[0].vars[0].status, 'new');
});

test('code-viz integrates with objectCreation, manifest, WebGPU policy, connected Code objects, and MCP', async () => {
  assert.equal(isBoxCreationTool('code-viz'), true);
  const created = buildCreatedObject('code-viz', { point: { x: 0.5, y: 0.5 } }, { permission: ['default'] });
  assert.ok(isCodeVizObject(created.item));
  assert.ok(validCodeVizItem(created.item));
  for (const key of Object.keys(created.item)) {
    assert.ok(CANVAS_ITEM_FIELDS.has(key), `Unexpected field on code-viz item: ${key}`);
  }
  assert.equal(canUseGpuObject(created.item), true);
  assert.equal(editsOnSingleSelect(created.item), true);
  assert.equal(hasOutsideContent(created.item), true);
  assert.ok(richPreviewSignature(created.item).includes('runtime:code-viz'));

  // Connected code object detection
  const items = {
    c1: { kind: 'code', language: 'cpp', filename: 'demo.cpp', code: 'std::vector<int> a = {1,2};', permission: ['default'] },
    v1: created.item,
    e1: { kind: 'connector', from: 'c1', to: 'v1', permission: ['default'] },
  };
  const connected = findConnectedCodeSource(items, 'v1');
  assert.equal(connected.id, 'c1');
  assert.equal(connected.language, 'cpp');
  assert.equal(connected.filename, 'demo.cpp');

  // Manifest round-trip
  const manifest = exportManifest({ v1: created.item });
  const plan = planManifest(manifest, {}, ['default']);
  assert.equal(plan.creates.length, 1);

  // MCP creation support
  let mcpItems = {};
  const engine = createCanvasMcpEngine(() => ({
    canvasId: '1',
    canvasName: 'Edu',
    connection: 'connected',
    editable: true,
    watching: false,
    capabilities: { groups: ['default'], write_groups: ['default'], execute_groups: ['default'], is_admin: true },
    settings: { can_manage: true },
    getItems: () => mcpItems,
    permission: ['default'],
    canWriteCanvas: true,
    canvasCodeApi: {
      read: () => exportManifest(mcpItems),
      plan: src => planManifest(src, mcpItems, ['default']),
      apply: p => {
        for (const { id, item } of p.creates) mcpItems[id] = { ...item };
        return { created: p.creates.length, updated: 0, deleted: 0 };
      },
    },
  }));
  const res = await engine.callTool('canvas_create_object', { id: 'viz1', kind: 'code-viz', fields: { vizLanguage: 'lean4' } });
  assert.equal(res.created, 1);
  assert.equal(mcpItems.viz1.runtimeRole, 'code-viz');
});
