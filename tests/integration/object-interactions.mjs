import assert from 'node:assert/strict';
const {chromium}=await import(process.env.AGORA_E2E_PLAYWRIGHT_MODULE||'playwright-core');
const origin=process.env.AGORA_E2E_ORIGIN||'https://localhost:5191';
const browser=await chromium.launch({executablePath:'/usr/bin/google-chrome',args:['--no-sandbox',...(process.env.AGORA_E2E_HOST_RESOLVER?['--host-resolver-rules='+process.env.AGORA_E2E_HOST_RESOLVER]:[])]});
const user={email:'roles@example.invalid',nickname:'Roles',tag_number:1,role:'ROLE_USER',status:'ACTIVE'};
const token='eyJhbGciOiJIUzI1NiJ9.'+Buffer.from(JSON.stringify({exp:Math.floor(Date.now()/1000)+600})).toString('base64url')+'.roles';
const policies={'admin-group':{read:true,write:true,execute:true},default:{read:true,write:false,execute:false}};
const value=(valueType,x,y)=>({kind:'value',title:'',valueType,valueMin:0,valueMax:valueType==='real'?1:100,valueStep:valueType==='real'?.01:1,valueNumber:0,valueText:'',valueOptions:valueType==='select'?['A','B','C']:['꺼짐','켜짐'],x,y,width:.24,height:.21,permission:'default'});
const items={terminal:{kind:'shape',shapeType:'rectangle',runtimeRole:'terminal',x:.05,y:.08,width:.45,height:.4,permission:'default'},notebook:{kind:'shape',shapeType:'rectangle',runtimeRole:'notebook',x:.55,y:.1,width:.4,height:.5,permission:'default',notebookCells:[{id:'md',cellType:'markdown',source:'# Heading\n\n**Formatted** paragraph'},{id:'py',cellType:'code',source:'print(42)'},{id:'py2',cellType:'code',source:'print(43)'}]}};const packets=[];

