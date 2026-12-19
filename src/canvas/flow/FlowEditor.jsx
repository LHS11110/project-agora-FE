import React, { useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ui } from '../../i18n/locale.js';
import { useUiLocale } from '../../i18n/useUiLocale.js';
import { changeNode, newNode, readFlow, reset, validate } from './model.js';
import { edgePath, indexFlow } from './graphView.js';
import './flow.css';

const labels = { waiting: '대기', working: '진행 중', done: '완료', failed: '실패' };
const stop = e => e.stopPropagation();

function cancelDrag(ref) {
  const d = ref.current;
  if (!d) return;
  cancelAnimationFrame(d.frame);
  d.el.style.transform = '';
  for (const [path,edge] of d.paths) {
    if (path.getAttribute('d') === edgePath(edge,d.painted)) path.setAttribute('d',edgePath(edge));
  }
  ref.current = null;
}

export default function FlowEditor(props) {
  useUiLocale();
  const { text, kind, format } = props.item;
  const graph = useMemo(() => {
    try {
      const flow = readFlow({ text, kind, format });
      return { flow, ...indexFlow(flow) };
    } catch { return null; }
  }, [text, kind, format]);
  if (!graph) return <div>{ui('워크플로 데이터를 읽을 수 없습니다.')}</div>;
  return <Graph key={props.id} {...props} graph={graph}/>;
}

