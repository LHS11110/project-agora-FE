import assert from 'node:assert/strict';
const {chromium}=await import(process.env.AGORA_E2E_PLAYWRIGHT_MODULE||'playwright-core');
const origin=process.env.AGORA_E2E_ORIGIN||'https://localhost:5191';
const shots=process.env.AGORA_E2E_SCREENSHOTS||'/tmp';
const browser=await chromium.launch({executablePath:'/usr/bin/google-chrome',args:['--no-sandbox',...(process.env.AGORA_E2E_HOST_RESOLVER?['--host-resolver-rules='+process.env.AGORA_E2E_HOST_RESOLVER]:[])]});
const user={email:'monitor@example.invalid',nickname:'Monitor',tag_number:1,role:'ROLE_USER',status:'ACTIVE'};
const token='eyJhbGciOiJIUzI1NiJ9.'+Buffer.from(JSON.stringify({exp:Math.floor(Date.now()/1000)+600})).toString('base64url')+'.monitor';
const policies={default:{read:true,write:true,execute:true}};
const errors=[],requests=[];
// A stand-in for the VM: the guest's 2-second samples and the host's counters.
const start=Date.now()-120000;let samples=0,vm='running';
function point(i){const t=start+i*2000,wave=Math.sin(i/5);return {t,cpu:35+25*wave,user:25+20*wave,system:8,iowait:2,steal:0,memUsed:(600+80*wave)*2**20,memCache:250*2**20,memAvailable:300*2**20,swapUsed:0,
 diskRead:(2+wave)*2**20,diskWrite:(1+wave/2)*2**20,diskReadOps:40,diskWriteOps:20,netRx:(300+200*wave)*1024,netTx:120*1024,load1:0.8,psiCpu:3+2*wave,psiMemory:0.2,psiIo:1};}
function series(since){samples+=1;const rows=[];for(let i=0;i<60+samples;i++){const p=point(i);if(since==null||p.t>since)rows.push(p);}
 return Object.fromEntries(Object.keys(point(0)).map(k=>[k,rows.map(r=>Math.round(r[k]*10)/10)]));}
const detail={uptime:5400,kernel:'6.12.0-agora',cpu:{count:2,cores:[62.5,18],load:[0.8,0.6,0.4],running:2,tasks:88,blocked:0,contextSwitches:1520,interrupts:880,forks:3.5},
 memory:{total:2048*2**20,free:300*2**20,available:900*2**20,buffers:20*2**20,cached:500*2**20,shared:10*2**20,anon:900*2**20,slab:120*2**20,reclaimable:80*2**20,dirty:2**20,writeback:0,pageTables:8*2**20,committed:1400*2**20,commitLimit:1024*2**20,swapTotal:0,swapFree:0},
 pressure:{'cpu.some':{avg10:4.2,avg60:2,avg300:1},'memory.some':{avg10:0.1,avg60:0,avg300:0},'io.some':{avg10:1.5,avg60:1,avg300:0.5}},
 filesystems:[{mount:'/',device:'/dev/vda',type:'ext4',total:20*2**30,used:6.5*2**30,available:12.5*2**30,inodes:1310720,inodesUsed:180000}],
 disks:[{name:'vda',readBytes:2*2**20,writeBytes:2**20,readOps:40,writeOps:20,util:12.5,await:0.8,inFlight:0}],
 interfaces:[{name:'eth0',state:'UP',mac:'02:00:00:00:00:01',addresses:['10.0.2.15/24'],rx:300*1024,tx:120*1024,rxTotal:3*2**30,txTotal:2**30,errors:0,dropped:0}],
 tcp:{established:7,activeOpens:120,passiveOpens:40,retransmits:3,inErrors:0,sockets:{tcp:9,udp:1}},
 workloads:[{key:'code',cpu:22,throttled:0,memory:180*2**20,memoryMax:1536*2**20,pids:6,pidsMax:128,cpuMax:2,read:0,write:4096,members:null},
  {key:'containers',cpu:30,throttled:0,memory:420*2**20,memoryMax:1536*2**20,pids:14,pidsMax:128,cpuMax:2,read:2**20,write:0,members:null},
  {key:'terminal',cpu:4,throttled:0,memory:40*2**20,memoryMax:1536*2**20,pids:3,pidsMax:128,cpuMax:2,read:0,write:0,members:1}],
 terminals:[{cpu:4,memory:40*2**20,pids:3}],
 containers:[{object:'web',name:'agora-web',cpu:28.5,memory:400*2**20,memoryMax:1536*2**20,pids:12,readBytes:5*2**20,writeBytes:2**20,network:{rxTotal:2**20,txTotal:3*2**20}}],
 processes:{count:88,threads:140,states:{S:80,R:2},byCpu:[{pid:812,name:'node',user:'container',state:'R',threads:11,memory:220*2**20,cpu:27.3},{pid:410,name:'python3',user:'agora',state:'S',threads:2,memory:90*2**20,cpu:18}],
  byMemory:[{pid:812,name:'node',user:'container',state:'R',threads:11,memory:220*2**20,cpu:27.3}]}};
