export const PORTFOLIO_ID='portfolio-settings';
export const EFFECTS=['none','fade','slide-up','slide-left','zoom','pulse','float','spin'];
export const defaultAnimation=()=>({effect:'none',duration:1000,delay:0,loop:false,easing:'ease-in-out',distance:40});
export const hasAnimation=item=>Boolean(item?.animation&&item.animation.effect!=='none');
export function validAnimation(a){return Boolean(a&&typeof a==='object'&&!Array.isArray(a)&&Object.keys(a).length===6&&EFFECTS.includes(a.effect)&&Number.isInteger(a.duration)&&a.duration>=100&&a.duration<=30000&&Number.isInteger(a.delay)&&a.delay>=0&&a.delay<=30000&&typeof a.loop==='boolean'&&['linear','ease','ease-in-out'].includes(a.easing)&&Number.isFinite(a.distance)&&a.distance>=0&&a.distance<=400);}
export function validPlayback(p){return Boolean(p&&['play','stop'].includes(p.action)&&typeof p.runId==='string'&&p.runId.length>0&&p.runId.length<=128&&Number.isSafeInteger(p.startedAt)&&p.startedAt>=0&&p.startedAt<=8640000000000000&&validAnimation(p.config)&&Object.keys(p).length===4);}
export function validPortfolio(p){return Boolean(p?.kind==='portfolio'&&typeof p.title==='string'&&p.title.length<=200&&typeof p.portfolioDescription==='string'&&p.portfolioDescription.length<=4000&&Array.isArray(p.portfolioPages)&&p.portfolioPages.length<=100&&new Set(p.portfolioPages.map(s=>s?.id)).size===p.portfolioPages.length&&p.portfolioPages.every(s=>s&&typeof s.id==='string'&&s.id.length>0&&s.id.length<=128&&typeof s.title==='string'&&s.title.trim()&&s.title.length<=200&&typeof s.notes==='string'&&s.notes.length<=4000&&Array.isArray(s.objectIds)&&s.objectIds.length<=2000&&new Set(s.objectIds).size===s.objectIds.length&&s.objectIds.every(id=>typeof id==='string'&&id.length>0&&id.length<=128)));}
export const newPortfolio=permission=>({kind:'portfolio',title:'포트폴리오',portfolioDescription:'',portfolioPages:[],permission,x:0,y:0,width:.01,height:.01});
export function animationFrames(a){switch(a.effect){case'fade':return [{opacity:0},{opacity:1}];case'slide-up':return [{opacity:0,translate:`0 ${a.distance}px`},{opacity:1,translate:'0 0'}];case'slide-left':return [{opacity:0,translate:`${a.distance}px 0`},{opacity:1,translate:'0 0'}];case'zoom':return [{opacity:0,scale:'.8'},{opacity:1,scale:'1'}];case'pulse':return [{scale:'1'},{scale:'1.08'},{scale:'1'}];case'float':return [{translate:'0 0'},{translate:`0 -${a.distance}px`},{translate:'0 0'}];case'spin':return [{rotate:'0deg'},{rotate:'360deg'}];default:return[];}}
// Each browser starts a playback when it first sees it (the author on click, others when the
// commit arrives) instead of waiting for the server-stamped start, which adds a fixed lead.
// The server time only tells an old playback (e.g. from the snapshot on load) from a new one.
const RECENT_PLAYBACK_MS=10000,localStarts=new Map();
export function playbackStart(p,now=Date.now()){
 if(!p||p.action!=='play'||typeof p.runId!=='string')return Number(p?.startedAt)||0;
 let start=localStarts.get(p.runId);
 if(start===undefined){
  const recent=!(p.startedAt>0)||Math.abs(now-p.startedAt)<RECENT_PLAYBACK_MS;
  start=recent?now:p.startedAt;
  localStarts.set(p.runId,start);
  if(localStarts.size>4096)localStarts.delete(localStarts.keys().next().value);
 }
 return start;
}
export function playbackOffset(p,now=Date.now()){return now-playbackStart(p,now);}

// Merely assigning an effect must not allocate a DOM/raster surface for every
// dormant object in a large document. Shared playback still uses the full renderer.
export function hasRenderedAnimation(item){
 const p=item?.animationPlayback;
 return hasAnimation(item)&&p?.action==='play'&&playbackStart(p)>0;
}
/** An entrance or emphasis that ended long ago: the object rests as it always was,
 * so editing does not need to keep it apart. (A presentation does, since swapping
 * renderers between steps could show.) */
export function hasSettledAnimation(item,now=Date.now()){
 const p=item?.animationPlayback,c=p?.config||item?.animation;
 return hasRenderedAnimation(item)&&!c?.loop&&playbackOffset(p,now)>(c?.delay||0)+(c?.duration||0)+60000;
}
