import {createDirectWgpuRenderer,probeWebGpuUpload} from './wgpuBindings.js';
import {hasHardwareWebGPU} from './webgpuSupport.js';
import {uploadStrokeMesh} from './strokeMesh.js';
import {isTransparentBitmap} from '../deviceProfile.js';
let renderer,canvas;
const WEBGL_OPTS={antialias:false,depth:false,stencil:false,preserveDrawingBuffer:false,premultipliedAlpha:true,alpha:true};
async function initAndProbe(useWebgpu,width,height){
  const target=new OffscreenCanvas(4,4);
  if(!useWebgpu){
    const gl=target.getContext('webgl2',WEBGL_OPTS);
    if(!gl)throw Error('WebGL2 unavailable');
  }
  const instance=await createDirectWgpuRenderer(target,4,4,!useWebgpu);
  try{
    // Verify both initial clear and post-resize clear preserve alpha; some mobile
    // Vulkan/WebGPU OffscreenCanvas drivers output opaque black (0,0,0,255).
    const makeProbe=(w,h)=>new OffscreenCanvas(w,h);
    if(!instance.render_frame(0,0,1,4,4))throw Error(instance.last_error()||'GPU probe failed');
    const first=target.transferToImageBitmap();
    const firstOk=isTransparentBitmap(first,makeProbe);
    first.close();
    if(!firstOk)throw Error(`GPU_${instance.backend_kind().toUpperCase()}_SURFACE_OPAQUE`);
    instance.resize(8,8);
    if(!instance.render_frame(0,0,1,8,8))throw Error(instance.last_error()||'GPU resize probe failed');
    const probeBitmap=target.transferToImageBitmap();
    if(!isTransparentBitmap(probeBitmap,makeProbe)){
      probeBitmap.close();
      throw Error(`GPU_${instance.backend_kind().toUpperCase()}_RESIZE_SURFACE_OPAQUE`);
    }
    await probeWebGpuUpload(instance);
    instance.resize(Math.max(1,width),Math.max(1,height));
    return {renderer:instance,canvas:target,probeBitmap};
  }catch(error){
    try{instance.destroy();instance.free?.();}catch{}
    throw error;
  }
}
// Textures each layer uploaded, so releasing a layer frees exactly its own.
// WebGL copies an uploaded image only when a frame is submitted; it stays open until then.
const uploadedBitmaps=[];
const layerTextures=new Map(),layerMeshes=new Map();
// After a panic in Rust the renderer refuses every call, this one too: nothing more can be drawn.
const isLost=()=>{try{return !renderer||renderer.is_lost();}catch{return true;}};
self.onmessage=async({data})=>{
  try{
    if(data.type==='init'){
      const preferWebgl=Boolean(data.preferWebgl);
      const tryWebgpu=!preferWebgl&&await hasHardwareWebGPU();
      let initialized;
      if(tryWebgpu){
        try{initialized=await initAndProbe(true,data.width,data.height);}
        catch{initialized=await initAndProbe(false,data.width,data.height);}
      }else{
        initialized=await initAndProbe(false,data.width,data.height);
      }
      renderer=initialized.renderer;canvas=initialized.canvas;
      const gl=renderer.backend_kind()==='webgl'?canvas.getContext('webgl2'):null;
      canvas.addEventListener('webglcontextlost',()=>self.postMessage({type:'failed',error:'GPU_CONTEXT_LOST'}));
      self.postMessage({type:'ready',backend:renderer.backend_kind(),adapter:renderer.adapter_name(),contextAttributes:gl?.getContextAttributes?.()||null,probeBitmap:initialized.probeBitmap},[initialized.probeBitmap]);
    }else if(data.type==='frame'||data.type==='upload'){
      if(!renderer)throw Error('GPU worker not initialized');
      const start=performance.now();
      let owned=layerTextures.get(data.layer);if(!owned)layerTextures.set(data.layer,owned=new Set());
      renderer.select_scene(data.layer);
      for(const id of data.removed){renderer.remove_texture(id);owned.delete(id);}
      for(const image of data.textures){const ok=image.region?renderer.upload_canvas_subtexture(image.id,image.bitmap,image.region.size,image.region.size,image.region.x,image.region.y):renderer.upload_canvas_texture(image.id,image.bitmap,image.width,image.height);if(!ok)throw Error('Texture upload failed');owned.add(image.id);}
      let meshes=layerMeshes.get(data.layer);if(!meshes)layerMeshes.set(data.layer,meshes=new Set());
      for(const id of data.removedMeshes||[]){renderer.remove_mesh(id);meshes.delete(id);}
      // A stroke that cannot be tessellated is reported back and stays on the 2D painter.
      const failedMeshes=[];
      for(const mesh of data.meshes||[]){let ok=false;try{ok=uploadStrokeMesh(renderer,mesh.id,mesh.stroke,mesh.width,mesh.height);}catch{ok=false;}if(ok)meshes.add(mesh.id);else failedMeshes.push(mesh.id);}
      if(data.type==='upload'){uploadedBitmaps.push(...data.textures.map(image=>image.bitmap));self.postMessage({type:'uploaded',layer:data.layer,failedMeshes});return;}
      if(data.scene)renderer.update_scene(data.scene.words,data.scene.ids,data.scene.starts,data.scene.counts);
      const {camera,viewportWidth,viewportHeight,pixelWidth,pixelHeight,margin,offsets}=data;
      renderer.resize(pixelWidth,pixelHeight);
      if(offsets)renderer.set_groups(offsets);
      const prepared=performance.now();
      if(!renderer.render_frame(camera.x+margin,camera.y+margin,camera.scale,viewportWidth+margin*2,viewportHeight+margin*2))throw Error(renderer.last_error()||'GPU surface unavailable');
      const submitted=performance.now();
      for(const image of data.textures)image.bitmap.close();
      for(const image of uploadedBitmaps.splice(0))image.close();
      const bitmap=canvas.transferToImageBitmap();
      self.postMessage({type:'frame',layer:data.layer,seq:data.seq,version:data.version,camera,viewportWidth,viewportHeight,margin,offsets:offsets||null,failedMeshes,meshWaste:renderer.mesh_waste(),bitmap,timings:{sceneMs:prepared-start,submitMs:submitted-prepared,exportMs:performance.now()-submitted,workerMs:performance.now()-start}},[bitmap]);
    }else if(data.type==='release'){
      for(const id of layerTextures.get(data.layer)||[])renderer?.remove_texture(id);
      for(const id of layerMeshes.get(data.layer)||[])renderer?.remove_mesh(id);
      layerMeshes.delete(data.layer);layerTextures.delete(data.layer);renderer?.remove_scene(data.layer);
    }else if(data.type==='clear-meshes'){
      renderer?.clear_meshes();layerMeshes.clear();
    }else if(data.type==='lose-context'){
      if(renderer?.backend_kind()==='webgpu'){renderer.lose_device();self.postMessage({type:'failed',error:'GPU_DEVICE_LOST'});}
      else canvas?.getContext('webgl2')?.getExtension('WEBGL_lose_context')?.loseContext();
    }
  }catch(error){for(const image of data.textures||[])try{image.bitmap.close();}catch{}self.postMessage({type:'failed',// A lost device fails every layer, not just the one being drawn.
    layer:(data.type==='frame'||data.type==='upload')&&!isLost()?data.layer:undefined,error:String(error)});}
};
