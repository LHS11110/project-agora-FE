import {createDirectWgpuRenderer} from './wgpuBindings.js';
import {hasHardwareWebGPU} from './webgpuSupport.js';
import {uploadStrokeMesh} from './strokeMesh.js';
let renderer,canvas;
// Textures each layer uploaded, so releasing a layer frees exactly its own.
// WebGL copies an uploaded image only when a frame is submitted; it stays open until then.
const uploadedBitmaps=[];
const layerTextures=new Map(),layerMeshes=new Map();
self.onmessage=async({data})=>{
  try{
    if(data.type==='init'){
      canvas=new OffscreenCanvas(Math.max(1,data.width),Math.max(1,data.height));
      // wgpu's WebGL backend asks only for antialias:false, so WebGL's defaults add a
      // depth buffer the renderer never uses (one full-surface buffer per worker).
      // A context created first with lean options is the one wgpu then receives.
      const webgpu=!data.preferWebgl&&await hasHardwareWebGPU();
      if(!webgpu)canvas.getContext('webgl2',{antialias:false,depth:false,stencil:false,preserveDrawingBuffer:false,premultipliedAlpha:true,alpha:true});
      renderer=await createDirectWgpuRenderer(canvas,data.width,data.height,!webgpu);
      const gl=renderer.backend_kind()==='webgl'?canvas.getContext('webgl2'):null;
      canvas.addEventListener('webglcontextlost',()=>self.postMessage({type:'failed',error:'GPU_CONTEXT_LOST'}));
      self.postMessage({type:'ready',backend:renderer.backend_kind(),adapter:renderer.adapter_name(),contextAttributes:gl?.getContextAttributes?.()||null});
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
      const {camera,viewportWidth,viewportHeight,pixelWidth,pixelHeight,margin,dragOffset}=data;
      renderer.resize(pixelWidth,pixelHeight);
      renderer.set_drag_offset?.(dragOffset?.dx||0,dragOffset?.dy||0);
      const prepared=performance.now();
      if(!renderer.render_frame(camera.x+margin,camera.y+margin,camera.scale,viewportWidth+margin*2,viewportHeight+margin*2))throw Error(renderer.last_error()||'GPU surface unavailable');
      const submitted=performance.now();
      for(const image of data.textures)image.bitmap.close();
      for(const image of uploadedBitmaps.splice(0))image.close();
      const bitmap=canvas.transferToImageBitmap();
      self.postMessage({type:'frame',layer:data.layer,seq:data.seq,version:data.version,camera,viewportWidth,viewportHeight,margin,dragOffset:dragOffset||null,failedMeshes,meshWaste:renderer.mesh_waste(),bitmap,timings:{sceneMs:prepared-start,submitMs:submitted-prepared,exportMs:performance.now()-submitted,workerMs:performance.now()-start}},[bitmap]);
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
    layer:(data.type==='frame'||data.type==='upload')&&!renderer?.is_lost()?data.layer:undefined,error:String(error)});}
};
