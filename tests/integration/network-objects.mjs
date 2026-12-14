import assert from 'node:assert/strict';
const {chromium}=await import(process.env.AGORA_E2E_PLAYWRIGHT_MODULE||'playwright-core');
const origin=process.env.AGORA_E2E_ORIGIN||'https://localhost:5191';
const shots=process.env.AGORA_E2E_SCREENSHOTS||'/tmp';
const browser=await chromium.launch({executablePath:'/usr/bin/google-chrome',args:['--no-sandbox','--enable-unsafe-webgpu','--enable-features=Vulkan','--ignore-gpu-blocklist']});
const user={email:'network@example.invalid',nickname:'Network',tag_number:1,role:'ROLE_USER',status:'ACTIVE'};
const token='eyJhbGciOiJIUzI1NiJ9.'+Buffer.from(JSON.stringify({exp:Math.floor(Date.now()/1000)+600})).toString('base64url')+'.network';
const policies={default:{read:true,write:true,execute:true}};
const shape=(id,role,x,y,w,h,extra)=>[id,{kind:'shape',shapeType:'rectangle',runtimeRole:role,x,y,width:w,height:h,permission:['default'],...extra}];
const container=(id,name,x,y)=>shape(id,'container',x,y,.2,.2,{containerName:name,containerCommand:'',containerEnv:''});
const items=Object.fromEntries([
 shape('lan','network-switch',.36,.42,.3,.2,{networkName:'lan',networkCidr:''}),
 shape('edge','network-router',.72,.42,.22,.2,{networkName:'edge',routerNat:true}),
 shape('front','network-lb',.36,.06,.24,.26,{networkName:'front',lbAlgorithm:'round-robin',lbPorts:'tcp 80 8080',lbHealth:true}),
 shape('guard','network-acl',.06,.42,.22,.24,{networkName:'guard',aclDefault:'allow',aclRules:'deny in tcp any 22'}),
 container('web1','web-one',.2,.72),container('web2','web-two',.5,.72),container('client','client',.06,.06),
 ['c1',{kind:'connector',from:'web1',to:'lan'}],['c2',{kind:'connector',from:'web2',to:'lan'}],['c3',{kind:'connector',from:'front',to:'lan'}],
 ['c4',{kind:'connector',from:'front',to:'web1'}],['c5',{kind:'connector',from:'front',to:'web2'}],['c6',{kind:'connector',from:'edge',to:'lan'}],
 ['c7',{kind:'connector',from:'client',to:'guard'}],
]);
const errors=[],requests=[];
// A stand-in for the guest network service: addresses in order of the drawn links.
let applied=null;
function summary(){
 if(!applied)return {};
 const ip=(n)=>`10.88.1.${n}`;let next=10;const addresses={};
 for(const link of applied.links)addresses[link.node]=link.node==='edge'?ip(1):ip(next++);
 const ports=applied.links.filter(l=>l.switch==='lan').map(l=>({node:l.node,ip:addresses[l.node]}));
 return {hash:'h',applied:true,issues:{},switches:{lan:{subnet:'10.88.1.0/24',ports}},routers:{edge:{interfaces:[{switch:'lan',ip:ip(1)}],nat:true,routes:0}},
  balancers:{front:{vips:[addresses.front],backends:applied.balancers[0].backends.map((id,i)=>({id,ip:addresses[id],healthy:i===0}))}},
  acls:Object.fromEntries(applied.links.filter(l=>l.acl).map(l=>[l.acl,{node:l.node,switch:l.switch,interface:'n1'}])),
  containers:Object.fromEntries(applied.containers.map(c=>[c.id,{networks:applied.links.filter(l=>l.node===c.id).map(l=>({switch:l.switch,ip:addresses[c.id]})),gateway:ip(1)}]))};
}
function containers(body){
 requests.push(body);
 switch(body.operation){
  case 'status':return {vm:'running',containers:Object.fromEntries(body.containers.map(id=>[id,{status:'missing'}])),images:{},...(body.network?{network:summary()}:{})};
  case 'network_apply':applied=body.topology;return {...summary(),applied:true};
  case 'network_status':return body.objectId==='lan'?{object:'lan',present:true,kind:'switch',interfaces:[{name:'br0',state:'UP',mac:'02:00:00:00:00:01',rx:10,tx:20}],macs:[{mac:'0a:58:0a:58:01:0a',port:'p1234',node:'web1'}]}
   :{object:body.objectId,present:true,kind:'acl',hits:{'in:r0':3,'in:default':12}};
  default:return {};
 }
}
try{
 let revision=0;const latest=structuredClone(items);const caps={groups:['default'],write_groups:['default'],execute_groups:['default'],is_admin:true};
 const context=await browser.newContext({viewport:{width:1440,height:1000},locale:'ko-KR',ignoreHTTPSErrors:process.env.AGORA_E2E_INSECURE_LOCAL_TLS==='1'});
 await context.addInitScript(({token,user})=>{const f=window.fetch;window.fetch=function(input){return String(input?.url??input).includes('/api/auth/session/refresh')?Promise.resolve(new Response(JSON.stringify({accessToken:token}),{status:200,headers:{'Content-Type':'application/json'}})):f.apply(this,arguments);};localStorage.setItem('agora_user',JSON.stringify(user));},{token,user});
 const settings=()=>({canvas_name:'Network fixture',settings_revision:revision,visibility:'private',participants:[],group_permissions:policies,can_manage:true});
 await context.route(url=>url.pathname.startsWith('/api/'),r=>{const path=new URL(r.request().url()).pathname;let data={canvas_id:999011,canvas_name:'Network fixture'};
  if(path==='/api/auth/me')data=user;else if(path.endsWith('/access'))data={ws_port:8002,canvas_access_token:'fixture'};else if(path.endsWith('/runtime/containers'))data=containers(r.request().postDataJSON());else if(path.endsWith('/settings'))data=settings();
  return r.fulfill({json:data});});
 await context.routeWebSocket(/\/wss\/port\//,ws=>{const rtc=ws.url().includes('/rtc/'),client=new URL(ws.url()).searchParams.get('client_id');
  setTimeout(()=>ws.send(JSON.stringify(rtc?{type:'rtc_ready'}:{type:'init_items',items:latest,...caps,sync_protocol:2,sync_user_id:7,revision:0,accepted_count:0,rtc_canvas_connection_id:'fixture',rtc_canvas_connection_hash:'proof'})),100);
  ws.onMessage(raw=>{const data=JSON.parse(String(raw));
   if(data.type==='runtime_execute'&&data.action==='service'&&data.service?.path==='/runtime/containers'){ws.send(JSON.stringify({type:'runtime_result',request_id:data.request_id,ok:true,result:containers(data.service.body)}));return;}
   if(data.type==='rtc_join')ws.send(JSON.stringify({type:'rtc_peers',self_peer_id:'peer',peers:[]}));
   if(data.type==='canvas_ops'){for(const op of data.operations){if(op.action==='delete'){delete latest[op.id];continue;}if(op.action==='translate'){for(const id of op.ids)latest[id]={...latest[id],x:latest[id].x+op.dx,y:latest[id].y+op.dy};continue;}latest[op.id]={...latest[op.id],...op.patch};for(const field of op.unset||[])delete latest[op.id][field];}
    const deleted=Object.fromEntries(data.operations.filter(o=>o.action==='delete').map(o=>[o.id,null]));revision++;ws.send(JSON.stringify({type:'canvas_commit',client_id:client,author_id:7,request_count:data.request_count,revision,items:{...latest,...deleted}}));}});});
 const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));
 await page.goto(origin+'/canvases/999011');await page.waitForFunction(()=>window.frelogCanvas?.read());
 await page.locator('.canvas-loading-status.is-overlay').waitFor({state:'hidden'});
 const object=id=>page.locator(`.canvas-object[data-item-id="${id}"]`);
 const applies=()=>requests.filter(r=>r.operation==='network_apply');

 // The drawn network is sent once it settles: switch ports, LB backends; the ACL has no switch yet.
 for(let i=0;i<60&&!applies().length;i++)await page.waitForTimeout(100);
 const first=applies()[0];
 assert.ok(first,'the drawn network was sent to the VM');
 assert.deepEqual(first.topology.links,[{node:'edge',switch:'lan',acl:null},{node:'front',switch:'lan',acl:null},{node:'web1',switch:'lan',acl:null},{node:'web2',switch:'lan',acl:null}]);
 assert.deepEqual(first.topology.balancers[0].backends,['web1','web2']);
 assert.ok(Number.isInteger(first.basis));
 await page.waitForFunction(()=>window.frelogCanvas.read().items?.lan?.networkState?.subnet==='10.88.1.0/24',{},{timeout:20000});
 await page.waitForFunction(()=>window.frelogCanvas.read().items?.web1?.networkState?.networks?.[0]?.ip==='10.88.1.11'||window.frelogCanvas.read().items?.web1?.networkState?.networks?.length===1,{},{timeout:20000});

 // Every network object can become a GPU texture.
 await page.mouse.move(1400,980);
 const capture=await page.evaluate(async()=>{
  const {snapshotObstacle,snapshotElements}=await import('/src/canvas/gpuObjects/domSnapshot.js');
  const targets=['lan','edge','front','guard'].map(id=>({element:document.querySelector(`.canvas-object[data-item-id="${id}"]`),pad:16}));
  const shots=await snapshotElements(targets);
  return {obstacles:targets.map(t=>snapshotObstacle(t.element)),ok:shots.every(Boolean)};
 });
 assert.deepEqual(capture.obstacles,[null,null,null,null],'network objects can become GPU textures');
 assert.ok(capture.ok,'all network objects were captured');
 const gpu=await page.waitForFunction(()=>['lan','edge','front','guard'].every(id=>document.querySelector(`.canvas-object[data-item-id="${id}"]`)?.classList.contains('gpu-shell')),{},{timeout:20000}).then(()=>true,()=>false);
 if(process.env.REQUIRE_GPU)assert.ok(gpu,'network objects are drawn by the GPU layer');
 console.log(gpu?'GPU: network objects are drawn from captures':'GPU: objects stayed DOM (no GPU renderer in this browser)');
 await page.screenshot({path:`${shots}/network-objects-gpu.png`});

 await object('front').hover();
 await page.waitForFunction(()=>document.querySelector('.canvas-object[data-item-id="front"]')?.innerText.includes('web-two'));
 assert.match(await object('front').innerText(),/tcp 80→8080/);
 assert.match(await object('guard').innerText(),/ACL은 스위치 하나와/,'an ACL with no switch says what is missing');

 // Put the ACL on the client's connection to the switch with the connect tool.
 await page.keyboard.press('Control+8');
 await object('guard').locator('header').click();await object('lan').locator('header').click();
 await page.waitForFunction(()=>Object.values(window.frelogCanvas.read().items||{}).some(item=>item?.kind==='connector'&&item.from==='guard'&&item.to==='lan'));
 await page.keyboard.press('Control+1');await page.keyboard.press('Escape');
 for(let i=0;i<60&&!applies().some(r=>r.topology.links.some(l=>l.acl==='guard'));i++)await page.waitForTimeout(100);
 const filtered=applies().at(-1);
 assert.deepEqual(filtered.topology.links.find(l=>l.node==='client'),{node:'client',switch:'lan',acl:'guard'});
 assert.deepEqual(filtered.topology.acls[0].rules,[{action:'deny',direction:'in',protocol:'tcp',cidr:null,ports:[22,22]}]);

 // Edit the rules in the object; the new rules reach the VM.
 await object('guard').click({position:{x:60,y:14}});
 await object('guard').getByRole('button',{name:'설정',exact:true}).click();
 const rules=object('guard').locator('textarea[name=aclRules]');
 await rules.fill('deny in tcp any 9-1');
 await object('guard').getByRole('button',{name:'저장',exact:true}).click();
 await object('guard').getByText(/포트는 1~65535/).waitFor();
 await rules.fill('allow in tcp 10.88.0.0/16 80\ndeny in icmp');
 await object('guard').locator('input[type=radio]').nth(1).check();
 await object('guard').getByRole('button',{name:'저장',exact:true}).click();
 for(let i=0;i<60&&!applies().some(r=>r.topology.acls[0]?.default==='deny');i++)await page.waitForTimeout(100);
 assert.deepEqual(applies().at(-1).topology.acls[0],{id:'guard',name:'guard',default:'deny',rules:[{action:'allow',direction:'in',protocol:'tcp',cidr:'10.88.0.0/16',ports:[80,80]},{action:'deny',direction:'in',protocol:'icmp',cidr:null,ports:null}]});
 await object('guard').getByRole('button',{name:'세부 정보',exact:true}).click();
 await object('guard').getByText('규칙별 일치 패킷 수').waitFor();
 assert.match(await object('guard').innerText(),/in:#1\s*3/);
 await page.screenshot({path:`${shots}/network-objects-acl.png`});

 await page.keyboard.press('Escape');
 await object('lan').click({position:{x:60,y:14}});
 await object('lan').getByRole('button',{name:'세부 정보',exact:true}).click();
 await object('lan').getByText('MAC 주소 표').waitFor();
 assert.equal(requests.filter(r=>r.operation==='network_status').map(r=>r.objectId).join(),'guard,lan');
 assert.ok(requests.some(r=>r.operation==='status'&&r.network===true));
 await page.screenshot({path:`${shots}/network-objects-switch.png`});
 assert.deepEqual(errors,[]);
 console.log('PASS network objects: topology from connectors, ACL placed by connector, rule edits applied, shared state, details, GPU capture');
}finally{await browser.close();}
