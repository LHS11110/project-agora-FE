import {RemoteMoveAnimator} from './RemoteMoveAnimator.js';
import {operationForWire} from './itemDelta.js';
import { LiveMoveReceiver, moveAnchor } from './liveMove.js';
import { TEXT_COLOR_MARK } from '../content/textColors.js';
import { CanvasUndoHistory } from './CanvasUndoHistory.js';
import { assertAccessOperations } from '../permissions/access.js';
import { assertObjectOperations, isLockOnlyOperation } from '../locks/objectLock.js';
import { changedItemIds, changeItems } from '../itemSnapshots.js';
import { HostCanvasView } from '../host/HostCanvasView.js';
import { useCallback, useEffect, useRef, useState } from 'react';
import * as Automerge from '@automerge/automerge/slim';
import { ServerCanvasSession } from './ServerCanvasSession.js';
import { itemOperations, operationIds, validateTranslation, splitTranslation, loadItemDoc, translateItem } from '../host/hostOperations.js';
import { loadEncodedDocument } from '../host/documentCache.js';
import { collaborativeField, encodeBase64 } from '../collaborativeSync.js';

function sameTranslated(orig, live, dx, dy) {
  if (!orig || !live || orig.kind !== live.kind) return false;
  if (orig.kind === 'stroke') {
    if (!Array.isArray(orig.points) || !Array.isArray(live.points) || orig.points.length !== live.points.length) return false;
    for (let i = 0; i < orig.points.length; i++) {
      const a = orig.points[i], b = live.points[i];
      if (!a || !b || a.x + dx !== b.x || a.y + dy !== b.y || a.pressure !== b.pressure || ('pressure' in a) !== ('pressure' in b)) return false;
    }
    for (const key of new Set([...Object.keys(orig), ...Object.keys(live)])) {
      if (key === 'points') continue;
      if (orig[key] !== live[key]) return false;
    }
    return true;
  }
  const translated = translateItem(orig, dx, dy);
  for (const key of new Set([...Object.keys(translated), ...Object.keys(live)])) {
    if (translated[key] !== live[key]) return false;
  }
  return true;
}

/**
 * `motionRef.current`: `{ groups, onVectors }` while a GPU draws the canvas. Other people's
 * drags and moves they commit are then shown by moving GPU groups (moveGroups.js)
 * instead of by changing items each frame; drags too large to send by id are reported
 * to `onVectors` for drawing as a box and an arrow.
 */
