import { useEffect, useRef } from 'react';
import { connectorGeometry } from '../connectorGeometry.js';
import { hitTestFrameBorder, hitTestVector } from '../../canvas/vectorHitTest.js';
import { objectBounds } from '../CanvasSpatialBTree.js';
import { changeItems } from '../../canvas/itemSnapshots.js';
import { connectorDraft } from '../../canvas/connectors/connectorDraft.js';

const CURSOR_ID = '__preview_cursor__';

function pointsToSvgPath(points, closed = false) {
  if (!Array.isArray(points) || points.length < 2) return '';
  const body = points.map((p, index) => `${index === 0 ? 'M' : 'L'}${p.x.toFixed(2)},${p.y.toFixed(2)}`).join(' ');
  return closed ? `${body} Z` : body;
}

export default function ConnectorCreationPreview({
  boardRef,
  itemsRef,
  startId,
  boardSize,
  pointerPosition,
  spatialIndex,
  vectorHitOrder,
  cameraScale = 1,
  representationScale = 1,
  gpuObject,
  connectorStyle,
  connectable = () => true,
  waypoints = [],
}) {
  const shaftRef = useRef(null);
  const filledHeadRef = useRef(null);
  const strokeHeadRef = useRef(null);
  const startDotRef = useRef(null);
  const targetBoxRef = useRef(null);
  const pointerPosRef = useRef(pointerPosition);
  const scaleRef = useRef(null);
  const latestEventRef = useRef(null);
  const rafRef = useRef(0);
  const refreshRef = useRef(() => {});

  pointerPosRef.current = pointerPosition;
  scaleRef.current = { cameraScale, representationScale, vectorHitOrder, gpuObject, connectorStyle, connectable, waypoints };

  useEffect(() => {
    const stage = boardRef?.current;
    if (!stage || startId == null) return undefined;

    const clearPreview = () => {
      if (shaftRef.current) shaftRef.current.setAttribute('d', '');
      if (filledHeadRef.current) filledHeadRef.current.setAttribute('d', '');
      if (strokeHeadRef.current) strokeHeadRef.current.setAttribute('d', '');
      if (startDotRef.current) startDotRef.current.setAttribute('opacity', '0');
      if (targetBoxRef.current) targetBoxRef.current.setAttribute('opacity', '0');
    };

    const renderPreview = () => {
      rafRef.current = 0;
      const event = latestEventRef.current;
      const currentItems = itemsRef?.current;
      if (!event || !currentItems || !currentItems[startId]) {
        clearPreview();
        return;
      }

      const pt = pointerPosRef.current?.(event);
      if (!pt || !Number.isFinite(pt.x) || !Number.isFinite(pt.y)) {
        clearPreview();
        return;
      }

      const { cameraScale: cScale, representationScale: rScale, vectorHitOrder: hitOrder, gpuObject: gpuHit, connectorStyle: style, connectable: accept, waypoints: path } = scaleRef.current;
      const worldWidth = Math.max(1, Number(boardSize?.width) || 1600);
      const worldHeight = Math.max(1, Number(boardSize?.height) || 1000);

      // The same choice a click here makes (pickVector in CanvasPage.jsx).
      const domTarget = event.target?.closest?.('.canvas-object[data-item-id]')?.dataset?.itemId;
      const frameHit = spatialIndex && hitTestFrameBorder(spatialIndex, pt, boardSize, cScale);
      const targetId = frameHit && accept(frameHit.item, frameHit.id) ? String(frameHit.id)
        : domTarget && currentItems[domTarget] && currentItems[domTarget].kind !== 'connector' ? String(domTarget)
          : spatialIndex ? hitTestVector(spatialIndex, pt, boardSize, cScale, hitOrder, rScale, gpuHit, { accept })?.id : null;
      // Over the starting object itself there is nothing to join yet.
      if (targetId != null && String(targetId) === String(startId)) {
        clearPreview();
        return;
      }

      const hasValidTarget = Boolean(targetId && currentItems[targetId]);
      const endId = hasValidTarget ? String(targetId) : CURSOR_ID;
      // Item maps are read-only snapshots: the cursor joins a copy of this one.
      const workingItems = hasValidTarget ? currentItems : changeItems(currentItems, {
        [CURSOR_ID]: { kind: 'shape', shapeType: 'rectangle', strokeEnabled: false,
          x: pt.x - 1 / worldWidth, y: pt.y - 1 / worldHeight, width: 2 / worldWidth, height: 2 / worldHeight },
      });
      const geometry = connectorGeometry(connectorDraft(String(startId), endId, workingItems, { width: worldWidth, height: worldHeight }, { ...style, waypoints: path }),
        workingItems, worldWidth, worldHeight, spatialIndex);

      if (!geometry || !geometry.points || geometry.points.length < 2) {
        clearPreview();
        return;
      }

      if (shaftRef.current) {
        shaftRef.current.setAttribute('d', pointsToSvgPath(geometry.points, false));
      }

      let filledD = '';
      let strokedD = '';
      for (const head of geometry.heads || []) {
        for (const part of head.parts || []) {
          const d = pointsToSvgPath(part.points, Boolean(part.closed));
          if (!d) continue;
          if (part.filled) filledD += (filledD ? ' ' : '') + d;
          else strokedD += (strokedD ? ' ' : '') + d;
        }
      }
      if (filledHeadRef.current) filledHeadRef.current.setAttribute('d', filledD);
      if (strokeHeadRef.current) strokeHeadRef.current.setAttribute('d', strokedD);

      if (startDotRef.current && geometry.start) {
        startDotRef.current.setAttribute('cx', geometry.start.x.toFixed(2));
        startDotRef.current.setAttribute('cy', geometry.start.y.toFixed(2));
        startDotRef.current.setAttribute('opacity', '1');
      }

      if (targetBoxRef.current) {
        if (hasValidTarget) {
          const b = objectBounds(currentItems[targetId], currentItems, worldWidth, worldHeight);
          const pad = 4;
          targetBoxRef.current.setAttribute('x', (b.minX * worldWidth - pad).toFixed(1));
          targetBoxRef.current.setAttribute('y', (b.minY * worldHeight - pad).toFixed(1));
          targetBoxRef.current.setAttribute('width', Math.max(4, (b.maxX - b.minX) * worldWidth + pad * 2).toFixed(1));
          targetBoxRef.current.setAttribute('height', Math.max(4, (b.maxY - b.minY) * worldHeight + pad * 2).toFixed(1));
          targetBoxRef.current.setAttribute('opacity', '1');
        } else {
          targetBoxRef.current.setAttribute('opacity', '0');
        }
      }
    };

    const handlePointerMove = (event) => {
      if (event.buttons && event.buttons !== 1) return;
      latestEventRef.current = event;
      if (!rafRef.current) {
        rafRef.current = requestAnimationFrame(renderPreview);
      }
    };

    const handlePointerLeave = () => {
      latestEventRef.current = null;
      if (rafRef.current) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = 0;
      }
      clearPreview();
    };

    // The canvas moved under a still pointer, or an object changed: draw it again.
    refreshRef.current = () => {
      if (latestEventRef.current && !rafRef.current) rafRef.current = requestAnimationFrame(renderPreview);
    };
    stage.addEventListener('pointermove', handlePointerMove, { passive: true });
    stage.addEventListener('pointerleave', handlePointerLeave, { passive: true });

    return () => {
      stage.removeEventListener('pointermove', handlePointerMove);
      stage.removeEventListener('pointerleave', handlePointerLeave);
      if (rafRef.current) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = 0;
      }
      clearPreview();
    };
  }, [boardRef, itemsRef, startId, boardSize?.width, boardSize?.height, spatialIndex]);

  useEffect(() => { refreshRef.current(); });

  if (startId == null) return null;

  const width = Math.max(1, Number(boardSize?.width) || 1600);
  const height = Math.max(1, Number(boardSize?.height) || 1000);

  return (
    <svg
      className="connector-creation-preview"
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      aria-hidden="true"
    >
      <rect
        ref={targetBoxRef}
        className="connector-creation-preview-target"
        rx="8"
        ry="8"
        opacity="0"
      />
      <path ref={shaftRef} className="connector-creation-preview-shaft" d="" />
      <path ref={filledHeadRef} className="connector-creation-preview-head-filled" d="" />
      <path ref={strokeHeadRef} className="connector-creation-preview-head-stroke" d="" />
      <circle ref={startDotRef} className="connector-creation-preview-start" r="4" opacity="0" />
      {waypoints.map((point, index) => <g key={index} className="connector-creation-preview-waypoint" transform={`translate(${(point.x * width).toFixed(2)} ${(point.y * height).toFixed(2)}) scale(${1 / Math.max(0.05, cameraScale)})`}>
        <circle r="7" />
        <text y="0.5" textAnchor="middle" dominantBaseline="middle">{index + 1}</text>
      </g>)}
    </svg>
  );
}
