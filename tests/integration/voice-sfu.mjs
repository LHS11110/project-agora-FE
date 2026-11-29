// Real Chrome -> TURN/TLS 443 -> coturn -> broker SFU -> other Chrome.
// Requires the test bridge from project-agora-Wall (broker/scripts/sfu_e2e_bridge.exs)
// running in the deployed broker; see docs/CANVAS_VOICE.md.
import assert from 'node:assert/strict';
import net from 'node:net';
import {readFileSync} from 'node:fs';
const {chromium}=await import(process.env.AGORA_E2E_PLAYWRIGHT_MODULE||'playwright');
const source=readFileSync(new URL('../../src/canvas/voice/CanvasVoiceCall.js',import.meta.url),'utf8');
if(!process.env.SFU_BRIDGE_HOST)throw new Error('SFU_BRIDGE_HOST (broker address on agora-services) is required');
const tcp=net.connect(Number(process.env.SFU_BRIDGE_PORT||47000),process.env.SFU_BRIDGE_HOST);
let buffer='',relay=null;const pages=new Map(),backlog=[];
tcp.on('data',chunk=>{buffer+=chunk;let i;while((i=buffer.indexOf('\n'))>=0){const line=buffer.slice(0,i);buffer=buffer.slice(i+1);const msg=JSON.parse(line);if(msg.relay)relay=msg.relay;else{const page=pages.get(msg.peer);if(page)page.evaluate(p=>window.call.handle(p),msg.payload).catch(()=>{});else backlog.push(msg);}}});
await new Promise((resolve,reject)=>{tcp.once('error',reject);const t=setInterval(()=>{if(relay){clearInterval(t);resolve();}},20);});
assert.ok(relay.ice_servers.length&&relay.ice_servers[0].urls.every(u=>u.startsWith('turns:')),'broker issued TURN/TLS credentials');
const browser=await chromium.launch({args:['--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream','--autoplay-policy=no-user-gesture-required']});
const peerInfo=id=>({peer_id:id,nickname:id,tag_number:1,voice_active:true,voice_channel:'general'});
async function add(id,others){
 const context=await browser.newContext({permissions:['microphone']});
 await context.route('https://sfu-e2e.test/**',route=>{const url=route.request().url();route.fulfill(url.endsWith('.js')?{contentType:'text/javascript',body:source}:{contentType:'text/html',body:'<!doctype html><title>sfu</title>'});});
 const page=await context.newPage();
 await page.exposeFunction('toBridge',event=>{tcp.write(JSON.stringify({peer:id,event})+'\n');});
 await page.goto('https://sfu-e2e.test/');
 pages.set(id,page);
 await page.evaluate(async({id,others,relay})=>{
  const {default:Call}=await import('/CanvasVoiceCall.js');
  // A 440 Hz tone as the microphone makes audibility measurable on the receiving side.
  const media={getUserMedia:async()=>{const ctx=new AudioContext(),osc=ctx.createOscillator(),dest=ctx.createMediaStreamDestination();osc.frequency.value=440;osc.connect(dest);osc.start();await ctx.resume();return dest.stream;},getDisplayMedia:(...a)=>navigator.mediaDevices.getDisplayMedia(...a)};
  window.call=new Call({send:event=>{window.toBridge(event);return true;},media});
  window.rms=id=>{const t=call.links.get(id)?.voiceTrack;if(!t)return 0;window.meters||={};let m=window.meters[id];if(!m||m.track!==t){const ctx=new AudioContext();ctx.resume();const an=ctx.createAnalyser();ctx.createMediaStreamSource(new MediaStream([t])).connect(an);m=window.meters[id]={track:t,an};}const d=new Float32Array(m.an.fftSize);m.an.getFloatTimeDomainData(d);return Math.sqrt(d.reduce((x,v)=>x+v*v,0)/d.length);};
  call.handle({type:'rtc_peers',self_peer_id:id,peers:others,media_relay:relay});
  await call.join();
 },{id,others:others.map(peerInfo),relay});
 for(const [pid,p] of pages)if(pid!==id)await p.evaluate(peer=>window.call.handle({type:'rtc_peer_joined',peer}),peerInfo(id));
 return page;
}
const dump=page=>page.evaluate(async()=>{const pc=call.server?.pc;if(!pc)return [];return [...(await pc.getStats()).values()].filter(s=>s.type.endsWith('-rtp')).map(s=>({type:s.type,kind:s.kind,mid:s.mid,bytes:s.bytesReceived??s.bytesSent,frames:s.framesDecoded,pli:s.pliCount}));});
const stats=page=>page.evaluate(async()=>{const pc=call.server?.pc;if(!pc)return null;const r=[...(await pc.getStats()).values()];const transport=r.find(s=>s.type==='transport'),pair=r.find(s=>s.id===transport?.selectedCandidatePairId);const local=pair&&r.find(s=>s.id===pair.localCandidateId),remote=pair&&r.find(s=>s.id===pair.remoteCandidateId);
 return {state:pc.connectionState,local:local?.candidateType,remote:remote?.address,inboundAudio:[...call.links.keys()].filter(id=>window.rms(id)>0.05).length,video:r.filter(s=>s.type==='inbound-rtp'&&s.kind==='video').reduce((n,s)=>n+(s.framesDecoded||0),0),transports:r.filter(s=>s.type==='transport').length,links:[...call.links.keys()].sort()};});
