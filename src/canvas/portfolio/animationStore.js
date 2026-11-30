import {createContext,useContext,useLayoutEffect,useSyncExternalStore,useCallback,useRef} from 'react';
import {effectiveAnimationFrames} from './animationReveal.js';
import {playbackOffset} from './portfolioModel.js';
export const AnimationContext=createContext(null);
export function createAnimationStore(getItems){const records=new Map(),listeners=new Set();return {getItems,get:id=>records.get(id)||null,subscribe:fn=>{listeners.add(fn);return()=>listeners.delete(fn);},update(items,ids){let changed=false;for(const id of ids||Object.keys(items)){const value=items[id]?.animationPlayback||null,old=records.get(id);if(value?(old?.runId!==value.runId||old?.startedAt!==value.startedAt):old){if(value)records.set(id,value);else records.delete(id);changed=true;}}if(changed)listeners.forEach(fn=>fn());}};}
const noSubscribe=()=>()=>{},empty=()=>null;
export function useObjectAnimation(id,element,disabled,fadeInFromHidden=false){const store=useContext(AnimationContext),get=useCallback(()=>store?.get(id)||null,[store,id]),playback=useSyncExternalStore(store?.subscribe||noSubscribe,get,empty),running=useRef(null);
 useLayoutEffect(()=>{running.current?.cancel();running.current=null;const node=element.current;if(!node||disabled||playback?.action!=='play'||playback.config.effect==='none')return;const config=playback.config,offset=playbackOffset(playback);if(!config.loop&&offset>=config.delay+config.duration)return;
  const animation=node.animate(effectiveAnimationFrames(config,fadeInFromHidden),{duration:config.duration,delay:config.delay,iterations:config.loop?Infinity:1,easing:config.easing,fill:'backwards'});animation.id='portfolio:'+playback.runId;
  // Anchor to this client's start of the playback on the document timeline. pause/play
  // waits for another rendering opportunity and can add main-thread stalls to
  // the apparent duration, especially when many objects are mounted together.
  animation.startTime=document.timeline.currentTime-offset;
  running.current=animation;
  return()=>animation.cancel();
 },[playback,disabled,fadeInFromHidden]);
}
export function useAnimationItems(){return useContext(AnimationContext)?.getItems||(()=>({}));}
