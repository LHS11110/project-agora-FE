import { verifyBitmapRendererAlpha } from '../deviceProfile.js';

const MARGIN=192,INTERACTIVE_FRAME_MS=120,
// A frame is asked for this long (screen px) before the reprojected one shows its edge.
EDGE_LOOKAHEAD=64,
// Zooming out uncovers new area on every side faster than frames arrive, so frames
// drawn meanwhile cover this much more of the view (at fewer pixels per unit).
ZOOM_OUT_MARGIN=.35,
// Whole textures (atlas pages, large rasters) are limited to 8 a frame; an atlas
// slot is far smaller, so a burst of those may carry 64.
MAX_UPLOAD_COST=64,TEXTURE_COST=8,MAX_UPLOAD_PIXELS_PER_FRAME=4_000_000,MAX_MESH_POINTS_PER_FRAME=6000,MESH_WASTE_LIMIT=.6;
// Per move group: offset x, y, scale, opacity, then one turn for each (lib.rs MOVE_GROUPS).
const MOVE_GROUPS=64;
const restingGroups=()=>{const groups=new Float32Array(MOVE_GROUPS*5);for(let i=0;i<MOVE_GROUPS;i++){groups[i*4+2]=1;groups[i*4+3]=1;}return groups;};
const RESTING_GROUPS=restingGroups();
/** Bounded GPU command worker. Main-thread presentation reprojects cached pixels
 * immediately, keeping editable DOM and the asynchronous GPU frame aligned. */
