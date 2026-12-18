import { useId, useState } from 'react';
import Icon from '../../components/Icon.jsx';
import { ui } from '../../i18n/locale.js';
import { useUiLocale } from '../../i18n/useUiLocale.js';
import { codeLanguageLabel } from '../codeLanguages.js';
import {
  CONVEYOR_ROLE, DEFAULT_SPEED, LAYOUT_LABELS, LAYOUT_MODES, MAX_COLUMNS, MAX_FEEDBACK, MAX_GAP, MAX_SPEED, MAX_TASK, MIN_SPEED, ORDER_LABELS, ROLE_LABELS,
} from './assemblyModel.js';
import '../containers/containers.css';
import './assembly.css';

const stop = event => event.stopPropagation();
const LANGUAGES = ['python', 'javascript', 'typescript', 'java', 'c', 'cpp', 'bash', 'go', 'rust', 'html', 'css', 'sql', 'lean4'];
const PHASES = { waiting: 'pending', coding: 'pending', review: 'review', revise: 'error', placed: 'ready' };
// Presses on controls stay controls: the canvas neither drags nor selects through them.
const controls = selected => ({
  'data-object-action': 'assembly',
  onPointerDown: event => { if (selected || event.target.closest('button,input,textarea,select,form')) stop(event); },
  onKeyDown: stop, onDoubleClick: stop,
  onWheel: event => { if (selected) stop(event); },
});

function RouteNote({ route, item }) {
  if (!route) return null;
  if (!route.placer && !route.conveyors.length) return <p className="network-issue">{ui('연결 도구로 컨베이어 벨트나 배치 객체에 이으면 승인한 결과물이 그곳으로 옮겨집니다.')}</p>;
  const placer = route.placer && item(route.placer);
  return <p className="container-hint assembly-route">
    <Icon name="conveyor" size={13} />{' '}
    {route.conveyors.length > 0 && ui('벨트 {v0}개', { v0: route.conveyors.length })}
    {route.conveyors.length > 0 && ' → '}
    {placer ? (placer.title || ui('배치 객체')) : ui('마지막 벨트 끝')}
  </p>;
}

function Order({ order, product, writable, onFocus, onApprove, onRevise, onRemove }) {
  const fieldId = useId();
  const [feedback, setFeedback] = useState(null);
  const send = event => { event.preventDefault(); if (onRevise(feedback) !== false) setFeedback(null); };
  return <li className="assembly-order" data-status={order.status}>
    <div className="assembly-order-head">
      <span className="container-status" data-phase={PHASES[order.status]}>{ui(ORDER_LABELS[order.status])}</span>
      {order.round > 1 && <small>{ui('{v0}번째 제출', { v0: order.round })}</small>}
      <small className="assembly-order-language">{codeLanguageLabel(order.language || '')}</small>
    </div>
    <p className="assembly-task">{order.task}</p>
    {order.status === 'revise' && order.feedback && <p className="assembly-feedback"><b>{ui('수정 요청')}</b> {order.feedback}</p>}
    {product && <p className="assembly-product"><Icon name="code" size={12} /> <code>{product.filename || ui('코드 객체')}</code></p>}
    {feedback !== null ? <form className="container-settings" onSubmit={send}>
      <label>{ui('고칠 점 · 에이전트가 이 내용을 보고 다시 코딩합니다')}<textarea id={`${fieldId}-feedback`} name="assembly-feedback" rows={3} maxLength={MAX_FEEDBACK} autoFocus value={feedback} onChange={event => setFeedback(event.target.value)} /></label>
      <div className="container-actions"><button type="submit" data-object-action="assembly" disabled={!feedback.trim()}>{ui('수정 요청 보내기')}</button><button type="button" className="is-quiet" data-object-action="assembly" onClick={() => setFeedback(null)}>{ui('취소')}</button></div>
    </form> : <div className="container-actions">
      {product && <button type="button" className="is-quiet" data-object-action="assembly" onClick={onFocus}>{ui('보기')}</button>}
      {order.status === 'review' && <button type="button" className="is-primary" data-object-action="assembly" disabled={!writable || !product} onClick={onApprove}><Icon name="check" size={13} />{ui('승인 후 배치')}</button>}
      {order.status === 'review' && <button type="button" className="is-quiet" data-object-action="assembly" disabled={!writable} onClick={() => setFeedback(order.feedback || '')}>{ui('수정 요청')}</button>}
      {['waiting', 'revise', 'placed'].includes(order.status) && <button type="button" className="is-danger" data-object-action="assembly" disabled={!writable} onClick={onRemove}>{ui('지우기')}</button>}
    </div>}
  </li>;
}

