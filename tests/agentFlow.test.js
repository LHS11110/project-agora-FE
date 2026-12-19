import { createFlowViews, edgePath, indexFlow } from '../src/canvas/flow/graphView.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildOperation } from '../mcp/agentCanvas.mjs';
import { buildCreatedObject } from '../src/canvas/objectCreation.js';
import { planManifest } from '../src/canvas/asCode/manifest.js';
import { newFlow, readFlow, changeNode, validate, reset, ready } from '../src/canvas/flow/model.js';

function fixture() {
  const item = { ...newFlow(), permission: ['default'], __broker_revision: 7 };
  const flow = readFlow(item);
  flow.goal = 'report';
  item.text = JSON.stringify(reset(flow,'run1'));
  const snapshot = { items:{ flow:item }, accepted_count:0, groups:['default'], write_groups:['default'] };
  const call = async (operation, options={}, actor='agent_2') => {
    const result = await buildOperation(snapshot,'canvas_flow',{ id:'flow', operation, run:'run1', node:'plan', ...options },null,null,actor);
    if (result.message) {
      const patch = result.message.operations[0];
      assert.equal(patch.expected_revision,item.__broker_revision++);
      Object.assign(item,patch.patch);
    }
    return result.result;
  };
  return {item,snapshot,call};
}

test('flow is a canvas shape accepted by manifest and rejects cyclic edges',()=>{
  const {item} = buildCreatedObject('agent-flow',{x:0.5,y:0.5},{permission:'default'});
  const flow = readFlow(item);
  assert.doesNotThrow(()=>planManifest({version:1,items:{graph:{...item,x:10,y:20,width:800,height:520}}},{},['default']));
  assert.throws(()=>validate(changeNode(flow,'plan',{after:['approve']})),/순환/);
  assert.throws(()=>reset(flow,'run1'),/목표/);
});

test('MCP claims are bound to actor, run and attempt and pass results to successors',async()=>{
  const {item,call} = fixture();
  assert.deepEqual((await call('list')).tasks.map(n=>n.node),['plan']);
  const {claim} = await call('claim');
  await assert.rejects(call('claim'));
  await assert.rejects(call('submit',{claim,output:'x'},'bot_2'));
  await assert.rejects(call('submit',{claim,output:'x',run:'old'}));
  await call('fail',{claim,output:'error'});
  assert.equal((await call('list')).tasks.length,0);
  item.text=JSON.stringify(changeNode(readFlow(item),'plan',{state:'waiting',claim:'',worker:'',output:''}));
  const next = await call('claim');
  await assert.rejects(call('submit',{claim,output:'x'}));
  await call('submit',{claim:next.claim,output:'draft'});
  const [job] = (await call('list')).tasks;
  assert.equal(job.inputs[0].output,'draft');
  const review = await call('claim',{node:job.node});
  await call('submit',{node:job.node,claim:review.claim,output:'ok'});
  assert.equal((await call('list')).tasks.length,0);
  await assert.rejects(call('claim',{node:'approve'}));
  const flow=readFlow(item);
  assert.ok(ready(flow,flow.nodes[2]));
});

test('parallel branches, assignee filter, permission and lock checks',async()=>{
  const {item,snapshot,call}=fixture();
  const flow=readFlow(item);
  flow.nodes[1].after=[];
  flow.nodes[1].agent='bot_9';
  flow.nodes[2].after=['plan','review'];
  item.text=JSON.stringify(flow);
  assert.equal((await call('list',{},'bot_9')).tasks.length,2);
  assert.equal((await call('list')).tasks.length,1);
  await assert.rejects(call('claim',{node:'review'}));
  item.locked=true;
  await assert.rejects(call('claim'));
  item.locked=false;
  snapshot.write_groups=[];
  assert.equal((await call('list')).tasks.length,0);
  await assert.rejects(call('claim'));
});

test('indexed drag paths match the committed layout and only incident edges change',()=>{
  const flow = readFlow(newFlow());
  const graph = indexFlow(flow);
  const moved = { id:'plan', x:80, y:40 };
  const next = indexFlow(changeNode(flow,'plan',moved));
  assert.deepEqual(graph.incident.get('plan'),[graph.edges[0]]);
  assert.deepEqual(graph.edges.map(edge=>edgePath(edge,moved)),next.edges.map(edge=>edgePath(edge)));
  assert.equal(edgePath(graph.edges[1]),edgePath(next.edges[1]));
  flow.run='demo';
  flow.nodes[0].state='done';
  assert.deepEqual([...indexFlow(flow).available],flow.nodes.filter(n=>ready(flow,n)).map(n=>n.id));
});

test('local flow views survive remounts and stay separate per workspace and surface',()=>{
  const get = createFlowViews(), view = get('canvas:graph');
  view.selected = 'review';
  view.scroll.set('scroll',{x:320,y:100});
  assert.equal(get('canvas:graph').selected,'review');
  assert.deepEqual(get('canvas:graph').scroll.get('scroll'),{x:320,y:100});
  assert.equal(get('ide:graph').selected,'');
  assert.equal(createFlowViews()('canvas:graph').scroll.size,0);
});
