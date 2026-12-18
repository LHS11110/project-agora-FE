import { useRef, useState } from 'react';
import { logicGateGeometry } from '../logicGates.js';
import { display, outputs, ports, symbols } from './simulator.js';

const shape = Object.fromEntries(Object.entries(symbols).map(([name,type]) => [name,logicGateGeometry(type,90,60)]));
const color = value => value == null ? 'var(--unknown)' : value ? 'var(--high)' : 'var(--low)';
function pin(n, dir, name) {
  const list = ports(n.type,dir);
  const index = list.indexOf(name);
  return { x:n.x + (dir === 'input' ? 0 : 90), y:n.y + 30 + (index - (list.length-1)/2)*24 };
}
const bounded = (x,max) => Math.max(0,Math.min(max,Math.round(x/4)*4));

export default function Diagram({ circuit, values, active, choose, run, source, setSource, disabled, zoom }) {
  const svg = useRef(null);
  const [drag,setDrag] = useState(null);
  const nodes = circuit.nodes.map(n => drag?.id === n.id ? {...n,x:drag.x,y:drag.y} : n);
  const lookup = new Map(nodes.map(n => [n.id,n]));
  const width = Math.max(640,...nodes.map(n=>n.x+145)), height = Math.max(340,...nodes.map(n=>n.y+94));
  const point = e => new DOMPoint(e.clientX,e.clientY).matrixTransform(svg.current.getScreenCTM().inverse());
  const start = (e,n) => {
    if (e.button !== 0) return;
    choose(n.id);
    if (disabled) return;
    const p = point(e);
    svg.current.setPointerCapture(e.pointerId);
    setDrag({ id:n.id,x:n.x,y:n.y,dx:p.x-n.x,dy:p.y-n.y });
  };
  const move = e => {
    if (!drag) return;
    const p = point(e);
    setDrag({...drag,x:bounded(p.x-drag.dx,4000),y:bounded(p.y-drag.dy,3000)});
  };
  const finish = () => {
    if (!drag) return;
    const n = circuit.nodes.find(n => n.id === drag.id);
    if (n && (drag.x !== n.x || drag.y !== n.y)) run('move '+n.id+' '+drag.x+' '+drag.y);
    setDrag(null);
  };
  const terminal = (n,dir,name) => {
    const key = n.id+'.'+name, output = dir === 'output';
    const p = pin(n,dir,name), value = values.get(output ? key : n.inputs[name]);
    function usePin(e) {
      e.stopPropagation();
      if (disabled) return;
      if (output) setSource(source === key ? null : key);
      else if (source) run('wire '+source+' '+key);
      else if (n.inputs[name]) run('unwire '+key);
      else choose(n.id);
    }
    return <g key={key} data-pin={key} className="ll-pin" onPointerDown={usePin} transform={'translate('+p.x+' '+p.y+')'}>
      <title>{key} = {display(value)}</title>
      <circle r="11" fill="transparent"/>
      <circle r={key === source ? 8 : 5} fill={color(value)} stroke="var(--panel)" strokeWidth="1.5"/>
      {!output && <text x="-9" y="4" textAnchor="end">{name.toUpperCase()}</text>}
      {output && <text x="10" y="4">{name === 'out' ? '' : name+' '}{display(value)}</text>}
    </g>;
  };
  return <div className="ll-scroll ll-board">
    <svg ref={svg} viewBox={'-12 -4 '+(width+24)+' '+height} style={{width:Math.round(width*zoom),height:Math.round(height*zoom)}}
      onPointerMove={move} onPointerUp={finish} onPointerCancel={()=>setDrag(null)}
      onPointerDown={e=>{ if(e.target===svg.current){choose(null);setSource(null);} }}>
      {nodes.flatMap(n => Object.entries(n.inputs).map(([name,key]) => {
        const [from,out] = key.split('.');
        const a=pin(lookup.get(from),'output',out), b=pin(n,'input',name);
        const mid=(a.x+b.x)/2 + (name === 'a' ? -12 : 12);
        const d = b.x-a.x > 70 ? 'M'+a.x+' '+a.y+' H'+mid+' V'+b.y+' H'+b.x
          : 'M'+a.x+' '+a.y+' h30 V'+(n.y+85)+' H'+(b.x-32)+' V'+b.y+' H'+b.x;
        return <path key={n.id+'.'+name} data-wire={n.id+'.'+name} d={d} fill="none" stroke={color(values.get(key))}
          strokeDasharray={values.get(key)==null?'5 4':undefined} strokeWidth="2.5" strokeLinejoin="round"/>;
      }))}
      {nodes.map(n=>{
        const val = values.get(n.id+'.'+outputs(n)[0]);
        const simple = ['IN','CLOCK','OUT'].includes(n.type);
        const geometry = n.type !== 'FULL-ADDER' && shape[n.type];
        return <g key={n.id}>
          <g data-node={n.id} transform={'translate('+n.x+' '+n.y+')'} className="ll-node" onPointerDown={e=>start(e,n)}>
            <rect x="-5" y="-17" width="100" height="85" rx="10" fill="transparent" stroke={active===n.id?'var(--accent)':'none'} strokeDasharray="4 3"/>
            <text x="45" y="-3" textAnchor="middle" fontWeight="700">{n.id}</text>
            {geometry ? geometry.paths.map((path,i)=><polyline key={i} points={path.map(p=>p.x+','+p.y).join(' ')}
              stroke="var(--ink)" strokeWidth="2.1" fill={i===0?'var(--tint)':'none'}/>) :
              <rect y={simple?10:0} width="90" height={simple?40:60} rx="8" fill="var(--panel)" stroke={simple?color(val):'var(--ink)'} strokeWidth="2"/>}
            {simple ? <text x="45" y="36" fontSize="18" fontWeight="700" textAnchor="middle" fill={color(val)}>{display(val)}</text>
              : !geometry && <text x="45" y="34" textAnchor="middle">{n.type === 'FULL-ADDER'?'FA':n.type}</text>}
            <text x="45" y={simple?64:73} textAnchor="middle" className="ll-kind">{n.type}</text>
          </g>
          {['input','output'].map(dir=>ports(n.type,dir).map(name=>terminal(n,dir,name)))}
        </g>;
      })}
    </svg>
  </div>;
}
