import { useEffect, useRef } from 'react';
import { display, label, signals, truthTable } from './simulator.js';
import { ui } from '../../i18n/locale.js';
import { useUiLocale } from '../../i18n/useUiLocale.js';

export function Wave({ circuit }) {
  useUiLocale();
  const scroll = useRef(null);
  useEffect(()=>{ scroll.current.scrollLeft = scroll.current.scrollWidth; },[circuit.time]);
  const keys = signals(circuit), cols = circuit.frames;
  const step = circuit.bits === 1 ? 29 : 54;
  const w = 11 + step * cols.length, h = 24 + keys.length*28;
  return <div className="ll-scroll ll-trace ll-wave" ref={scroll}>
    <div className="ll-signal-names">{keys.map(key=><span key={key} title={label(key)}>{label(key)}</span>)}</div>
    <svg width={w} height={h} style={{width:w,height:h}} aria-label={ui('시간에 따른 신호 값')}>
      {cols.map((row,i)=><g key={i} transform={'translate('+(1+i*step)+' 0)'}>
        <line y1="15" y2={h} stroke="var(--line)"/>
        <text x="5" y="12" className="ll-kind">{circuit.time-cols.length+1+i}</text>
      </g>)}
      {keys.map((key,j)=><g key={key} transform={'translate(0 '+(18+j*28)+')'}>
        {cols.map((row,i)=>{
          const v=row[j], previous=cols[i-1]?.[j], x=1+i*step;
          if (v==null || circuit.bits>1) return <g key={i}>
            <rect x={x+1} y="3" width={step-2} height="21" fill="var(--tint)" rx="4"/>
            <text x={x+step/2} y="18" textAnchor="middle">{display(v)}</text>
          </g>;
          return <path key={i} d={'M'+x+' '+((previous??v)?5:22)+' V'+(v?5:22)+' h'+step}
            stroke={v?'var(--high)':'var(--low)'} strokeWidth="2.5" fill="none"/>;
        })}
      </g>)}
    </svg>
  </div>;
}

export function Truth({ circuit, run, readOnly }) {
  useUiLocale();
  let table;
  try { table = truthTable(circuit); } catch(e) { return <p>{e.message}</p>; }
  const pins = circuit.nodes.filter(n=>n.type==='IN');
  const apply = row => run('set '+pins.map((n,i)=>n.id+' '+row[i]).join(' '));
  return <div className="ll-scroll ll-trace"><table><thead><tr><th>{ui('입력')}</th>{table.keys.map(key=><th key={key}>{label(key)}</th>)}</tr></thead>
    <tbody>{table.rows.map((row,i)=><tr key={i} className={pins.every((n,j)=>n.value===row[j])?'is-current':''}>
      <td><button disabled={readOnly||!pins.length} onClick={()=>apply(row)}>{ui('적용')}</button></td>{row.map((v,j)=><td key={j} data-value={v}>{display(v)}</td>)}</tr>)}</tbody>
  </table></div>;
}
