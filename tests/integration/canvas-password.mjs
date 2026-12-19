import assert from 'node:assert/strict';
const {chromium}=await import(process.env.AGORA_E2E_PLAYWRIGHT_MODULE||'playwright-core');
const origin=process.env.AGORA_E2E_ORIGIN||'https://localhost:5191';
const browser=await chromium.launch({executablePath:'/usr/bin/google-chrome',args:['--no-sandbox','--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream',...(process.env.AGORA_E2E_HOST_RESOLVER?['--host-resolver-rules='+process.env.AGORA_E2E_HOST_RESOLVER]:[])]});
const user={email:'roles@example.invalid',nickname:'Roles',tag_number:1,role:'ROLE_USER',status:'ACTIVE',profile_image:'/api/test-avatar'};
const token='eyJhbGciOiJIUzI1NiJ9.'+Buffer.from(JSON.stringify({exp:Math.floor(Date.now()/1000)+86400})).toString('base64url')+'.roles';
const policies={'admin-group':{read:true,write:true,execute:true},default:{read:true,write:false,execute:false}};
const value=(valueType,x,y)=>({kind:'value',title:'',valueType,valueMin:0,valueMax:valueType==='real'?1:100,valueStep:valueType==='real'?.01:1,valueNumber:0,valueText:'',valueOptions:valueType==='select'?['A','B','C']:['꺼짐','켜짐'],x,y,width:.24,height:.21,permission:'default'});
const items={box:{kind:'shape',shapeType:'rectangle',x:.35,y:.4,width:.2,height:.2,permission:'default'}};const packets=[];