const peers=new Set(),receipts=new Map();
const errors=[];
try{for(const role of ['admin']){let executions=0,writes=0,settingsUpdate=null,revision=0,latest=structuredClone(items);const admin=role==='admin';const caps={groups:['default'],write_groups:admin?['default']:[],execute_groups:role==='viewer'?[]:['default'],is_admin:admin};
const context=await browser.newContext({viewport:{width:2100,height:1450},locale:'ko-KR',ignoreHTTPSErrors:process.env.AGORA_E2E_INSECURE_LOCAL_TLS==='1'});
await context.addInitScript(({token,user})=>{localStorage.setItem('frelog_tool_categories',JSON.stringify({structure:true}));((t)=>{const f=window.fetch;window.fetch=function(input){return String(input?.url??input).includes('/api/auth/session/refresh')?Promise.resolve(new Response(JSON.stringify({accessToken:t}),{status:200,headers:{'Content-Type':'application/json'}})):f.apply(this,arguments);};})(token);localStorage.setItem('agora_user',JSON.stringify(user));},{token,user});
context.setDefaultTimeout(60000);
const settings=()=>({canvas_name:'Role fixture',settings_revision:revision,visibility:'private',participants:[],group_permissions:policies,can_manage:admin});
await context.route(url=>url.pathname.startsWith('/api/'),r=>{const path=new URL(r.request().url()).pathname.replace(/\/runtime\/execute\/stream$/, '/runtime/execute');let data={canvas_id:999003,canvas_name:'Role fixture'};if(path.endsWith('/runtime/terminal/ticket'))data={path:'/api/terminal/ws',ticket:'fixture'};else if(path==='/api/auth/me')data=user;else if(path.endsWith('/access'))data={ws_port:8002,canvas_access_token:'fixture'};else if((path.endsWith('/runtime/execute')||path.endsWith('/runtime/build'))){executions++;data={output:'1\n',exitCode:0};}else if(path.endsWith('/runtime/settings'))data={revision:0,languages:{cpp:{engine:'clang21',standard:'c++17'}},catalog:{cpp:{label:'C++',engines:{clang21:{label:'Clang',mode:'shared'}},fields:{standard:{label:'언어 표준',values:['c++17']}}}}};else if(path.endsWith('/settings'))data=settings();return r.fulfill(new URL(r.request().url()).pathname.endsWith('/runtime/execute/stream')?{contentType:'application/x-ndjson',body:JSON.stringify({type:'result',result:data})+'\n'}:{json:data});});
let terminalSocket;
const terminalFrames = [];
await context.routeWebSocket(/\/api\/terminal\/ws/, ws => {
  terminalSocket = ws;
  ws.onMessage(raw => {
    const d = JSON.parse(String(raw));
    terminalFrames.push(d);
    if (d.type === 'attach') ws.send(JSON.stringify({type:'ready',data:Buffer.from('ABCDEFGHIJKLMNO\r\nSecond line\r\n').toString('base64'),offset:30}));
  });
});
await context.routeWebSocket(/\/wss\/port\//,ws=>{const rtc=ws.url().includes('/rtc/');if(!rtc){peers.add(ws);ws.onClose(()=>peers.delete(ws));}const client=new URL(ws.url()).searchParams.get('client_id');setTimeout(()=>ws.send(JSON.stringify(rtc?{type:'rtc_ready'}:{type:'init_items',items:latest,...caps,groups:['default'],sync_protocol:2,sync_user_id:7,revision,accepted_count:0,rtc_canvas_connection_id:'fixture',rtc_canvas_connection_hash:'proof'})),100);ws.onMessage(raw=>{const data=JSON.parse(String(raw));packets.push(data);
 if(data.type==='runtime_execute' && data.service?.path?.startsWith('/runtime/terminal/')){
   const result=data.service.path.endsWith('/account')?{exists:true,username:'tester'}:{path:'/api/terminal/ws',ticket:'fixture'};
   ws.send(JSON.stringify({type:'runtime_result',request_id:data.request_id,ok:true,result}));
   return;
 }
 if(data.type==='canvas_sync')ws.send(JSON.stringify({type:'canvas_snapshot',client_id:data.client_id,items:latest,...caps,sync_protocol:2,sync_user_id:7,revision,accepted_count:receipts.get(data.client_id)||0}));if(data.type==='rtc_join')ws.send(JSON.stringify({type:'rtc_peers',self_peer_id:'peer',peers:[]}));if(data.type==='canvas_settings_update'){settingsUpdate=data;revision++;ws.send(JSON.stringify({type:'canvas_settings_result',ok:true,request_id:data.request_id,settings:settings()}));}if(data.type==='canvas_ops'){if((receipts.get(data.client_id)||0)>=data.request_count){ws.send(JSON.stringify({type:'canvas_result',request_id:data.request_id,ok:true,duplicate:true,server_revision:revision}));return;}const touched={};writes++;receipts.set(data.client_id,data.request_count);for(const op of data.operations){
 if(op.action==='delete'){delete latest[op.id];continue;}
 if(op.action==='translate'){for(const id of op.ids){latest[id]={...latest[id],x:latest[id].x+op.dx,y:latest[id].y+op.dy};touched[id]=latest[id];}continue;}
 latest[op.id]={...latest[op.id],...op.patch};for(const field of op.unset||[])delete latest[op.id][field];touched[op.id]=latest[op.id];
 }const deleted=Object.fromEntries(data.operations.filter(o=>o.action==='delete').map(o=>[o.id,null]));revision++;for(const peer of peers)peer.send(JSON.stringify({type:'canvas_commit',client_id:data.client_id,author_id:7,request_count:data.request_count,revision,items:{...touched,...deleted}}));}});});