export default class WorkerGpuRenderer {
  static create(canvas,width,height,preferWebgl=false){
    const start=forceWebgl=>{
      const app=new WorkerGpuRenderer(canvas,width,height);
      return GpuWorkerHost.acquire(app,forceWebgl).then(host=>{
        try{
          app.context=canvas.getContext('bitmaprenderer',{alpha:true});
          if(!app.context)throw Error('Bitmap presentation unavailable');
          Object.assign(app,{host,backend:host.backend,adapter:host.adapter,contextAttributes:host.contextAttributes});
          return app;
        }catch(error){app.destroy();throw error;}
      },error=>{app.destroy();throw error;});
    };
    return start(Boolean(preferWebgl)).catch(error=>{
      if(!preferWebgl&&/GPU_BITMAP_RENDERER_OPAQUE/.test(String(error))){
        return start(true);
      }
      throw error;
    });
  }
  constructor(canvas,width,height){
    Object.assign(this,{canvas,layer:++GpuWorkerHost.nextLayer,pixelWidth:Math.max(1,Math.round(width)),pixelHeight:Math.max(1,Math.round(height)),threaded:true,hasFrame:false,version:0,seq:0,inFlight:false,preparing:false,needsFrame:false,disposed:false});
    this.telemetry={submitted:0,completed:0,presented:0,discarded:0,maxPending:0,samples:[]};
    this.uploads=new Map();this.removed=new Set();this.meshes=new Map();this.removedMeshes=new Set();this.offsets=restingGroups();
    canvas.className='vector-gpu-worker-surface';
    Object.assign(canvas.style,{inset:'auto',left:'0',top:'0',transformOrigin:'0 0'});
  }
  backend_kind(){return this.backend;}
  adapter_name(){return this.adapter;}
  width(){return this.pixelWidth;}
  height(){return this.pixelHeight;}
  resize(width,height){this.pixelWidth=Math.max(1,Math.round(width));this.pixelHeight=Math.max(1,Math.round(height));}
  upload_canvas_texture(id,canvas,width,height){if(this.disposed)return false;this.removed.delete(id);this.uploads.set(id,{id,canvas,width,height});return true;}
  remove_texture(id){this.uploads.delete(id);for(const [key,upload] of this.uploads)if(upload.id===id)this.uploads.delete(key);this.removed.add(id);}
  /** Upload `canvas` (plus a 2px transparent gutter) into texture `id` at (x,y). */
  upload_canvas_region(id,canvas,size,x,y){if(this.disposed)return false;this.removed.delete(id);this.uploads.set(`${id}@${x},${y}`,{id,canvas,region:{size,x,y},release:true});return true;}
  /** Free a source canvas once its pixels have been captured for upload. */
  release_after_upload(canvas){for(const upload of this.uploads.values())if(upload.canvas===canvas){upload.release=true;return;}if(canvas)canvas.width=canvas.height=1;}
  /** Tessellate and upload an ink stroke in the worker before the next scene that draws it. */
  upload_stroke(id,stroke,width,height){if(this.disposed)return false;this.removedMeshes.delete(id);this.meshes.set(id,{id,stroke,width,height});return true;}
  remove_mesh(id){this.meshes.delete(id);this.removedMeshes.add(id);}
  set_drag_offset(dx,dy){this.set_group_offset(1,dx,dy);}
  /** Move group `group` (1..15) by (dx, dy) world px: see WgpuSceneBatcher. */
  set_group_offset(group,dx,dy){this.setGroup(group,0,Number.isFinite(dx)?dx:0,Number.isFinite(dy)?dy:0);}
  set_group_style(group,scale,alpha){this.setGroup(group,2,Number.isFinite(scale)?Math.max(0,scale):1,Number.isFinite(alpha)?Math.min(1,Math.max(0,alpha)):1);}
  set_group_turn(group,radians){
    if(!(group>0&&group<MOVE_GROUPS))return;
    const i=MOVE_GROUPS*4+group,turn=Math.fround(Number.isFinite(radians)?radians:0);if(this.offsets[i]===turn)return;
    this.ownOffsets();this.offsets[i]=turn;
  }
  // Frames in flight or on screen keep the values they were drawn with.
  ownOffsets(){if(this.offsets===this.sentOffsets||this.offsets===this.presented?.offsets)this.offsets=this.offsets.slice();}
  setGroup(group,at,a,b){
    if(!(group>0&&group<MOVE_GROUPS))return;
    const i=group*4+at;if(this.offsets[i]===a&&this.offsets[i+1]===b)return;
    this.ownOffsets();this.offsets[i]=a;this.offsets[i+1]=b;
  }
  update_scene(words,ids,starts,counts){
    this.scene={words:words.slice(),ids:ids.slice(),starts:starts.slice(),counts:counts.slice()};this.version++;
  }
  render_frame(x,y,scale,viewportWidth,viewportHeight){
    if(this.disposed)return false;
    this.target={camera:{x,y,scale},viewportWidth,viewportHeight};
    this.project();this.needsFrame=true;this.pump();return true;
  }
  reprojectionCovers(slack=0){
    const presented=this.presented,target=this.target;
    if(!presented||!target)return false;
    const k=target.camera.scale/presented.camera.scale;
    const x=target.camera.x-(presented.camera.x+presented.margin)*k,y=target.camera.y-(presented.camera.y+presented.margin)*k;
    return x<=-slack&&y<=-slack&&x+(presented.viewportWidth+presented.margin*2)*k>=target.viewportWidth+slack&&y+(presented.viewportHeight+presented.margin*2)*k>=target.viewportHeight+slack;
  }
  project(){
    if(!this.hasFrame||!this.target)return;
    const current=this.target.camera,previous=this.presented.camera,scale=current.scale/previous.scale;
    const x=current.x-(previous.x+this.presented.margin)*scale,y=current.y-(previous.y+this.presented.margin)*scale;
    const transform=`translate3d(${x}px,${y}px,0) scale(${scale})`;
    if(this.canvas.style.transform!==transform)this.canvas.style.transform=transform;
  }
  async pump(){
    if(this.disposed||this.inFlight||this.preparing||!this.needsFrame||!this.target)return;
    // A camera gesture is presented by reprojecting the last frame (project()). While
    // that still covers the viewport no new worker frame is rendered: each one is a
    // full-surface GPU render and bitmap transfer competing with the compositor.
    // Frames resume (paced) once zooming out exposes an edge, and on settle.
    const presentedGroups=this.presented?.offsets||RESTING_GROUPS,dragChanged=Boolean(this.presented&&presentedGroups!==this.offsets&&presentedGroups.some((value,i)=>value!==this.offsets[i]));
    if(this.interactive&&this.hasFrame&&!dragChanged){
      const changed=Boolean(this.scene||this.uploads.size||this.removed.size||this.meshes.size||this.removedMeshes.size);
      const covered=this.reprojectionCovers(EDGE_LOOKAHEAD);
      if(!changed&&covered){return;}
      // Objects entering the view arrive a few at a time: batch them instead of
      // rendering the whole surface again for each. An exposed edge cannot wait, so it
      // is limited only by how long this GPU takes.
      const pace=Math.min(INTERACTIVE_FRAME_MS,Math.max(covered?32:0,(this.frameMs||0)*(covered?4:1.5)));
      const wait=pace-(performance.now()-(this.sentAt||0));
      if(wait>0){if(!this.paceTimer)this.paceTimer=setTimeout(()=>{this.paceTimer=null;this.pump();},wait);return;}
    }
    this.preparing=true;this.needsFrame=false;this.timeout=setTimeout(()=>this.fail('GPU worker frame timed out'),12000);
    const uploads=[];
    let uploadPixels=0,uploadCost=0;
    for(const [k,u] of this.uploads){
      uploads.push(u);this.uploads.delete(k);
      uploadCost+=u.region?1:TEXTURE_COST;uploadPixels+=(u.canvas?.width||0)*(u.canvas?.height||0);
      if(uploadCost>=MAX_UPLOAD_COST||uploadPixels>=MAX_UPLOAD_PIXELS_PER_FRAME)break;
    }
    if(this.uploads.size)this.needsFrame=true;
    const meshes=[];let meshPoints=0;
    for(const [id,mesh] of this.meshes){
      meshes.push(mesh);this.meshes.delete(id);meshPoints+=mesh.stroke.points?.length||1;
      if(meshPoints>=MAX_MESH_POINTS_PER_FRAME)break;
    }
    if(this.meshes.size)this.needsFrame=true;
    // A scene waits until everything it draws has been uploaded. Until then nothing is
    // drawn: the previous scene's textures may be among those replaced or removed, so
    // drawing it would show missing or wrong objects.
    const deferScene=Boolean(this.scene)&&(this.uploads.size>0||this.meshes.size>0);
    const scene=deferScene?null:this.scene;if(!deferScene)this.scene=null;
    const removedMeshes=deferScene?[]:[...this.removedMeshes];if(!deferScene)this.removedMeshes.clear();
    if(scene)this.sentSceneVersion=this.version;
    const version=this.version,removed=deferScene?[]:[...this.removed];if(!deferScene)this.removed.clear();
    let textures=[];const captureStart=performance.now();
    try{
      // Snapshot atlas pixels once per submitted frame, not once per input event.
      const capture=async image=>{
        const bitmap=image.region?await createImageBitmap(image.canvas,-2,-2,image.canvas.width+4,image.canvas.height+4,{premultiplyAlpha:'premultiply'}):await createImageBitmap(image.canvas,{premultiplyAlpha:'premultiply'});
        if(image.release&&image.canvas)image.canvas.width=image.canvas.height=1;
        return {...image,canvas:undefined,bitmap};
      };
      const captured=uploads.length?await Promise.allSettled(uploads.map(capture)):[];
      textures=captured.filter(result=>result.status==='fulfilled').map(result=>result.value);
      const rejected=captured.find(result=>result.status==='rejected');if(rejected)throw rejected.reason;
      if(this.disposed){for(const image of textures)image.bitmap.close();return;}
      const target=this.target,
        zoomingOut=Boolean(this.interactive&&this.lastScale&&target.camera.scale<this.lastScale);
      // Keep the wide frame until the gesture ends: alternating sizes would show as a flicker.
      this.wide=this.interactive?this.wide||zoomingOut:false;this.lastScale=target.camera.scale;
      const margin=this.wide?Math.max(MARGIN,Math.round(Math.max(target.viewportWidth,target.viewportHeight)*ZOOM_OUT_MARGIN)):MARGIN;
      const ratio=this.pixelWidth/Math.max(1,target.viewportWidth)*(target.viewportWidth+MARGIN*2)/(target.viewportWidth+margin*2);
      const offsets=this.offsets;
      const packet={type:deferScene?'upload':'frame',layer:this.layer,seq:++this.seq,version,scene,textures,removed,meshes,removedMeshes,offsets,...target,margin,pixelWidth:Math.round((target.viewportWidth+margin*2)*ratio),pixelHeight:Math.round((target.viewportHeight+margin*2)*ratio)};
      this.sentPixelWidth=packet.pixelWidth;this.sentPixelHeight=packet.pixelHeight;
      const transfer=textures.map(image=>image.bitmap);
      if(scene)transfer.push(scene.words.buffer,scene.ids.buffer,scene.starts.buffer,scene.counts.buffer);
      this.captureMs=performance.now()-captureStart;this.sentAt=performance.now();this.sentOffsets=offsets;
      this.telemetry.submitted++;this.telemetry.maxPending=Math.max(this.telemetry.maxPending,1);
      this.preparing=false;this.inFlight=true;
      (this.host||=GpuWorkerHost.attach(this)).post(packet,transfer);
    }catch(error){for(const image of textures)try{image.bitmap.close();}catch{}this.fail(error);}
  }
  /** Part of a scene's textures arrived; the rest, or the scene itself, can follow. */
  uploaded({failedMeshes}){
    if(this.disposed)return;
    clearTimeout(this.timeout);this.inFlight=false;this.needsFrame=true;
    if(failedMeshes?.length)this.onMeshesFailed?.(failedMeshes);
    this.pump();
  }
  receive(frame){
    if(this.disposed){frame.bitmap.close();return;}
    const receivedAt=performance.now();this.telemetry.completed++;
    clearTimeout(this.timeout);this.inFlight=false;
    if(frame.failedMeshes?.length)this.onMeshesFailed?.(frame.failedMeshes);
    if(frame.meshWaste>MESH_WASTE_LIMIT)this.host?.clearMeshes();
    if(frame.version===this.version){
      try{
        if((this.sentPixelWidth&&frame.bitmap.width<this.sentPixelWidth)||(this.sentPixelHeight&&frame.bitmap.height<this.sentPixelHeight)){
          const clamped=Math.max(frame.bitmap.width,frame.bitmap.height);
          if(clamped>0)this.maxSurfaceDim=Math.min(this.maxSurfaceDim||Infinity,clamped);
        }
        if(this.canvas.width!==frame.bitmap.width)this.canvas.width=frame.bitmap.width;
        if(this.canvas.height!==frame.bitmap.height)this.canvas.height=frame.bitmap.height;
        this.context.transferFromImageBitmap(frame.bitmap);
        this.telemetry.presented++;this.presentedSceneVersion=this.sentSceneVersion??-1;
        this.presented=frame;this.hasFrame=true;frame.offsets=this.sentOffsets||frame.offsets||RESTING_GROUPS;
        const width=`${frame.viewportWidth+frame.margin*2}px`,height=`${frame.viewportHeight+frame.margin*2}px`;
        if(this.canvas.style.width!==width)this.canvas.style.width=width;
        if(this.canvas.style.height!==height)this.canvas.style.height=height;
        this.project();this.onFrame?.(frame);
      }catch(error){frame.bitmap.close();this.fail(error);return;}
    }else{this.telemetry.discarded++;frame.bitmap.close();}
    const sentAt = this.sentAt || receivedAt;
    this.frameMs = (this.frameMs || receivedAt - sentAt) * .8 + (receivedAt - sentAt) * .2;
    this.telemetry.samples.push({sentAt,receivedAt,roundTripMs:Math.max(0,receivedAt-sentAt),captureMs:this.captureMs||0,presentationMs:performance.now()-receivedAt,...frame.timings});
    if(this.telemetry.samples.length>240)this.telemetry.samples.shift();
    this.pump();
  }
  lose_context(){this.host?.post({type:'lose-context'});}
  fail(error){if(this.disposed)return;this.destroy();this.onError?.(String(error));}
  destroy(){clearTimeout(this.paceTimer);this.paceTimer=null;if(this.disposed)return;this.disposed=true;clearTimeout(this.timeout);
    GpuWorkerHost.release(this);this.host=null;
    // Drop the presented frame bitmap now; a removed canvas otherwise holds it until GC.
    // transferFromImageBitmap(null) allocates a cleared bitmap at the canvas size,
    // which took 15-40ms on a HiDPI viewport during layer unmount; shrink first.
    try{const canvas=this.context?.canvas;if(canvas){canvas.width=1;canvas.height=1;}this.context?.transferFromImageBitmap(null);}catch{}this.uploads.clear();this.removed.clear();this.scene=null;this.presented=null;}
  free(){}
  /** Terminates the shared worker (tests, or a full GPU reset). */
  static resetSharedWorker(){GpuWorkerHost.reset();}
}

