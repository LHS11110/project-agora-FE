// Call media goes through the broker SFU: one WebRTC connection per member,
// always offered by the server. Membership, ACL and signaling use the
// authenticated broker socket; TURN relay is still forced for the browser leg.
const PUBLISH_KINDS=['voice','screen','screen_audio'];
export default class CanvasVoiceCall {
 constructor({send,iceServers=[],iceTransportPolicy='relay',media=globalThis.navigator?.mediaDevices,Peer=globalThis.RTCPeerConnection,audio=()=>new Audio(),AudioContext=globalThis.AudioContext||globalThis.webkitAudioContext,onCue=null,reconnectTimeout=60000,disconnectDelay=4500,negotiationTimeout=15000,maxRetries=4}){
  Object.assign(this,{send,iceServers,iceTransportPolicy,media,Peer,audio,AudioContext,onCue,reconnectTimeout,disconnectDelay,negotiationTimeout,maxRetries});
  // links: remote member id -> that member's forwarded media (audio element, gain graph, screen stream).
  this.peers=new Map();this.links=new Map();this.volumes=new Map();this.systemVolumes=new Map();this.listeners=new Set();this.outbox=[];
  this.server=null;this.screenAudioVolume=100;this.channel='general';this.self='';this.stream=null;this.screenStream=null;this.screenMix=null;this.screenPending=false;this.watchingScreen=null;this.generation=0;this.muted=false;this.deafened=false;this.pending=false;this.reconnecting=false;this.closed=false;this.error='';
  this.relayTimer=null;this.reconnectTimer=null;this.signalTimer=null;this.audioContext=null;this.audioHealthTimer=null;this.emit();
 }
 subscribe=fn=>{this.listeners.add(fn);return()=>this.listeners.delete(fn);};
 getSnapshot=()=>this.snapshot;
 // Call channels split one canvas into separate calls; peers without one (older clients) are in "general".
 channelOf(peer){return typeof peer?.voice_channel==='string'&&peer.voice_channel?peer.voice_channel:'general';}
 inChannel(peer){return Boolean(peer?.voice_active)&&this.channelOf(peer)===this.channel;}
 volumeKey(peer){return peer?.nickname!=null&&peer?.tag_number!=null?`${peer.nickname}#${peer.tag_number}`:peer?.peer_id;}
 volumeFor(peer){return this.volumes.get(this.volumeKey(peer))??100;}
 sameIceServers(a=[],b=[]){return a.length===b.length&&a.every((s,i)=>{const o=b[i],u1=Array.isArray(s?.urls)?s.urls:[s?.urls],u2=Array.isArray(o?.urls)?o.urls:[o?.urls];return s?.username===o?.username&&s?.credential===o?.credential&&u1.length===u2.length&&u1.every((u,idx)=>u===u2[idx]);});}
 isTransportConnected(pc){return Boolean(pc)&&pc.connectionState==='connected'&&(pc.iceConnectionState==='connected'||pc.iceConnectionState==='completed');}
 serverStatus(){
  const server=this.server;
  if(this.reconnecting)return 'reconnecting';
  if(!server)return 'connecting';
  if(server.exhausted)return 'failed';
  if(this.isTransportConnected(server.pc))return 'connected';
  return server.recovering?'reconnecting':'connecting';
 }
 emit(){
  const status=this.serverStatus();
  this.snapshot={ready:Boolean(this.self)&&!this.closed&&this.mediaConfigured!==false,active:Boolean(this.stream),reconnecting:this.reconnecting,pending:this.pending,screenAudio:Boolean(this.screenMix),screenAudioVolume:this.screenAudioVolume,screenSharing:Boolean(this.screenStream),screenPending:this.screenPending,watchingScreen:this.watchingScreen,screenVideo:this.links.get(this.watchingScreen)?.screenStream||null,muted:this.muted,deafened:this.deafened,error:this.error,
   channel:this.channel,channelMembers:this.channelMembers(),
   participants:[...this.peers.values()].filter(p=>this.inChannel(p)).map(p=>({...p,volume:this.volumeFor(p),systemVolume:this.systemVolumes.get(this.volumeKey(p))??100,status:status==='connected'&&!this.links.get(p.peer_id)?.voiceTrack?'connecting':status}))};
  this.listeners.forEach(fn=>fn());
 }
 channelMembers(){
  const members={};const add=(channel,member)=>{(members[channel]||=[]).push(member);};
  for(const p of this.peers.values())if(p.voice_active)add(this.channelOf(p),{peer_id:p.peer_id,nickname:p.nickname,tag_number:p.tag_number,muted:Boolean(p.voice_muted),self:false});
  if(this.stream&&this.self)add(this.channel,{peer_id:this.self,self:true,muted:this.muted});
  return members;
 }
 /** Moves to another call channel, keeping the microphone if a call is active. */
 setChannel(channel,{silent=false}={}){
  const next=typeof channel==='string'&&/^[A-Za-z0-9_-]{1,96}$/.test(channel)?channel:'general';
  if(next===this.channel)return;
  this.closeServer();this.dropAllLinks();
  this.channel=next;
  // The broker moves this member to the new channel's SFU room and sends a fresh offer.
  if(this.stream){if(!silent)this.onCue?.('voice_channel_switch');this.announce();}
  this.emit();
 }
 signal(event,session=null){
  if(this.closed||!this.self)return false;
  if(!this.outbox.length&&this.send(event)===true)return true;
  const entry={event,session,expires:Date.now()+this.reconnectTimeout};
  if(event.type==='voice_state'){const index=this.outbox.findIndex(queued=>queued.event.type==='voice_state');if(index>=0){this.outbox[index]=entry;this.flushSoon();return true;}}
  if(this.outbox.length>=256)return false;
  this.outbox.push(entry);this.flushSoon();return true;
 }
 flushSoon(){
  if(this.signalTimer!==null||this.closed)return;
  this.signalTimer=setTimeout(()=>{this.signalTimer=null;
   while(this.outbox.length){
    const entry=this.outbox[0];
    if(entry.expires<Date.now()||entry.session&&this.server?.session!==entry.session){this.outbox.shift();continue;}
    if(!this.self||this.send(entry.event)!==true)break;
    this.outbox.shift();
   }
   if(this.outbox.length)this.flushSoon();
  },100);
 }
 clearSignals(){clearTimeout(this.signalTimer);this.signalTimer=null;this.outbox=[];}
 announce(){return this.signal({type:'voice_state',active:Boolean(this.stream),muted:this.muted,screen_sharing:Boolean(this.screenStream),channel:this.channel});}
 sfuSignal(action,fields={}){const server=this.server;if(!server)return false;return this.signal({type:'sfu_signal',action,session:server.session,...fields},server.session);}
 async join(channel){
  if(channel!==undefined&&!this.stream&&!this.pending)this.setChannel(channel);
  else if(channel!==undefined&&this.stream){this.setChannel(channel);return;}
  if(this.closed||this.stream||this.pending||!this.self||this.mediaConfigured===false)return;
  const generation=++this.generation;this.pending=true;this.error='';this.emit();
  try{
   if(!this.media?.getUserMedia||!this.Peer)throw Error('VOICE_MIC_FAILED');
   if(this.AudioContext&&!this.audioContext){try{this.audioContext=new this.AudioContext();this.audioContext.resume().catch(()=>{});}catch{/* Audio elements remain available as a fallback. */}}
   const stream=await this.media.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:true},video:false});
   if(generation!==this.generation||this.closed){stream.getTracks().forEach(t=>t.stop());return;}
   this.stream=stream;this.muted=false;this.deafened=false;
   this.onCue?.('voice_join');
   stream.getAudioTracks().forEach(t=>{t.onended=()=>{if(this.stream===stream)this.leave();};});
   this.audioHealthTimer=setInterval(()=>{for(const [id,link] of this.links)this.restorePeerAudio(id,link);},10000);
   this.announce();
  }catch(error){if(generation===this.generation){this.closeAudioContext();this.error=error.name==='NotAllowedError'?'VOICE_MIC_DENIED':'VOICE_MIC_FAILED';}}
  finally{if(generation===this.generation){this.pending=false;this.emit();}}
 }
 // Publishing never renegotiates: the server pre-allocates one send slot per kind.
 publishTrack(kind){
  if(kind==='voice')return this.stream?.getAudioTracks()[0]||null;
  if(kind==='screen')return this.screenStream?.getVideoTracks()[0]||null;
  return this.screenMix&&this.screenStream?this.screenMix.track:null;
 }
 updatePublished(kind){
  const server=this.server,sender=server?.publish?.[kind]?.sender;if(!sender?.replaceTrack)return;
  Promise.resolve(sender.replaceTrack(this.publishTrack(kind))).catch(()=>{if(this.server===server&&kind!=='voice'){this.error=kind==='screen_audio'?'VOICE_SCREEN_AUDIO_FAILED':'VOICE_SCREEN_FAILED';this.emit();}});
 }
 async startScreen(){
  if(!this.stream||this.screenPending||this.screenStream||!this.media?.getDisplayMedia)return;
  const generation=this.generation;this.screenPending=true;this.emit();
  try{const screen=await this.media.getDisplayMedia({video:true,audio:{echoCancellation:false,noiseSuppression:false,autoGainControl:false},systemAudio:'include'});if(generation!==this.generation||!this.stream||this.closed){screen.getTracks().forEach(t=>t.stop());return;}const track=screen.getVideoTracks()[0];if(!track){screen.getTracks().forEach(t=>t.stop());return;}this.screenStream=screen;this.onCue?.('screen_share_start');track.onended=()=>this.stopScreen();this.updatePublished('screen');this.startScreenAudio(screen);this.announce();}
  catch(error){if(error.name!=='NotAllowedError'&&generation===this.generation)this.error='VOICE_SCREEN_FAILED';}
  finally{if(generation===this.generation){this.screenPending=false;this.emit();}}
 }
 startScreenAudio(screen){
  if(!screen.getAudioTracks?.().length||!this.audioContext?.createMediaStreamDestination)return;
  try{
   const destination=this.audioContext.createMediaStreamDestination();destination.channelCount=this.stream.getAudioTracks()[0]?.getSettings?.().channelCount||1;
   const sound=this.audioContext.createMediaStreamSource(screen),compressor=this.audioContext.createDynamicsCompressor?.();
   const output=compressor||destination,gain=this.audioContext.createGain();gain.gain.value=this.screenAudioVolume/100;sound.connect(gain);gain.connect(output);compressor?.connect(destination);
   const track=destination.stream.getAudioTracks()[0];this.screenMix={destination,sound,gain,compressor,track};
   this.updatePublished('screen_audio');
   this.audioContext.resume().catch(()=>{});
   for(const audio of screen.getAudioTracks())audio.onended=()=>{if(this.screenStream===screen){this.stopScreenAudio();this.emit();}};
  }catch{this.stopScreenAudio();}
 }
 setScreenAudioVolume(value){
  const number=Number(value);if(!Number.isFinite(number))return;
  this.screenAudioVolume=Math.max(0,Math.min(100,Math.round(number)));
  this.screenMix?.gain.gain.setTargetAtTime(this.screenAudioVolume/100,this.audioContext.currentTime,.015);this.emit();
 }
 stopScreenAudio(){
  const mix=this.screenMix;if(!mix)return;this.screenMix=null;
  this.updatePublished('screen_audio');
  mix.sound.disconnect();mix.gain.disconnect();mix.compressor?.disconnect();mix.track.stop();
 }
 watchScreen(id){this.watchingScreen=id;this.emit();}
 stopScreen({silent=false,broadcast=true}={}){const screen=this.screenStream;if(!screen)return;this.screenStream=null;this.stopScreenAudio();this.updatePublished('screen');screen.getTracks().forEach(t=>{t.onended=null;t.stop();});if(broadcast)this.announce();if(!silent&&this.stream)this.onCue?.('screen_share_stop');this.emit();}
 mute(){if(!this.stream)return;this.muted=!this.muted;this.applyAudioState();this.announce();this.onCue?.(this.muted?'voice_mute':'voice_unmute');this.emit();}
 deafen(){this.deafened=!this.deafened;this.applyAudioState();if(this.stream)this.onCue?.(this.deafened?'voice_deafen':'voice_undeafen');this.emit();}
 applyAudioState(){
  const paused=this.reconnecting;
  if(this.screenMix)this.screenMix.track.enabled=!paused;
  this.stream?.getAudioTracks().forEach(t=>t.enabled=!this.muted&&!paused);
  for(const [id,link]of this.links){const vol=this.volumeFor(this.peers.get(id));link.audio.muted=Boolean(link.gain)||this.deafened||paused;link.audio.volume=link.gain?0:vol/100;this.applyGain(link,vol);this.applySystemGain(id,link);}
 }
 setPeerVolume(peerId,value){
  const peer=this.peers.get(peerId),number=Number(value);if(!peer||!Number.isFinite(number))return;
  const volume=Math.max(0,Math.min(100,Math.round(number))),key=this.volumeKey(peer);this.volumes.set(key,volume);
  for(const [id,link]of this.links)if(this.volumeKey(this.peers.get(id))===key){link.audio.volume=link.gain?0:volume/100;this.applyGain(link,volume);}
  this.emit();
 }
 applyGain(link,volume){if(link.gain){const value=this.deafened||this.reconnecting?0:volume/100;link.gain.gain.setTargetAtTime(value,this.audioContext.currentTime,.01);}}
 setPeerSystemVolume(id,value){
  const peer=this.peers.get(id),number=Number(value);if(!peer||!Number.isFinite(number))return;
  this.systemVolumes.set(this.volumeKey(peer),Math.max(0,Math.min(100,Math.round(number))));
  const link=this.links.get(id);if(link)this.applySystemGain(id,link);this.emit();
 }
 applySystemGain(id,link){
  const volume=this.systemVolumes.get(this.volumeKey(this.peers.get(id)))??100,value=this.deafened||this.reconnecting?0:volume/100;
  if(link.systemGain){link.systemAudio.muted=true;link.systemAudio.volume=0;link.systemGain.gain.setTargetAtTime(value,this.audioContext.currentTime,.01);}
  else if(link.systemAudio){link.systemAudio.muted=this.deafened||this.reconnecting;link.systemAudio.volume=value;}
 }
 currentLink(id,link){return !this.closed&&Boolean(this.self)&&this.links.get(id)===link;}
 linkFor(id){
  let link=this.links.get(id);
  if(!link){const audio=this.audio();audio.autoplay=true;audio.muted=this.deafened;audio.volume=this.volumeFor(this.peers.get(id))/100;link={audio};this.links.set(id,link);}
  return link;
 }
 receiveVoice(id,track){
  const link=this.linkFor(id),stream=new MediaStream([track]),audio=link.audio;
  link.voiceTrack=track;track.onunmute=()=>{if(this.currentLink(id,link))this.restorePeerAudio(id,link);};
  audio.srcObject=stream;link.source?.disconnect();link.gain?.disconnect();link.source=null;link.gain=null;
  if(this.audioContext){
   try{
    // Start the media-element playout consumer as well: some browsers receive RTP
    // without decoding it when a remote stream is connected only to Web Audio.
    // Keep this element silent; the gain graph remains the sole audible output.
    audio.muted=true;audio.volume=0;
    audio.play().catch(()=>{if(this.currentLink(id,link)){this.error='VOICE_PLAY_BLOCKED';this.emit();}});
    link.source=this.audioContext.createMediaStreamSource(stream);link.gain=this.audioContext.createGain();
    link.gain.gain.value=this.deafened||this.reconnecting?0:this.volumeFor(this.peers.get(id))/100;link.source.connect(link.gain);link.gain.connect(this.audioContext.destination);
    const context=this.audioContext;if(context.state!=='running'){this.error='VOICE_PLAY_BLOCKED';}
    context.resume().then(()=>{if(this.currentLink(id,link)&&context.state==='running'&&this.error==='VOICE_PLAY_BLOCKED'){this.error='';this.emit();}}).catch(()=>{if(this.currentLink(id,link)){this.error='VOICE_PLAY_BLOCKED';this.emit();}});
    this.emit();return;
   }catch{link.source?.disconnect();link.gain?.disconnect();link.source=null;link.gain=null;}
  }
  audio.muted=this.deafened||this.reconnecting;audio.volume=this.volumeFor(this.peers.get(id))/100;audio.play().catch(()=>{if(this.currentLink(id,link)){this.error='VOICE_PLAY_BLOCKED';this.emit();}});
  this.emit();
 }
 receiveScreen(id,track){
  const link=this.linkFor(id);link.screenStream=new MediaStream([track]);
  track.onended=()=>{if(this.currentLink(id,link)&&link.screenStream?.getVideoTracks()[0]===track){link.screenStream=null;this.emit();}};
  this.emit();
 }
 receiveSystemAudio(id,track){
  const link=this.linkFor(id),stream=new MediaStream([track]);link.systemTrack=track;link.systemSource?.disconnect();link.systemGain?.disconnect();link.systemSource=null;link.systemGain=null;
  link.systemAudio ||= this.audio();link.systemAudio.srcObject=stream;link.systemAudio.autoplay=true;
  try{if(this.audioContext){link.systemSource=this.audioContext.createMediaStreamSource(stream);link.systemGain=this.audioContext.createGain();link.systemSource.connect(link.systemGain);link.systemGain.connect(this.audioContext.destination);}}catch{link.systemSource?.disconnect();link.systemGain?.disconnect();link.systemSource=null;link.systemGain=null;}
  this.applySystemGain(id,link);link.systemAudio.play().catch(()=>{if(this.currentLink(id,link)){this.error='VOICE_PLAY_BLOCKED';this.emit();}});
  track.onunmute=()=>{if(this.currentLink(id,link))link.systemAudio.play().catch(()=>{});};
 }
 restorePeerAudio(id,link){
  if(!this.currentLink(id,link)||!link.audio.srcObject)return;
  const context=this.audioContext;
  this.applyAudioState();
  if(link.systemAudio?.srcObject&&link.systemAudio.paused)link.systemAudio.play().catch(()=>{});
  if(link.audio.paused)link.audio.play().catch(()=>{if(this.currentLink(id,link)){this.error='VOICE_PLAY_BLOCKED';this.emit();}});
  if(context&&context.state!=='running')context.resume().then(()=>{if(this.currentLink(id,link)&&context.state==='running'&&this.error==='VOICE_PLAY_BLOCKED'){this.error='';this.emit();}}).catch(()=>{if(this.currentLink(id,link)){this.error='VOICE_PLAY_BLOCKED';this.emit();}});
 }
 closeAudioContext(){const context=this.audioContext;this.audioContext=null;if(context)context.close().catch(()=>{});}
 drop(id){
  const link=this.links.get(id);if(!link)return;this.links.delete(id);
  if(link.voiceTrack)link.voiceTrack.onunmute=null;if(link.systemTrack)link.systemTrack.onunmute=null;
  link.systemSource?.disconnect();link.systemGain?.disconnect();if(link.systemAudio){link.systemAudio.pause();link.systemAudio.srcObject=null;}
  link.audio.pause();link.audio.srcObject=null;link.source?.disconnect();link.gain?.disconnect();
  if(this.watchingScreen===id&&!this.peers.get(id)?.screen_sharing)this.watchingScreen=null;
 }
 dropAllLinks(){for(const id of [...this.links.keys()])this.drop(id);}
 closeServer(){
  const server=this.server;if(!server)return;this.server=null;
  clearTimeout(server.timer);clearTimeout(server.repairTimer);
  for(const event of ['onicecandidate','ontrack','onconnectionstatechange','oniceconnectionstatechange'])server.pc[event]=null;
  try{server.pc.close();}catch{/* Already closed. */}
 }
 leave({silent=false}={}){
  const wasActive=Boolean(this.stream);
  clearInterval(this.audioHealthTimer);this.audioHealthTimer=null;this.stopScreen({silent:true,broadcast:false});this.watchingScreen=null;this.screenPending=false;++this.generation;clearTimeout(this.reconnectTimer);this.reconnectTimer=null;this.pending=false;this.reconnecting=false;
  const stream=this.stream;this.stream=null;stream?.getTracks().forEach(t=>{t.onended=null;t.stop();});
  this.closeServer();this.dropAllLinks();this.muted=false;this.deafened=false;this.closeAudioContext();this.clearSignals();this.announce();
  if(wasActive&&!silent)this.onCue?.('voice_leave');
  this.emit();
 }
 // A recoverable broker outage pauses media until authenticated membership returns.
 // The broker ends the SFU session with the socket, so a fresh offer follows rejoin.
 reconnect(){
  if(this.closed)return;
  this.self='';this.clearSignals();this.closeServer();this.dropAllLinks();
  if(this.pending){++this.generation;this.pending=false;if(!this.stream)this.closeAudioContext();}
  this.reconnecting=Boolean(this.stream);this.applyAudioState();
  if(this.stream&&this.reconnectTimer===null)this.reconnectTimer=setTimeout(()=>{this.leave();this.error='VOICE_RECONNECT_TIMEOUT';this.emit();},this.reconnectTimeout);
  this.emit();
 }
 // Revocation, navigation and explicit disconnects must end capture immediately.
 suspend(){this.self='';this.leave();this.peers.clear();this.emit();}
 resume(){this.closed=false;}
 close(){clearTimeout(this.relayTimer);this.relayTimer=null;this.leave({silent:true});this.closed=true;this.self='';this.peers.clear();this.clearSignals();this.emit();this.listeners.clear();}
 enqueue(server,operation){
  server.serial=server.serial.then(async()=>{if(this.server===server)await operation();}).catch(()=>{if(this.server===server)this.requestRestart(true);});
 }
 // The server is the offerer, so recovery is requested from it: ICE restart first, then a new session.
 requestRestart(rebuild=false){
  const server=this.server;if(!server||!this.stream||this.closed)return;
  clearTimeout(server.repairTimer);server.repairTimer=null;
  server.retries++;
  if(server.retries>this.maxRetries){server.recovering=false;server.exhausted=true;this.error='VOICE_CONNECTION_FAILED';this.emit();return;}
  server.recovering=true;
  this.sfuSignal('restart',{rebuild:rebuild||server.retries>2});
  this.armTimeout(server);this.emit();
 }
 armTimeout(server){
  clearTimeout(server.timer);server.timer=setTimeout(()=>{if(this.server===server&&!this.isTransportConnected(server.pc))this.requestRestart();},this.negotiationTimeout);
 }
 scheduleRepair(server,delay){
  if(this.server!==server||server.repairTimer!==null)return;
  server.recovering=true;server.repairTimer=setTimeout(()=>{server.repairTimer=null;if(this.server===server&&!this.isTransportConnected(server.pc))this.requestRestart();},delay);this.emit();
 }
 retry(){
  if(!this.self||!this.stream)return;this.error='';
  if(this.server){this.server.retries=0;this.server.exhausted=false;if(!this.isTransportConnected(this.server.pc))this.requestRestart(true);}
  else this.announce();
  this.emit();
 }
 openServer(session){
  let pc;try{pc=new this.Peer({iceServers:this.iceServers,iceTransportPolicy:this.iceTransportPolicy,bundlePolicy:'max-bundle',rtcpMuxPolicy:'require'});}catch{this.error='VOICE_CONNECTION_FAILED';this.emit();return null;}
  const server={pc,session,tracks:{},publish:{},candidates:[],serial:Promise.resolve(),timer:null,repairTimer:null,retries:0,exhausted:false,recovering:false};
  this.server=server;
  pc.onicecandidate=event=>{if(event.candidate&&this.server===server)this.sfuSignal('candidate',{candidate:event.candidate.toJSON()});};
  pc.ontrack=()=>this.attachTracks(server);
  const changed=()=>{
   if(this.server!==server)return;
   if(this.isTransportConnected(pc)){
    clearTimeout(server.timer);clearTimeout(server.repairTimer);server.timer=null;server.repairTimer=null;
    server.recovering=false;server.retries=0;server.exhausted=false;
    if(this.error==='VOICE_CONNECTION_FAILED')this.error='';
    for(const [id,link]of this.links)this.restorePeerAudio(id,link);
   }
   else if(pc.connectionState==='failed'||pc.iceConnectionState==='failed')this.scheduleRepair(server,300);
   else if(pc.connectionState==='disconnected'||pc.iceConnectionState==='disconnected')this.scheduleRepair(server,this.disconnectDelay);
   this.emit();
  };
  pc.onconnectionstatechange=changed;pc.oniceconnectionstatechange=changed;
  this.armTimeout(server);
  return server;
 }
 receiveOffer(event){
  if(!this.stream||!this.self||this.reconnecting)return;
  if(event.description?.type!=='offer'||typeof event.description.sdp!=='string'||typeof event.session!=='string')return;
  let server=this.server;
  if(server?.session!==event.session){this.closeServer();this.dropAllLinks();server=this.openServer(event.session);if(!server)return;}
  this.enqueue(server,async()=>{
   const pc=server.pc,tracks={};
   for(const [mid,info]of Object.entries(event.tracks||{}))if(typeof info?.peer_id==='string'&&['voice','screen','screen_audio'].includes(info.kind))tracks[mid]=info;
   server.tracks=tracks; // Known before setRemoteDescription so ontrack can place each track.
   await pc.setRemoteDescription(event.description);
   const transceivers=pc.getTransceivers();
   for(const kind of PUBLISH_KINDS){
    const mid=event.publish?.[kind],transceiver=mid!=null&&transceivers.find(t=>t.mid===mid);
    if(!transceiver)continue;
    transceiver.direction='sendonly';server.publish[kind]=transceiver;
    await transceiver.sender.replaceTrack(this.publishTrack(kind));
   }
   this.attachTracks(server);
   const pending=server.candidates;server.candidates=[];
   for(const candidate of pending){try{await pc.addIceCandidate(candidate);}catch{/* Stale candidate. */}}
   await pc.setLocalDescription();
   if(this.server===server)this.sfuSignal('answer',{description:pc.localDescription.toJSON()});
   // Members whose tracks the server no longer forwards have left this call.
   const forwarded=new Set(Object.values(tracks).map(info=>info.peer_id));
   for(const id of [...this.links.keys()])if(!forwarded.has(id))this.drop(id);
   this.emit();
  });
 }
 // The server's mid map, not stream ids, says whose media each receiver carries.
 attachTracks(server){
  if(!server||this.server!==server)return;
  for(const transceiver of server.pc.getTransceivers?.()||[]){
   const info=server.tracks[transceiver.mid],track=transceiver.receiver?.track;
   if(!info||!track||transceiver.stopped||transceiver.currentDirection==='stopped')continue;
   const peer=this.peers.get(info.peer_id);if(peer&&!this.inChannel(peer))continue;
   const link=this.links.get(info.peer_id),current=info.kind==='voice'?link?.voiceTrack:info.kind==='screen'?link?.screenStream?.getVideoTracks()[0]:link?.systemTrack;
   if(current===track)continue;
   if(info.kind==='voice')this.receiveVoice(info.peer_id,track);
   else if(info.kind==='screen')this.receiveScreen(info.peer_id,track);
   else this.receiveSystemAudio(info.peer_id,track);
  }
 }
 receiveCandidate(event){
  const server=this.server,candidate=event.candidate;
  if(!server||server.session!==event.session||typeof candidate?.candidate!=='string')return;
  this.enqueue(server,async()=>{
   if(!server.pc.remoteDescription){server.candidates.push(candidate);if(server.candidates.length>256)server.candidates.shift();return;}
   try{await server.pc.addIceCandidate(candidate);}catch{/* Candidate from a replaced ICE generation. */}
  });
 }
 scheduleRelayRefresh(delay){
  clearTimeout(this.relayTimer);
  this.relayTimer=setTimeout(()=>{
   this.relayTimer=null;
   if(this.closed||!this.self)return;
   this.scheduleRelayRefresh(15000);
   this.signal({type:'rtc_media_config'});
  },delay);
 }
 applyRelay(config){
  if(!config)return;
  const servers=Array.isArray(config.ice_servers)?config.ice_servers:[];
  const valid=servers.length>0&&servers.every(server=>typeof server.username==='string'&&typeof server.credential==='string'&&(Array.isArray(server.urls)?server.urls:[server.urls]).every(url=>typeof url==='string'&&url.startsWith('turns:')));
  const unchanged=valid&&this.mediaConfigured===true&&this.sameIceServers(this.iceServers,servers);
  this.mediaConfigured=valid;this.iceTransportPolicy='relay';this.iceServers=valid?servers:[];
  clearTimeout(this.relayTimer);this.relayTimer=null;
  if(!valid){this.closeServer();this.dropAllLinks();this.error='VOICE_RELAY_UNAVAILABLE';this.scheduleRelayRefresh(15000);this.emit();return;}
  if(this.error==='VOICE_RELAY_UNAVAILABLE'){this.error='';if(this.stream&&!this.server)this.announce();}
  // Renewed TURN credentials take effect through a server-offered ICE restart.
  if(!unchanged&&this.server){try{this.server.pc.setConfiguration({...this.server.pc.getConfiguration(),iceServers:servers,iceTransportPolicy:'relay'});this.sfuSignal('restart',{rebuild:false});}catch{this.requestRestart(true);}}
  const remaining=Number(config.expires_at)*1000-Date.now()-300000;
  this.scheduleRelayRefresh(Math.max(60000,Math.min(43200000,Number.isFinite(remaining)?remaining:43200000)));
  this.emit();
 }
 handle(event){
  if(this.closed)return;
  if(event.type==='rtc_peers'){
   if(typeof event.self_peer_id!=='string'||!event.self_peer_id)return;
   const membershipChanged=this.self!==event.self_peer_id;
   if(membershipChanged){this.closeServer();this.dropAllLinks();}
   this.applyRelay(event.media_relay);
   this.self=event.self_peer_id;this.peers=new Map((Array.isArray(event.peers)?event.peers:[]).map(p=>[p.peer_id,p]));
   clearTimeout(this.reconnectTimer);this.reconnectTimer=null;this.reconnecting=false;this.applyAudioState();
   for(const id of [...this.links.keys()])if(!this.inChannel(this.peers.get(id)))this.drop(id);
   this.attachTracks(this.server);
   if(membershipChanged&&this.stream)this.announce();
   this.emit();
  }else if(event.type==='rtc_media_config')this.applyRelay(event.media_relay);
  else if(event.type==='rtc_peer_joined'){this.peers.set(event.peer.peer_id,event.peer);this.emit();}
  else if(event.type==='rtc_peer_left'){this.drop(event.peer_id);this.peers.delete(event.peer_id);if(this.watchingScreen===event.peer_id)this.watchingScreen=null;this.emit();}
  else if(event.type==='voice_state'){
   const peer=this.peers.get(event.peer_id);if(!peer)return;
   Object.assign(peer,{voice_active:event.active,voice_muted:event.muted,screen_sharing:event.active&&event.screen_sharing===true,voice_channel:typeof event.channel==='string'&&event.channel?event.channel:'general'});
   if(!this.inChannel(peer))this.drop(event.peer_id);else this.attachTracks(this.server);
   if(!peer.screen_sharing&&this.watchingScreen===event.peer_id)this.watchingScreen=null;this.emit();
  }else if(event.type==='voice_notice'){
   const cue=event.event||event.cue;
   if(!this.stream||this.reconnecting||event.peer_id===this.self)return;
   if(['voice_join','voice_leave','screen_share_start','screen_share_stop'].includes(cue))this.onCue?.(cue);
  }else if(event.type==='sfu_signal'){
   if(event.action==='offer')this.receiveOffer(event);
   else if(event.action==='candidate')this.receiveCandidate(event);
  }
 }
 async resumeAudio(){
  const generation=this.generation,tasks=[];this.applyAudioState();if(this.audioContext)tasks.push(this.audioContext.resume());for(const link of this.links.values())if(link.audio.srcObject)tasks.push(link.audio.play());
  const results=await Promise.allSettled(tasks);if(this.closed||generation!==this.generation)return;this.error=results.some(result=>result.status==='rejected')?'VOICE_PLAY_BLOCKED':'';this.emit();
 }
}
