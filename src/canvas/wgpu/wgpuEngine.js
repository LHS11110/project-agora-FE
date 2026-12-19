import {createDirectWgpuRenderer,probeWebGpuUpload} from './wgpuBindings.js';
import {hasHardwareWebGPU} from './webgpuSupport.js';
import WorkerGpuRenderer from './WorkerGpuRenderer.js';
/** A canvas keeps its first context type, so WebGPU is tried on another one: if it does not
 * work, the real canvas is still free for WebGL. */
async function webGpuWorks(){
  if(!await hasHardwareWebGPU())return false;
  let probe;
  try{
    probe=await createDirectWgpuRenderer(document.createElement('canvas'),4,4);
    if(probe.backend_kind()!=='webgpu')return false;
    await probeWebGpuUpload(probe);
    return true;
  }catch{return false;}
  finally{try{probe?.destroy();probe?.free?.();}catch{/* it panicked */}}
}
export async function createWgpuRenderer(canvas,width,height,preferWebgl=false){
  if(typeof Worker!=='undefined'&&typeof OffscreenCanvas!=='undefined'&&typeof createImageBitmap==='function'){
    try{return await WorkerGpuRenderer.create(canvas,width,height,preferWebgl);}catch{
      // A failed worker initialization must leave the original GPU canvas usable.
      canvas.className='';canvas.style.inset='';canvas.style.left='';canvas.style.top='';canvas.style.transformOrigin='';
    }
  }
  return createDirectWgpuRenderer(canvas,width,height,preferWebgl||!await webGpuWorks());
}
export {WgpuSceneBatcher} from './WgpuSceneBatcher.js';