const peers=new Set(),receipts=new Map();
const errors=[];let notes=[];const attempts=[];let clockOffset=0,rotation=0,grant=null,previous=null;
// Like the server: every entry issues another grant, and only the latest two are known.
const issue=()=>{previous=grant;grant='header.'+Buffer.from(JSON.stringify({exp:Math.floor((Date.now()+clockOffset)/1000)+4*60*60,rotation:++rotation})).toString('base64url')+'.granted';};
try{for(const role of ['admin']){let executions=0,writes=0,settingsUpdate=null,revision=0,latest=structuredClone(items);const admin=role==='admin';const caps={groups:['default'],write_groups:admin?['default']:[],execute_groups:role==='viewer'?[]:['default'],is_admin:admin};
const context=await browser.newContext({permissions:['microphone'],viewport:{width:390,height:844},isMobile:true,hasTouch:true,deviceScaleFactor:2,locale:'ko-KR',ignoreHTTPSErrors:process.env.AGORA_E2E_INSECURE_LOCAL_TLS==='1'});
await context.addInitScript(({token,user})=>{if(window!==window.top)return;localStorage.setItem('frelog_tool_categories',JSON.stringify({structure:true}));((t)=>{const f=window.fetch;window.fetch=function(input){return String(input?.url??input).includes('/api/auth/session/refresh')?Promise.resolve(new Response(JSON.stringify({accessToken:t}),{status:200,headers:{'Content-Type':'application/json'}})):f.apply(this,arguments);};})(token);localStorage.setItem('agora_user',JSON.stringify(user));},{token,user});
context.setDefaultTimeout(60000);
const settings=()=>({canvas_name:'Role fixture',settings_revision:revision,visibility:'public',password_protected:true,participants:[],group_permissions:policies,can_manage:admin});
await context.route(url=>url.pathname.startsWith('/api/'),r=>{if(new URL(r.request().url()).pathname==='/api/test-avatar')return r.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><rect width="40" height="40" fill="blue"/></svg>'});const path=new URL(r.request().url()).pathname.replace(/\/runtime\/execute\/stream$/, '/runtime/execute');let data={canvas_id:999003,canvas_name:'Role fixture'};if(path==='/api/auth/me')data=user;else if(path.endsWith('/access')){const body=r.request().postDataJSON();attempts.push(body);if(body?.password!=='correct secret'&&!(body?.canvas_password_token&&[grant,previous].includes(body.canvas_password_token)))return r.fulfill({status:403,json:{code:'CANVAS_005',message:'Invalid password'}});issue();data={ws_port:8002,canvas_access_token:'fixture',canvas_password_token:grant};}else if((path.endsWith('/runtime/execute')||path.endsWith('/runtime/build'))){executions++;data={output:'1\n',exitCode:0};}else if(path.endsWith('/runtime/settings'))data={revision:0,languages:{cpp:{engine:'clang21',standard:'c++17'}},catalog:{cpp:{label:'C++',engines:{clang21:{label:'Clang',mode:'shared'}},fields:{standard:{label:'언어 표준',values:['c++17']}}}}};else if(path.endsWith('/settings'))data=settings();return r.fulfill(new URL(r.request().url()).pathname.endsWith('/runtime/execute/stream')?{contentType:'application/x-ndjson',body:JSON.stringify({type:'result',result:data})+'\n'}:{json:data});});
await context.routeWebSocket(/\/wss\/port\//,ws=>{const rtc=ws.url().includes('/rtc/');if(!rtc){peers.add(ws);ws.onClose(()=>peers.delete(ws));}const client=new URL(ws.url()).searchParams.get('client_id');setTimeout(()=>ws.send(JSON.stringify(rtc?{type:'rtc_ready'}:{type:'init_items',items:latest,...caps,groups:['default'],sync_protocol:2,sync_user_id:7,revision,accepted_count:0,rtc_canvas_connection_id:'fixture',rtc_canvas_connection_hash:'proof'})),100);ws.onMessage(raw=>{const data=JSON.parse(String(raw));packets.push(data);if(data.type==='auth_refresh')ws.send(JSON.stringify({type:'auth_refreshed',expires_in_ms:60*60*1000}));if(data.type==='voice_state')ws.send(JSON.stringify({...data,peer_id:'peer'}));if(data.type==='chat'&&!data.object_id)ws.send(JSON.stringify({type:'chat',sequence:163,text:data.text,sender:user.nickname,tag_number:user.tag_number,created_at:Date.now()}));if(data.type==='chat_history'){
 const comment=Boolean(data.object_id),to=data.to_sequence||160,from=comment?(data.to_sequence?40:100):data.from_sequence||Math.max(1,to-(data.limit||50)+1),count=comment?60:to-from+1;
 ws.send(JSON.stringify({type:'chat_history',request_id:data.request_id,room_id:'general',...(comment?{object_id:data.object_id}:{}),total:160,messages:Array.from({length:count},(_,i)=>({sequence:from+i,text:'Message '+(from+i)+'\nLine two\nLine three',sender:'Other',tag_number:2,created_at:Date.now()})),has_more:from>1,next_to_sequence:from-1}));
}if(data.type==='mentions_get')ws.send(JSON.stringify({type:'mentions_snapshot',request_id:data.request_id,notifications:notes}));if(data.type==='mention_read'){notes=[];ws.send(JSON.stringify({type:'mention_read',request_id:data.request_id,mention_id:data.mention_id}));}if(data.type==='canvas_sync')ws.send(JSON.stringify({type:'canvas_snapshot',client_id:data.client_id,items:latest,...caps,sync_protocol:2,sync_user_id:7,revision,accepted_count:receipts.get(data.client_id)||0}));if(data.type==='rtc_join')ws.send(JSON.stringify({type:'rtc_peers',self_peer_id:'peer',peers:[]}));if(data.type==='canvas_settings_update'){settingsUpdate=data;revision++;ws.send(JSON.stringify({type:'canvas_settings_result',ok:true,request_id:data.request_id,settings:settings()}));}if(data.type==='canvas_ops'){if((receipts.get(data.client_id)||0)>=data.request_count){ws.send(JSON.stringify({type:'canvas_result',request_id:data.request_id,ok:true,duplicate:true,server_revision:revision}));return;}const touched={};writes++;receipts.set(data.client_id,data.request_count);for(const op of data.operations){
 if(op.action==='delete'){delete latest[op.id];continue;}
 if(op.action==='translate'){for(const id of op.ids){latest[id]={...latest[id],x:latest[id].x+op.dx,y:latest[id].y+op.dy};touched[id]=latest[id];}continue;}
 latest[op.id]={...latest[op.id],...op.patch};for(const field of op.unset||[])delete latest[op.id][field];touched[op.id]=latest[op.id];
 }const deleted=Object.fromEntries(data.operations.filter(o=>o.action==='delete').map(o=>[o.id,null]));revision++;for(const peer of peers)peer.send(JSON.stringify({type:'canvas_commit',client_id:data.client_id,author_id:7,request_count:data.request_count,revision,items:{...touched,...deleted}}));}});});



