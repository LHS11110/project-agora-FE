import {api,apiUrl} from '../../api/client.js';
import {canvasPasswordGrantKey,readCanvasPasswordGrant} from '../canvasAccess.js';

// The account lookup is the first terminal request, so it may boot or upgrade
// the VM; the guest agent can be briefly unreachable while that happens.
const VM_BOOT_RETRY_DELAYS=[1500,3000];
const isVmStarting=error=>['VM_002','RUNTIME_VM_UNAVAILABLE'].includes(error?.code);

export async function getTerminalAccount({canvasId,token,user}){
 const grant=readCanvasPasswordGrant(canvasPasswordGrantKey(canvasId,user));
 for(let attempt=0;;attempt++){
  try{
   return await api(`/api/canvases/${encodeURIComponent(canvasId)}/runtime/terminal/account`,{
    method:'GET',
    token,
    headers:grant?{'X-Canvas-Password-Grant':grant}:undefined,
   });
  }catch(error){
   if(!isVmStarting(error)||attempt>=VM_BOOT_RETRY_DELAYS.length)throw error;
   await new Promise(resolve=>setTimeout(resolve,VM_BOOT_RETRY_DELAYS[attempt]));
  }
 }
}

export async function saveTerminalAccount({canvasId,token,user,account}){
 const grant=readCanvasPasswordGrant(canvasPasswordGrantKey(canvasId,user));
 return api(`/api/canvases/${encodeURIComponent(canvasId)}/runtime/terminal/account`,{
  method:'PUT',
  token,
  body:{...account,passwordGrant:grant},
 });
}

export async function openTerminalSocket({canvasId,token,user,objectId,account,cols,rows,offset,onFrame,onClose}){
 const body={objectId,passwordGrant:readCanvasPasswordGrant(canvasPasswordGrantKey(canvasId,user))};
 if(account)body.account=account;
 const issued=await api(`/api/canvases/${encodeURIComponent(canvasId)}/runtime/terminal/ticket`,{method:'POST',token,body});
 // Only a short-lived, single-use ticket goes in a WS frame; never in a URL.
 if(issued.path!=='/api/terminal/ws'||typeof issued.ticket!=='string')throw Error('Invalid terminal ticket');
 const address=new URL(apiUrl(issued.path));address.protocol='wss:';
 return new Promise((resolve,reject)=>{
  const socket=new WebSocket(address.href);let opened=false;
  const timer=setTimeout(()=>{socket.close();reject(Error('Terminal connection timed out'));},10000);
  socket.onopen=()=>{opened=true;clearTimeout(timer);socket.send(JSON.stringify({type:'attach',ticket:issued.ticket,cols,rows,offset}));resolve(socket);};
  socket.onmessage=event=>{try{onFrame(JSON.parse(event.data));}catch{socket.close(1002,'Invalid terminal frame');}};
  socket.onerror=()=>{if(!opened){clearTimeout(timer);reject(Error('Terminal WebSocket connection failed'));}};
  socket.onclose=event=>{clearTimeout(timer);if(opened)onClose(event);else reject(Error('Terminal WebSocket connection closed'));};
 });
}