/** One GPU worker (one WebGL context, surface and texture store) shared by every
 * depth layer: each layer is a scene in the same renderer, rendered in turn and
 * returned as its own bitmap. A worker per layer cost a full set of surfaces and
 * a WebGL device each. */
class GpuWorkerHost {
  static nextLayer=0;
  static current=null;
  static attach(app,preferWebgl=false){
    let host=GpuWorkerHost.current;
    if(!host||host.dead){host=GpuWorkerHost.current=new GpuWorkerHost(app.pixelWidth,app.pixelHeight,preferWebgl);}
    clearTimeout(host.idleTimer);host.idleTimer=null;
    host.layers.set(app.layer,app);
    return host;
  }
  static acquire(app,preferWebgl){return GpuWorkerHost.attach(app,preferWebgl).ready;}
  static reset(){GpuWorkerHost.current?.terminate();}
  static release(app){
    const host=app.host||GpuWorkerHost.current;
    if(!host||!host.layers.delete(app.layer))return;
    if(!host.dead)host.post({type:'release',layer:app.layer});
    if(!host.layers.size&&!host.dead){host.idleTimer=setTimeout(()=>{if(!host.layers.size)host.terminate();},5000);host.idleTimer?.unref?.();}
  }
  constructor(width,height,preferWebgl){
    this.layers=new Map();this.dead=false;this.idleTimer=null;
    this.worker=new Worker(new URL('./gpuRenderer.worker.js',import.meta.url),{type:'module',name:'agora-gpu-renderer'});
    this.ready=new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>{this.failAll('GPU worker init timed out');reject(Error('GPU worker init timed out'));},12000);timer?.unref?.();
      this.initTimer=timer;
      this.worker.onmessage=({data})=>{
        if(data.type==='ready'){
          clearTimeout(timer);
          if(data.probeBitmap&&!verifyBitmapRendererAlpha(data.probeBitmap)){
            this.failAll('GPU_BITMAP_RENDERER_OPAQUE');reject(Error('GPU_BITMAP_RENDERER_OPAQUE'));return;
          }
          Object.assign(this,{backend:data.backend,adapter:data.adapter,contextAttributes:data.contextAttributes});resolve(this);
        }
        else if(data.type==='frame')this.layers.get(data.layer)?.receive(data);
        else if(data.type==='uploaded')this.layers.get(data.layer)?.uploaded(data);
        else if(data.type==='failed'){
          clearTimeout(timer);
          if(data.layer!=null&&this.layers.has(data.layer))this.layers.get(data.layer).fail(data.error);
          else{this.failAll(data.error);reject(Error(data.error));}
        }
      };
      this.worker.onerror=event=>{clearTimeout(timer);this.failAll(event.message);reject(Error(event.message));};
    });
    this.ready.catch(()=>{});
    this.worker.postMessage({type:'init',width,height,preferWebgl});
  }
  post(message,transfer){if(!this.dead)this.worker.postMessage(message,transfer||[]);}
  /** Mesh storage is mostly erased strokes: drop it, and let each layer upload again. */
  clearMeshes(){const now=performance.now();if(now-(this.clearedAt??-Infinity)<3000)return;this.clearedAt=now;this.post({type:'clear-meshes'});for(const app of this.layers.values()){app.meshes.clear();app.removedMeshes.clear();app.onMeshesCleared?.();}}
  failAll(error){
    if(this.dead)return;this.terminate();
    for(const app of [...this.layers.values()])app.fail(error);
    this.layers.clear();
  }
  terminate(){this.dead=true;clearTimeout(this.idleTimer);clearTimeout(this.initTimer);this.worker?.terminate();this.worker=null;if(GpuWorkerHost.current===this)GpuWorkerHost.current=null;}
}
