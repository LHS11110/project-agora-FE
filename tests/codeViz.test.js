import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CODE_VIZ_PRESETS,
  findConnectedCodeSource,
  isCodeVizObject,
  newCodeVizObject,
  readCodeVizData,
  validCodeVizItem,
} from '../src/canvas/codeViz/codeVizModel.js';
import {
  STRUCTURE_SHAPE_LABELS,
  buildStructureGraph,
  chamferPoints,
  curvedEdgePath,
  diamondPoints,
  diffStructureState,
  findPreviousStructure,
  hexagonPoints,
} from '../src/canvas/codeViz/structureGraphModel.js';
import {
  buildVmTraceRequest,
  continueToNextBreakpoint,
  detectVizLanguageFromPath,
  findStepIndexForLine,
  nextStepWithBreakpoints,
  parseVmExecutionTrace,
  summarizeStepChanges,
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
  assert.ok(isCodeVizObject(mcpItems.viz1));
  assert.equal(mcpItems.viz1.format, 'code-viz');
  assert.equal(mcpItems.viz1.runtimeRole, undefined);
  assert.equal(readCodeVizData(mcpItems.viz1).language, 'lean4');

  // Legacy runtimeRole items remain readable and valid for backwards compatibility.
  const legacyViz = { kind: 'shape', shapeType: 'rectangle', runtimeRole: 'code-viz', vizLanguage: 'cpp', vizCode: 'int x = 1;', vizStep: 0 };
  assert.ok(isCodeVizObject(legacyViz));
  assert.ok(validCodeVizItem(legacyViz));
  assert.equal(readCodeVizData(legacyViz).language, 'cpp');
});

test('C++ and Java tracers step line-by-line through for/while loops and if/else branches', () => {
  const cppLoop = `
std::vector<int> nums = {1};
int sum = 0;
for (int i = 0; i < 3; i++) {
  if (i % 2 == 0) {
    nums.push_back(i * 10);
  } else {
    nums.push_back(99);
  }
  sum += i;
}
int n = 2;
while (n > 0) {
  nums.push_back(n);
  n--;
}
`;
  const cppRes = traceCode('cpp', cppLoop);
  assert.equal(cppRes.ok, true);
  assert.ok(cppRes.steps.length >= 10, 'Generates multi-iteration line-by-line steps for C++ loops');
  const cppLast = cppRes.steps.at(-1);
  const cppVec = cppLast.structures.find(s => s.name === 'nums');
  assert.deepEqual(cppVec.items, ['1', '0', '99', '20', '2', '1']);
  const cppSum = cppLast.frames[0].vars.find(v => v.name === 'sum');
  assert.equal(cppSum.value, '3');

  const javaLoop = `
ArrayList<Integer> list = new ArrayList<>();
int total = 0;
for (int i = 1; i <= 3; i++) {
  list.add(i * 5);
  total += i;
}
if (total == 6) {
  list.add(100);
} else {
  list.add(-1);
}
`;
  const javaRes = traceCode('java', javaLoop);
  assert.equal(javaRes.ok, true);
  assert.ok(javaRes.steps.length >= 8, 'Generates multi-iteration line-by-line steps for Java loops');
  const javaLast = javaRes.steps.at(-1);
  const javaList = javaLast.structures.find(s => s.name === 'list');
  assert.deepEqual(javaList.items, ['5', '10', '15', '100']);
  const javaTotal = javaLast.frames[0].vars.find(v => v.name === 'total');
  assert.equal(javaTotal.value, '6');
});

test('Debugger stepping helpers detect paths, resolve line jumps, pause at breakpoints, and count variable diffs', () => {
  assert.equal(detectVizLanguageFromPath('/src/main.py'), 'python');
  assert.equal(detectVizLanguageFromPath('/algo/solve.cpp'), 'cpp');
  assert.equal(detectVizLanguageFromPath('/Main.java'), 'java');
  assert.equal(detectVizLanguageFromPath('/proofs/Nat.lean'), 'lean4');
  assert.equal(detectVizLanguageFromPath('/README.md'), null);

  const trace = traceCode('python', 'x = 1\nfor i in range(3):\n    x += i\nprint(x)\n');
  assert.ok(trace.steps.length >= 5);
  const loopBodyIdx1 = findStepIndexForLine(trace.steps, 3, -1);
  const loopBodyIdx2 = findStepIndexForLine(trace.steps, 3, loopBodyIdx1);
  assert.ok(loopBodyIdx1 > 0 && loopBodyIdx2 > loopBodyIdx1, 'Clicking a loop line advances to the next iteration');
  assert.equal(findStepIndexForLine(trace.steps, 99, 0), -1);

  const bps = new Set([trace.steps[loopBodyIdx2].line]);
  const cont = continueToNextBreakpoint(trace.steps, 0, bps);
  assert.equal(cont.hitBreakpoint, true);
  assert.equal(trace.steps[cont.index].line, trace.steps[loopBodyIdx2].line);

  const stepped = nextStepWithBreakpoints(trace.steps, loopBodyIdx2 - 1, bps);
  assert.equal(stepped.index, loopBodyIdx2);
  assert.equal(stepped.hitBreakpoint, true);

  const diff = summarizeStepChanges(trace.steps[0]);
  assert.ok(diff.added >= 1 && diff.total >= 1);
});

