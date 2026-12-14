import test from 'node:test';
import assert from 'node:assert/strict';
import { deploymentRequest } from '../src/canvas/containers/kubernetes.js';

const state = { phase:'ready', version:'18446744073709551610' };
const item = { containerCommand:'sleep 3600', containerEnv:'MODE=test\n# comment\nPORT=8080' };
const image = { imageSource:'registry', imageName:' busybox:1.37 ' };
test('deploy resolves the linked registry image, preserves resourceVersion and parses the environment', () => {
  assert.deepEqual(deploymentRequest('box','apply',state,3,item,image), {
    operation:'apply', objectId:'box', version:state.version, replicas:3, image:'busybox:1.37',
    command:'sleep 3600', env:['MODE=test','PORT=8080'],
  });
  for (const bad of [null, {imageSource:'dockerfile'}, {imageName:' ' }])
    assert.throws(() => deploymentRequest('box','apply',state,1,item,bad));
});
test('scale and restart never resend the draft or require the image connection', () => {
  assert.deepEqual(deploymentRequest('box','scale',state,0,item,image),
    { operation:'scale',objectId:'box',version:state.version,replicas:0 });
  for(const op of ['restart','delete'])
    assert.deepEqual(deploymentRequest('box',op,state),{operation:op,objectId:'box',version:state.version});
  for(const n of [13,-1,1.5,NaN])assert.throws(()=>deploymentRequest('box','scale',state,n));
  assert.throws(()=>deploymentRequest('box','restart',{phase:'deleting'}));
});

test('MCP uses the authenticated snapshot and ignores client-supplied cluster, image and credentials',async()=>{
  const { buildOperation } = await import('../mcp/agentCanvas.mjs');
  const items = {
    box:{...item,kind:'shape',runtimeRole:'container'},
    img:{...image,kind:'shape',runtimeRole:'container-image'},
    link:{kind:'connector',from:'box',to:'img'},
  };
  const args={id:'box',operation:'apply',replicas:2,version:'',image:'other',namespace:'other',passwordGrant:'other'};
  const { message } = await buildOperation({items},'canvas_kubernetes',args,null,'bound');
  assert.equal(message.service.path,'/runtime/kubernetes');
  assert.equal(message.service.body.image,'busybox:1.37');
  assert.equal(message.service.body.passwordGrant,'bound');
  assert.equal(message.service.body.namespace,undefined);
  delete items.img;
  await assert.rejects(buildOperation({items},'canvas_kubernetes',args));
});
