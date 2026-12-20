
export function runtimeSettingsApi({request}) {
  const invoke=management=>request(management);
  return {
    load:()=>invoke({action:'settings_get'}),
    resources:(template,revision)=>invoke({action:'resources_set',template,revision}),
    backend:(backend,revision)=>invoke({action:'backend_set',backend,revision}),
    gpu:request=>invoke({action:'gpu',request}),
    disk:(sizeGiB,revision)=>invoke({action:'disk_set',sizeGiB,revision}),
    lifetime:(lifetime,revision)=>invoke({action:'lifetime_set',lifetime,revision}),
    installJava:()=>invoke({action:'java_dependencies'}),
    apply:(language,config,revision)=>invoke({action:'settings_set',language,config,revision}),
  };
}

const HOUR=3600000;
export const UNTIL_CHOICES=[1,3,8,24,72,168];
export const untilAfter=(hours,now=Date.now())=>Math.ceil((now+hours*HOUR)/60000)*60000;
/** Epoch milliseconds ↔ the local time a datetime-local input holds. */
export function localInput(ms){const at=new Date(ms);return new Date(ms-at.getTimezoneOffset()*60000).toISOString().slice(0,16);}
export function fromLocalInput(text){const ms=new Date(text).getTime();return Number.isFinite(ms)?ms:null;}
/** The same lifetime in another mode: only `until` carries a time. */
export const lifetimeMode=(lifetime,mode,now=Date.now())=>({...lifetime,mode,until:mode==='until'?(lifetime.until>now?lifetime.until:untilAfter(UNTIL_CHOICES[1],now)):null});

export function selectRuntimeEngine(language, config, engine) {
  return {...config,engine,...(language==='java'?{release:engine.replace(/^jdk/,'')}: {})};
}
