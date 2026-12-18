import { useEffect, useMemo, useState } from 'react';
import { display, execute, label, outputs, types, validateCircuit } from './simulator.js';
import { importCircuit } from './importCircuit.js';
import Diagram from './Diagram.jsx';
import { Wave, Truth } from './Readout.jsx';
import { ui } from '../../i18n/locale.js';
import { useUiLocale } from '../../i18n/useUiLocale.js';
import './logic.css';

const stop = e => e.stopPropagation();
const examples = { half:'반가산기', adder:'8비트 가산기', register:'D 레지스터' };
const guide = `add IN A   ·   add AND G 260 72   ·   add OUT Y
wire A G.a   ·   wire G Y   ·   unwire G.a
set A 1 B 0   ·   width 8   ·   set A 0x2a   ·   tick 4
move G 160 40   ·   rename G Gate   ·   remove Gate
read Y   ·   assert Y 1   ·   table   ·   wave
start / stop   ·   reset   ·   clear   ·   demo half / adder / register   ·   import`;

export default function LogicLab({ id, circuit, selected, getItems, readOnly, onChange }) {
  useUiLocale();
  const [active,choose] = useState(null), [source,setSource] = useState(null);
  const [type,setType] = useState('AND'), [zoom,setZoom] = useState(1);
  const [view,setView] = useState('wave'), [script,setScript] = useState('');
  const [error,setError] = useState(''), [note,setNote] = useState('');
  const [steps,setSteps] = useState(4);
  const [running,setRunning] = useState(false);
  const result = useMemo(()=>{
    try { return validateCircuit(circuit); }
    catch(e) { return {error:e.message}; }
  },[circuit]);
  useEffect(()=>{ if (!selected || readOnly) { setRunning(false); setSource(null); } },[selected,readOnly]);
  useEffect(()=>{
    if (!running || !selected || readOnly || result.error) return;
    const handle = setTimeout(()=>run('tick'),500);
    return ()=>clearTimeout(handle);
  },[running,selected,readOnly,circuit]);
  if (result.error) return <div className="ll-error">{result.error}</div>;
  const {nodes,bits} = circuit;
  const current = nodes.find(n=>n.id===active);
  const pins = nodes.filter(n=>['IN','CLOCK'].includes(n.type));
  const probes = nodes.filter(n=>n.type==='OUT');
  function run(text) {
    if (readOnly) return false;
    try {
      const next = execute(circuit,text,()=>importCircuit(getItems()));
      if (next.play && !selected) throw Error(ui('연속 실행 전에 회로 제목을 눌러 선택하세요.'));
      if (JSON.stringify(next.circuit)!==JSON.stringify(circuit) && onChange(id,{circuit:next.circuit}) === false)
        throw Error(ui('회로를 저장할 수 없습니다.'));
      if (next.play !== undefined) setRunning(next.play);
      if (next.view) setView(next.view);
      setError(''); setNote(next.message || (text === 'tick' ? '' : text.slice(-85))); setSource(null);
      return true;
    } catch(e) { setRunning(false); setError(e.message); return false; }
  }
  function replace(command) {
    if (nodes.length && !confirm(ui('현재 회로와 파형을 바꿀까요?'))) return;
    setRunning(false);
    if (run(command)) { choose(null); setView('wave'); }
  }
  function add() {
    let i = 1;
    const prefix = type==='FULL-ADDER' ? 'FA' : type;
    while (nodes.some(n=>n.id===prefix+i)) i++;
    if (run('add '+type+' '+prefix+i)) choose(prefix+i);
  }
  const message = source ? ui('{v0} → 연결할 입력 핀을 누르세요.', { v0: label(source) }) :
    view === 'console' && note ? note : result.missing.length ? ui('미연결 · {v0}', { v0: result.missing.join(', ') }) : note || ui('출력 핀 → 입력 핀으로 연결 · 연결된 입력 핀을 누르면 해제');
  return <section className="ll">
    <header><strong>{ui('논리 회로')}</strong><span>{ui('{v0} 소자', { v0: nodes.length })}</span><span className="ll-time">t = {circuit.time}</span>
      <span className="ll-key">● 1</span><span>● 0</span><span className="ll-x">● X</span></header>
    <div className="ll-body" data-object-action="logic-lab" onPointerDown={stop} onDoubleClick={stop} onKeyDown={stop} onWheel={e=>{if(selected)stop(e);}}>
      <div className="ll-tools">
        <fieldset disabled={readOnly}>
          <select name="logic-type" aria-label={ui('소자 종류')} value={type} onChange={e=>setType(e.target.value)}>{types.map(t=><option key={t}>{t}</option>)}</select>
          <button className="ll-primary" onClick={add}>{ui('+ 추가')}</button>
          <select name="logic-width" aria-label={ui('데이터 폭')} value={bits} onChange={e=>run('width '+e.target.value)}>
            {Array.from({length:16},(_,i)=><option key={i} value={i+1}>{i+1} bit</option>)}
          </select>
          <select name="logic-load" value="" aria-label={ui('회로 불러오기')} onChange={e=>replace(e.target.value)}><option value="" disabled>{ui('불러오기')}</option>
            {Object.entries(examples).map(([key,name])=><option key={key} value={'demo '+key}>{ui(name)}</option>)}
            <option value="import">{ui('캔버스 도형 가져오기')}</option><option value="clear">{ui('빈 회로')}</option>
          </select>
        </fieldset>
        <button title={ui('축소')} onClick={()=>setZoom(Math.max(.4,zoom-.15))}>−</button>
        <button title={ui('원래 크기')} onClick={()=>setZoom(1)}>{Math.round(zoom*100)}%</button>
        <button title={ui('확대')} onClick={()=>setZoom(Math.min(2,zoom+.15))}>+</button>
        {source && <button onClick={()=>setSource(null)}>{ui('배선 취소')}</button>}
      </div>
      <div className="ll-main">
        <Diagram {...{circuit,active,choose,run,source,setSource,zoom}} values={result.values} disabled={readOnly}/>
        <aside className="ll-scroll">
          <h4>{ui('입력 · {v0} bit', { v0: bits })}</h4>
          {pins.map(n=><form key={n.id} onSubmit={e=>{e.preventDefault();run('set '+n.id+' '+e.currentTarget.elements.level.value);}}>
            <label htmlFor={id+'-'+n.id}>{n.id}</label>
            {bits===1 || n.type==='CLOCK' ?
              <button type="button" disabled={readOnly} data-input={n.id} aria-pressed={!!n.value} onClick={()=>run('set '+n.id+' '+(1-n.value))}>{n.type==='CLOCK'?'CLK ':''}{n.value}</button> :
              <><input key={n.value} aria-label={n.id} id={id+'-'+n.id} data-input={n.id} name="level" required pattern="(0[bB][01]+|0[xX][0-9a-fA-F]+|[0-9]+)" defaultValue={n.value} disabled={readOnly}/>
              <button disabled={readOnly}>↵</button></>}
          </form>)}
          <h4>{ui('출력')}</h4>
          {probes.map(n=>{
            const value = result.values.get(n.id+'.out');
            return <div className="ll-output" key={n.id}><span>{n.id}</span><b data-output={n.id} data-value={value}>{display(value)}</b>
              {value!=null && bits>1 && <small>0x{value.toString(16).toUpperCase()} · {value.toString(2).padStart(bits,'0')}</small>}</div>;
          })}
          {!probes.length && <small>{ui('OUT을 추가해 신호를 표시하세요.')}</small>}
          {current && <><h4>{ui('{v0} · 선택됨', { v0: current.type })}</h4>
            {outputs(current).map(pin=><div key={pin}>{pin} = {display(result.values.get(current.id+'.'+pin))}</div>)}
            <form onSubmit={e=>{e.preventDefault(); const name=e.currentTarget.elements.nameField.value; if(run('rename '+current.id+' '+name))choose(name);}}>
              <input key={current.id} name="nameField" maxLength="16" required pattern="[A-Za-z][A-Za-z0-9_]*" defaultValue={current.id} aria-label={ui('소자 이름')} disabled={readOnly}/>
              <button disabled={readOnly}>{ui('변경')}</button></form>
            <button disabled={readOnly} onClick={()=>{run('remove '+current.id); choose(null);}}>{ui('소자 삭제')}</button></>}
        </aside>
      </div>
      <div className="ll-message" role="status" data-error={!!error} title={error || message}>{error || message}</div>
      <div className="ll-tools">
        {Object.entries({wave:'파형',table:'진리표',console:'명령어'}).map(([v,name])=>
          <button key={v} aria-pressed={view===v} onClick={()=>setView(v)}>{ui(name)}</button>)}
        <fieldset disabled={readOnly}>
          <button onClick={()=>{setRunning(false);run('reset');}}>{ui('초기화')}</button>
          <button onClick={()=>run('tick')}>{ui('한 스텝')}</button>
          <input name="logic-steps" type="number" min="1" max="256" value={steps} aria-label={ui('스텝 수')} onChange={e=>setSteps(e.target.value)}/>
          <button disabled={!steps} onClick={()=>run('tick '+steps)}>{ui('실행')}</button>
          <button className="ll-primary" disabled={!selected} onClick={()=>run(running?'stop':'start')}>{running?ui('Ⅱ 정지'):ui('▶ 연속')}</button>
        </fieldset>
      </div>
      {view==='table'?<Truth circuit={circuit} run={run} readOnly={readOnly}/>:view==='wave'?<Wave circuit={circuit}/>:
        <div className="ll-console">
          <textarea name="logic-script" aria-label={ui('회로 명령어')} disabled={readOnly} spellCheck="false" value={script} onChange={e=>setScript(e.target.value)}
            onKeyDown={e=>{ if(e.key==='Enter' && (e.ctrlKey||e.metaKey)) {e.preventDefault();run(script);} }}
            placeholder="set A 1; set B 1; read Carry"/>
          <button className="ll-primary" disabled={readOnly} onClick={()=>run(script)}>{ui('명령 실행')}</button>
          <pre>{guide}</pre>
        </div>}
    </div>
  </section>;
}
