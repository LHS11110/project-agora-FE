// Frame pacing on a 26-slide presentation canvas, reconstructed from the exported
// "FreLog 제품 소개" deck. The real editor runs against a mocked API and broker.
//
//   npx vite build && npx vite preview --port 5199 --strictPort
//   PLAYWRIGHT_MODULE_PATH=/path/to/playwright-core/index.mjs BENCHMARK_URL=https://localhost:5199 \
//   node scripts/benchmark-presentation-deck-browser.mjs webgl 15000
//
// Arguments: GPU mode (webgl | webgpu), milliseconds to settle first, optional trace file.
// Headless Chrome on Linux composites in SOFTWARE whenever hardware WebGPU is
// enabled, so compare absolute frame rates in webgl mode only. See
// docs/benchmarks/presentation-deck-2026-12-11.md.
import { pathToFileURL } from 'node:url';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE_PATH ? pathToFileURL(process.env.PLAYWRIGHT_MODULE_PATH).href : 'playwright-core');
const origin = process.env.BENCHMARK_URL || 'https://localhost:5199';
const IMG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const ARGS={webgpu:['--no-sandbox','--enable-unsafe-webgpu','--enable-features=Vulkan','--use-angle=vulkan','--ignore-gpu-blocklist','--enable-gpu'],webgl:['--no-sandbox','--use-gl=angle','--use-angle=gl-egl','--ignore-gpu-blocklist','--enable-gpu'],gpugl:['--no-sandbox','--enable-unsafe-webgpu','--enable-features=Vulkan','--use-gl=angle','--use-angle=gl-egl','--ignore-gpu-blocklist','--enable-gpu'],gpuvk2:['--no-sandbox','--enable-unsafe-webgpu','--enable-features=Vulkan,DefaultANGLEVulkan,VulkanFromANGLE','--ignore-gpu-blocklist','--enable-gpu'],cpu:['--no-sandbox','--disable-gpu']};
const b64=v=>Buffer.from(JSON.stringify(v)).toString('base64url');const token=`${b64({alg:'HS256'})}.${b64({exp:Math.floor(Date.now()/1000)+7200,sid:'b',tokenUse:'access'})}.b`;
const user={user_id:7,email:'bench@example.invalid',nickname:'Bench',tag_number:1,role:'ROLE_USER',status:'ACTIVE'};const ID=999088;
async function open(items,{mode='webgpu',init,forceGl}={}){
 const browser=await chromium.launch({executablePath:'/usr/bin/google-chrome',args:ARGS[mode]});
 const ctx=await browser.newContext({viewport:{width:1800,height:1100},locale:'ko-KR',ignoreHTTPSErrors:true});
 await ctx.addInitScript(({user})=>{sessionStorage.setItem('frelog.home-intro.v1','seen');localStorage.setItem('agora_user',JSON.stringify(user));},{user});
 if(process.env.NOWEBGPU)await ctx.addInitScript(()=>Object.defineProperty(navigator,'gpu',{value:undefined}));if(init)await ctx.addInitScript(init);
 await ctx.route(u=>u.pathname.startsWith('/api/'),r=>{const p=new URL(r.request().url()).pathname;if(p.includes('/images/'))return r.fulfill({body:IMG,contentType:'image/png'});let data={canvas_id:ID,canvas_name:'bench'};
  if(p==='/api/auth/session/refresh')data={tokenType:'Bearer',accessToken:token,user};else if(p==='/api/auth/me')data=user;else if(p.endsWith('/access'))data={ws_port:8002,canvas_access_token:'fixture'};else if(p.endsWith('/settings'))data={canvas_name:'bench',settings_revision:0,visibility:'private',participants:[],can_manage:true};return r.fulfill({json:data});});
 const snap={items,groups:['default'],write_groups:['default'],is_admin:true,sync_protocol:2,sync_user_id:7,revision:0,accepted_count:0};
 await ctx.routeWebSocket(/\/wss\/port\//,ws=>{const rtc=ws.url().includes('/rtc/');setTimeout(()=>ws.send(JSON.stringify(rtc?{type:'rtc_ready'}:{type:'init_items',...snap,rtc_canvas_connection_id:'f',rtc_canvas_connection_hash:'p'})),50);
  ws.onMessage(raw=>{const d=JSON.parse(String(raw));if(d.type==='ping')ws.send(JSON.stringify({type:'pong'}));if(d.type==='canvas_sync')ws.send(JSON.stringify({type:'canvas_snapshot',client_id:d.client_id,...snap}));if(d.type==='rtc_join')ws.send(JSON.stringify({type:'rtc_peers',self_peer_id:'peer',peers:[]}));});});
 const page=await ctx.newPage();page.errors=[];page.on('pageerror',e=>page.errors.push(e.message));
 await page.goto(`${origin}/canvases/${ID}`);
 await page.waitForFunction(n=>Object.keys(window.frelogCanvas?.read().items||{}).length>=n,Object.keys(items).length,{timeout:90000});
 await page.waitForTimeout(5000);
 return {browser,page};
}
// Reconstruction of the 26-slide "FreLog 제품 소개" deck (from its exported PDF).
const st=o=>'style1:'+JSON.stringify(o);
function deck(){
 const items={},W=1600,H=1000,FW=1280,FH=720,P={permission:['default'],shadowEnabled:false};let n=0;
 const blue='#0d6efd',cols=['#1e90ff','#0fb5d4','#ff6b35','#8b5cf6','#f59e0b','#10b981','#ec4899'];
 for(let s=0;s<26;s++){
  const fx=(s%5)*1400-2600,fy=Math.floor(s/5)*860-1600,fid='frame'+s;
  const add=(id,x,y,w,h,o,depth=2)=>{items[`s${s}-${id}`]={...P,frameId:fid,x:(fx+x)/W,y:(fy+y)/H,width:w/W,height:h/H,depth,...o};};
  const dark=s===0||s===25;
  items[fid]={...P,kind:'frame',title:`슬라이드 ${s+1}`,text:'',frameOrder:s,fill:dark?'#171719':'#f4f7fb',x:fx/W,y:fy/H,width:FW/W,height:FH/H,rotation:0,depth:-1000};
  if(s>0)items['link'+s]={kind:'connector',permission:['default'],from:'frame'+(s-1),to:fid,color:'#c7cbe0',strokeWidth:1.5,endHead:'triangle',depth:-999};
  const text=(id,x,y,w,h,t,size,color,extra={})=>add(id,x,y,w,h,{kind:'text',renderMode:'plain',text:t,fontSize:size,color,...extra},4);
  const md=(id,x,y,w,h,t,size=15)=>add(id,x,y,w,h,{kind:'text',renderMode:'markdown',text:t,fontSize:size,color:dark?'#f1f5f9':'#0f172a'},4);
  const card=(id,x,y,w,h,hi)=>add(id,x,y,w,h,{kind:'shape',shapeType:'rectangle',fill:'#ffffff',color:hi?blue:'#dbe3ee',strokeWidth:hi?2:1,cornerStyle:'rounded',brush:st({cornerRadius:8,stroke:{enabled:true,color:hi?blue:'#dbe3ee',width:hi?2:1}})},2);
  const block=(id,x,y,c,z=40)=>add(id,x,y,z,z,{kind:'shape',shapeType:'rectangle',fill:c,color:c,strokeEnabled:false,cornerStyle:'rounded'},3);
  if(dark){md('h',60,230,600,120,'# FreLog',40);text('sub',60,360,600,50,'경계 없는 실행형 협업 캔버스 및 7대 독자 솔루션',22,'#e2e8f0');for(let i=0;i<24;i++)block('b'+i,840+(i%5)*56,240+Math.floor(i/5)*56,cols[i%7],50);card('box',780,140,430,440,true);continue;}
  if([2,4,8,13,21].includes(s)){md('h',60,280,600,110,'# 섹션 '+s,40);text('sub',60,400,700,50,'협업 툴 파편화 실증과 단일 캔버스 비전',20,'#475569');text('no',1040,240,200,120,'0'+s,88,'#dde5f0');for(let i=0;i<6;i++)block('b'+i,1010+(i%4)*56,380+Math.floor(i/4)*56,cols[i%7],50);continue;}
  text('k',60,40,500,28,'섹션 02 · 제품 비전',13,blue);md('h',60,70,1000,64,'## 슬라이드 제목 '+(s+1)+' 실측과 해결',26);
  if([5,9,15,16,17,18,19,20].includes(s)){card('c0',60,150,700,500,true);add('img',75,165,670,440,{kind:'image',src:`/api/canvases/999088/images/i${s}.png`,filename:`s${s}.png`},3);text('cap',75,612,400,28,'실제 화면: Python·C++·Shell 파이프라인',12,blue);
   for(let i=0;i<3;i++){card('c'+(i+1),790,150+i*168,430,150);md('t'+i,806,162+i*168,400,126,`**WebRTC 통화·화면 공유 ${i}**\n\n상대별 볼륨 · TURN 릴레이\n- 첫째 항목\n- 둘째 항목`);}}
  else if([6,10,24].includes(s)){card('c0',60,150,1160,480);for(let i=0;i<7;i++){add('bar'+i,120+i*155,560-(60+i*45),60,60+i*45,{kind:'shape',shapeType:'rectangle',fill:cols[i%3],color:cols[i%3],strokeEnabled:false},3);text('bl'+i,100+i*155,570,120,30,'항목 '+i,13,'#334155');text('bv'+i,100+i*155,520-(60+i*45),120,30,(13+i*20)+'개',18,blue);}}
  else if([19,23].includes(s)){add('table',60,150,1160,420,{kind:'table',columns:['7대 독자 솔루션','Figma·Miro','Jira·Notion','코랩·주피터','FreLog'],rows:Array.from({length:7},(_,r)=>['기능 '+r,'X','일부','단일 언어','지원'])},3);md('foot',60,600,1160,60,'Figma·Miro **14%** · Jira·Notion **14%** · FreLog **100%**');}
  else{for(let i=0;i<8;i++){const x=60+(i%4)*295,y=180+Math.floor(i/4)*220;card('c'+i,x,y,275,190,i===3);block('b'+i,x+18,y+18,cols[i%7],20);text('n'+i,x+14,y+46,60,34,'0'+(i+1),18,blue);md('t'+i,x+8,y+84,255,100,`**팀 소개 ${i}**\n\nTeam End Point 프로젝트 총괄`);}}
  text('src',60,670,900,26,'출처: Asana Global Index (n=10,624) · Atlassian DevEx 2026',11,'#94a3b8');
 }
 return items;
}
const mode=process.argv[2]||'webgpu',wait=Number(process.argv[3]||20000),trace=process.argv[4];
const {browser,page}=await open(deck(),{mode,images:true});
await page.getByRole('button',{name:'맞춤'}).first().click().catch(()=>{});await page.waitForTimeout(wait);
const stat=()=>page.evaluate(()=>({scale:document.querySelector('.canvas-stage')?.parentElement?.innerText?.match(/\d+%/)?.[0],dom:document.querySelectorAll('.canvas-object').length,nodes:document.querySelector('.canvas-scene').querySelectorAll('*').length,l:[...document.querySelectorAll('.vector-layer')].map(e=>{const s=e.__agoraRenderStats;return [e.dataset.renderer,s.visibleObjects,s.texturePages,s.gpuError||''].join('/')})}));
const tel=()=>page.evaluate(()=>[...document.querySelectorAll('.vector-layer')].map(e=>e.__agoraGpuRenderer?.telemetry).filter(Boolean).map(t=>{const S=t.samples.slice(-80),a=k=>+(S.reduce((x,s)=>x+(s[k]||0),0)/Math.max(1,S.length)).toFixed(1);return [t.submitted,t.presented,t.discarded,'rt',a('roundTripMs'),'cap',a('captureMs'),'scene',a('sceneMs'),'sub',a('submitMs'),'exp',a('exportMs'),'pres',a('presentationMs')].join(' ')}));
const c={x:760,y:560};
const run=async(label,f)=>{await page.evaluate(()=>{window.__f=[];let l=performance.now();window.__on=true;window.__lt=0;try{window.__po=new PerformanceObserver(x=>{for(const e of x.getEntries())window.__lt+=e.duration});window.__po.observe({type:'longtask'})}catch{}const s=t=>{if(!window.__on)return;window.__f.push(t-l);l=t;requestAnimationFrame(s)};requestAnimationFrame(s)});await f();const o=await page.evaluate(()=>{window.__on=false;window.__po?.disconnect();const a=window.__f.slice(2),q=[...a].sort((x,y)=>x-y);return {fps:+(a.length*1000/a.reduce((x,y)=>x+y,0)).toFixed(1),p95:+q[Math.floor(q.length*.95)].toFixed(1),max:+q.at(-1).toFixed(1),late:a.filter(v=>v>25).length,longMs:Math.round(window.__lt)}});console.log(label.padEnd(10),JSON.stringify(o));return o;};
const pan=(ax,ay)=>async()=>{await page.mouse.move(c.x,c.y);await page.mouse.down({button:'middle'});for(let i=0;i<150;i++){await page.mouse.move(c.x+Math.sin(i/24)*ax,c.y+Math.sin(i/12)*ay);await page.waitForTimeout(16);}await page.mouse.up({button:'middle'});};
const zoom=(dirs)=>async()=>{await page.keyboard.down('Control');for(const d of dirs){await page.mouse.wheel(0,d*120);await page.waitForTimeout(25);}await page.keyboard.up('Control');await page.waitForTimeout(400);};
console.log(JSON.stringify(await stat()));
if(trace)await browser.startTracing(page,{path:trace,categories:['gpu','viz','cc','gpu.service','dawn','disabled-by-default-gpu.service','toplevel','skia','blink','devtools.timeline','mojom','disabled-by-default-viz.gpu_composite_time']});
await run('fit-pan',pan(400,150));
await run('zoom-in',zoom(Array(14).fill(-1)));await page.waitForTimeout(1500);
await run('slide-pan',pan(400,150));await page.waitForTimeout(1000);
await run('slide-zoom',zoom([...Array(6).fill(1),...Array(12).fill(-1),...Array(6).fill(1)]));
await run('zoom-out',zoom(Array(14).fill(1)));
if(trace)await browser.stopTracing();
console.log(JSON.stringify(await stat()),JSON.stringify(await tel()),page.errors);await browser.close();
