import test from 'node:test';
import assert from 'node:assert/strict';
import CanvasVoiceCall from '../src/canvas/voice/CanvasVoiceCall.js';

globalThis.MediaStream ||= class {constructor(tracks=[]){this.tracks=tracks;}getTracks(){return this.tracks;}getAudioTracks(){return this.tracks.filter(t=>t.kind==='audio');}getVideoTracks(){return this.tracks.filter(t=>t.kind==='video');}};
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const settle=()=>wait(5);

// Mimics the browser side of a server-offered session: remote m-lines become transceivers.
class FakePeer {
 static created=[];
 constructor(config){this.config=config;this.connectionState='new';this.iceConnectionState='new';this.transceivers=[];this.candidates=[];this.closed=false;FakePeer.created.push(this);}
 getConfiguration(){return this.config;} setConfiguration(config){this.config=config;}
 getTransceivers(){return this.transceivers;}
 async setRemoteDescription(description){
  this.remoteDescription=description;
  for(const [mid,kind] of description.mids||[]){
   if(this.transceivers.some(t=>t.mid===mid))continue;
   const sender={track:null,async replaceTrack(track){this.track=track;}};
   this.transceivers.push({mid,direction:'recvonly',sender,receiver:{track:{id:`remote-${mid}`,kind}}});
  }
  this.ontrack?.({});
 }
 async setLocalDescription(){this.localDescription={type:'answer',sdp:`answer-${this.remoteDescription.sdp}`,toJSON(){return {type:this.type,sdp:this.sdp};}};}
 async addIceCandidate(candidate){this.candidates.push(candidate);}
 close(){this.closed=true;this.connectionState='closed';}
 connect(){this.connectionState='connected';this.iceConnectionState='connected';this.onconnectionstatechange?.();}
 fail(){this.connectionState='failed';this.iceConnectionState='failed';this.onconnectionstatechange?.();}
}
const relay={ice_servers:[{urls:'turns:frelog.p-e.kr:443?transport=tcp',username:'u',credential:'c'}],expires_at:Math.floor(Date.now()/1000)+86400};
function fixture(options={}){
 FakePeer.created=[];
 const events=[],track={kind:'audio',enabled:true,stopped:false,stop(){this.stopped=true;}},stream={getTracks:()=>[track],getAudioTracks:()=>[track]};let captures=0;
 const call=new CanvasVoiceCall({send:event=>{events.push(event);return true;},media:{getUserMedia:async()=>{captures++;return stream;}},Peer:FakePeer,audio:()=>({muted:false,volume:1,paused:true,pause(){this.paused=true;},play:async function(){this.paused=false;}}),AudioContext:null,...options});
 call.handle({type:'rtc_peers',self_peer_id:'a',peers:[{peer_id:'b',nickname:'Other',tag_number:2,voice_active:true}],media_relay:relay});
 return {call,events,track,stream,captures:()=>captures};
}
// A server offer: three publish slots, then one forwarded slot per remote kind.
function offer(session='s1',peers=['b'],sdp='o1'){
 const mids=[['0','audio'],['1','video'],['2','audio']],tracks={};let next=3;
 for(const peer of peers)for(const [kind,media] of [['voice','audio'],['screen','video'],['screen_audio','audio']]){const mid=String(next++);mids.push([mid,media]);tracks[mid]={peer_id:peer,kind};}
 return {type:'sfu_signal',action:'offer',session,description:{type:'offer',sdp,mids},publish:{voice:'0',screen:'1',screen_audio:'2'},tracks};
}

test('leaving during the microphone permission prompt releases a subsequently granted stream',async()=>{
 let resolve,stopped=false;
 const call=new CanvasVoiceCall({send:()=>true,Peer:class{},media:{getUserMedia:()=>new Promise(done=>resolve=done)}});
 call.handle({type:'rtc_peers',self_peer_id:'self',peers:[]});const joining=call.join();
 assert.equal(call.snapshot.pending,true);call.leave();
 resolve({getTracks:()=>[{stop:()=>stopped=true}]});await joining;
 assert.equal(stopped,true);assert.equal(call.stream,null);assert.equal(call.snapshot.pending,false);call.close();
});

