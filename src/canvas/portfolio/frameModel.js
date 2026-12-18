import {hasAnimation} from './portfolioModel.js';
export const newFrame=()=>({kind:'frame',title:'프레임',text:'',frameOrder:0,fill:'#ffffff',x:0,y:0,width:.8,height:.72,rotation:0});
// What a frame does, chosen by whoever edits it. A frame that does not say is a slide.
export const FRAME_ROLES=['presentation','containers','objects','build','env'];
const DEFAULT_FRAME_ROLES=['presentation'];
export const validFrameRoles=roles=>Array.isArray(roles)&&roles.every(role=>FRAME_ROLES.includes(role))&&new Set(roles).size===roles.length;
export const frameRoles=item=>item?.kind!=='frame'?[]:validFrameRoles(item.frameRoles)?item.frameRoles:DEFAULT_FRAME_ROLES;
export const hasFrameRole=(item,role)=>frameRoles(item).includes(role);
/** Builds the code inside it into an image that containers can start from. */
export const isBuildFrame=item=>hasFrameRole(item,'build');
/** Frames that carry buttons for what is inside them. */
export const hasFrameControls=item=>hasFrameRole(item,'containers')||hasFrameRole(item,'objects')||isBuildFrame(item)||hasFrameRole(item,'env');
export const MAX_FRAME_ENV=20000;
export const validFrame=item=>item?.kind==='frame'&&(item.frameEnv===undefined||typeof item.frameEnv==='string'&&item.frameEnv.length<=MAX_FRAME_ENV)&&typeof item.title==='string'&&item.title.length<=200&&typeof item.text==='string'&&item.text.length<=4000&&Number.isInteger(item.frameOrder)&&item.frameOrder>=0&&item.frameOrder<=1000000&&(!item.rotation||item.rotation===0)&&(item.frameRoles===undefined||validFrameRoles(item.frameRoles));
export const validFrameField=(key,value)=>key==='frameId'?typeof value==='string'&&value.length>0&&value.length<=128:Number.isInteger(value)&&value>=0&&value<=(key==='frameOrder'?1000000:9999);
export function isColorDark(hex){
 if(!hex||typeof hex!=='string')return false;
 let c=hex.replace('#','').trim();
 if(c.length===3)c=c.split('').map(x=>x+x).join('');
 if(c.length!==6)return false;
 const num=parseInt(c,16);
 if(Number.isNaN(num))return false;
 return ((num>>16)&255)*0.299 + ((num>>8)&255)*0.587 + (num&255)*0.114 < 128;
}
export function animationGroups(page,items){const groups=new Map();for(const id of page?.objectIds||[]){const item=items[id];if(!item||!hasAnimation(item))continue;const priority=item.animationPriority||0;if(!groups.has(priority))groups.set(priority,[]);groups.get(priority).push(id);}return [...groups].sort(([a],[b])=>a-b).map(([priority,ids])=>({priority,ids:ids.sort()}));}
export function nextFrameId(frameId,items){let best=null;for(const [id,item] of Object.entries(items)){if(item?.kind!=='connector'||item.from!==frameId||!hasFrameRole(items[item.to],'presentation')||item.to===frameId)continue;if(!best||(item.frameLinkPriority||0)<(best[1].frameLinkPriority||0)||((item.frameLinkPriority||0)===(best[1].frameLinkPriority||0)&&id.localeCompare(best[0])<0))best=[id,item];}return best?.[1].to||null;}
export function validCursor(c){return Boolean(c&&Object.keys(c).length===5&&typeof c.runId==='string'&&c.runId.length>0&&c.runId.length<=128&&typeof c.previousRunId==='string'&&c.previousRunId.length<=128&&typeof c.frameId==='string'&&c.frameId.length>0&&c.frameId.length<=128&&Number.isInteger(c.step)&&c.step>=0&&c.step<=10000&&Number.isSafeInteger(c.startedAt)&&c.startedAt>=0);}
// Only frame or membership edits rebuild pages. Ordinary drawing/movement is O(touched).
export function createFrameStore(){const frames=new Map(),membership=new Map(),links=new Map(),listeners=new Set();let snapshot=[],pages=[];return {subscribe:fn=>{listeners.add(fn);return()=>listeners.delete(fn);},getSnapshot:()=>snapshot,
 /** The frames a presentation goes through. */
 getPages:()=>pages,
 update(items,ids){let dirty=false;if(!ids){dirty=frames.size>0||membership.size>0||links.size>0;frames.clear();membership.clear();links.clear();}for(const id of ids||Object.keys(items)){const item=items[id],old=frames.get(id);if(item?.kind==='connector'){if(links.get(id)!==item){links.set(id,item);dirty=true;}}else if(links.delete(id))dirty=true;if(item?.kind==='frame'){if(old!==item){frames.set(id,item);dirty=true;}}else if(frames.delete(id))dirty=true;const before=membership.get(id),after=item?.kind!=='frame'?item?.frameId:undefined;if(before!==after){if(after)membership.set(id,after);else membership.delete(id);dirty=true;}}if(!dirty)return;
 const members=new Map();for(const [id,frame] of membership){if(!members.has(frame))members.set(frame,[]);members.get(frame).push(id);}
 const best=new Map();for(const [key,link] of links){if(link.from===link.to||!frames.has(link.from)||!hasFrameRole(frames.get(link.to),'presentation'))continue;const old=best.get(link.from);if(!old||(link.frameLinkPriority||0)<(old[1].frameLinkPriority||0)||((link.frameLinkPriority||0)===(old[1].frameLinkPriority||0)&&key.localeCompare(old[0])<0))best.set(link.from,[key,link]);}
 snapshot=[...frames].sort(([a,x],[b,y])=>(x.frameOrder||0)-(y.frameOrder||0)||a.localeCompare(b)).map(([id,item])=>({id,frameId:id,title:item.title,notes:item.text||'',objectIds:(members.get(id)||[]).sort(),frame:item,nextFrameId:best.get(id)?.[1].to||null}));pages=snapshot.filter(page=>hasFrameRole(page.frame,'presentation'));listeners.forEach(fn=>fn());
 }};}