const page=await context.newPage();page.on('pageerror',e=>{errors.push(e.message);console.error(e.message);});await page.goto(origin+'/canvases/999003');await page.locator('.canvas-loading-status.is-overlay').waitFor({state:'hidden'});
const notebook=page.locator('[data-item-id="notebook"]');await notebook.locator('header strong').click();
assert.equal(await notebook.locator('.notebook-cell.is-markdown textarea').count(),0);await notebook.getByRole('heading',{name:'Heading',exact:true}).waitFor();
assert.equal(await notebook.locator('.notebook-cell.is-markdown').evaluate(e=>getComputedStyle(e).borderTopColor),'rgba(0, 0, 0, 0)');
await notebook.locator('.notebook-markdown').dblclick();const editor=notebook.getByLabel('노트북 셀 1',{exact:true});await editor.fill('# Updated\n\n**Rendered** text');await notebook.locator('header strong').click();await notebook.getByRole('heading',{name:'Updated',exact:true}).waitFor();assert.equal(await notebook.locator('.notebook-cell.is-markdown textarea').count(),0);
const scroll=notebook.locator('.notebook-cells');await scroll.evaluate(e=>{e.style.maxHeight='80px';});const stage=page.locator('.canvas-world-layer').first();const before=await stage.getAttribute('style');await scroll.hover();await page.mouse.wheel(0,160);await page.waitForTimeout(200);assert.ok(await scroll.evaluate(e=>e.scrollTop)>0);assert.equal(await stage.getAttribute('style'),before);
const terminal=page.locator('[data-item-id="terminal"]');await terminal.locator('header strong').click();await terminal.getByRole('button',{name:'연결',exact:true}).click();await page.waitForFunction(()=>document.querySelector('.canvas-terminal')?.dataset.terminalState==='connected');
// Test the installed xterm selection hook against its actual measured cell size.
await terminal.getByRole('button',{name:'터미널 이름 변경'}).click();
const titleDialog=page.getByRole('dialog',{name:'터미널 이름 변경'});
await titleDialog.getByRole('textbox').fill('API 서버');
await titleDialog.getByRole('button',{name:'🚀'}).click();
await titleDialog.getByRole('button',{name:'저장'}).click();
await terminal.locator('header strong',{hasText:'🚀 API 서버'}).waitFor();
await page.waitForFunction(()=>document.querySelector('.canvas-terminal')?.dataset.terminalState==='connected');
for(let i=0; i<60 && latest.terminal.title!=='🚀 API 서버'; i++) await page.waitForTimeout(50);
assert.equal(latest.terminal.title,'🚀 API 서버');
const body=terminal.locator('.xterm-screen');await body.waitFor();
for(const scale of [.55,1.6]){
 await terminal.evaluate((e,scale)=>{e.style.transform=`scale(${scale})`;e.style.transformOrigin='top left';},scale);
 const point=await body.evaluate(e=>{const rect=e.getBoundingClientRect(),row=e.querySelector('.xterm-rows>div'),span=document.createElement('span');span.textContent='ABCDEFGHIJKLMNO';span.style.font='inherit';row.appendChild(span);const b=span.getBoundingClientRect();span.remove();return {x:rect.left,y:rect.top,cw:b.width/15,ch:row.getBoundingClientRect().height};});
 await page.mouse.move(point.x+point.cw*.1,point.y+point.ch*.5);await page.mouse.down();await page.mouse.move(point.x+point.cw*5,point.y+point.ch*.5,{steps:8});await page.mouse.up();
 const selected=await terminal.locator('.xterm-selection div').count();assert.ok(selected>0,'selection missing at scale '+scale);
 const selectedWidth=await terminal.locator('.xterm-selection div').first().evaluate(e=>e.getBoundingClientRect().width);assert.ok(Math.abs(selectedWidth/point.cw-5)<1.1,JSON.stringify({scale,selectedWidth,point}));
}
await page.reload();
await terminal.locator('header strong',{hasText:'🚀 API 서버'}).waitFor();
await page.keyboard.press('Control+Backquote');
await page.locator('.canvas-mgmt-tab-add button').last().click();
const vm = page.locator('.canvas-mgmt-vm-wrap');
await vm.getByRole('button',{name:'연결',exact:true}).click();
await page.locator('[data-vm-state=connected]').waitFor();
const dock = page.locator('#canvas-management-terminal');
const initialHeight = (await dock.boundingBox()).height;
const output = text => terminalSocket.send(JSON.stringify({type:'output',data:Buffer.from(text).toString('base64')}));
terminalFrames.length = 0;
output('\x1b[?1049h\x1b[H\x1b[2J');
await page.waitForFunction(h => document.querySelector('#canvas-management-terminal').offsetHeight > h, initialHeight);
await page.keyboard.press('ArrowDown');
for (let i=0; i<50 && !terminalFrames.some(f => f.operation === 'resize' && f.rows >= 20); i++) await page.waitForTimeout(50);
assert.ok(terminalFrames.some(f => f.operation === 'resize' && f.rows >= 20));
assert.ok(terminalFrames.some(f => f.operation === 'input' && f.data === '\x1b[B'));
output('\x1b[?1049l');
await page.waitForFunction(h => document.querySelector('#canvas-management-terminal').offsetHeight === h, initialHeight);
assert.equal(await page.locator('.youtube-launcher, .youtube-panel').count(), 0);
assert.deepEqual(errors,[]);console.log('PASS terminal title sync, markdown edit/read views, selected object wheel containment, scaled terminal text selection');await context.close();}}finally{await browser.close();}