test('server offers cannot open a media connection before opting in, and legacy P2P signals are ignored',async()=>{
 const {call}=fixture();
 call.handle(offer());call.handle({type:'rtc_signal',from_peer_id:'b',action:'offer',description:{type:'offer',sdp:'x'}});await settle();
 assert.equal(FakePeer.created.length,0);assert.equal(call.server,null);call.close();
});

test('joining publishes the microphone on the server slot and answers with exactly one connection',async()=>{
 const {call,events,track}=fixture();
 try{
  await call.join();
  assert.deepEqual(events.at(-1),{type:'voice_state',active:true,muted:false,screen_sharing:false,channel:'general'});
  call.handle(offer());await settle();
  assert.equal(FakePeer.created.length,1);const pc=FakePeer.created[0];
  assert.equal(pc.config.iceTransportPolicy,'relay');assert.deepEqual(pc.config.iceServers,relay.ice_servers);assert.equal(pc.config.bundlePolicy,'max-bundle');
  const voice=pc.transceivers.find(t=>t.mid==='0'),screen=pc.transceivers.find(t=>t.mid==='1');
  assert.equal(voice.direction,'sendonly');assert.equal(voice.sender.track,track);assert.equal(screen.direction,'sendonly');assert.equal(screen.sender.track,null);
  assert.deepEqual(events.at(-1),{type:'sfu_signal',action:'answer',session:'s1',description:{type:'answer',sdp:'answer-o1'}});
  assert.equal(call.links.get('b').voiceTrack.id,'remote-3');assert.equal(call.links.get('b').screenStream.getVideoTracks()[0].id,'remote-4');
  assert.equal(call.snapshot.participants[0].status,'connecting');pc.connect();assert.equal(call.snapshot.participants[0].status,'connected');
  // Renegotiation for a newcomer reuses the same connection.
  call.handle({type:'rtc_peer_joined',peer:{peer_id:'c',nickname:'C',tag_number:3,voice_active:true}});
  call.handle(offer('s1',['b','c'],'o2'));await settle();
  assert.equal(FakePeer.created.length,1);assert.ok(call.links.has('c'));assert.equal(events.at(-1).description.sdp,'answer-o2');
  // A member the server stops forwarding is removed locally.
  call.handle(offer('s1',['c'],'o3'));await settle();
  assert.equal(call.links.has('b'),false);assert.ok(call.links.has('c'));
 }finally{call.close();}
});

test('ICE candidates carry the session and stale sessions are ignored',async()=>{
 const {call,events}=fixture();
 try{
  await call.join();call.handle(offer());await settle();const pc=FakePeer.created[0];
  pc.onicecandidate({candidate:{toJSON:()=>({candidate:'candidate:1',sdpMid:'0'})}});
  assert.deepEqual(events.at(-1),{type:'sfu_signal',action:'candidate',session:'s1',candidate:{candidate:'candidate:1',sdpMid:'0'}});
  call.handle({type:'sfu_signal',action:'candidate',session:'old',candidate:{candidate:'candidate:x'}});
  call.handle({type:'sfu_signal',action:'candidate',session:'s1',candidate:{candidate:'candidate:y'}});await settle();
  assert.deepEqual(pc.candidates.map(c=>c.candidate),['candidate:y']);
  // A new server session replaces the connection and its forwarded media.
  const before=call.links.get('b');call.handle(offer('s2'));await settle();
  assert.equal(pc.closed,true);assert.equal(FakePeer.created.length,2);assert.notEqual(call.links.get('b'),before);assert.equal(events.at(-1).session,'s2');
 }finally{call.close();}
});