const page=await context.newPage();await page.clock.install();page.on('pageerror',error=>errors.push(error.message));page.on('dialog',()=>{throw Error('Native password prompt must not be used');});
await page.goto(origin+'/canvases/999003');
const dialog=page.getByRole('dialog',{name:'캔버스 비밀번호',exact:true}),password=dialog.getByLabel('비밀번호',{exact:true});
await dialog.waitFor();assert.equal(attempts.length,0);assert.equal(peers.size,0);assert.equal(await password.getAttribute('type'),'password');
await password.fill('wrong');await password.press('Enter');await dialog.getByRole('alert').waitFor();assert.equal(await password.inputValue(),'');assert.equal(await password.getAttribute('type'),'password');
await page.screenshot({path:'/tmp/canvas-password-mobile.png'});await password.fill('correct secret');await password.press('Enter');await dialog.waitFor({state:'hidden'});await page.waitForFunction(()=>window.frelogCanvas?.read().items.box);assert.equal(attempts.at(-1).password,'correct secret');
const key='agora_canvas_password_grant:999003:'+encodeURIComponent(user.email);
const stored=()=>page.evaluate(key=>localStorage.getItem(key),key);
assert.equal(await stored(),grant);assert.equal(await page.evaluate(key=>sessionStorage.getItem(key),key),grant);
assert.equal(await page.evaluate(()=>Object.values(sessionStorage).some(value=>value.includes('correct secret'))),false);
let sent=grant;const before=attempts.length;for(const peer of peers)peer.send(JSON.stringify({type:'server_reconnect',retry_after_ms:100}));
for(let i=0;i<100&&attempts.length===before;i++)await page.waitForTimeout(50);
await page.waitForFunction(([key,sent])=>localStorage.getItem(key)!==sent,[key,sent]);
assert.equal(attempts.length,before+1);assert.equal(attempts.at(-1).canvas_password_token,sent);assert.equal(await stored(),grant,'the newly issued grant replaces the one sent');assert.equal(await dialog.count(),0,'automatic reconnect retains verification within this entry');
sent=grant;await page.reload();await page.waitForFunction(()=>window.frelogCanvas?.read().items.box);assert.equal(await dialog.count(),0,'refresh exchanges the stored grant');assert.equal(attempts.at(-1).canvas_password_token,sent);assert.equal(await stored(),grant);
await page.evaluate(()=>{history.pushState({},'', '/search');window.dispatchEvent(new PopStateEvent('popstate'));});await page.waitForURL('**/search');
await page.evaluate(()=>{history.pushState({},'', '/canvases/999003');window.dispatchEvent(new PopStateEvent('popstate'));});await page.waitForFunction(()=>window.frelogCanvas?.read().items.box);assert.equal(await dialog.count(),0,'reentry reuses a valid grant');
const other=await context.newPage();await other.goto(origin+'/canvases/999003');await other.waitForFunction(()=>window.frelogCanvas?.read().items.box);assert.equal(await other.getByRole('dialog',{name:'캔버스 비밀번호',exact:true}).count(),0,'new tab reuses the same user/canvas grant');await other.close();
// Six hours connected: renewal goes over HTTPS, replaces the grant and never asks for the password.
const connectedAttempts=attempts.length,reconnects=[];page.on('websocket',ws=>reconnects.push(ws.url()));
for(let step=0;step<7;step++){
 const count=attempts.length,minutes=step?55:5;sent=await stored();clockOffset+=minutes*60*1000;await page.clock.fastForward(minutes*60*1000);
 for(let i=0;i<100&&attempts.length===count;i++)await page.waitForTimeout(50);
 assert.equal(attempts.length,count+1,'renewal '+step);assert.equal(attempts.at(-1).canvas_password_token,sent);
 await page.waitForFunction(([key,sent])=>localStorage.getItem(key)!==sent,[key,sent]);assert.equal(await stored(),grant);
}
assert.equal(attempts.length,connectedAttempts+7);assert.deepEqual(reconnects,[],'the canvas stays on the same socket');assert.equal(await dialog.count(),0,'a canvas in use is not asked for its password again');
assert.equal(packets.some(packet=>packet.service?.path==='/access'),false,'access is never relayed through the canvas socket');
await page.reload();await page.waitForFunction(()=>window.frelogCanvas?.read().items.box);assert.equal(await dialog.count(),0,'re-entry after long use needs no password');
// Four hours away.
await page.evaluate(()=>{history.pushState({},'', '/search');window.dispatchEvent(new PopStateEvent('popstate'));});await page.waitForURL('**/search');await page.waitForFunction(()=>!window.frelogCanvas);
clockOffset+=4*60*60*1000+60*1000;await page.clock.fastForward(4*60*60*1000+60*1000);const reentryAttempts=attempts.length;
await page.evaluate(()=>{history.pushState({},'', '/canvases/999003');window.dispatchEvent(new PopStateEvent('popstate'));});await dialog.waitFor();assert.equal(attempts.length,reentryAttempts,'an unused grant expires and prompts before access');await password.fill('correct secret');await password.press('Enter');await dialog.waitFor({state:'hidden'});await page.waitForFunction(()=>window.frelogCanvas?.read().items.box);
const expired='header.'+Buffer.from(JSON.stringify({exp:Math.floor(Date.now()/1000)-1})).toString('base64url')+'.expired';
await page.evaluate(({key,expired})=>{localStorage.setItem(key,expired);sessionStorage.setItem(key,expired);},{key,expired});const expiryAttempts=attempts.length;
await page.reload();await dialog.waitFor();assert.equal(await password.getAttribute('type'),'password');assert.equal(attempts.length,expiryAttempts,'expired grant requires password without sending an access request');
await password.fill('correct secret');await password.press('Enter');await dialog.waitFor({state:'hidden'});await page.waitForFunction(()=>window.frelogCanvas?.read().items.box);
await page.evaluate(({key,grant})=>{localStorage.setItem(key,grant+'.stale');sessionStorage.setItem(key,grant+'.stale');},{key,grant});const staleAttempts=attempts.length;
await page.reload();await dialog.waitFor();assert.equal(attempts.length,staleAttempts+1,'server-rejected grant is tried once then prompts');assert.equal(await password.inputValue(),'');assert.equal(await page.evaluate(key=>localStorage.getItem(key),key),null);
await page.setViewportSize({width:1440,height:900});await page.screenshot({path:'/tmp/canvas-password-desktop.png'});
const cancelledAttempts=attempts.length;await password.press('Escape');await page.waitForURL('**/search');assert.equal(await dialog.count(),0);assert.equal(attempts.length,cancelledAttempts);
assert.deepEqual(errors,[]);console.log('PASS masked custom password dialog, wrong-password retry, grant reissue across reconnect/refresh/reentry/new tabs, six connected hours without a prompt or reconnect, and expired or revoked grant prompts, and cancel');await context.close();}}finally{await browser.close();}