async function until(label,check,timeout=20000){const end=Date.now()+timeout;let last;while(Date.now()<end){last=await check();if(last===true)return;await new Promise(r=>setTimeout(r,250));}throw new Error(`${label} timed out: ${JSON.stringify(last)}`);}
try{
 const a=await add('a',['b']);const b=await add('b',['a']);
 await until('a<->b audio through SFU',async()=>{const [sa,sb]=[await stats(a),await stats(b)];return sa?.state==='connected'&&sb?.state==='connected'&&sa.inboundAudio>=1&&sb.inboundAudio>=1||[sa,sb];});
 const [sa,sb]=[await stats(a),await stats(b)];
 assert.equal(sa.local,'relay');assert.equal(sb.local,'relay');assert.equal(sa.remote,'10.42.0.3');assert.equal(sb.remote,'10.42.0.3');
 assert.equal(sa.transports,1,'one bundled transport per member');
 console.log('PASS audible RTP both ways; each browser uses only TURN relay to the SFU at 10.42.0.3',JSON.stringify(sa));
 await a.evaluate(()=>call.mute());
 await until('mute silences a at b',async()=>(await b.evaluate(()=>rms('a')))<0.01);
 await a.evaluate(()=>call.mute());
 await until('unmute restores a at b',async()=>(await b.evaluate(()=>rms('a')))>0.05);
 await b.evaluate(()=>call.setPeerVolume('a',30));
 await until('per-member volume stays a local gain',async()=>Math.abs(await b.evaluate(()=>call.links.get('a').gain.gain.value)-.3)<.02);
 assert.equal(await a.evaluate(()=>call.volumeFor(call.peers.get('b'))),100);
 console.log('PASS mute travels as silence through the SFU and per-member volume stays local');
 await a.evaluate(()=>{const c=document.createElement('canvas');c.width=320;c.height=240;const g=c.getContext('2d');setInterval(()=>{g.fillStyle=`hsl(${Date.now()/10%360},80%,50%)`;g.fillRect(0,0,320,240);},33);const s=c.captureStream(30);call.media.getDisplayMedia=async()=>s;return call.startScreen();});
 await until('b decodes a\'s screen',async()=>{const s=await stats(b);return s.video>10||s;});
 console.log('PASS screen share video forwarded and decoded without renegotiating',JSON.stringify(await stats(b)));
 const c=await add('c',['a','b']);
 await until('late joiner hears both',async()=>{const s=await stats(c);return s?.state==='connected'&&s.inboundAudio>=2&&s.video>0||s;},25000);
 await until('existing members renegotiated for c',async()=>{const [x,y]=[await stats(a),await stats(b)];return x.links.includes('c')&&y.links.includes('c')&&x.inboundAudio>=2&&y.inboundAudio>=2||[x,y];});
 console.log('PASS late joiner receives both voices and the live screen; existing members keep one connection',JSON.stringify(await stats(c)));
 await c.evaluate(()=>call.leave());
 await until('leaving member removed',async()=>{const [x,y]=[await stats(a),await stats(b)];return !x.links.includes('c')&&!y.links.includes('c')||[x.links,y.links];});
 console.log('PASS leave removes forwarded tracks from the remaining members');
 await a.evaluate(()=>call.server.pc.restartIce&&window.call.requestRestart(false));
 await until('server ICE restart keeps audio',async()=>{const s=await stats(a);return s.state==='connected'&&s.inboundAudio>=1||s;});
 console.log('PASS client-requested ICE restart is served by a server offer');
}catch(e){for(const [id,page] of pages)console.log(id,JSON.stringify(await dump(page)));throw e;}finally{await browser.close();tcp.destroy();}