test('screen sharing swaps tracks on reserved slots without renegotiating',async()=>{
 const video={kind:'video',stop(){this.stopped=true;}},screen={getTracks:()=>[video],getVideoTracks:()=>[video],getAudioTracks:()=>[]};
 const {call,events}=fixture({media:{getUserMedia:async()=>({getTracks:()=>[],getAudioTracks:()=>[]}),getDisplayMedia:async()=>screen}});
 try{
  await call.join();call.handle(offer());await settle();const pc=FakePeer.created[0],slot=pc.transceivers.find(t=>t.mid==='1');
  const answers=events.filter(e=>e.action==='answer').length;
  await call.startScreen();await settle();
  assert.equal(slot.sender.track,video);assert.equal(events.at(-1).screen_sharing,true);assert.equal(events.filter(e=>e.action==='answer').length,answers);
  call.stopScreen();await settle();assert.equal(slot.sender.track,null);assert.equal(video.stopped,true);assert.equal(events.at(-1).screen_sharing,false);
 }finally{call.close();}
});

test('leaving while screen picker is open stops late capture',async()=>{let finish;const track={stop(){this.stopped=true;}},screen={getTracks:()=>[track],getVideoTracks:()=>[track]};const {call}=fixture({media:{getUserMedia:async()=>({getTracks:()=>[],getAudioTracks:()=>[]}),getDisplayMedia:()=>new Promise(resolve=>finish=resolve)}});await call.join();const pending=call.startScreen();call.leave();finish(screen);await pending;assert.equal(track.stopped,true);assert.equal(call.snapshot.screenSharing,false);call.close();});

test('failed transport asks the server for ICE restart, then a new session, then reports failure',async()=>{
 const {call,events}=fixture({maxRetries:3});
 try{
  await call.join();call.handle(offer());await settle();const pc=FakePeer.created[0];
  pc.fail();await wait(320);
  assert.deepEqual(events.at(-1),{type:'sfu_signal',action:'restart',session:'s1',rebuild:false});
  call.requestRestart();call.requestRestart();
  assert.equal(events.at(-1).rebuild,true);
  call.requestRestart();assert.equal(call.snapshot.error,'VOICE_CONNECTION_FAILED');assert.equal(call.snapshot.participants[0].status,'failed');
  call.retry();assert.equal(call.snapshot.error,'');assert.deepEqual(events.at(-1),{type:'sfu_signal',action:'restart',session:'s1',rebuild:true});
  pc.connect();assert.equal(call.server.retries,0);assert.equal(call.snapshot.participants[0].status,'connected');
 }finally{call.close();}
});

test('recoverable signaling drops retain the call and preferences, pausing until reauthenticated',async()=>{
 const {call,events,track,stream,captures}=fixture();
 try{
  await call.join();call.handle(offer());await settle();call.mute();call.deafen();call.setPeerVolume('b',35);
  call.reconnect();
  assert.equal(call.snapshot.active,true);assert.equal(call.snapshot.reconnecting,true);assert.equal(track.stopped,false);assert.equal(track.enabled,false);
  assert.equal(FakePeer.created[0].closed,true);assert.equal(call.links.size,0);
  call.handle(offer('stale'));await settle();assert.equal(FakePeer.created.length,1,'no media before membership returns');
  call.handle({type:'rtc_peers',self_peer_id:'new-self',peers:[{peer_id:'new-peer',nickname:'Other',tag_number:2,voice_active:true}]});
  assert.equal(call.stream,stream);assert.equal(captures(),1);assert.equal(call.snapshot.reconnecting,false);assert.equal(call.snapshot.muted,true);assert.equal(call.snapshot.deafened,true);
  assert.deepEqual(events.at(-1),{type:'voice_state',active:true,muted:true,screen_sharing:false,channel:'general'});
  call.handle(offer('s2',['new-peer']));await settle();
  assert.equal(call.links.get('new-peer').audio.volume,.35);assert.equal(call.links.get('new-peer').audio.muted,true);assert.equal(call.snapshot.participants[0].volume,35);
  call.mute();assert.equal(track.enabled,true);
 }finally{call.close();}
});

