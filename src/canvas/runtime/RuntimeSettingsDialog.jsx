import {useEffect,useId,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {ui} from '../../i18n/locale.js';
import {useUiLocale} from '../../i18n/useUiLocale.js';
import {runtimeSettingsApi,selectRuntimeEngine} from './runtimeSettings.js';
import VmLifetimeSettings from './VmLifetimeSettings.jsx';
import './runtime-settings.css';

export default function RuntimeSettingsDialog({canvasId,token,user,request,initialLanguage='cpp',isRunning,onClose,canManage=true}) {
  useUiLocale();
  const fieldId=useId();
  const [snapshot,setSnapshot]=useState(null),[drafts,setDrafts]=useState({}),[language,setLanguage]=useState(initialLanguage);
  const [loading,setLoading]=useState(true),[saving,setSaving]=useState(false),[error,setError]=useState(''),[message,setMessage]=useState('');
  const [resource,setResource]=useState('');
  const [backend,setBackend]=useState('cloud-hypervisor');
  const [gpuStatus,setGpuStatus]=useState(null),[gpuBusy,setGpuBusy]=useState(false);
  const [disk,setDisk]=useState(6);
  const [lifetime,setLifetime]=useState(null);
  const alive=useRef(true),generation=useRef(0),closeRef=useRef(null);
  const api=runtimeSettingsApi({request});
  const load=async()=>{
    const id=++generation.current;setLoading(true);setError('');setMessage('');
    try {const response=await api.load();if(alive.current&&generation.current===id){setSnapshot(response);setDrafts(response.languages);setResource(response.resourceTemplate);setBackend(response.vmBackend||'cloud-hypervisor');setDisk(response.diskGiB??6);setLifetime(response.lifetime||null);if(!response.catalog[language])setLanguage('cpp');}}
    catch(failure){if(alive.current&&generation.current===id)setError(failure.message);}
    finally{if(alive.current&&generation.current===id)setLoading(false);}
  };
  useEffect(()=>{alive.current=true;const previous=document.activeElement;closeRef.current?.focus();load();return()=>{alive.current=false;previous?.focus?.();};},[]);
  const catalog=snapshot?.catalog[language],draft=drafts[language];
  const dirty=Boolean(draft&&JSON.stringify(draft)!==JSON.stringify(snapshot.languages[language]));
  const change=(field,value)=>{setDrafts(current=>({...current,[language]:{...current[language],[field]:value}}));setMessage('');setError('');};
  const installJava=async()=>{
    setMessage('Java 라이브러리를 설치하고 있습니다…');
    const result=await api.installJava();
    if(!result.installed)throw new Error(result.output||'Java 라이브러리 설치에 실패했습니다.');
    return result;
  };
  const retryJava=async()=>{
    if(isRunning?.()){setError('코드 실행이 끝난 후 설정을 적용하세요.');return;}
    setSaving(true);setError('');
    try {await installJava();if(alive.current)setMessage('Java 라이브러리를 설치했습니다. 코드 객체에서 import할 수 있습니다.');}
    catch(failure){if(alive.current){setMessage('');setError(failure.message);}}
    finally{if(alive.current)setSaving(false);}
  };
  const apply=async()=>{
    if(isRunning?.()){setError('코드 실행이 끝난 후 설정을 적용하세요.');return;}
    setSaving(true);setError('');setMessage('');
    try {
      const response=await api.apply(language,draft,snapshot.revision);
      if(alive.current){setSnapshot(response);setDrafts(previous=>({...response.languages,...previous,[language]:response.languages[language]}));}
      if(language==='java'&&response.languages.java.dependencies?.length){await installJava();if(alive.current)setMessage('Java 라이브러리를 설치했습니다. 코드 객체에서 import할 수 있습니다.');}
      else if(alive.current)setMessage('실행 환경을 적용했습니다. 다음 실행부터 사용합니다.');
    } catch(failure){if(alive.current){setMessage('');setError(failure.message);}}
    finally{if(alive.current)setSaving(false);}
  };
  const applyBackend=async()=>{
    if(isRunning?.()){setError('코드 실행이 끝난 후 설정을 적용하세요.');return;}
    setSaving(true);setError('');setMessage('');
    try {
      const response=await api.backend(backend,snapshot.revision);
      if(response?.error){if(alive.current)setError(response.message||response.error);return;}
      if(alive.current){setSnapshot(response);setBackend(response.vmBackend||'cloud-hypervisor');setMessage('VM 백엔드를 적용했습니다. 다음 실행부터 새 프로파일로 시작합니다.');}
    }catch(failure){if(alive.current)setError(failure.message);}
    finally{if(alive.current)setSaving(false);}
  };
  const checkGpu=async(operation='status')=>{
    setGpuBusy(true);setError('');
    try {
      const response=await api.gpu({operation});
      if(alive.current)setGpuStatus(response);
    }catch(failure){if(alive.current)setGpuStatus({ok:false,workerOnline:false,error:failure.code||'GPU_WORKER_OFFLINE',message:failure.message});}
    finally{if(alive.current)setGpuBusy(false);}
  };
  const applyResources=async()=>{
    if(isRunning?.()){setError('코드 실행이 끝난 후 설정을 적용하세요.');return;}
    setSaving(true);setError('');setMessage('');
    try {
      const response=await api.resources(resource,snapshot.revision);
      if(alive.current){setSnapshot(response);setResource(response.resourceTemplate);setMessage('VM 템플릿을 적용했습니다. 다음 실행부터 새 사양으로 시작합니다.');}
    }catch(failure){if(alive.current)setError(failure.message);}
    finally{if(alive.current)setSaving(false);}
  };
  const applyDisk=async()=>{
    if(isRunning?.()){setError('코드 실행이 끝난 후 설정을 적용하세요.');return;}
    setSaving(true);setError('');setMessage('');
    try {
      const response=await api.disk(disk,snapshot.revision);
      if(alive.current){setSnapshot(response);setDisk(response.diskGiB);setMessage('디스크 용량을 적용했습니다. 다음 실행부터 사용합니다.');}
    }catch(failure){if(alive.current)setError(failure.message);}
    finally{if(alive.current)setSaving(false);}
  };
  // Changes nothing that runs, so it does not wait for running code.
  const applyLifetime=async()=>{
    setSaving(true);setError('');setMessage('');
    try {
      const response=await api.lifetime(lifetime,snapshot.revision);
      if(alive.current){setSnapshot(response);setLifetime(response.lifetime);setMessage('VM 유지 시간을 적용했습니다.');}
    }catch(failure){if(alive.current)setError(failure.message);}
    finally{if(alive.current)setSaving(false);}
  };
  return createPortal(<div className="runtime-settings-overlay" onPointerDown={event=>event.stopPropagation()} onWheel={event=>event.stopPropagation()} onKeyDown={event=>{
    event.stopPropagation();
    if(event.key==='Escape'&&!saving){event.preventDefault();onClose();}
    if(event.key==='Tab'){
      const controls=[...event.currentTarget.querySelectorAll('button:not(:disabled),select:not(:disabled),input:not(:disabled),textarea:not(:disabled)')].filter(element=>element.getClientRects().length);
      const first=controls[0],last=controls.at(-1);
      if(event.shiftKey&&document.activeElement===first){event.preventDefault();last?.focus();}
      else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first?.focus();}
    }
  }}><section className="runtime-settings-dialog" role="dialog" aria-modal="true" aria-labelledby="runtime-settings-title">
    <header><div><small>CANVAS RUNTIME</small><h2 id="runtime-settings-title">{ui('실행 환경')}</h2></div><button ref={closeRef} type="button" disabled={saving} onClick={onClose} aria-label={ui('실행 환경 설정 닫기')}>{ui('닫기')}</button></header>
    <p>{ui('언어별 설정은 이 캔버스의 참가자들이 공유합니다.')}</p>
    {!canManage&&<p>{ui('실행 환경을 변경하려면 쓰기와 실행 권한이 모두 필요합니다.')}</p>}
    {loading?<p role="status">{ui('실행 환경을 불러오는 중입니다.')}</p>:catalog&&draft&&<>
      {snapshot.vmBackends&&<section className="runtime-resource-settings runtime-backend-settings" aria-label={ui('VM 백엔드')}>
        <h3>{ui('VM 백엔드')}</h3>
        <div className="runtime-backend-grid">{Object.entries(snapshot.vmBackends).map(([key,info])=>{
          const missingQemu=key==='qemu'&&snapshot.qemuInstalled===false;
          return <label key={key} className={`runtime-backend-card${backend===key?' selected':''}${missingQemu?' is-unavailable':''}`}>
            <input id={`${fieldId}-backend-${key}`} type="radio" name="runtime-vm-backend" value={key} checked={backend===key} disabled={saving||!canManage} onChange={()=>{setBackend(key);setMessage('');setError('');}} />
            <div className="runtime-backend-head">
              <strong>{ui(info.label)}</strong>
              <span className="runtime-backend-badges">
                {info.aiCuda&&<em className="is-good">{ui('AI/CUDA')}</em>}
                {info.desktop?<em className="is-good">{ui('데스크톱 + GPU')}</em>:<em>{ui('데스크톱 불가')}</em>}
              </span>
            </div>
            <span className="runtime-backend-summary">{ui(info.summary)}</span>
            {missingQemu&&<small className="runtime-backend-warn">{ui('호스트에 qemu-system-x86_64 미설치 (sudo apt install -y qemu-system-x86)')}</small>}
          </label>;
        })}</div>
        <p>{ui('백엔드를 전환하면 실행 중인 VM이 종료되며 파일은 그대로 유지됩니다. 기존 VM은 초경량(Cloud Hypervisor)으로 유지됩니다.')}</p>
        <button type="button" disabled={!canManage||saving||backend===(snapshot.vmBackend||'cloud-hypervisor')||(backend==='qemu'&&snapshot.qemuInstalled===false)} onClick={applyBackend}>{ui('VM 백엔드 적용')}</button>
        <div className="runtime-gpu-box">
          <div className="runtime-gpu-head">
            <strong>{ui('공유 GPU / CUDA 워커')}</strong>
            <span className={snapshot.gpuWorkerOnline?'is-online':'is-offline'}>{ui(snapshot.gpuWorkerOnline?'워커 연결됨':'워커 대기')}</span>
          </div>
          <p>{ui('Cloud Hypervisor와 QEMU 모두 호스트 GPU 큐를 통해 단일 GPU를 안전하게 나눠 씁니다.')}</p>
          <div className="runtime-gpu-actions">
            <button type="button" disabled={gpuBusy||saving} onClick={()=>void checkGpu('status')}>{ui('GPU 상태 확인')}</button>
            <button type="button" disabled={gpuBusy||saving} onClick={()=>void checkGpu('cuda_check')}>{ui('CUDA 환경 점검')}</button>
          </div>
          {gpuStatus&&<div className={`runtime-gpu-status${gpuStatus.ok?' is-ok':' is-warn'}`} role="status">
            {gpuStatus.gpu?.available&&<div><strong>{gpuStatus.gpu.name}</strong> · VRAM {gpuStatus.gpu.memoryUsedMiB}/{gpuStatus.gpu.memoryTotalMiB} MiB · CUDA {gpuStatus.gpu.cudaVersion||'-'} · {gpuStatus.gpu.temperatureC}°C</div>}
            {gpuStatus.queue&&<small>{ui('대기열: 실행 {active}/{max} · 대기 {waiting}',{active:gpuStatus.queue.active,max:gpuStatus.queue.maxConcurrent,waiting:gpuStatus.queue.waiting})}</small>}
            {gpuStatus.message&&<div>{ui(gpuStatus.message)}</div>}
          </div>}
        </div>
      </section>}
      {snapshot.resourceTemplates&&<section className="runtime-resource-settings" aria-label={ui('VM 리소스')}>
        <h3>{ui('VM 리소스')}</h3>
        <div className="runtime-resource-templates">{Object.entries(snapshot.resourceTemplates).map(([key,template])=><label key={key} className={resource===key?'selected':''}>
          <input id={`${fieldId}-resource-${key}`} type="radio" name="runtime-resource-template" value={key} checked={resource===key} disabled={saving||!canManage} onChange={()=>{setResource(key);setMessage('');setError('');}} />
          <strong>{ui(template.label)}</strong><span>{template.vcpus} vCPU · {template.memoryMiB/1024} GiB RAM</span>
        </label>)}</div>
        <p>{ui('템플릿을 변경하면 VM이 종료되고 모든 언어의 변수와 함수가 초기화됩니다. 파일은 유지됩니다.')}</p>
        <p>{ui('서버 자원이 부족하면 실행이 제한될 수 있습니다.')}</p>
        <button type="button" disabled={!canManage||saving||resource===snapshot.resourceTemplate} onClick={applyResources}>{ui('VM 템플릿 적용')}</button>
      </section>}
      {snapshot.lifetime&&lifetime&&<VmLifetimeSettings value={lifetime} saved={snapshot.lifetime} choices={snapshot.idleMinuteChoices} disabled={saving||!canManage} onChange={next=>{setLifetime(next);setMessage('');setError('');}} onApply={applyLifetime}/>}
      {snapshot.diskSizesGiB&&<section className="runtime-resource-settings" aria-label={ui('VM 디스크')}>
        <h3>{ui('VM 디스크')}</h3>
        <label>{ui('디스크 용량')}<select id={`${fieldId}-disk`} name="runtime-disk" aria-label={ui('디스크 용량')} value={disk} disabled={saving||!canManage} onChange={event=>{setDisk(Number(event.target.value));setMessage('');setError('');}}>{snapshot.diskSizesGiB.map(size=><option key={size} value={size} disabled={size<snapshot.diskGiB}>{size} GiB</option>)}</select></label>
        <p>{ui('OS와 설치된 패키지를 포함한 전체 디스크 용량입니다. 축소는 지원하지 않습니다.')}</p>
        <p>{ui('확장하면 VM이 종료되어 변수와 함수가 초기화됩니다. 파일은 보존되며 서버 여유 공간이 필요합니다.')}</p>
        <button type="button" disabled={!canManage||saving||disk===snapshot.diskGiB} onClick={applyDisk}>{ui('디스크 용량 적용')}</button>
      </section>}
      <div className="runtime-settings-selectors"><label>{ui('프로그래밍 언어')}<select id={`${fieldId}-language`} name="runtime-language" aria-label={ui('실행 언어')} value={language} disabled={saving} onChange={event=>{setLanguage(event.target.value);setMessage('');setError('');}}>{Object.entries(snapshot.catalog).map(([key,value])=><option key={key} value={key}>{value.label}</option>)}</select></label>
      <label>{ui('컴파일러 / 인터프리터')}<select id={`${fieldId}-engine`} name="runtime-engine" aria-label={ui('컴파일러 / 인터프리터')} value={draft.engine} disabled={saving||!canManage} onChange={event=>{setDrafts(current=>({...current,[language]:selectRuntimeEngine(language,current[language],event.target.value)}));setMessage('');setError('');}}>{Object.entries(catalog.engines).map(([key,value])=><option key={key} value={key}>{value.label}</option>)}</select></label></div>
      <p className="runtime-settings-mode">{ui(draft.executionMode==='precompiled'?'사전 빌드 버튼으로 준비한 결과물만 실행합니다. 코드나 옵션 변경 후에는 다시 빌드하세요. 코드 객체는 독립 프로그램으로 실행되어 변수를 공유하지 않습니다.':catalog.engines[draft.engine].mode==='program'?'독립 프로그램 모드: main이 필요하며 코드 객체 사이에 메모리를 공유하지 않습니다.':catalog.engines[draft.engine].mode==='file'?'파일 단위 실행: 코드 객체마다 파일 전체를 검사합니다. main이 있으면 프로그램으로 실행하고, 없으면 정리·증명만 검사합니다.':'같은 언어의 코드 객체는 변수와 함수를 공유합니다.')}</p>
      <div className="runtime-settings-fields">{Object.entries(catalog.fields).map(([key,field])=>field.type==='dependencies'?<label className="runtime-java-dependencies" key={key+'-'+snapshot.revision+'-'+generation.current}>{ui(field.label)}<textarea id={`${fieldId}-field-${key}`} name={`runtime-field-${key}`} aria-label={ui(field.label)} defaultValue={(draft[key]||[]).join('\n')} rows={4} spellCheck={false} disabled={saving||!canManage} placeholder="org.apache.commons:commons-lang3:3.17.0" onChange={event=>change(key,event.target.value.split(/\s+/).filter(Boolean))}/><small>{ui('한 줄에 group:artifact:version 하나를 입력하세요. 하위 의존성도 함께 설치합니다.')}</small></label>:field.type==='boolean'?<label className="runtime-setting-toggle" key={key}><input id={`${fieldId}-field-${key}`} name={`runtime-field-${key}`} type="checkbox" checked={draft[key]} disabled={saving||!canManage} onChange={event=>change(key,event.target.checked)} />{ui(field.label)}</label>:<label key={key}>{ui(field.label)}<select id={`${fieldId}-field-${key}`} name={`runtime-field-${key}`} aria-label={ui(field.label)} value={draft[key]} disabled={saving||!canManage} onChange={event=>change(key,event.target.value)}>{field.values.filter(value=>language!=='java'||key!=='release'||Number(value)<=Number(draft.engine.replace('jdk',''))).map(value=><option value={value} key={value}>{field.labels?.[value]?ui(field.labels[value]):key==='optimization'?'-O'+value:key==='standard'?'-std='+value:value}</option>)}</select></label>)}</div>
      {language==='java'&&Boolean(draft.dependencies?.length)&&<button type="button" disabled={!canManage||saving||dirty} onClick={retryJava}>{ui('라이브러리 설치 / 다시 시도')}</button>}
      {draft.executionMode==='precompiled'&&<p>{ui(language==='python'?'Python은 바이트코드를 저장합니다.':language==='javascript'?'JavaScript는 V8 코드 캐시를 저장하며 실행 중 JIT 최적화가 발생할 수 있습니다.':language==='bash'?'Shell은 컴파일 대신 구문 검사를 수행하고 준비된 스크립트를 실행합니다.':language==='lean4'?'Lean은 main 정의가 있는 파일을 네이티브 프로그램으로 컴파일합니다. 증명 검사만 하려면 기존 실행 모드를 사용하세요.':language==='rust'?'Rust는 fn main()이 있는 완전한 프로그램을 rustc로 빌드합니다.':'C/C++은 main 함수, Java는 main 메서드가 있는 완전한 프로그램이 필요합니다.')}</p>}
      {language==='python'&&<p>{ui('Python 버전별 패키지는 별도로 설치합니다.')}</p>}
      <p className="runtime-settings-notice">{ui('적용하면 해당 언어의 변수와 함수가 초기화됩니다. 저장 파일과 기존 결과는 유지됩니다.')}</p>
    </>}
    {error&&<p className="runtime-settings-error" role="alert">{ui(error)}</p>}{message&&<p role="status">{ui(message)}</p>}
    <footer><button type="button" disabled={loading||saving} onClick={load}>{ui('다시 불러오기')}</button><button className="runtime-settings-apply" type="button" disabled={!canManage||loading||saving||!dirty} onClick={apply}>{ui(saving?'적용 중…':'이 언어에 적용')}</button></footer>
  </section></div>,document.querySelector('.canvas-app-page')||document.body);
}