test('structureGraphModel builds distinct SVG shapes, connectors, and step-by-step diffs for all 16 structure kinds', () => {
  // Geometry helpers
  assert.equal(hexagonPoints(20, 16).split(' ').length, 6);
  assert.equal(diamondPoints(20, 16).split(' ').length, 4);
  assert.equal(chamferPoints(22, 14, 6).split(' ').length, 8);
  assert.match(curvedEdgePath(0, 0, 10, 0, 0), /^M0\.0,0\.0 L10\.0,0\.0$/);
  assert.match(curvedEdgePath(0, 0, 10, 0, 8), /^M0\.0,0\.0 Q5\.0,8\.0 10\.0,0\.0$/);

  const expectedKinds = [
    'list', 'vector', 'array', 'tuple', 'stack', 'queue', 'deque',
    'linked-list', 'min-heap', 'max-heap', 'tree', 'graph', 'set',
    'dict', 'hash-map', 'tree-map',
  ];
  for (const kind of expectedKinds) {
    assert.ok(STRUCTURE_SHAPE_LABELS[kind], `Missing shape label for ${kind}`);
  }

  // Vector with capacity slots & step diff (added + capacity dashed slots)
  const prevVec = { name: 'v', kind: 'vector', addr: '0x1', items: ['10', '20'], capacity: 4 };
  const curVec = { name: 'v', kind: 'vector', addr: '0x1', items: ['10', '25', '30'], capacity: 4 };
  const vecGraph = buildStructureGraph(curVec, [prevVec]);
  assert.equal(vecGraph.empty, false);
  assert.equal(vecGraph.nodes.filter(n => !n.isCapacity).length, 3);
  assert.equal(vecGraph.nodes.filter(n => n.isCapacity).length, 1);
  assert.equal(vecGraph.diff.changedCount, 1);
  assert.equal(vecGraph.diff.addedCount, 1);
  assert.equal(vecGraph.nodes[1].state, 'changed');
  assert.equal(vecGraph.nodes[1].prevValue, '20');
  assert.equal(vecGraph.nodes[2].state, 'new');
  assert.equal(vecGraph.edges.some(e => e.style === 'dashed'), true);

  // Tuple uses chamfered polygon nodes & immutable connectors
  const tupGraph = buildStructureGraph({ name: 't', kind: 'tuple', items: ['1', '2'] });
  assert.ok(tupGraph.nodes.every(n => n.shape === 'chamfer'));
  assert.ok(tupGraph.edges.some(e => e.style === 'immutable'));

  // Stack has U-bracket well guide + TOP diamond pointer
  const stackGraph = buildStructureGraph({ name: 'st', kind: 'stack', items: ['a', 'b'] });
  assert.ok(stackGraph.guides.some(g => g.kind === 'well'));
  assert.ok(stackGraph.nodes.some(n => n.shape === 'diamond' && n.label === 'TOP'));

  // Deque pop_front detects moved items, removed values, and opposing curved next/prev arcs
  const prevDq = { name: 'dq', kind: 'deque', items: ['a', 'b', 'c'] };
  const curDq = { name: 'dq', kind: 'deque', items: ['b', 'c'] };
  const dqGraph = buildStructureGraph(curDq, [prevDq]);
  assert.equal(dqGraph.diff.removedCount, 1);
  assert.deepEqual(dqGraph.diff.removedValues, ['a']);
  assert.ok(dqGraph.nodes.some(n => n.shape === 'capsule' && n.state === 'moved'));
  assert.ok(dqGraph.edges.some(e => e.style === 'next' && e.d.includes(' Q')));
  assert.ok(dqGraph.edges.some(e => e.style === 'prev' && e.d.includes(' Q')));

  // Doubly linked list uses split-box nodes, HEAD hexagon, NULL diamond, and next/prev edges
  const llGraph = buildStructureGraph({
    name: 'll',
    kind: 'linked-list',
    doubly: true,
    nodes: [
      { value: '1', addr: '0xa', nextAddr: '0xb', hasPrev: false },
      { value: '2', addr: '0xb', nextAddr: null, hasPrev: true },
    ],
  });
  assert.ok(llGraph.nodes.some(n => n.shape === 'hexagon' && n.label === 'HEAD'));
  assert.ok(llGraph.nodes.some(n => n.shape === 'diamond' && n.label === 'NULL'));
  assert.equal(llGraph.nodes.filter(n => n.shape === 'split-box' && n.doubly).length, 2);
  assert.ok(llGraph.edges.some(e => e.style === 'prev'));

  // Min-heap root is hexagon, children are circles, curved tree edges
  const heapGraph = buildStructureGraph({ name: 'h', kind: 'min-heap', items: ['2', '5', '7', '9'] });
  assert.equal(heapGraph.nodes[0].shape, 'hexagon');
  assert.equal(heapGraph.nodes[1].shape, 'circle');
  assert.ok(heapGraph.edges.every(e => e.style === 'tree' && e.arrow));

  // Binary tree: root hexagon, internal circle, leaf rect, L/R labeled branches
  const treeGraph = buildStructureGraph({
    name: 'tr',
    kind: 'tree',
    tree: { value: 10, addr: 'r', left: { value: 5, addr: 'l', left: { value: 2, addr: 'll' } }, right: { value: 15, addr: 'ri' } },
  });
  assert.ok(treeGraph.nodes.some(n => n.role === 'root' && n.shape === 'hexagon'));
  assert.ok(treeGraph.nodes.some(n => n.role === 'leaf' && n.shape === 'rect'));
  assert.ok(treeGraph.edges.some(e => e.label === 'L') && treeGraph.edges.some(e => e.label === 'R'));

  // Directed graph separates opposing edges (A->B and B->A) and marks sinks as diamonds
  const grGraph = buildStructureGraph({
    name: 'g',
    kind: 'graph',
    graph: { nodes: ['A', 'B', 'C'], edges: [{ from: 'A', to: 'B' }, { from: 'B', to: 'A' }, { from: 'B', to: 'C' }] },
  });
  assert.ok(grGraph.nodes.some(n => n.label === 'A' && n.shape === 'hexagon'));
  assert.ok(grGraph.nodes.some(n => n.label === 'C' && n.shape === 'diamond' && n.role === 'sink'));
  const ab = grGraph.edges.find(e => e.id.includes('A-B'));
  const ba = grGraph.edges.find(e => e.id.includes('B-A'));
  assert.ok(ab && ba && ab.d !== ba.d);

  // Set: radial SET hub by default; ordered chain for BTreeSet
  const hashSet = buildStructureGraph({ name: 's', kind: 'set', typeLabel: 'HashSet', items: ['x', 'y'] });
  assert.ok(hashSet.nodes.some(n => n.label === 'SET' && n.shape === 'diamond'));
  const btreeSet = buildStructureGraph({ name: 'bs', kind: 'set', typeLabel: 'BTreeSet', items: ['1', '2', '3'] });
  assert.equal(btreeSet.nodes.some(n => n.label === 'SET'), false);
  assert.ok(btreeSet.edges.some(e => e.style === 'tree' && e.arrow));

  // Dict (tuple entries) vs HashMap (object entries) vs TreeMap (sorted spine)
  const prevDict = { name: 'd', kind: 'dict', entries: [['a', '1'], ['b', '2']] };
  const curDict = { name: 'd', kind: 'dict', entries: [['a', '2'], ['c', '3']] };
  const dictGraph = buildStructureGraph(curDict, [prevDict]);
  assert.equal(dictGraph.diff.changedCount, 1);
  assert.equal(dictGraph.diff.addedCount, 1);
  assert.equal(dictGraph.diff.removedCount, 1);
  assert.deepEqual(dictGraph.diff.removedValues, ['b']);
  assert.ok(dictGraph.nodes.some(n => n.role === 'bucket' && n.shape === 'diamond'));
  assert.ok(dictGraph.edges.some(e => e.style === 'hash'));

  const hmGraph = buildStructureGraph({ name: 'm', kind: 'hash-map', entries: [{ key: 'k1', value: 'v1', bucket: 1 }, { key: 'k2', value: 'v2', bucket: 1 }] });
  assert.equal(hmGraph.nodes.filter(n => n.role === 'bucket').length, 1, 'Collision shares a single bucket diamond');
  assert.equal(hmGraph.edges.filter(e => e.style === 'hash').length, 2);

  const tmGraph = buildStructureGraph({ name: 'tm', kind: 'tree-map', entries: [{ key: 'a', value: '1' }, { key: 'b', value: '2' }] });
  assert.ok(tmGraph.edges.some(e => e.style === 'tree'));

  // findPreviousStructure matches addr first, then name+kind
  const match = findPreviousStructure({ name: 'v', kind: 'vector', addr: '0x2' }, [{ name: 'v', kind: 'vector', addr: '0x1' }, { name: 'v', kind: 'vector', addr: '0x2' }]);
  assert.equal(match.addr, '0x2');
  const d = diffStructureState({ name: 'e', kind: 'list', items: [] }, null);
  assert.equal(d.isNewStructure, true);
  assert.equal(buildStructureGraph({ name: 'e', kind: 'list', items: [] }).empty, true);
});