test('leaving or losing permission during recovery prevents automatic rejoin and stops capture',async()=>{
 for(const action of ['leave','suspend']){
  const {call,track}=fixture();await call.join();call.reconnect();call[action]();
  call.handle({type:'rtc_peers',self_peer_id:'new-self',peers:[{peer_id:'b',voice_active:true}]});call.handle(offer());await settle();
  assert.equal(track.stopped,true);assert.equal(call.snapshot.active,false);assert.equal(call.links.size,0);assert.equal(call.server,null);call.close();
 }
});

test('recovery timeout bounds how long a paused microphone is retained',async()=>{
 const {call,track}=fixture({reconnectTimeout:15});await call.join();call.reconnect();await wait(40);
 assert.equal(track.stopped,true);assert.equal(call.snapshot.active,false);assert.equal(call.snapshot.error,'VOICE_RECONNECT_TIMEOUT');call.close();
});

test('participant volume is local, clamped, and independent of global deafen',async()=>{
 const {call,events}=fixture();try{
  await call.join();call.handle(offer());await settle();const before=events.length;call.setPeerVolume('b',25);assert.equal(call.links.get('b').audio.volume,.25);assert.equal(events.length,before);
  call.deafen();call.setPeerVolume('b',45);call.deafen();assert.equal(call.links.get('b').audio.volume,.45);assert.equal(call.links.get('b').audio.muted,false);
  call.setPeerVolume('b',-10);assert.equal(call.snapshot.participants[0].volume,0);call.setPeerVolume('b',200);assert.equal(call.snapshot.participants[0].volume,100);
  call.setPeerVolume('b',NaN);assert.equal(call.snapshot.participants[0].volume,100);
 }finally{call.close();}
});

test('Web Audio primes native remote playout while preserving exactly one audible output',async()=>{
 class Context{
  constructor(){this.state='running';this.currentTime=0;this.destination={};}
  resume(){return Promise.resolve();}close(){return Promise.resolve();}
  createMediaStreamSource(){return {connect(){},disconnect(){}};}
  createGain(){return {gain:{value:1,setTargetAtTime(value){this.value=value;}},connect(){},disconnect(){}};}
 }
 const players=[],audio=()=>{const player={muted:false,volume:1,paused:true,plays:0,play(){this.plays++;this.paused=false;return Promise.resolve();},pause(){this.paused=true;}};players.push(player);return player;};
 const {call}=fixture({AudioContext:Context,audio});
 try{
  await call.join();call.handle(offer());await settle();const player=call.links.get('b').audio;
  assert.equal(player.srcObject.getAudioTracks()[0].id,'remote-3');assert.equal(player.paused,false);assert.equal(player.muted,true);assert.equal(player.volume,0);
  call.setPeerVolume('b',35);assert.equal(call.links.get('b').gain.gain.value,.35);call.mute();assert.equal(player.muted,true);
  call.deafen();assert.equal(call.links.get('b').gain.gain.value,0);call.deafen();assert.equal(call.links.get('b').gain.gain.value,.35);assert.equal(player.volume,0);
  await call.resumeAudio();assert.ok(player.plays>=2);assert.equal(player.muted,true);assert.equal(player.volume,0);
  call.drop('b');assert.equal(player.paused,true);assert.equal(player.srcObject,null);
 }finally{call.close();}
});

test('received system volume and voice volume are independent preferences',async()=>{
 const {call}=fixture();try{
  await call.join();call.handle(offer());await settle();const link=call.links.get('b');
  assert.ok(link.systemAudio,'screen audio slot plays through its own element');
  call.setPeerSystemVolume('b',20);call.setPeerVolume('b',70);
  assert.equal(link.systemAudio.volume,.2);assert.equal(link.audio.volume,.7);assert.equal(call.snapshot.participants[0].systemVolume,20);
 }finally{call.close();}
});

test('a full WebSocket send budget retries voice state and drops signals from a replaced session',async()=>{
 let open=false;const sent=[];
 const {call}=fixture({send:event=>{if(!open)return false;sent.push(event);return true;}});
 try{
  await call.join();assert.equal(call.outbox.length,1);
  open=true;await wait(150);assert.deepEqual(sent.map(e=>e.type),['voice_state']);
  open=false;call.handle(offer());await settle();assert.equal(call.outbox.at(-1).event.action,'answer');
  call.handle(offer('s2'));await settle();open=true;await wait(150);
  assert.deepEqual(sent.slice(1).map(e=>[e.action,e.session]),[['answer','s2']]);
 }finally{call.close();}
});

