import { useEffect, useRef } from 'react';
import { changeItems } from './itemSnapshots.js';
import { activeGridInterval, BASE_GRID_INTERVAL, snapPosition, snappedTranslation, strokeGridAnchor } from './gridPlacement.js';
import { isObjectLocked, OBJECT_LOCK_MESSAGE } from './locks/objectLock.js';
import { CONNECT_PROMPT, connectorDraft } from './connectors/connectorDraft.js';
import { waypointFromPointer } from './connectors/waypoints.js';
import { connectorControlFromPointer, connectorPointCount } from './connectors/controlPoints.js';
import { activateObjectPointer, captureObjectPointer, releaseObjectPointer } from './pointerCapture.js';
import { captureResize, resizeItemAtPointer } from '../components/objectResize.js';
import { rotationAtPointer } from '../components/CanvasRotationHandles.jsx';
import { connectorBendFromPointer, connectorGeometry } from '../components/connectorGeometry.js';
import { createId } from './canvasIds.js';
import { hasItemGeometryChanged } from './useCanvasPeerGeometry.js';
import { isCollaborativeItem } from './collaborativeSync.js';
import { shapeArrowControlFromPointer } from '../components/shapeArrowGeometry.js';
import { rotateGroup } from './groupGeometry.js';
import { inheritConnectorObjectSize } from './connectors/objectMetrics.js';
import { boxFromBounds, GUIDE_SNAP_PX, nearestCandidates, resolveAlignment, unionBoxes } from './alignmentGuides.js';
import { moveAnchor } from './sync/liveMove.js';
import { isBoxCreationTool } from './objectCreation.js';
import { OUTLINE_SELECTION_LIMIT, selectionBox } from './wgpu/moveGroups.js';
// A drag of more objects than this is never redrawn item by item while it moves: a
// connector with only one end moving is hidden until the drop instead.
const LARGE_MOVE = 2000;
// A drop is shown where it was let go until the moved items are drawn there.
const SETTLE_TIMEOUT_MS = 2500;

// A press on an object that was not selected selects it and, once the pointer has
// travelled this far, moves it: no second press is needed.
export const PRESS_DRAG_THRESHOLD_PX = 3;