export function useServerCanvas({ accessRef, itemsRef, wsRef, collaborativeDocsRef, collaborativeBaseDocsRef, setToast, setDirtyItems, onItemsPublished, onCommittedItems, motionRef = null }) {
  const history=useRef(new CanvasUndoHistory()), undoing=useRef(false);
  const [undoCount,setUndoCount]=useState(0);
  const [items, publishItems] = useState({});
  const motion=useRef(null);if(!motion.current)motion.current=new RemoteMoveAnimator(publishItems);
  useEffect(()=>()=>motion.current.stop(),[]);
  const [status, setStatus] = useState({ ready: false, editable: false, queued: 0, blocked: false, message: '서버에서 최신 캔버스를 불러오고 있습니다.' });
  const [lastReceipt, setLastReceipt] = useState(null);
  const view = useRef(null); if (!view.current) view.current = new HostCanvasView({lazyPlainDocuments:true});
  const working = useRef(view.current.items), committedItemsRef = useRef({}), sessionRef = useRef(null), wakeTickRef = useRef(() => {});
  const callbacks = useRef({ setToast, setDirtyItems }); callbacks.current = { setToast, setDirtyItems, onItemsPublished, onCommittedItems };
  const live = useRef(null);
  if (!live.current) {
    live.current = new LiveMoveReceiver({ position: id => moveAnchor(sessionRef.current?.items?.[id]) });
    // With a GPU, drags are shown as groups, not as item changes (operations()).
    Object.defineProperty(live.current, 'gpu', { get: () => Boolean(motionRef?.current?.groups) });
  }
  if (!sessionRef.current) sessionRef.current = new ServerCanvasSession({
    live: live.current,
    available: () => wsRef.current?.readyState === 1,
    send: message => {
      const socket = wsRef.current;
      if (socket?.readyState !== 1 || socket.bufferedAmount+(socket.pendingCodecBytes?.()||0) >= 256 * 1024) return false;
      try { const {wireBytes,...rest}=message;const payload=message.type==='canvas_ops'?{...rest,operations:message.operations.map(operation=>operationForWire(operation,sessionRef.current.deltaEdits,sessionRef.current.pointDeltas))}:rest;if(socket.sendObject)return socket.sendObject(payload,wireBytes);socket.send(JSON.stringify(payload));return true; }catch{return false;}
    },
    rebaseOperations:(committed,operations)=>{
      const ids=[...new Set(operations.flatMap(operationIds))];
      const draft=view.current.rebase(committed,ids,operations);
      const next=itemOperations(committed,draft,view.current.docs,ids);
      for(const op of next)if(op.doc){const doc=loadEncodedDocument(op.doc),base=committed[op.id]?.automerge_snapshot||op.doc;op.patch.automerge_snapshot=base;op.patch.automerge_changes=Automerge.getChanges(loadEncodedDocument(base),doc).map(change=>({field:collaborativeField(draft[op.id]),change:encodeBase64(change)}));}
      return next;
    },
    reject: message => callbacks.current.setToast(message),
    onRejected: flight => {
      const touched = flight?.operations?.flatMap(operationIds) || [];
      if (touched.length && history.current.pruneRejected(working.current, touched)) {
        setUndoCount(history.current.entries.length);
      }
    },
    status: next => { setStatus(next); wakeTickRef.current(); }, receipt: setLastReceipt,
    publish: (committed, touched, animation) => {
      callbacks.current.onCommittedItems?.(committed,touched);
      const draft = view.current.rebase(committed, touched, sessionRef.current.viewOperations);
      collaborativeDocsRef.current = view.current.docs; collaborativeBaseDocsRef.current = view.current.bases;
      working.current = draft; itemsRef.current = draft; committedItemsRef.current = committed;
      const pendingIds = new Set(sessionRef.current.pendingOperations.flatMap(operationIds));
      callbacks.current.setDirtyItems?.(current => current.size === pendingIds.size && [...pendingIds].every(id => current.has(id)) ? current : pendingIds);
      callbacks.current.onItemsPublished?.(draft,[...new Set([...(touched||[]),...pendingIds])]);
      let animated=animation&&!sessionRef.current.pendingOperations.length?animation.ids:[];
      const groups=motionRef?.current?.groups;
      if(groups&&animated.length&&animation.translations?.length){
        // Committed moves ease in on the GPU; only what is left is animated item by item.
        const eased=new Set();
        for(const move of animation.translations)if(groups.ease(new Set(move.ids),move.dx,move.dy,draft))for(const id of move.ids)eased.add(id);
        if(eased.size)animated=animated.filter(id=>!eased.has(id));
      }
      motion.current.show(draft,animation?.before,animated);
    },
  });
  const setItems = useCallback((update, knownIds = null, options = {}) => {
    const session = sessionRef.current, previous = working.current;
    const next = typeof update === 'function' ? update(previous) : update;
    if (!session.editable) { itemsRef.current = previous; return false; }
    try {
      const operations = itemOperations(previous, next, collaborativeDocsRef.current, knownIds || changedItemIds(previous, next));
      assertAccessOperations(previous, operations, accessRef?.current);
      assertObjectOperations(previous, operations);
      for (const operation of operations) if (operation.doc && !isLockOnlyOperation(operation)) {
        const base = previous[operation.id]?.automerge_snapshot || operation.base || operation.doc;
        operation.patch.automerge_snapshot = base;
        // An unchanged document has no changes since its snapshot; skip decoding it twice.
        operation.patch.automerge_changes = operation.doc === base ? [] : Automerge.getChanges(loadEncodedDocument(base), loadEncodedDocument(operation.doc)).map(change => ({ field: collaborativeField(next[operation.id]), change: encodeBase64(change) }));
      }
      if (!operations.length || session.submit(operations)) { working.current = next; itemsRef.current = next; if (operations.length) { session.redraw(); if(!undoing.current && options.history !== false){ history.current.record(previous,working.current,operations.flatMap(operationIds));setUndoCount(history.current.entries.length); } } }
      else { itemsRef.current = previous; return false; }
    return true;
    } catch (error) { itemsRef.current = previous; callbacks.current.setToast(error.message); return false; }
  }, []);
  const patchItems = useCallback((changes, removed = [], options = {}) => {
    return setItems(previous => changeItems(previous, changes, removed), [...new Set([...(changes instanceof Map ? changes.keys() : Object.keys(changes || {})), ...removed])], options);
  }, [setItems]);
  const moveItems = useCallback((ids, dx, dy) => {
    if (!dx && !dy) return true;
    const operation = { action: 'translate', ids, dx, dy }, session = sessionRef.current;
    try { assertAccessOperations(working.current, [operation],accessRef?.current); assertObjectOperations(working.current, [operation]); validateTranslation(operation, Infinity); const before=working.current; if (!session.submit(splitTranslation(operation))) return false; session.redraw(); history.current.record(before,working.current,ids);setUndoCount(history.current.entries.length);return true; }
    catch (error) { callbacks.current.setToast(error.message); return false; }
  }, []);
  const moveBefore=useRef(null);
  const beginObjectMove=useCallback(ids=>{
    try {const operation={action:'translate',ids,dx:0,dy:0};assertAccessOperations(working.current,[operation],accessRef?.current);assertObjectOperations(working.current,[operation]);validateTranslation(operation, Infinity);moveBefore.current=working.current;const first=working.current[ids[0]],anchor=first?.kind==='stroke'?first.points[0]:first;sessionRef.current.beginMove(ids,{x:Number(anchor?.x)||0,y:Number(anchor?.y)||0});return true;}
    catch(error){callbacks.current.setToast(error.message);return false;}
  },[]);
  const previewObjectMove=useCallback((dx,dy,publish=true)=>{
    // The ids were checked when the move began; a step only brings a new offset.
    if(!Number.isFinite(dx)||!Number.isFinite(dy))return false;
    return sessionRef.current.previewMove(dx,dy,publish);
  },[]);
  const finishObjectMove=useCallback((cancel=false)=>{
    const session=sessionRef.current,move=session.movePreview,before=moveBefore.current;
    if(move&&!cancel)try{assertAccessOperations(working.current,[move],accessRef?.current);assertObjectOperations(working.current,[move]);}catch{cancel=true;}
    const accepted=session.finishMove(cancel);moveBefore.current=null;
    if(accepted&&!cancel&&move&&(move.dx||move.dy)&&before){
      const inverse={};
      for(const id of move.ids){
        const liveItem=working.current[id];
        if(!liveItem)continue;
        const orig=before[id];
        // Use exact pre-drag item when untouched mid-drag to avoid (x + dx) - dx IEEE 754 drift.
        inverse[id]=orig&&sameTranslated(orig,liveItem,move.dx,move.dy)?orig:translateItem(liveItem,-move.dx,-move.dy);
      }
      const undoBefore=changeItems(working.current,inverse);
      history.current.record(undoBefore,working.current,move.ids);
      history.current.seal();
      setUndoCount(history.current.entries.length);
    }
    return accepted;
  },[]);
  const undo=useCallback((options={})=>{
    if(!sessionRef.current.editable)return false;
    const oldDocs=new Map();
    const restoreDocs=()=>{for(const [id,doc] of oldDocs)if(doc)collaborativeDocsRef.current.set(id,doc);else collaborativeDocsRef.current.delete(id);};
    try {
      sessionRef.current.flushMoves();
      const restored=history.current.restore(working.current,options);if(!restored)return false;
      for(const id of restored.ids){
        const item=restored.items[id];if(!item || !['text','note','code'].includes(item.kind))continue;
        const field=collaborativeField(item),current=working.current[id];
        oldDocs.set(id,collaborativeDocsRef.current.get(id));
        if(restored.documents.has(id)){collaborativeDocsRef.current.set(id,restored.documents.get(id));continue;}
        const doc=Automerge.clone(collaborativeDocsRef.current.get(id)||loadItemDoc(current||item));
        collaborativeDocsRef.current.set(id,Automerge.change(doc,draft=>{
          if(draft.content!==(item[field]||''))Automerge.splice(draft,['content'],0,draft.content.length,item[field]||'');
          const ranges=restored.textColors.get(id);
          if(ranges){
            if(draft.content.length)Automerge.unmark(draft,['content'],{start:0,end:draft.content.length,expand:'none'},TEXT_COLOR_MARK);
            for(const range of ranges)Automerge.mark(draft,['content'],{start:range.start,end:range.end,expand:'none'},TEXT_COLOR_MARK,range.color);
          }
        }));
      }
      undoing.current=true;
      const accepted=setItems(restored.items,restored.ids);
      undoing.current=false;
      if(accepted){history.current.pop(restored);setUndoCount(history.current.entries.length);return true;}
      restoreDocs();
      return false;
    }catch(error){undoing.current=false;restoreDocs();callbacks.current.setToast(error.message);return false;}
  },[setItems]);
  useEffect(()=>{
    let endTimer = null;
    let activePointerId = null;
    const cancelEnd = () => { if (endTimer !== null) { clearTimeout(endTimer); endTimer = null; } };
    const seal = () => { cancelEnd(); activePointerId = null; history.current.seal(); };
    const begin = event => {
      if (event?.type === 'pointerdown') {
        if (event.pointerType === 'mouse' && event.button !== 0) return;
        // Ignore palm / secondary touches while a primary drawing or drag gesture is active.
        if (activePointerId !== null) return;
        activePointerId = event.pointerId;
      }
      cancelEnd();
      history.current.begin();
    };
    // A microtask from window's capture listener runs before React's pointerup
    // handler. Seal after that handler has committed the final ink/eraser frame.
    // A new gesture cancels this timer so an old pointerup cannot split it.
    const end = event => {
      if (event?.type === 'lostpointercapture' && !event.target?.classList?.contains?.('canvas-stage')) return;
      if (event && activePointerId !== null && event.pointerId !== activePointerId) return;
      if (event && activePointerId === null && event.type !== 'lostpointercapture') return;
      cancelEnd();
      activePointerId = null;
      endTimer = setTimeout(seal, 0);
    };
    const isInputTarget = target => Boolean(target?.closest?.('input,textarea,select,[contenteditable="true"],.monaco-editor'));
    const keyStart=event=>{if(!event.repeat && activePointerId === null && !event.ctrlKey && !event.metaKey && !event.altKey && !isInputTarget(event.target) && ['Delete','Backspace','ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(event.key))begin();};
    const keyEnd=event=>{if(activePointerId === null && ['Delete','Backspace','ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(event.key))seal();};
    window.addEventListener('keydown',keyStart,true);window.addEventListener('keyup',keyEnd);
    window.addEventListener('pointerdown',begin,true);window.addEventListener('pointerup',end,true);window.addEventListener('pointercancel',end,true);window.addEventListener('lostpointercapture',end,true);
    return()=>{cancelEnd();window.removeEventListener('keydown',keyStart,true);window.removeEventListener('keyup',keyEnd);window.removeEventListener('pointerdown',begin,true);window.removeEventListener('pointerup',end,true);window.removeEventListener('pointercancel',end,true);window.removeEventListener('lostpointercapture',end,true);};
  },[]);
  // Other people's drags: eased each animation frame, expired from the session tick.
  const liveFrame = useRef(0);
  const showLive = useCallback(() => {
    const motionOut = motionRef?.current, receiver = live.current;
    if (receiver.gpu) {
      // Each drag is one GPU group; one that ended stays until its commit is drawn.
      const groups = motionOut.groups, current = new Set();
      for (const group of receiver.groups()) { current.add(group.key); groups.set(group.key, group.ids, group.anchorId, group.target); }
      for (const group of groups.list) if (group.key.startsWith('live:') && !current.has(group.key)) groups.land(group.key);
      motionOut.onVectors?.(receiver.vectors());
      return;
    }
    const session = sessionRef.current; if (session.seeded) session.publish(session.items, [], null);
  }, []);
  const stepLive = useCallback(() => {
    liveFrame.current = 0;
    const { changed, animating } = live.current.step();
    if (changed) showLive();
    if (animating) liveFrame.current = requestAnimationFrame(stepLive);
  }, [showLive]);
  const receiveLiveMove = useCallback((peer, m) => { if (live.current.receive(peer, m) && !liveFrame.current) liveFrame.current = requestAnimationFrame(stepLive); wakeTickRef.current(); }, [stepLive]);
  const dropLiveMove = useCallback(peerId => { if (live.current.drop(peerId)) showLive(); wakeTickRef.current(); }, [showLive]);
  useEffect(() => () => cancelAnimationFrame(liveFrame.current), []);
  const flushMoves = useCallback(() => { sessionRef.current.flushMoves(); wakeTickRef.current(); }, []);
  const receiveServerItems = useCallback((serverItems, data) => {
    if (data?.revoked) { history.current.clear(); setUndoCount(0); return; }
    sessionRef.current.seed(serverItems, data);
    wakeTickRef.current();
  }, []);
  const receiveServerEvent = useCallback(data => { const handled = sessionRef.current.receiveServer(data); wakeTickRef.current(); return handled; }, []);
  const retryRejected = useCallback(() => { sessionRef.current.retryRejected(); wakeTickRef.current(); }, []);
  useEffect(() => {
    let disposed = false;
    let timer = null;
    const nextDelay = () => {
      const session = sessionRef.current;
      const now = Date.now();
      if (!session.available()) return 250;
      if (!session.ready) {
        if (!session.seeded && !session.needsSync) return 250;
        return session.syncAt ? Math.max(20, Math.min(250, 2000 - (now - session.syncAt))) : 10;
      }
      if (!session.flight && session.queue.length) {
        return Math.max(10, session.nextAt - now);
      }
      if (session.flight) {
        return session.sentAt ? Math.max(20, Math.min(250, 1000 - (now - session.sentAt))) : 10;
      }
      if (live.current.size && !liveFrame.current) return 100;
      // Idle, connected, and synced: poll slowly instead of waking at 100Hz.
      return 500;
    };
    const schedule = delay => {
      if (disposed) return;
      if (timer !== null) clearTimeout(timer);
      timer = setTimeout(run, delay);
    };
    const run = () => {
      timer = null;
      if (disposed) return;
      sessionRef.current.tick();
      if (live.current.size && !liveFrame.current && live.current.step().changed) showLive();
      schedule(nextDelay());
    };
    wakeTickRef.current = () => {
      if (disposed) return;
      const delay = nextDelay();
      if (delay <= 20) schedule(delay);
    };
    run();
    return () => {
      disposed = true;
      wakeTickRef.current = () => {};
      if (timer !== null) clearTimeout(timer);
    };
  }, [showLive]);
  return { receiveLiveMove, dropLiveMove, beginObjectMove, previewObjectMove, finishObjectMove, undo, undoCount, items, setItems, patchItems, moveItems, flushMoves, committedItemsRef, viewRef: view, status, lastReceipt, retryRejected, sessionRef, receiveServerItems, receiveServerEvent };
}