test('call channels move the microphone to another SFU room without a new capture',async()=>{
 const {call,events,captures}=fixture();
 try{
  await call.join();call.handle(offer());await settle();const pc=FakePeer.created[0];
  call.setChannel('standup');
  assert.equal(pc.closed,true);assert.equal(call.links.size,0);assert.equal(call.server,null);
  assert.deepEqual(events.at(-1),{type:'voice_state',active:true,muted:false,screen_sharing:false,channel:'standup'});
  assert.equal(call.snapshot.participants.length,0,'members of other channels are not listed as call participants');
  call.handle({type:'voice_state',peer_id:'b',active:true,muted:false,channel:'standup'});
  call.handle(offer('s3'));await settle();assert.ok(call.links.has('b'));assert.equal(captures(),1);
  call.setChannel('../bad');assert.equal(call.channel,'general');
 }finally{call.close();}
});

test('server relay credentials force TURN; renewal restarts ICE from the server and loss disables joining',async()=>{
 const {call,events}=fixture();
 try{
  assert.equal(call.snapshot.ready,true);assert.ok(call.relayTimer);
  await call.join();call.handle(offer());await settle();const pc=FakePeer.created[0];
  const renewed=[{urls:'turns:frelog.p-e.kr:443?transport=tcp',username:'u2',credential:'c2'}];
  call.handle({type:'rtc_media_config',media_relay:{ice_servers:renewed,expires_at:relay.expires_at}});
  assert.deepEqual(pc.config.iceServers,renewed);assert.equal(pc.config.bundlePolicy,'max-bundle');assert.deepEqual(events.at(-1),{type:'sfu_signal',action:'restart',session:'s1',rebuild:false});
  const count=events.length;call.handle({type:'rtc_media_config',media_relay:{ice_servers:renewed,expires_at:relay.expires_at}});assert.equal(events.length,count,'unchanged credentials do not restart');
  call.handle({type:'rtc_media_config',media_relay:{ice_servers:[]}});
  assert.equal(call.snapshot.ready,false);assert.equal(call.snapshot.error,'VOICE_RELAY_UNAVAILABLE');assert.equal(pc.closed,true);
  call.handle({type:'rtc_media_config',media_relay:relay});assert.equal(call.snapshot.error,'');assert.equal(events.at(-1).type,'voice_state');
 }finally{call.close();}
});

test('voice notices play cues only while in the call and never for self',async()=>{
 const cues=[];const {call}=fixture({onCue:cue=>cues.push(cue)});
 try{
  call.handle({type:'voice_notice',event:'voice_join',peer_id:'b'});assert.deepEqual(cues,[]);
  await call.join();call.handle({type:'voice_notice',event:'voice_join',peer_id:'b'});call.handle({type:'voice_notice',event:'voice_leave',peer_id:'a'});call.handle({type:'voice_notice',event:'screen_share_start',peer_id:'b'});
  call.mute();call.deafen();call.leave();
  assert.deepEqual(cues,['voice_join','voice_join','screen_share_start','voice_mute','voice_deafen','voice_leave']);
 }finally{call.close();}
});

test('a late voice_state attaches media the server already forwards',async()=>{
 const {call}=fixture();
 try{
  await call.join();call.handle({type:'rtc_peer_joined',peer:{peer_id:'c',nickname:'C',tag_number:3,voice_active:false}});
  call.handle(offer('s1',['b','c']));await settle();assert.equal(call.links.has('c'),false);
  call.handle({type:'voice_state',peer_id:'c',active:true,muted:false,channel:'general'});
  assert.equal(call.links.get('c').voiceTrack.id,'remote-6');
  call.handle({type:'rtc_peer_left',peer_id:'c'});assert.equal(call.links.has('c'),false);
 }finally{call.close();}
});