function Graph({ id, item, onChange, readOnly, interactive = true, openIde, canRun, graph, view, invalidate }) {
  const [selected, setSelected] = useState(view.selected);
  const [link, setLink] = useState('');
  const [error, setError] = useState('');
  const drag = useRef(null), paths = useRef(new Map()), root = useRef(null);
  const fieldId = useId();
  const arrow = fieldId.replace(/:/g,'');
  const { flow, done, edges, available, width, height } = graph;
  const nodes = flow.nodes, running = Boolean(flow.run), frozen = readOnly || running;
  const byId = key => graph.byId.get(key);
  const node = byId(selected) || nodes[0];
  function select(key) {
    if (view.selected === key) return;
    view.selected = key;
    setSelected(key);
    invalidate?.(id);
  }
  // Restore before capture or first paint. Ignore scroll events from inert capture hosts.
  useLayoutEffect(() => {
    const elements = root.current.querySelectorAll('[data-flow-scroll]');
    for (const el of elements) {
      const pos = view.scroll.get(el.dataset.flowScroll);
      if (pos) { el.scrollLeft = pos.x; el.scrollTop = pos.y; }
    }
    // The final scroll event can arrive after deselection. Snapshot offsets
    // synchronously before the DOM hands the object back to the GPU.
    if (!interactive) return;
    const capture = el => {
      const key = el.dataset.flowScroll, old = view.scroll.get(key);
      if ((old?.x ?? 0) === el.scrollLeft && (old?.y ?? 0) === el.scrollTop) return;
      view.scroll.set(key,{x:el.scrollLeft,y:el.scrollTop});
      invalidate?.(id);
    };
    const remember = e => capture(e.currentTarget);
    for (const el of elements) el.addEventListener('scroll',remember,{passive:true});
    return () => {
      for (const el of elements) {
        el.removeEventListener('scroll',remember);
        if (el.isConnected) capture(el);
      }
    };
  }, [view,interactive,id,invalidate,Boolean(node)]);
  useLayoutEffect(() => () => cancelDrag(drag), [graph, frozen, interactive]);
  function save(build, title = item.title) {
    if (readOnly) return;
    try {
      const text = JSON.stringify(validate(build()));
      const ok = onChange(id, previous => {
        if (previous.text !== item.text || previous.title !== item.title) return previous;
        return { ...previous, title, text };
      });
      if (ok === false) throw Error(ui('변경되지 않았습니다. 권한과 최신 상태를 확인하세요.'));
      setError('');
      return true;
    } catch (err) { setError(err.message); }
  }
  const edit = patch => save(() => changeNode(flow,node.id,patch));
  function add(type) {
    const i = nodes.length;
    const n = newNode(crypto.randomUUID(), ui(type === 'agent' ? '새 작업' : '승인'), 24 + i%3*206, 54 + Math.floor(i/3)*126, '', type);
    while (nodes.some(other => Math.abs(other.x-n.x)<165 && Math.abs(other.y-n.y)<85)) n.y += 105;
    if (save(() => ({ ...flow, nodes: [...nodes,n] }))) select(n.id);
  }
  function start(e,n) {
    if (e.button !== 0 || drag.current) return;
    select(n.id);
    if (frozen) return;
    if (link) {
      if (link !== n.id && !n.after.includes(link)) save(() => changeNode(flow,n.id,{ after: [...n.after,link] }));
      setLink('');
      return;
    }
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    const connected = graph.incident.get(n.id).map(edge => [paths.current.get(edge.key),edge]);
    drag.current = { n, el, paths:connected, pointer:e.pointerId, x:e.clientX, y:e.clientY, scale:el.getBoundingClientRect().width/el.offsetWidth };
  }
  function move(e, finish) {
    const d = drag.current;
    if (!d || d.pointer !== e.pointerId || frozen) return;
    const clamp = v => Math.max(4,Math.min(5000,Math.round(v)));
    const point = { id:d.n.id, x:clamp(d.n.x+(e.clientX-d.x)/d.scale), y:clamp(d.n.y+(e.clientY-d.y)/d.scale) };
    if (!finish) {
      d.next = point;
      if (!d.frame) d.frame = requestAnimationFrame(() => {
        d.frame = 0;
        d.painted = d.next;
        d.el.style.transform = `translate(${d.next.x-d.n.x}px,${d.next.y-d.n.y}px)`;
        for (const [path,edge] of d.paths) path.setAttribute('d',edgePath(edge,d.next));
      });
      return;
    }
    cancelDrag(drag);
    if (point.x !== d.n.x || point.y !== d.n.y) save(() => changeNode(flow,d.n.id,point));
  }
  return <section ref={root} className="flow-editor" onWheel={interactive ? stop : undefined}>
    <header><b>◇</b> {ui('오케스트레이션')} <small>{ui(running ? done === nodes.length ? '실행 완료' : '실행 중' : '편집')} · {done}/{nodes.length}</small></header>
    <div className="flow-content" data-flow-scroll="content" data-object-action={interactive?"agent-flow":undefined} style={{pointerEvents:interactive?'auto':'none'}} onPointerDown={stop} onDoubleClick={stop} onKeyDown={stop}>
      <div className="flow-tools">
        <input id={`${fieldId}-title`} name="flow-title" aria-label={ui('워크플로 이름')} value={item.title || ''} maxLength={64} disabled={frozen} onChange={e=>save(()=>flow,e.target.value)}/>
        <button disabled={frozen} onClick={()=>add('agent')}>{ui('＋ 작업')}</button>
        <button disabled={frozen} onClick={()=>add('approval')}>{ui('＋ 승인')}</button>
        <button disabled={frozen || !node} onClick={()=>setLink(link?'':node.id)}>{ui(link?'연결 취소':'연결 →')}</button>
        <button className="flow-run" disabled={readOnly || (!running && !canRun)} onClick={()=>{
          if (running && !window.confirm(ui('실행을 종료하고 결과를 지울까요?'))) return;
          if (save(()=>reset(flow,running?'':crypto.randomUUID()))) setLink('');
        }}>{ui(running?'종료 · 초기화':'▶ 실행')}</button>
        {openIde && <button onClick={openIde}>{ui('IDE에서 열기')}</button>}
      </div>
      <input id={`${fieldId}-goal`} name="flow-goal" aria-label={ui('실행 목표')} placeholder={ui('에이전트가 함께 수행할 목표를 입력하세요')} disabled={frozen} maxLength={1500} value={flow.goal} onChange={e=>save(()=>({...flow,goal:e.target.value}))}/>
      {(link || error) && <div role="status">{error || ui('{name} → 다음 단계를 선택하세요', { name: byId(link)?.name || ui('이름 없음') })}</div>}
      <div className="flow-scroll" data-flow-scroll="scroll">
        <div className="flow-board" style={{width,height}}>
          <svg width="100%" height="100%">
            <defs><marker id={arrow} markerWidth="6" markerHeight="6" refX="5" refY="3" orient="auto"><path d="M0 0 L6 3 L0 6Z" fill="#5882c5"/></marker></defs>
            {edges.map(edge => <path key={edge.key} ref={el => {
              if (el) paths.current.set(edge.key,el);
              else paths.current.delete(edge.key);
            }} d={edgePath(edge)} stroke="#5882c5" strokeWidth="2" fill="none" markerEnd={`url(#${arrow})`}/>)}
          </svg>
          {nodes.map(n=><button key={n.id} aria-pressed={node===n} className="flow-card" data-state={n.state}
            style={{left:n.x,top:n.y}} onPointerDown={e=>start(e,n)} onPointerMove={e=>move(e,false)} onPointerUp={e=>move(e,true)}
            onPointerCancel={()=>cancelDrag(drag)} onLostPointerCapture={()=>cancelDrag(drag)} onClick={()=>select(n.id)}>
            <small>{n.type==='agent' ? n.worker || n.agent || ui('MCP 에이전트') : ui('사람 승인')}</small>
            <strong>{n.name || ui('이름 없음')}</strong>
            <span>{available.has(n.id) ? ui(n.type==='approval'?'승인 요청':'배정 가능') : ui(labels[n.state])}</span>
          </button>)}
        </div>
      </div>
      {node && <div className="flow-detail" data-flow-scroll="detail">
        <div className="flow-tools">
          <input id={`${fieldId}-node-name`} name="flow-node-name" aria-label={ui('단계 이름')} disabled={frozen} maxLength={48} value={node.name} onChange={e=>edit({name:e.target.value})}/>
          {node.type==='agent' && <input id={`${fieldId}-node-agent`} name="flow-node-agent" aria-label={ui('담당자')} disabled={frozen} value={node.agent} maxLength={16} placeholder={ui('agent_7 또는 공란')} onChange={e=>edit({agent:e.target.value})}/>}
          {!running && <button disabled={readOnly} onClick={()=>{if(save(()=>({...flow,nodes:nodes.filter(n=>n!==node).map(n=>({...n,after:n.after.filter(k=>k!==node.id)}))}))) setLink('');}}>{ui('단계 삭제')}</button>}
          {available.has(node.id) && node.type==='approval' && <button className="flow-run" disabled={readOnly} onClick={()=>edit({state:'done',output:ui('승인됨')})}>{ui('승인')}</button>}
          {['failed','working'].includes(node.state) && <button disabled={readOnly} onClick={()=>edit({state:'waiting',worker:'',claim:'',output:''})}>{ui('다시 배정')}</button>}
        </div>
        <textarea id={`${fieldId}-node-task`} name="flow-node-task" data-flow-scroll="task" aria-label={ui('작업 지시')} placeholder={ui('지시 사항')} disabled={frozen} maxLength={1500} value={node.task} onChange={e=>edit({task:e.target.value})}/>
        {node.after.map(key=><div key={key}><button disabled={frozen} onClick={()=>edit({after:node.after.filter(k=>k!==key)})}>{byId(key).name} → {node.name} {frozen?'':'×'}</button>{byId(key).output && <pre>{byId(key).output}</pre>}</div>)}
        {node.output && <pre>{node.output}</pre>}
        <small>{ui('실행하면 MCP 클라이언트가 canvas_flow로 목표·지시·선행 결과를 가져갑니다. 담당자를 비우면 쓰기 권한이 있는 에이전트가 맡을 수 있습니다. 비밀 정보는 입력하지 마세요.')}</small>
      </div>}
    </div>
  </section>;
}