export function useCanvasObjectInteractions(options) {
  const {
    activeTool, frameMemberIds=()=>[], canWriteItem = () => true, snapToGrid=false, gridSpacing=BASE_GRID_INTERVAL,
    alignmentGuides = false, guideStore = null, getCameraScale = () => 1,
    addItem, assemblyController,
    boardRef,
    boardSize,
    clearPeerItemGeometryBroadcast,
    connectionStartId,
    connectorStyle,
    dragRef,
    itemsRef,
    spatialIndexRef,
    markItemDirty,
    moveItems, flushMoves, beginObjectMove, previewObjectMove, finishObjectMove, liveMove = null, moveVectors = null,
    permission,
    pointerPosition,
    refreshSpatialIndex,
    saveCollaborativeItemRef,
    sceneRef,
    selectItems,
    selectedObjectIdSet,
    selectedObjectIds,
    sendItemChange,
    sendPeerItemGeometry,
    sendRealtimePeerItemGeometry,
    setActiveTool,
    setConnectionStartId,
    getConnectionWaypoints = () => [],
    setItems,
    setToast,
    spacePressedRef,
    startPan,
    vectorDragRef,
  } = options;
  const commitGeometry = (changes, ids) => {
    const previous = itemsRef.current;
    const next = changeItems(previous, changes);
    for (const id of ids) inheritConnectorObjectSize(previous[id], next[id]);
    itemsRef.current = next;
    const index = spatialIndexRef?.current;
    index?.update(next, boardSize, index.revision, ids);
    setItems(next, ids);
  };

  const startObjectDrag = (event, id, item) => {
    if (activeTool === 'hand' && event.button === 0) { startPan(event); return; }
    if (event.target.closest?.('.canvas-code-editor') && !(activeTool === 'connect' && item?.kind === 'frame')) { event.stopPropagation(); return; }
    if (event.button === 1 || spacePressedRef.current) { startPan(event); return; }
    if (event.button !== 0) return;
    const objectElement = event.currentTarget.closest?.('.canvas-object') || event.currentTarget;
    if (activeTool === 'pen' || activeTool === 'laser' || isBoxCreationTool(activeTool)) {
      if (activeTool !== 'pen' && activeTool !== 'laser') return;
      if (event.target.closest('button, input, textarea, select')) event.stopPropagation();
      return;
    }
    if (activeTool === 'connect') {
      event.preventDefault(); event.stopPropagation();
      if (!connectionStartId) { setConnectionStartId(id); setToast(CONNECT_PROMPT); return; }
      if (connectionStartId === id) { setConnectionStartId(null); return; }
      if (itemsRef.current[connectionStartId] && itemsRef.current[id] && addItem(createId(), { ...connectorDraft(connectionStartId, id, itemsRef.current, boardSize, { ...connectorStyle, waypoints: getConnectionWaypoints() }), permission })) {
        assemblyController?.connected(connectionStartId, id);
      }
      setConnectionStartId(null); setActiveTool('select'); return;
    }
    const key = String(id);
    if (activeTool !== 'select') { event.stopPropagation(); return; }
    const focusCanvas = () => boardRef.current?.focus({ preventScroll: true });
    const groupedIds = item?.groupId
      ? Object.entries(itemsRef.current).filter(([, candidate]) => candidate?.groupId === item.groupId && !['connector'].includes(candidate.kind)).map(([groupedId]) => groupedId)
      : [];
    if (event.shiftKey) {
      const toggleIds = groupedIds.length ? groupedIds : [key];
      const alreadySelected = selectedObjectIdSet.has(key);
      const nextSelection = alreadySelected
        ? selectedObjectIds.filter((selectedId) => !toggleIds.includes(selectedId))
        : [...selectedObjectIds, ...toggleIds];
      selectItems(nextSelection, alreadySelected ? nextSelection[nextSelection.length - 1] : key);
      if (!event.target.closest('button, input, textarea, select')) focusCanvas();
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    const alreadySelected = selectedObjectIdSet.has(key);
    const targetIds = alreadySelected
      ? [...new Set([...selectedObjectIds, ...groupedIds])]
      : groupedIds.length ? groupedIds : [key];
    selectItems(targetIds, key);
    const movable = candidate => candidate && !isObjectLocked(candidate) && canWriteItem(candidate) && candidate.kind !== 'connector';
    // A locked object under the pointer still lets the rest of the selection move.
    // Controls inside an object that was not selected keep their own press.
    const control = !alreadySelected && event.target.closest?.('input, textarea, select, [contenteditable="true"]');
    if (control || (!movable(itemsRef.current[key]) && !(alreadySelected && targetIds.some(targetId => targetId !== key && movable(itemsRef.current[targetId]))))) {
      focusCanvas(); event.preventDefault(); event.stopPropagation();
      return;
    }
    const isMoveHandle = event.target.closest?.('.object-move-handle');
    if (event.target.closest?.('button') && !isMoveHandle) { event.stopPropagation(); return; }
    focusCanvas();
    event.preventDefault(); event.stopPropagation();
    const start = pointerPosition(event);
    // Touch waits for a deliberate move; a mouse press on an object that was not
    // selected waits a few pixels, so a click selects without nudging it.
    const touchStart = event.pointerType !== 'mouse' || !alreadySelected ? { x: event.clientX, y: event.clientY, threshold: event.pointerType !== 'mouse' ? 7 : PRESS_DRAG_THRESHOLD_PX } : null;
    // A frame that may move carries its members; members that may not move stay put.
    const moveTargets=new Set(targetIds);for(const targetId of targetIds)if(itemsRef.current[targetId]?.kind==='frame'&&movable(itemsRef.current[targetId]))for(const memberId of frameMemberIds(targetId))moveTargets.add(memberId);
    for (const targetId of targetIds) {
      if (!movable(itemsRef.current[targetId])) continue;
      for (const member of assemblyController?.members?.(targetId) || []) moveTargets.add(member);
    }
    const movableIds = [...moveTargets].filter(targetId => movable(itemsRef.current[targetId]));
    if (movableIds.length < moveTargets.size && [...moveTargets].some(targetId => itemsRef.current[targetId] && itemsRef.current[targetId].kind !== 'connector' && !movable(itemsRef.current[targetId]))) setToast(OBJECT_LOCK_MESSAGE);
    if (!movableIds.length || !beginObjectMove(movableIds)) return;
    const large = movableIds.length > OUTLINE_SELECTION_LIMIT;
    const box = large || movableIds.length > 10000 ? selectionBox(movableIds, spatialIndexRef?.current) : null;
    liveMove?.begin(movableIds, moveAnchor(itemsRef.current[movableIds[0]]), box);
    const movingSet = new Set(movableIds);
    const domElements = [...(sceneRef.current?.querySelectorAll('[data-item-id]') || [])].filter((node) => movingSet.has(node.dataset.itemId));
    const connIndex = spatialIndexRef?.current?.connectionIndex;
    // A connector between two moving objects moves with them. One with a single moving
    // end has to be routed again each frame (the slow preview, which changes items),
    // except in a large drag, where it is hidden until the drop.
    const carried = [], loose = [];
    if (connIndex) for (const connectorId of connIndex.related(movableIds)) { const ends = connIndex.ends.get(connectorId) || []; (ends.length && ends.every(end => movingSet.has(end)) ? carried : loose).push(connectorId); }
    else if (Object.values(itemsRef.current).some((candidate) => candidate?.kind === 'connector' && (movingSet.has(String(candidate.from)) || movingSet.has(String(candidate.to))))) loose.push(null);
    const fastPreview = !loose.length || movableIds.length > LARGE_MOVE;
    const previewSet = carried.length && fastPreview ? new Set([...movingSet, ...carried]) : movingSet;
    const hiddenConnectors = loose.length && fastPreview ? new Set(loose.filter(Boolean)) : null;
    if (movableIds.length > 1) {
      const initialItems = Object.fromEntries(movableIds.map((targetId) => [targetId, itemsRef.current[targetId]]));
      domElements.forEach((element) => element.classList.add('object-dragging', 'multi-object-dragging'));
      dragRef.current = { mode: 'multi-move', ids: movableIds, movingSet, previewSet, hiddenConnectors, box, large, domElements, fastPreview, initialItems, startPoint: start, lastMove: { dx: 0, dy: 0 }, touchStart, elements: domElements };
    } else {
      // A GPU-drawn object is picked on the stage: only a canvas object is ever moved by style.
      const element = objectElement?.classList?.contains('canvas-object') ? objectElement : domElements[0] || null;
      element?.classList.add('object-dragging');
      dragRef.current = { mode: 'move', id, movingSet, previewSet, hiddenConnectors, domElements: domElements.length ? domElements : element ? [element] : [], fastPreview, initial: item, offsetX: start.x - (item.x || 0), offsetY: start.y - (item.y || 0), startX: start.x, startY: start.y, lastMove: { dx: 0, dy: 0 }, touchStart, element };
    }
    captureObjectPointer(boardRef.current, dragRef.current, event);
  };
  const startObjectResize = (event, id, item, handle) => {
    if (isObjectLocked(itemsRef.current[id] || item) || !canWriteItem(itemsRef.current[id] || item)) { event.preventDefault(); event.stopPropagation(); return; }
    if (activeTool !== 'select' || item?.kind === 'connector') return;
    const board = boardRef.current?.getBoundingClientRect();
    if (!board) return;
    event.preventDefault();
    event.stopPropagation();
    const key = String(id);
    const initial = itemsRef.current[key] || item;
    const start = pointerPosition(event);
    const element = event.currentTarget.closest('.canvas-object');
    selectItems([key], key);
    element?.classList.add('object-resizing');
    dragRef.current = {
      mode: 'resize',
      id: key,
      initial,
      resize: captureResize(initial, handle, start, element, boardSize),
      viewport: boardSize,
      element,
    };
    captureObjectPointer(boardRef.current, dragRef.current, event);
  };
  const startArrowBend = (event, id, item, bendPointIndex = 0) => {
    if (isObjectLocked(itemsRef.current[id] || item) || !canWriteItem(itemsRef.current[id] || item)) { event.preventDefault(); event.stopPropagation(); return; }
    const isShapeArrow = item?.kind === 'shape' && item.shapeType === 'arrow';
    const isConnectorArrow = item?.kind === 'connector';
    if (event.button !== 0 || activeTool !== 'select' || (!isShapeArrow && !isConnectorArrow)) return;
    const board = boardRef.current?.getBoundingClientRect();
    if (!board) return;
    event.preventDefault();
    event.stopPropagation();
    const key = String(id);
    const initial = itemsRef.current[key] || item;
    const element = event.currentTarget.closest('.canvas-object');
    selectItems([key], key);
    element?.classList.add('object-bending');
    dragRef.current = { mode: 'bend', bendPointIndex, id: key, initial, viewport: boardSize, element };
    captureObjectPointer(boardRef.current, dragRef.current, event);
  };
  const startObjectRotation = (event, id, item) => {
    if (isObjectLocked(itemsRef.current[id] || item) || !canWriteItem(itemsRef.current[id] || item)) { event.preventDefault(); event.stopPropagation(); return; }
    if (activeTool !== 'select' || item?.kind === 'connector') return;
    const key = String(id);
    const initial = itemsRef.current[key] || item;
    const frame = event.currentTarget.closest('.object-rotation-frame');
    const frameBounds = frame?.getBoundingClientRect();
    const element = sceneRef.current && [...sceneRef.current.querySelectorAll('[data-item-id]')]
      .find((node) => node.dataset.itemId === key);
    if (!initial || !frameBounds || !element) return;
    event.preventDefault();
    event.stopPropagation();
    const centerX = frameBounds.left + frameBounds.width / 2;
    const centerY = frameBounds.top + frameBounds.height / 2;
    selectItems([key], key);
    element.classList.add('object-rotating');
    boardRef.current?.classList.add('rotating');
    dragRef.current = {
      mode: 'rotate',
      id: key,
      initial,
      centerX,
      centerY,
      startAngle: Math.atan2(event.clientY - centerY, event.clientX - centerX),
      initialRotation: Number(initial.rotation) || 0,
      element,
    };
    captureObjectPointer(boardRef.current, dragRef.current, event);
  };
  const moveStateRef = useRef({ scheduled: false, rafId: 0, token: 0, disposed: false });
  const pendingMoveRef = useRef(null);
  const settleRef = useRef(null);
  /** `settle`: dropped at `drag.lastMove`; the GPU keeps it there until the items are. */
  const clearFastDragPreview = (drag, settle = false) => {
    if (!drag) return;
    for (const element of drag.domElements || []) {
      if (element?.style) element.style.translate = '';
    }
    for (const frame of drag.rotationFrames || []) {
      if (frame?.style) frame.style.translate = '';
    }
    moveVectors?.setLocal(null);
    const { dx = 0, dy = 0 } = drag.lastMove || {};
    const anchorId = drag.ids?.[0] ?? drag.id, from = moveAnchor(drag.initialItems?.[anchorId] || drag.initial);
    clearTimeout(settleRef.current?.timer);
    if (!settle || (!dx && !dy) || !from) { settleRef.current = null; vectorDragRef?.current?.(null); return; }
    const preview = { ids: drag.previewSet || drag.movingSet, dx, dy, hidden: drag.hiddenConnectors, settle: { anchorId: String(anchorId), x: from.x + dx, y: from.y + dy } };
    settleRef.current = { preview, timer: setTimeout(() => { if (settleRef.current?.preview === preview) { settleRef.current = null; vectorDragRef?.current?.(null); } }, SETTLE_TIMEOUT_MS) };
    vectorDragRef?.current?.(preview);
  };
  const cancelScheduledMove = () => {
    if (moveStateRef.current.rafId && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(moveStateRef.current.rafId);
    }
    moveStateRef.current.rafId = 0;
    moveStateRef.current.scheduled = false;
    moveStateRef.current.token += 1;
    pendingMoveRef.current = null;
  };
  const applyScheduledMove = (pending) => {
    if (pending.commitChanges) {
      commitGeometry(pending.commitChanges, pending.commitIds);
      if (pending.broadcast) {
        for (const [itemId, next] of Object.entries(pending.commitChanges)) sendRealtimePeerItemGeometry(itemId, next);
      }
      return;
    }
    const { drag, dx, dy } = pending;
    if (drag.fastPreview) {
      drag.lastMove = { dx, dy };
      // Selecting on press mounts the object's DOM a render later; pick it up.
      if ((drag.domRefresh = (drag.domRefresh ?? 30) - 1) >= 0) {
        for (const node of sceneRef.current?.querySelectorAll('[data-item-id]') || []) {
          if (!drag.movingSet.has(node.dataset.itemId) || drag.domElements.includes(node)) continue;
          drag.domElements.push(node);
          const tracked = (drag.elements ||= drag.element ? [drag.element] : []);
          if (tracked !== drag.domElements) tracked.push(node);
          node.classList.add('object-dragging');
        }
      }
      const pxX = dx * boardSize.width;
      const pxY = dy * boardSize.height;
      const translate = dx || dy ? `${pxX}px ${pxY}px` : '';
      for (const element of drag.domElements || []) {
        if (element?.style && element.style.translate !== translate) element.style.translate = translate;
      }
      const frames = drag.rotationFrames?.length
        ? drag.rotationFrames
        : (drag.rotationFrames = [...(sceneRef.current?.querySelectorAll('.object-rotation-frame') || [])]);
      for (const frame of frames) {
        if (frame?.style && frame.style.translate !== translate) frame.style.translate = translate;
      }
      vectorDragRef?.current?.(dx || dy ? { ids: drag.previewSet || drag.movingSet, dx, dy, hidden: drag.hiddenConnectors } : null);
      if (drag.large && drag.box) moveVectors?.setLocal(dx || dy ? { box: drag.box, count: drag.ids.length, dx, dy } : null);
      liveMove?.update(dx, dy);
      return;
    }
    if (previewObjectMove(dx, dy)) {
      drag.lastMove = { dx, dy };
      liveMove?.update(dx, dy);
    }
  };
  const flushScheduledMove = () => {
    if (moveStateRef.current.rafId && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(moveStateRef.current.rafId);
    }
    moveStateRef.current.rafId = 0;
    moveStateRef.current.scheduled = false;
    moveStateRef.current.token += 1;
    const pending = pendingMoveRef.current;
    pendingMoveRef.current = null;
    if (!pending || dragRef.current !== pending.drag) return;
    applyScheduledMove(pending);
  };
  const scheduleMoveTask = (pending) => {
    pendingMoveRef.current = pending;
    if (!moveStateRef.current.scheduled) {
      moveStateRef.current.scheduled = true;
      const token = (moveStateRef.current.token += 1);
      const scheduleFrame = typeof requestAnimationFrame === 'function' ? requestAnimationFrame : (fn) => setTimeout(fn, 0);
      moveStateRef.current.rafId = scheduleFrame(() => {
        moveStateRef.current.rafId = 0;
        if (!moveStateRef.current.disposed && moveStateRef.current.scheduled && moveStateRef.current.token === token) {
          flushScheduledMove();
        }
      });
    }
  };
  const scheduleObjectMovePreview = (drag, dx, dy) => {
    scheduleMoveTask({ drag, dx, dy });
  };
  const scheduleGeometryCommit = (drag, commitChanges, commitIds, broadcast = true) => {
    scheduleMoveTask({ drag, commitChanges, commitIds, broadcast });
  };
  useEffect(() => {
    moveStateRef.current.disposed = false;
    return () => {
      moveStateRef.current.disposed = true;
      cancelScheduledMove();
    };
  }, []);
  // Placement assistant: measured once per drag from the spatial index, then reused per move.
  const prepareGuides = (drag) => {
    if (drag.guides !== undefined) return drag.guides;
    drag.guides = null;
    const index = spatialIndexRef?.current;
    if (!index?.entries) return null;
    const ids = (drag.ids || [drag.id]).map(String);
    const moving = unionBoxes(ids.map(id => { const entry = index.entries.get(id); return entry?.bounds ? boxFromBounds(entry.bounds, boardSize) : null; }));
    if (!moving) return null;
    const scale = Math.max(0.01, Number(getCameraScale()) || 1);
    const rect = boardRef.current?.getBoundingClientRect?.();
    const reachX = Math.max(rect?.width || 1200, 400) / scale, reachY = Math.max(rect?.height || 800, 400) / scale;
    const region = { minX: (moving.minX - reachX) / boardSize.width, minY: (moving.minY - reachY) / boardSize.height, maxX: (moving.maxX + reachX) / boardSize.width, maxY: (moving.maxY + reachY) / boardSize.height };
    const exclude = new Set([...ids, ...(drag.movingSet || [])].map(String));
    const boxes = [];
    for (const entry of index.query(region)) {
      const item = itemsRef.current[String(entry.id)] || entry.item;
      if (!entry.bounds || exclude.has(String(entry.id)) || !item || item.kind === 'connector') continue;
      boxes.push(boxFromBounds(entry.bounds, boardSize));
    }
    drag.guides = { moving, candidates: nearestCandidates(moving, boxes), threshold: GUIDE_SNAP_PX / scale, scale };
    return drag.guides;
  };
  const guidedTranslation = (drag, dx, dy, event) => {
    if (!alignmentGuides || snapToGrid || event.altKey || !guideStore) { guideStore?.clear(); return { dx, dy }; }
    const context = prepareGuides(drag);
    if (!context) return { dx, dy };
    const { width, height } = boardSize;
    const moving = context.moving;
    const result = resolveAlignment({ minX: moving.minX + dx * width, minY: moving.minY + dy * height, maxX: moving.maxX + dx * width, maxY: moving.maxY + dy * height }, context.candidates, context.threshold);
    guideStore.set({ alignments: result.alignments, gaps: result.gaps, scale: context.scale });
    return { dx: dx + result.dx / width, dy: dy + result.dy / height };
  };
  const moveObject = (event) => {
    if (!dragRef.current || dragRef.current.pointerId !== event.pointerId) return;
    const movingIds = dragRef.current.ids || [dragRef.current.id];
    // Checked again only when the items changed (someone locked one meanwhile), not per move.
    if (dragRef.current.checkedItems !== itemsRef.current) {
      if (movingIds.some(id => isObjectLocked(itemsRef.current[id]) || !canWriteItem(itemsRef.current[id]))) return;
      dragRef.current.checkedItems = itemsRef.current;
    }
    if (!activateObjectPointer(dragRef.current, event)) return;
    const pendingTouchStart = dragRef.current.touchStart;
    if (pendingTouchStart) {
      if (Math.hypot(event.clientX - pendingTouchStart.x, event.clientY - pendingTouchStart.y) < (pendingTouchStart.threshold ?? 7)) return;
      dragRef.current.touchStart = null;
    }
    const { mode, id, initial, offsetX, offsetY, startX, startY, resize, viewport } = dragRef.current;
    if (mode === 'multi-rotate') {
      const drag = dragRef.current;
      const degrees = rotationAtPointer(0, drag.startAngle, event.clientX, event.clientY, drag.centerX, drag.centerY);
      const changes = rotateGroup(drag.initialItems, drag.layout, degrees, boardSize);
      scheduleGeometryCommit(drag, changes, Object.keys(changes), true);
      return;
    }
    const moveGridSpacing = activeGridInterval(snapToGrid, gridSpacing);
    const gridAnchorFor = (candidate) => (candidate?.kind === 'stroke'
      ? (strokeGridAnchor(candidate) || candidate.points?.[0])
      : candidate);
    if (mode === 'multi-move') {
      const { ids, initialItems, startPoint } = dragRef.current;
      const point = pointerPosition(event);
      const rawDx=point.x-startPoint.x,rawDy=point.y-startPoint.y;
      const first=initialItems[ids[0]],anchor=gridAnchorFor(first);
      const guided=snapToGrid?{dx:rawDx,dy:rawDy}:guidedTranslation(dragRef.current,rawDx,rawDy,event);
      const {dx,dy}=anchor?snappedTranslation(anchor,guided.dx,guided.dy,moveGridSpacing,boardSize):guided;
      scheduleObjectMovePreview(dragRef.current, dx, dy);
      return;
    }
    if (mode === 'bend') {
      const point = pointerPosition(event);
      const next = initial.kind === 'connector' && initial.waypoints?.length
        // A chosen waypoint goes where it is dragged (connectors/waypoints.js).
        ? { ...initial, ...waypointFromPointer(initial, itemsRef.current, point, dragRef.current.bendPointIndex) }
        : initial.kind === 'connector'
        ? { ...initial, ...(connectorPointCount(initial) > 1 || Array.isArray(initial.bendPoints) ? connectorControlFromPointer(initial, connectorGeometry(initial, itemsRef.current, viewport.width, viewport.height), point, viewport, dragRef.current.bendPointIndex) : connectorBendFromPointer(connectorGeometry(initial, itemsRef.current, viewport.width, viewport.height), point, viewport)) }
        : { ...initial, ...shapeArrowControlFromPointer(initial, point, viewport, dragRef.current.bendPointIndex) };
      scheduleGeometryCommit(dragRef.current, { [id]: next }, [id], false);
      return;
    }
    if (mode === 'rotate') {
      const { centerX, centerY, startAngle, initialRotation } = dragRef.current;
      const next = { ...initial, rotation: rotationAtPointer(initialRotation, startAngle, event.clientX, event.clientY, centerX, centerY) };
      scheduleGeometryCommit(dragRef.current, { [id]: next }, [id], true);
      return;
    }
    const point = pointerPosition(event);
    if(mode==='move'){
      const anchor=gridAnchorFor(initial);
      const raw={dx:point.x-startX,dy:point.y-startY};
      const guided=snapToGrid?raw:guidedTranslation(dragRef.current,raw.dx,raw.dy,event);
      const delta=anchor?snappedTranslation(anchor,guided.dx,guided.dy,moveGridSpacing,boardSize):guided;
      scheduleObjectMovePreview(dragRef.current, delta.dx, delta.dy);return;
    }
    let next = mode === 'resize'
      ? resizeItemAtPointer(initial, resize, point, viewport)
      : initial.kind === 'stroke'
        ? { ...initial, points: initial.points.map((part) => ({ ...part, x: part.x + point.x - startX, y: part.y + point.y - startY })) }
        : { ...initial, x: point.x - offsetX, y: point.y - offsetY };
    if(mode!=='resize'){
      if(initial.kind==='stroke'){const anchor=gridAnchorFor(initial),delta=anchor?snappedTranslation(anchor,point.x-startX,point.y-startY,moveGridSpacing,boardSize):{dx:point.x-startX,dy:point.y-startY};next={...initial,points:initial.points.map(p=>({...p,x:p.x+delta.dx,y:p.y+delta.dy}))};}
      else next={...next,...snapPosition(next,moveGridSpacing,boardSize)};
    }
    scheduleGeometryCommit(dragRef.current, { [id]: next }, [id], true);
  };
  const stopObjectDrag = (event) => {
    if (!dragRef.current) return;
    if (event && dragRef.current.pointerId !== event.pointerId) return;
    if (event?.type === 'lostpointercapture' && event.target !== dragRef.current.captureElement) return;
    if (event?.type === 'pointerup') {
      if (['move', 'multi-move'].includes(dragRef.current.mode)) moveObject(event);
      flushScheduledMove();
    } else {
      cancelScheduledMove();
    }
    const drag = dragRef.current;
    dragRef.current = null;
    guideStore?.clear();
    releaseObjectPointer(drag);
    if(['move','multi-move'].includes(drag.mode)){
      const dropped = event?.type === 'pointerup' && drag.fastPreview && drag.lastMove;
      clearFastDragPreview(drag, Boolean(dropped));
      if (dropped) {
        previewObjectMove(drag.lastMove.dx, drag.lastMove.dy, false);
      }
      for(const element of drag.elements||[drag.element])element?.classList.remove('object-dragging','multi-object-dragging');
      const movedIds = drag.ids?.length ? drag.ids : drag.id != null ? [String(drag.id)] : [];
      const cancelled = event?.type === 'pointercancel';
      const accepted = finishObjectMove(cancelled);
      if (accepted === false || cancelled) { clearTimeout(settleRef.current?.timer); settleRef.current = null; vectorDragRef?.current?.(null); }
      // What was committed: a fast preview is applied only on pointerup.
      const kept = event?.type === 'pointerup' || !drag.fastPreview ? drag.lastMove : null;
      liveMove?.end(kept?.dx || 0, kept?.dy || 0, cancelled || accepted === false || !(kept?.dx || kept?.dy));
      if (event?.type === 'pointerup' && accepted !== false && movedIds.length === 1 && (kept?.dx || kept?.dy)) {
        assemblyController?.drop(movedIds[0], pointerPosition(event));
      }
      refreshSpatialIndex(movedIds.length ? movedIds : undefined);
      return;
    }
    if (drag.mode === 'multi-move' || drag.mode === 'multi-rotate') {
      drag.elements.forEach((element) => element.classList.remove('object-dragging', 'multi-object-dragging', 'object-rotating'));
      boardRef.current?.classList.remove('rotating');
      const dirtyGroupIds = drag.ids?.length ? drag.ids : undefined;
      refreshSpatialIndex(dirtyGroupIds);
      for (const id of drag.ids) {
        const initial = drag.initialItems[id];
        const item = itemsRef.current[id];
        clearPeerItemGeometryBroadcast(id);
        if (!hasItemGeometryChanged(initial, item)) continue;
        sendPeerItemGeometry(id, item);
        if (isCollaborativeItem(item)) {
          markItemDirty(id);
          if (item.kind === 'note') saveCollaborativeItemRef.current?.(id, { silent: true });
        } else if (item && !sendItemChange({ type: 'item_update', item_id: id, item }, initial)) {
          const rolledBack = changeItems(itemsRef.current, { [id]: initial });
          itemsRef.current = rolledBack;
          setItems(rolledBack, [id]);
          sendPeerItemGeometry(id, initial);
          setToast('연결이 복구되면 선택한 오브젝트를 다시 이동해주세요.');
        }
      }
      refreshSpatialIndex(dirtyGroupIds);
      return;
    }
    const { id, initial, element } = drag;
    element?.classList.remove('object-dragging', 'object-resizing', 'object-rotating', 'object-bending');
    boardRef.current?.classList.remove('rotating');
    const item = itemsRef.current[id];
    clearPeerItemGeometryBroadcast(id);
    if (!hasItemGeometryChanged(initial, item)) return;
    const dirtyIdList = id != null ? [String(id)] : undefined;
    refreshSpatialIndex(dirtyIdList);
    sendPeerItemGeometry(id, item);
    if (isCollaborativeItem(item)) {
      markItemDirty(id);
      if (item.kind === 'note') saveCollaborativeItemRef.current?.(id, { silent: true });
    } else if (item && !sendItemChange({ type: 'item_update', item_id: id, item }, initial)) {
      const rolledBack = changeItems(itemsRef.current, { [id]: initial });
      itemsRef.current = rolledBack;
      setItems(rolledBack, [id]);
      sendPeerItemGeometry(id, initial);
      refreshSpatialIndex(dirtyIdList);
    }
  };
  const startGroupRotation = (event, ids, layout) => {
    if (ids.some(id => isObjectLocked(itemsRef.current[id]) || !canWriteItem(itemsRef.current[id]))) { event.preventDefault(); event.stopPropagation(); setToast(OBJECT_LOCK_MESSAGE); return; }
    if (event.button !== 0 || activeTool !== 'select' || dragRef.current) return;
    const frame = event.currentTarget.closest('.object-rotation-frame')?.getBoundingClientRect();
    if (!frame || !layout) return;
    event.preventDefault(); event.stopPropagation();
    const centerX = frame.left + frame.width / 2, centerY = frame.top + frame.height / 2;
    const initialItems = Object.fromEntries(ids.map(id => [id, itemsRef.current[id]]));
    const elements = [...(sceneRef.current?.querySelectorAll('[data-item-id]') || [])].filter(element => ids.includes(element.dataset.itemId));
    elements.forEach(element => element.classList.add('object-rotating'));
    boardRef.current?.classList.add('rotating');
    dragRef.current = { mode: 'multi-rotate', ids, initialItems, layout, elements, centerX, centerY,
      startAngle: Math.atan2(event.clientY - centerY, event.clientX - centerX) };
    captureObjectPointer(boardRef.current, dragRef.current, event);
  };
  return { startObjectDrag, startObjectResize, startArrowBend, startObjectRotation, startGroupRotation, moveObject, stopObjectDrag };
}