/** An assembler: orders for an agent, products waiting to be checked, and where they go. */
export function AssemblerObject({ id, item, store, selected = false, readOnly = false }) {
  useUiLocale();
  const fieldId = useId(), controller = store?.assembly;
  const [task, setTask] = useState(''), [language, setLanguage] = useState(null);
  const [title, setTitle] = useState(null);
  const orders = Array.isArray(item.assemblyOrders) ? item.assemblyOrders : [];
  const writable = !readOnly && Boolean(controller);
  const waiting = orders.filter(order => order.status === 'review').length, open = orders.filter(order => ['waiting', 'coding', 'revise'].includes(order.status)).length;
  const chosen = language ?? item.assemblyLanguage ?? 'python';
  const submit = event => { event.preventDefault(); if (controller?.order(id, task, chosen)) setTask(''); };
  const saveTitle = event => { event.preventDefault(); if (controller?.settings(id, { title: title.trim().slice(0, 80), assemblyLanguage: chosen })) setTitle(null); };
  const route = selected ? controller?.route(id) : null;
  return <section className="canvas-container-object assembly-object" data-role="assembler">
    <header>
      <span className="container-mark" aria-hidden="true"><Icon name="assembler" size={16} /></span>
      <strong>{item.title || ui(ROLE_LABELS.assembler)}</strong>
      <span className="container-status" data-phase={waiting ? 'review' : open ? 'pending' : 'ready'} role="status">
        {waiting ? ui('검증 대기 {v0}', { v0: waiting }) : open ? ui('주문 {v0}', { v0: open }) : ui('대기 중')}
      </span>
    </header>
    <div className="container-body" {...controls(selected)}>
      {title !== null ? <form className="container-settings" onSubmit={saveTitle}>
        <label>{ui('이름')}<input id={`${fieldId}-title`} name="assembly-title" maxLength={80} value={title} placeholder={ui(ROLE_LABELS.assembler)} onChange={event => setTitle(event.target.value)} /></label>
        <div className="container-actions"><button type="submit" data-object-action="assembly">{ui('저장')}</button><button type="button" className="is-quiet" data-object-action="assembly" onClick={() => setTitle(null)}>{ui('취소')}</button></div>
      </form> : writable && <form className="container-settings assembly-new-order" onSubmit={submit}>
        <label>{ui('만들 코드 · 에이전트가 이 설명대로 코드 객체를 만듭니다')}<textarea id={`${fieldId}-task`} name="assembly-task" rows={2} maxLength={MAX_TASK} value={task} placeholder={ui('예: CSV 파일을 읽어 열별 평균을 출력하는 함수')} onChange={event => setTask(event.target.value)} /></label>
        <div className="assembly-order-row">
          <select id={`${fieldId}-language`} name="assembly-language" aria-label={ui('언어')} value={chosen} onChange={event => setLanguage(event.target.value)}>
            {LANGUAGES.map(value => <option key={value} value={value}>{codeLanguageLabel(value)}</option>)}
          </select>
          <button type="submit" className="is-primary" data-object-action="assembly" disabled={!task.trim()}><Icon name="plus" size={13} />{ui('주문')}</button>
        </div>
      </form>}
      {orders.length > 0 ? <ol className="assembly-orders">
        {[...orders].reverse().map(order => {
          const product = order.productId ? controller?.item(order.productId) : null;
          return <Order key={order.id} order={order} product={product} writable={writable}
            onFocus={() => controller?.focus(order.productId)}
            onApprove={() => controller?.approve(id, order.id)}
            onRevise={feedback => controller?.revise(id, order.id, feedback)}
            onRemove={() => controller?.remove(id, order.id)} />;
        })}
      </ol> : <p className="container-hint">{ui('MCP로 연결한 에이전트가 canvas_assembly 도구로 주문을 받아 코드 객체를 만듭니다. 만든 코드는 이 옆에 놓이고, 확인하고 승인하면 컨베이어 벨트를 따라 배치 객체로 옮겨집니다.')}</p>}
      {selected && <RouteNote route={route} item={key => controller?.item(key)} />}
      {selected && writable && <div className="container-actions">
        {title === null && <button type="button" className="is-quiet" data-object-action="assembly" onClick={() => setTitle(item.title || '')}>{ui('이름 바꾸기')}</button>}
        {orders.some(order => order.status === 'placed') && <button type="button" className="is-quiet" data-object-action="assembly" onClick={() => controller.clearPlaced(id)}>{ui('배치된 주문 비우기')}</button>}
      </div>}
    </div>
    <footer>{ui('주문 → 에이전트 코딩 → 사용자 검증 → 컨베이어 → 배치')}</footer>
  </section>;
}

