import assert from 'node:assert/strict';
const {chromium}=await import(process.env.AGORA_E2E_PLAYWRIGHT_MODULE||'playwright-core');
const origin=process.env.AGORA_E2E_ORIGIN||'https://localhost:5191';
const shots=process.env.AGORA_E2E_SCREENSHOTS||'/tmp';
const browser=await chromium.launch({executablePath:'/usr/bin/google-chrome',args:['--no-sandbox','--enable-unsafe-webgpu',...(process.env.KUBE_SWIFTSHADER?['--use-angle=swiftshader','--enable-unsafe-swiftshader']:['--enable-features=Vulkan']),'--ignore-gpu-blocklist',...(process.env.AGORA_E2E_HOST_RESOLVER?['--host-resolver-rules='+process.env.AGORA_E2E_HOST_RESOLVER]:[])]});
const user={email:'containers@example.invalid',nickname:'Containers',tag_number:1,role:'ROLE_USER',status:'ACTIVE'};
const token='eyJhbGciOiJIUzI1NiJ9.'+Buffer.from(JSON.stringify({exp:Math.floor(Date.now()/1000)+600})).toString('base64url')+'.containers';
const policies={default:{read:true,write:true,execute:true}};
const items={
 box:{kind:'shape',shapeType:'rectangle',runtimeRole:'container',containerName:'web',containerCommand:'',containerEnv:'MODE=dev',x:.42,y:.1,width:.3,height:.28,permission:['default']},
 img:{kind:'shape',shapeType:'rectangle',runtimeRole:'container-image',imageSource:'registry',imageName:'python:3.12-slim',dockerfile:'',x:.06,y:.1,width:.26,height:.26,permission:['default']},
};
const errors=[],requests=[];
let deployment={phase:'missing',version:'',desired:0,ready:0};
const kubeOps=[];
function kubernetes(body){
 assert.equal(body.objectId,'box');
 if(body.operation!=='status'){
  assert.equal(body.version,deployment.version);
  kubeOps.push(body);
  const replicas=body.replicas??deployment.desired;
  deployment=body.operation==='delete'?{phase:'missing',version:'',desired:0,ready:0}:
    {phase:replicas?'ready':'stopped',name:'workload-fixture',version:String(kubeOps.length),
     image:body.image??deployment.image,desired:replicas,ready:replicas,updated:replicas};
 }
 return deployment;
}
// A small stand-in for the container service in the canvas VM.
const vm={containers:{},images:{}};let hold=false;
function containers(body){
 requests.push(body);
 switch(body.operation){
  case 'status':{
   for(const state of Object.values(vm.containers))if(state.job?.status==='pulling'&&!hold){state.job={status:'starting'};}else if(state.job?.status==='starting'){state.status='running';state.job={status:'done'};vm.images['python:3.12-slim']={status:'ready',reference:'docker.io/library/python:3.12-slim',size:45_000_000};}
   return {vm:'running',containers:Object.fromEntries(body.containers.map(id=>[id,vm.containers[id]||{status:'missing'}])),images:Object.fromEntries(body.images.map(ref=>[ref,vm.images[ref]||{status:'missing',reference:'docker.io/library/'+ref}]))};
  }
  case 'start':vm.containers[body.objectId]={status:'missing',image:'docker.io/library/python:3.12-slim',job:{status:'pulling'}};return {container:body.objectId,job:{status:'queued'}};
  case 'exec':return {exitCode:0,output:'hi from container\n',timedOut:false,truncated:false};
  case 'logs':return {output:'\x1b[32mserver started\x1b[0m\r\n',truncated:false};
  case 'stop':vm.containers[body.objectId]={...vm.containers[body.objectId],status:'exited',exitCode:0,job:{status:'done'}};return {stopped:true};
  default:return {};
 }
}
try{
 let revision=0;const latest=structuredClone(items);const caps={groups:['default'],write_groups:['default'],execute_groups:['default'],is_admin:true};
 const context=await browser.newContext({viewport:{width:1440,height:1000},locale:'ko-KR',ignoreHTTPSErrors:process.env.AGORA_E2E_INSECURE_LOCAL_TLS==='1'});
 await context.addInitScript(({token,user})=>{const f=window.fetch;window.fetch=function(input){return String(input?.url??input).includes('/api/auth/session/refresh')?Promise.resolve(new Response(JSON.stringify({accessToken:token}),{status:200,headers:{'Content-Type':'application/json'}})):f.apply(this,arguments);};localStorage.setItem('agora_user',JSON.stringify(user));},{token,user});
 const settings=()=>({canvas_name:'Container fixture',settings_revision:revision,visibility:'private',participants:[],group_permissions:policies,can_manage:true});
 await context.route(url=>url.pathname.startsWith('/api/'),r=>{const path=new URL(r.request().url()).pathname;let data={canvas_id:999010,canvas_name:'Container fixture'};
  if(path==='/api/auth/me')data=user;else if(path.endsWith('/access'))data={ws_port:8002,canvas_access_token:'fixture'};else if(path.endsWith('/runtime/containers'))data=containers(r.request().postDataJSON());else if(path.endsWith('/settings'))data=settings();
  return r.fulfill({json:data});});
 await context.routeWebSocket(/\/wss\/port\//,ws=>{const rtc=ws.url().includes('/rtc/'),client=new URL(ws.url()).searchParams.get('client_id');
  setTimeout(()=>ws.send(JSON.stringify(rtc?{type:'rtc_ready'}:{type:'init_items',items:latest,...caps,sync_protocol:2,sync_user_id:7,revision:0,accepted_count:0,rtc_canvas_connection_id:'fixture',rtc_canvas_connection_hash:'proof'})),100);
  ws.onMessage(raw=>{const data=JSON.parse(String(raw));
   if(data.type==='runtime_execute'&&data.action==='service'&&data.service?.path==='/runtime/kubernetes'){
    ws.send(JSON.stringify({type:'runtime_result',request_id:data.request_id,ok:true,result:kubernetes(data.service.body)}));return;
   }
   // A connected canvas sends its API calls through the canvas socket (broker → Spring).
   if(data.type==='runtime_execute'&&data.action==='service'&&data.service?.path==='/runtime/containers'){ws.send(JSON.stringify({type:'runtime_result',request_id:data.request_id,ok:true,result:containers(data.service.body)}));return;}
   if(data.type==='rtc_join')ws.send(JSON.stringify({type:'rtc_peers',self_peer_id:'peer',peers:[]}));
   if(data.type==='canvas_ops'){for(const op of data.operations){if(op.action==='delete'){delete latest[op.id];continue;}if(op.action==='translate'){for(const id of op.ids)latest[id]={...latest[id],x:latest[id].x+op.dx,y:latest[id].y+op.dy};continue;}latest[op.id]={...latest[op.id],...op.patch};for(const field of op.unset||[])delete latest[op.id][field];}
    const deleted=Object.fromEntries(data.operations.filter(o=>o.action==='delete').map(o=>[o.id,null]));revision++;ws.send(JSON.stringify({type:'canvas_commit',client_id:client,author_id:7,request_count:data.request_count,revision,items:{...latest,...deleted}}));}});});
 const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));
 await page.goto(origin+'/canvases/999010');await page.waitForFunction(()=>window.frelogCanvas?.read());
 await page.locator('.canvas-loading-status.is-overlay').waitFor({state:'hidden'});
 const box=page.locator('.canvas-container-object').filter({hasText:'web'}),image=page.locator('.canvas-container-image-object');
 const itemState=(id,field)=>page.evaluate(([id,field])=>window.frelogCanvas.read().items?.[id]?.[field]??null,[id,field]);

 // Both objects leave the DOM for the GPU layer once captured and idle.
 await page.mouse.move(1400,980);
 const gpu=await page.waitForFunction(()=>['box','img'].every(id=>document.querySelector(`.canvas-object[data-item-id="${id}"]`)?.classList.contains('gpu-shell')),{},{timeout:process.env.KUBE_SWIFTSHADER?2000:20000}).then(()=>true,()=>false);
 if(process.env.REQUIRE_GPU)assert.ok(gpu,'container and image objects are drawn by the GPU layer');
 await page.screenshot({path:`${shots}/container-objects-gpu.png`});
 console.log(gpu?'GPU: container and image objects are drawn from captures':'GPU: objects stayed DOM (no GPU renderer in this browser)');

 // Without a GPU here the objects stay DOM; their capture (the GPU texture source) is checked directly.
 const capture=await page.evaluate(async()=>{
  const {snapshotObstacle,snapshotElements}=await import('/src/canvas/gpuObjects/domSnapshot.js');
  const targets=['img','box'].map(id=>({element:document.querySelector(`.canvas-scene .canvas-object[data-item-id="${id}"], .canvas-object[data-item-id="${id}"]`),pad:16}));
  const obstacles=targets.map(t=>snapshotObstacle(t.element));
  const shots=await snapshotElements(targets);
  const shot=shots[1];if(!shot)return {obstacles,ok:false};
  const canvas=document.createElement('canvas');canvas.width=shot.width+shot.pad*2;canvas.height=shot.height+shot.pad*2;
  canvas.getContext('2d').drawImage(shot.image,0,shot.top,canvas.width,canvas.height,0,0,canvas.width,canvas.height);
  return {obstacles,ok:shots.every(Boolean),png:canvas.toDataURL('image/png')};
 });
 assert.deepEqual(capture.obstacles,[null,null],'container and image objects can become GPU textures');
 assert.ok(capture.ok,'both objects were captured');
 (await import('node:fs')).writeFileSync(`${shots}/container-capture.png`,Buffer.from(capture.png.split(',')[1],'base64'));
 await box.hover();await box.waitFor();
 assert.match(await box.innerText(),/연결된 이미지 없음/);
 assert.equal(await box.getByRole('button',{name:'시작',exact:true}).isDisabled(),true,'an empty container has nothing to start from');
 assert.match(await page.locator('.canvas-container-object [role=status]').first().innerText(),/빈 컨테이너|준비/);

 // Connect the image to the empty container with the connect tool.
 await page.keyboard.press('Control+8');
 await image.locator('header').click();await box.locator('header').click();
 await page.waitForFunction(()=>Object.values(window.frelogCanvas.read().items||{}).some(item=>item?.kind==='connector'&&item.from==='img'&&item.to==='box'));
 await page.keyboard.press('Control+1');await page.keyboard.press('Escape');
 await box.hover();await page.waitForFunction(()=>document.querySelector('.canvas-container-object')?.innerText.includes('python:3.12-slim'),{},{timeout:8000});

 await box.getByRole('button',{name:'Kubernetes'}).click();
 const dialog=page.locator('dialog.kube-dialog');
 await dialog.getByText('미배포',{exact:true}).waitFor({timeout:8000});
 await dialog.locator('select').selectOption('4');
 await dialog.getByText('배포 적용',{exact:true}).click();
 await dialog.getByText('4 / 4',{exact:true}).waitFor();
 assert.deepEqual(kubeOps[0].env,['MODE=dev']);
 assert.equal(kubeOps[0].image,'python:3.12-slim');
 if (process.env.REQUIRE_KUBE_GPU) await dialog.locator('canvas[data-renderer=webgpu][data-ready-replicas="4"]').waitFor({timeout:10000});
 await page.screenshot({path:shots+'/kubernetes-objects.png'});
 await dialog.locator('select').selectOption('2');
 await dialog.getByText('수량 변경',{exact:true}).click();
 await dialog.getByText('2 / 2',{exact:true}).waitFor();
 await dialog.getByText('롤링 재시작',{exact:true}).click();
 await dialog.getByText('중지',{exact:true}).click();
 await dialog.getByText('0 / 0',{exact:true}).waitFor();
 page.once('dialog',d=>d.accept());
 await dialog.getByText('배포 삭제',{exact:true}).click();
 await dialog.getByText('미배포',{exact:true}).waitFor();
 assert.deepEqual(kubeOps.map(op=>op.operation),['apply','scale','restart','scale','delete']);
 await dialog.getByRole('button',{name:'닫기'}).click();
 console.log('Kubernetes operations passed');
 await box.hover();
 await box.getByRole('button',{name:'시작',exact:true}).click();
 for(let i=0;i<50&&!requests.some(r=>r.operation==='start');i++)await page.waitForTimeout(100);
 const start=requests.find(r=>r.operation==='start');
 assert.deepEqual({objectId:start.objectId,image:start.image,env:start.env,command:start.command},{objectId:'box',image:{source:'registry',reference:'python:3.12-slim'},env:['MODE=dev'],command:''});
 await page.waitForFunction(()=>window.frelogCanvas.read().items?.box?.containerState?.status==='running',{},{timeout:20000});
 assert.deepEqual(await itemState('box','containerState').then(({updatedAt,...rest})=>rest),{status:'running',image:'docker.io/library/python:3.12-slim'});
 await page.waitForFunction(()=>window.frelogCanvas.read().items?.img?.imageState?.status==='ready',{},{timeout:20000});

 await box.click({position:{x:120,y:14}});
 await box.getByRole('button',{name:'명령 실행',exact:true}).click();
 await box.getByLabel('컨테이너에서 실행할 명령').fill('echo hi');await box.getByRole('button',{name:'실행',exact:true}).click();
 await box.getByText('hi from container').waitFor();
 assert.equal(requests.find(r=>r.operation==='exec').command,'echo hi');
 await box.getByRole('button',{name:'로그',exact:true}).click();
 await page.waitForFunction(()=>document.querySelector('.container-output')?.textContent==='server started\r\n');
 await page.screenshot({path:`${shots}/container-objects-running.png`});
 await box.getByRole('button',{name:'중지',exact:true}).click();
 await page.waitForFunction(()=>window.frelogCanvas.read().items?.box?.containerState?.status==='exited',{},{timeout:20000});

 // A start can be called off while its image is fetched, and the object says so at once.
 hold=true;
 const startAgain=box.getByRole('button',{name:'시작',exact:true});await startAgain.waitFor();await startAgain.click();
 await page.waitForFunction(()=>window.frelogCanvas.read().items?.box?.containerState?.job==='pulling',{},{timeout:20000});
 await box.getByRole('button',{name:'취소',exact:true}).click();
 await page.waitForFunction(()=>{const s=window.frelogCanvas.read().items?.box?.containerState;return s&&!s.job;},{},{timeout:3000});
 await startAgain.waitFor();hold=false;
 // Deleting the object names its container to the server, which stops it; undoing within a moment does not.
 await page.keyboard.press('Escape');await page.mouse.click(720,760);
 const at=await box.boundingBox();await page.mouse.click(at.x+90,at.y+14);await page.locator('[data-item-id="box"].selected').waitFor();
 await page.keyboard.press('Delete');await page.waitForFunction(()=>!window.frelogCanvas.read().items.box);
 await page.keyboard.press('Control+z');await page.waitForFunction(()=>window.frelogCanvas.read().items.box);
 await page.waitForTimeout(5800);assert.equal(requests.filter(r=>r.operation==='prune').length,0);
 await page.mouse.click(720,760);await page.mouse.click(at.x+90,at.y+14);await page.locator('[data-item-id="box"].selected').waitFor();
 await page.keyboard.press('Delete');await page.waitForFunction(()=>!window.frelogCanvas.read().items.box);
 await page.waitForTimeout(5800);assert.deepEqual(requests.filter(r=>r.operation==='prune').map(r=>r.containers),[['box']]);
 assert.ok(requests.filter(r=>r.operation==='status').every(r=>!('passwordGrant' in r)||r.passwordGrant==null));
 assert.deepEqual(errors,[]);
 console.log('PASS container objects: empty container, connect image, start with environment, exec, logs, stop, cancel, deletion, shared state');
}finally{await browser.close();}