let hostAt=Date.now(),usage=0;
function metrics(body){
 requests.push(body);
 hostAt+=2000;usage+=1200000;
 const host={sampledAt:hostAt,template:{key:'medium',label:'표준',vcpus:2,memoryMiB:2048,workerMemoryMiB:1536,pids:128},diskGiB:20,image:{size:20*2**30,allocated:7*2**30},
  ...(vm==='running'?{runningSeconds:5400,cgroup:{usage_usec:usage,throttled_usec:usage/20,nr_periods:hostAt/100,nr_throttled:hostAt/2000,'memory.current':1900*2**20,'memory.peak':2000*2**20,'memory.max':null},
   devices:{_disk0:{read_bytes:hostAt*100,write_bytes:hostAt*50,read_ops:hostAt/100,write_ops:hostAt/200},_net1:{rx_bytes:hostAt*20,tx_bytes:hostAt*5}}}:{})};
 if(vm!=='running')return {vm,host};
 return {vm,host,guest:{interval:2,capacity:450,now:Date.now(),series:series(body.since),...(body.detail?{detail}:{})}};
}
try{
 const caps={groups:['default'],write_groups:['default'],execute_groups:['default'],is_admin:true};
 const context=await browser.newContext({viewport:{width:1440,height:1000},locale:'ko-KR',ignoreHTTPSErrors:process.env.AGORA_E2E_INSECURE_LOCAL_TLS==='1'});
 await context.addInitScript(({token,user})=>{const f=window.fetch;window.fetch=function(input){return String(input?.url??input).includes('/api/auth/session/refresh')?Promise.resolve(new Response(JSON.stringify({accessToken:token}),{status:200,headers:{'Content-Type':'application/json'}})):f.apply(this,arguments);};localStorage.setItem('agora_user',JSON.stringify(user));},{token,user});
 const settings=()=>({canvas_name:'Monitor fixture',settings_revision:0,visibility:'private',participants:[],group_permissions:policies,can_manage:true});
 await context.route(url=>url.pathname.startsWith('/api/'),r=>{const path=new URL(r.request().url()).pathname;let data={canvas_id:999020,canvas_name:'Monitor fixture'};
  if(path==='/api/auth/me')data=user;else if(path.endsWith('/access'))data={ws_port:8002,canvas_access_token:'fixture'};else if(path.endsWith('/runtime/metrics'))data=metrics(r.request().postDataJSON());else if(path.endsWith('/settings'))data=settings();
  return r.fulfill({json:data});});
 await context.routeWebSocket(/\/wss\/port\//,ws=>{const rtc=ws.url().includes('/rtc/');
  setTimeout(()=>ws.send(JSON.stringify(rtc?{type:'rtc_ready'}:{type:'init_items',items:{},...caps,sync_protocol:2,sync_user_id:7,revision:0,accepted_count:0,rtc_canvas_connection_id:'fixture',rtc_canvas_connection_hash:'proof'})),100);
  ws.onMessage(raw=>{const data=JSON.parse(String(raw));
   // A connected canvas sends its API calls through the canvas socket (broker → Spring).
   if(data.type==='runtime_execute'&&data.action==='service'&&data.service?.path==='/runtime/metrics'){ws.send(JSON.stringify({type:'runtime_result',request_id:data.request_id,ok:true,result:metrics(data.service.body)}));return;}
   if(data.type==='rtc_join')ws.send(JSON.stringify({type:'rtc_peers',self_peer_id:'peer',peers:[]}));
  });});
 const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));
 await page.goto(origin+'/canvases/999020');await page.waitForFunction(()=>window.frelogCanvas?.read());
 await page.locator('.canvas-loading-status.is-overlay').waitFor({state:'hidden'});
 assert.equal(requests.length,0,'nothing asks the VM until the monitor opens');

 await page.getByRole('button',{name:'모니터링',exact:true}).first().click();
 const section=page.locator('.vm-section');
 await section.getByText('실행 중',{exact:true}).waitFor();
 await section.locator('.vm-template').getByText('표준 · 2 vCPU · 2 GiB · 디스크 20 GiB',{exact:false}).waitFor();
 await page.waitForFunction(()=>document.querySelectorAll('.vm-section .vm-card svg polyline').length>=6);
 assert.equal(requests[0].detail,false,'the compact view asks for the history only');
 assert.equal(requests[0].since,undefined);
 await page.waitForTimeout(2300);
 assert.ok(requests.length>=2,'the monitor polls');
 assert.equal(typeof requests[1].since,'number','later polls ask only for newer samples');
 await page.screenshot({path:`${shots}/vm-monitor-panel.png`});

 await section.getByRole('button',{name:'자세히 보기'}).click();
 const window_=page.getByRole('dialog',{name:'가상 머신 리소스 모니터'});
 await window_.waitFor();
 await page.waitForFunction(()=>document.querySelectorAll('.vm-window .vm-chart svg').length>=5);
 await window_.getByText('작업별 사용량').waitFor();
 await window_.getByRole('cell',{name:'코드 실행'}).waitFor();
 assert.ok(requests.some(r=>r.detail===true),'the detailed view asks for detail');
 await page.screenshot({path:`${shots}/vm-monitor-overview.png`});
 // Hovering a chart shows that moment's values.
 const plot=window_.locator('.vm-chart-plot').first();const box=await plot.boundingBox();
 await page.mouse.move(box.x+box.width*0.4,box.y+box.height/2);
 await window_.locator('.vm-chart-readout time').first().waitFor();

 for(const [tab,expect] of [['CPU','코어별 사용률'],['메모리','페이지 캐시'],['스토리지','/dev/vda'],['네트워크','10.0.2.15/24'],['프로세스·작업','python3']]){
  await window_.getByRole('tab',{name:tab,exact:true}).click();
  await window_.getByText(expect,{exact:false}).first().waitFor();
  await page.screenshot({path:`${shots}/vm-monitor-${tab.replace(/\W+/g,'')||'tab'}.png`});
 }
 await window_.getByRole('button',{name:'메모리 순'}).click();
 assert.equal(await window_.locator('.vm-table tbody tr').last().textContent().then(t=>t.includes('node')),true);
 assert.equal(await window_.getByText('python3').count(),0,'memory order lists its own processes');
 await window_.getByRole('tab',{name:'CPU',exact:true}).click();
 await window_.locator('.vm-facts').getByText('VMM CPU (할당 대비)').waitFor();
 const vmmCpu=await window_.locator('.vm-facts div').filter({hasText:'VMM CPU (할당 대비)'}).locator('dd').textContent();
 assert.equal(vmmCpu,'30.0%','1.2 s of CPU per 2 s on 2 vCPUs');

 // A VM that stops keeps its history and says so; the monitor never boots it.
 vm='stopped';
 await window_.locator('.vm-phase').getByText('VM 중지됨').waitFor({timeout:8000});
 await window_.getByText('모니터링은 VM을 켜거나 유지하지 않습니다',{exact:false}).waitFor();
 await page.keyboard.press('Escape');
 await window_.waitFor({state:'detached'});
 await page.screenshot({path:`${shots}/vm-monitor-stopped.png`});

 // Closing the monitoring panel stops polling.
 await page.getByRole('button',{name:'모니터링 닫기'}).first().click();
 await page.waitForTimeout(500);const count=requests.length;await page.waitForTimeout(9000);
 assert.equal(requests.length,count,'no polling once the monitor is closed');
 assert.deepEqual(errors,[]);
 console.log('PASS VM monitor: compact view, incremental polling, detailed tabs, host rates, stopped VM, stops polling');
}finally{await browser.close();}