/** A belt: products ride along its longer side, in the direction the route takes it. */
export function ConveyorObject({ id, item, store, selected = false, readOnly = false, vertical = false }) {
  useUiLocale();
  const fieldId = useId(), controller = store?.assembly;
  const speed = Number(item.conveyorSpeed) || DEFAULT_SPEED;
  return <div className="assembly-conveyor" data-vertical={vertical || undefined} style={{ '--belt-period': `${Math.max(0.15, 48 / speed)}s` }} aria-label={ui(ROLE_LABELS[CONVEYOR_ROLE])}>
    <span className="assembly-belt" aria-hidden="true"><span className="assembly-roller" /><span className="assembly-belt-surface" /><span className="assembly-roller" /></span>
    {item.title && <span className="assembly-belt-label">{item.title}</span>}
    {selected && !readOnly && controller && <label className="assembly-belt-speed" {...controls(true)}>
      {ui('속도')}
      <input id={`${fieldId}-speed`} name="conveyor-speed" type="range" min={MIN_SPEED} max={MAX_SPEED} step={20} value={speed} aria-valuetext={ui('초당 {v0}px', { v0: speed })}
        onChange={event => controller.settings(id, { conveyorSpeed: Number(event.target.value) })} />
      <output>{speed}</output>
    </label>}
  </div>;
}

/** A placer: lays out what arrives in it, and what is put in it by hand when asked. */
export function PlacerObject({ id, item, store, selected = false, readOnly = false, count = 0 }) {
  useUiLocale();
  const fieldId = useId(), controller = store?.assembly;
  const writable = !readOnly && Boolean(controller);
  const set = patch => controller?.settings(id, patch);
  const mode = LAYOUT_MODES.includes(item.layoutMode) ? item.layoutMode : 'grid';
  const [title, setTitle] = useState(null);
  return <section className="assembly-placer">
    <header {...controls(selected)}>
      <span className="container-mark" aria-hidden="true"><Icon name="placer" size={15} /></span>
      {title !== null ? <form className="assembly-placer-title" onSubmit={event => { event.preventDefault(); if (set({ title: title.trim().slice(0, 80) })) setTitle(null); }}>
        <input id={`${fieldId}-title`} name="placer-title" maxLength={80} autoFocus value={title} aria-label={ui('이름')} placeholder={ui(ROLE_LABELS.placer)} onChange={event => setTitle(event.target.value)} onBlur={() => setTitle(null)} />
      </form> : <strong onDoubleClick={writable ? () => setTitle(item.title || '') : undefined}>{item.title || ui(ROLE_LABELS.placer)}</strong>}
      {count > 0 && <small>{ui('{v0}개', { v0: count })}</small>}
      <small className="assembly-placer-mode">{ui(LAYOUT_LABELS[mode])}{mode === 'grid' ? ` · ${item.layoutColumns || 3}` : ''}</small>
    </header>
    {/* Settings below the zone while it is selected: the top edge has the canvas's own toolbar. */}
    {selected && writable && <div className="assembly-placer-tools" role="group" aria-label={ui('배치 방식')} {...controls(true)}>
      <select id={`${fieldId}-mode`} name="layout-mode" aria-label={ui('배치 방식')} value={mode} onChange={event => set({ layoutMode: event.target.value })}>
        {LAYOUT_MODES.map(value => <option key={value} value={value}>{ui(LAYOUT_LABELS[value])}</option>)}
      </select>
      {mode === 'grid' && <label>{ui('열')}<input id={`${fieldId}-columns`} name="layout-columns" type="number" min={1} max={MAX_COLUMNS} value={item.layoutColumns || 3}
        onChange={event => { const value = Math.round(Number(event.target.value)); if (value >= 1 && value <= MAX_COLUMNS) set({ layoutColumns: value }); }} /></label>}
      <label>{ui('간격')}<input id={`${fieldId}-gap`} name="layout-gap" type="number" min={0} max={MAX_GAP} step={4} value={item.layoutGap ?? 24}
        onChange={event => { const value = Number(event.target.value); if (value >= 0 && value <= MAX_GAP) set({ layoutGap: value }); }} /></label>
      {mode !== 'row' && <label className="assembly-check"><input id={`${fieldId}-fit`} name="layout-fit" type="checkbox" checked={item.layoutFit !== false} onChange={event => set({ layoutFit: event.target.checked })} />{ui('칸 너비에 맞춤')}</label>}
      <button type="button" data-object-action="assembly" disabled={!count} onClick={() => controller.arrange(id)}>{ui('재정렬')}</button>
      <button type="button" className="is-quiet" data-object-action="assembly" onClick={() => setTitle(item.title || '')}>{ui('이름 바꾸기')}</button>
    </div>}
    {!count && <p className="assembly-placer-empty">{ui('승인한 결과물이 컨베이어를 따라 이곳에 차례로 놓입니다.')}</p>}
  </section>;
}
