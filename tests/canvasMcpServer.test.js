import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';
import readline from 'node:readline';
import { createMcpHttpHandler } from '../mcp/canvas-mcp-server.mjs';

test('canvas-mcp-server stdio transport handles initialize, tools/list, and resources/list', async () => {
  const child = spawn(process.execPath, ['mcp/canvas-mcp-server.mjs'], {
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const lines = readline.createInterface({ input: child.stdout });
  const received = [];
  lines.on('line', line => {
    if (line.trim()) received.push(JSON.parse(line));
  });

  const waitCount = async (count) => {
    const deadline = Date.now() + 5000;
    while (received.length < count) {
      if (Date.now() > deadline) throw new Error(`Timed out waiting for ${count} stdio responses`);
      await new Promise(r => setTimeout(r, 15));
    }
  };

  try {
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } })}\n`);
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' })}\n`);
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'resources/list' })}\n`);

    await waitCount(3);
    assert.equal(received[0].id, 1);
    assert.equal(received[0].result.protocolVersion, '2025-03-26');
    assert.equal(received[1].id, 2);
    assert.ok(received[1].result.tools.some(t => t.name === 'canvas_create_object'));
    assert.equal(received[2].id, 3);
    assert.ok(received[2].result.resources.some(r => r.uri === 'canvas://summary'));
  } finally {
    child.stdin.end();
    child.kill();
  }
});

import { brokerCall, buildOperation, createAgentApi } from '../mcp/agentCanvas.mjs';

const agent='agora_agent_7.'+'a'.repeat(43);
const bot='agora_bot_8.'+'b'.repeat(43);
async function listen(server) {
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  return 'http://127.0.0.1:'+server.address().port;
}
test('HTTP isolates callers including batches and never forwards through a browser',async t=>{
  const backend=http.createServer((req,res)=>{
    const id=req.headers.authorization==='Bearer '+agent?'11':req.headers.authorization==='Bearer '+bot?'22':null;
    if (!id || req.url!=='/api/canvases/'+id+'/settings') res.writeHead(403);
    res.end(JSON.stringify({canvas_id:id}));
  });
  const apiBaseUrl=await listen(backend);
  const handler=createMcpHttpHandler({apiBaseUrl});
  const server=http.createServer(async(req,res)=>{if(!await handler.handleHttpRequest(req,res)){res.writeHead(404);res.end();}});
  const url=await listen(server);
  t.after(()=>{server.close();backend.close();});
  const body=[{jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'canvas_get_settings'}},
    {jsonrpc:'2.0',id:2,method:'resources/read',params:{uri:'canvas://settings'}}];
  const send=(token,id,login='owner')=>fetch(url+'/mcp',{method:'POST',headers:{
    Authorization:'Bearer '+token,'X-Agora-User-Token':login,'X-Agora-Canvas-Id':id,'X-Agora-Bridge-Token':'legacy',
  },body:JSON.stringify(body)});
  assert.equal((await send(agent,11,'')).status,401);
  for(const token of ['','user.jwt.here','agora_agent_7.bad'])assert.equal((await send(token,11)).status,401);
  assert.equal((await fetch(url+'/session')).status,404);
  const [first,second,wrong]=await Promise.all([[agent,11],[bot,22],[agent,22]].map(async args=>(await send(...args)).json()));
  assert.equal(first[0].result.structuredContent.canvas_id,'11');
  assert.equal(second[0].result.structuredContent.canvas_id,'22');
  assert.equal(wrong[0].result.isError,true);
  assert.ok(wrong[1].error);
  await assert.rejects(createAgentApi({apiBaseUrl,canvasId:11,token:'jwt'}).readResource('canvas://manifest'));
});

const snapshot={type:'init_items',canvas_id:11,sync_protocol:2,sync_user_id:7,client_id:'client',accepted_count:2,
  groups:['a'],member_groups:['a'],write_groups:['a'],items:{}};
test('broker binds snapshot to token principal and confirms operation before returning',async()=>{
  let sent;
  class Socket {
    constructor(){queueMicrotask(()=>this.onmessage({data:JSON.stringify(snapshot)}));}
    close(){}
    send(raw){
      sent=JSON.parse(raw);
      queueMicrotask(()=>this.onmessage({data:JSON.stringify({type:'canvas_result',ok:true,request_id:sent.request_id})}));
    }
  }
  const build=state=>buildOperation(state,'canvas_create_object',{kind:'note',id:'note'});
  await assert.rejects(brokerCall('url','11','8','client',build,Socket),/mismatch/);
  assert.equal(sent,undefined);
  assert.equal((await brokerCall('url','11','7','client',build,Socket)).created,1);
  assert.equal(sent.request_count,3);
  assert.deepEqual(sent.operations[0].patch.permission,['a']);
  await assert.rejects(build({...snapshot,create_groups:[]}));
  await assert.rejects(buildOperation(snapshot,'canvas_create_object',{kind:'note',fields:{permission:['a','other']}}));
  const items={note:{...sent.operations[0].patch,__broker_revision:18}};
  const edited=await buildOperation({...snapshot,items},'canvas_update_object',{id:'note',fields:{text:'changed'}});
  assert.equal(edited.message.operations[0].expected_revision,18);
  assert.equal(edited.message.operations[0].patch.text,'changed');
  await assert.rejects(buildOperation({...snapshot,items,delete_groups:['other']},'canvas_delete_objects',{ids:['note']}));
});

test('MCP runs stored code, writes style visibility, and addresses one chat target',async()=>{
  const state={...snapshot,items:{code:{kind:'code',language:'python',code:'print(42)',permission:['a']},
    box:{kind:'shape',shapeType:'rectangle',x:0,y:0,width:1,height:1,permission:['a']}}};
  const execution=await buildOperation(state,'canvas_execute_code',{id:'code',fields:{code:'other'}});
  assert.equal(execution.message.code,'print(42)');
  const hidden=await buildOperation(state,'canvas_set_visibility',{ids:['box'],hidden:true});
  const {readObjectVisibility}=await import('../src/canvas/styling/objectStyleModel.js');
  assert.equal(readObjectVisibility({...state.items.box,...hidden.message.operations[0].patch}).hidden,true);
  const chat=await buildOperation(state,'canvas_send_chat',{object_id:'box',text:'hello',user_id:99});
  assert.deepEqual(chat.message,{type:'chat',object_id:'box',text:'hello'});
  await assert.rejects(buildOperation(state,'canvas_chat_history',{object_id:'box',room_id:'team'}));
});

test('IDE context is scoped to the caller, captures require a user and yield image content only', async () => {
  const { buildOperation } = await import('../mcp/agentCanvas.mjs');
  const { createMcpRpcDispatcher } = await import('../src/canvas/mcp/mcpProtocol.js');
  const name = 'canvas_ide_capture';
  await assert.rejects(buildOperation({}, name, {}), /userId/);
  const query = await buildOperation({}, 'canvas_ide_context', { recipient: 'another', image: true });
  assert.deepEqual(query.message, {type:'ide_context_get',image:false,userId:null});
  const dispatch = createMcpRpcDispatcher({
    tools: [{name}],
    callTool: async () => ({views:[{userId:'25',image:'/9j/2Q=='}]}),
  });
  const { result } = await dispatch({jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:{userId:'25'}}});
  assert.deepEqual(result.content[1],{type:'image',mimeType:'image/jpeg',data:'/9j/2Q=='});
  assert.deepEqual(result.structuredContent.views,[{userId:'25',available:true}]);
});

test('buildMcpSetupSnippet generates portable configs for every supported MCP client and never leaks secrets by default', async () => {
  const {
    MCP_CLIENT_PRESETS,
    buildMcpClientConfig,
    buildMcpDownloadFilename,
    buildMcpServerStartCommand,
    buildMcpSetupSnippet,
  } = await import('../src/canvas/mcp/canvasMcpBridge.js');

  // Legacy helper remains intact
  const legacy = buildMcpClientConfig({ canvasId: 42, serverOrigin: 'https://frelog.p-e.kr' });
  assert.equal(legacy.httpConfig.mcpServers['agora-canvas'].headers['X-Agora-Canvas-Id'], '42');
  assert.equal(legacy.stdioDirectConfig.mcpServers['agora-canvas'].env.AGORA_USER_TOKEN, '${AGORA_USER_TOKEN}');

  const ids = MCP_CLIENT_PRESETS.map(p => p.id);
  for (const id of ['claude-code', 'codex', 'cursor', 'vscode', 'claude-desktop', 'gemini-cli', 'antigravity', 'generic']) {
    assert.ok(ids.includes(id), `missing preset ${id}`);
  }

  // Claude Code stdio & http CLI commands include absolute repo path, CA cert, password, and both token vars
  const ccStdio = buildMcpSetupSnippet({
    client: 'claude-code',
    transport: 'stdio',
    canvasId: 42,
    serverOrigin: 'https://localhost:8443',
    repoPath: "/home/user/it's-fe",
    caCertPath: '/etc/ca.pem',
    passwordProtected: true,
  });
  assert.match(ccStdio, /^claude mcp add --transport stdio agora-canvas/);
  assert.match(ccStdio, /NODE_EXTRA_CA_CERTS='\/etc\/ca\.pem'/);
  assert.match(ccStdio, /AGORA_CANVAS_PASSWORD='\$\{AGORA_CANVAS_PASSWORD\}'/);
  assert.match(ccStdio, /AGORA_USER_TOKEN='\$\{AGORA_USER_TOKEN\}'/);
  assert.match(ccStdio, /it'\\''s-fe\/mcp\/canvas-mcp-server\.mjs/);

  const ccHttp = buildMcpSetupSnippet({ client: 'claude-code', transport: 'http', canvasId: 42, serverOrigin: 'https://frelog.p-e.kr', inlineToken: 'agora_agent_7.secret' });
  assert.match(ccHttp, /Authorization: Bearer agora_agent_7\.secret/);
  assert.match(ccHttp, /X-Agora-User-Token: \$\{AGORA_USER_TOKEN\}/);

  // Codex TOML
  const codexToml = buildMcpSetupSnippet({ client: 'codex', transport: 'stdio', canvasId: 7, serverOrigin: 'https://frelog.p-e.kr', repoPath: '/opt/fe' });
  assert.match(codexToml, /^\[mcp_servers\.agora-canvas\]/);
  assert.match(codexToml, /args = \["\/opt\/fe\/mcp\/canvas-mcp-server\.mjs"\]/);
  assert.match(codexToml, /AGORA_USER_TOKEN = "\$\{AGORA_USER_TOKEN\}"/);

  // Cursor uses ${env:...}
  const cursorJson = JSON.parse(buildMcpSetupSnippet({ client: 'cursor', transport: 'http', canvasId: 9, serverOrigin: 'https://frelog.p-e.kr' }));
  assert.equal(cursorJson.mcpServers['agora-canvas'].headers.Authorization, 'Bearer ${env:AGORA_AGENT_TOKEN}');
  assert.equal(cursorJson.mcpServers['agora-canvas'].headers['X-Agora-User-Token'], '${env:AGORA_USER_TOKEN}');

  // VS Code uses servers + inputs password prompts
  const vscodeJson = JSON.parse(buildMcpSetupSnippet({ client: 'vscode', transport: 'stdio', canvasId: 9, serverOrigin: 'https://frelog.p-e.kr', passwordProtected: true }));
  assert.equal(vscodeJson.servers['agora-canvas'].env.AGORA_AGENT_TOKEN, '${input:agora-agent-token}');
  assert.ok(vscodeJson.inputs.some(i => i.id === 'agora-canvas-password' && i.password === true));

  // Gemini CLI HTTP
  const gemHttp = buildMcpSetupSnippet({ client: 'gemini-cli', transport: 'http', canvasId: 5, serverOrigin: 'https://frelog.p-e.kr' });
  assert.match(gemHttp, /^gemini mcp add --transport http agora-canvas/);

  // Start command & download filename
  assert.match(buildMcpServerStartCommand({ serverOrigin: 'https://frelog.p-e.kr', port: 4000, caCertPath: '/ca.pem' }), /AGORA_MCP_PORT=4000/);
  assert.equal(buildMcpDownloadFilename('vscode', 42), 'mcp.json');
  assert.equal(buildMcpDownloadFilename('codex', 42), 'agora-canvas-mcp.toml');
});
