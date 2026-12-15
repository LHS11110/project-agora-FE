import {useId} from 'react';
import {ui} from '../../i18n/locale.js';
import {formatMinutes} from '../diagnostics/vmMetrics.js';
import {UNTIL_CHOICES,fromLocalInput,lifetimeMode,localInput,untilAfter} from './runtimeSettings.js';

const MODES=[['idle','사용하지 않으면 종료'],['until','지정한 시각까지 유지'],['always','계속 켜 두기']];

/** How long the canvas VM stays on when nobody uses it. */
export default function VmLifetimeSettings({value,saved,choices,disabled,onChange,onApply}){
  const fieldId=useId(),set=changes=>onChange({...value,...changes});
  const dirty=JSON.stringify(value)!==JSON.stringify(saved);
  return <section className="runtime-resource-settings" aria-label={ui('VM 유지 시간')}>
    <h3>{ui('VM 유지 시간')}</h3>
    <div className="runtime-resource-templates" role="radiogroup" aria-label={ui('VM 유지 시간')}>{MODES.map(([mode,label])=><label key={mode} className={value.mode===mode?'selected':''}>
      <input id={`${fieldId}-${mode}`} type="radio" name="runtime-lifetime-mode" value={mode} checked={value.mode===mode} disabled={disabled} onChange={()=>onChange(lifetimeMode(value,mode))}/>
      <strong>{ui(label)}</strong>
    </label>)}</div>
    {value.mode==='until'&&<>
      <label>{ui('유지할 시각')}<input id={`${fieldId}-until`} name="runtime-lifetime-until" type="datetime-local" value={value.until?localInput(value.until):''} min={localInput(Date.now())} max={localInput(untilAfter(30*24-1))} disabled={disabled} onChange={event=>set({until:fromLocalInput(event.target.value)})}/></label>
      <div className="runtime-lifetime-quick">{UNTIL_CHOICES.map(hours=><button key={hours} type="button" disabled={disabled} onClick={()=>set({until:untilAfter(hours)})}>{ui('지금부터 {v0}',{v0:formatMinutes(hours*60)})}</button>)}</div>
    </>}
    {value.mode!=='always'&&<label>{ui(value.mode==='until'?'그 뒤 사용하지 않을 때 종료까지':'마지막 사용 후 종료까지')}<select id={`${fieldId}-idle`} name="runtime-lifetime-idle" value={value.idleMinutes} disabled={disabled} onChange={event=>set({idleMinutes:Number(event.target.value)})}>{choices.map(minutes=><option key={minutes} value={minutes}>{formatMinutes(minutes)}</option>)}</select></label>}
    {value.mode!=='always'&&<label className="runtime-setting-toggle"><input id={`${fieldId}-containers`} name="runtime-lifetime-containers" type="checkbox" checked={value.keepContainers} disabled={disabled} onChange={event=>set({keepContainers:event.target.checked})}/>{ui('실행 중인 컨테이너가 있으면 VM을 계속 켜 두기')}</label>}
    <p>{ui('VM은 꺼진 상태에서 저절로 켜지지 않으며, 켜진 뒤부터 이 설정을 따릅니다. 적용해도 실행 중인 작업은 멈추지 않습니다.')}</p>
    {(value.mode!=='idle'||value.keepContainers)&&<p>{ui('서버에서 동시에 켤 수 있는 VM 수는 정해져 있습니다. 오래 켜 두면 다른 캔버스의 VM이 켜지지 못할 수 있습니다.')}</p>}
    <button type="button" disabled={disabled||!dirty||(value.mode==='until'&&!value.until)} onClick={onApply}>{ui('VM 유지 시간 적용')}</button>
  </section>;
}
