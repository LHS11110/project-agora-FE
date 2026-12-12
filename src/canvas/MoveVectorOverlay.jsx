import { useSyncExternalStore } from 'react';
import { ui } from '../i18n/locale.js';

// A move too large to show object by object is drawn as a vector: the box the objects
// started in, the box where they are now, and an arrow between them. This user's
// large drags are drawn this way next to the objects (which the GPU moves as one
// group, without a per-object selection outline), and so are other people's drags of
// more objects than are sent by id (liveMove.js), whose objects arrive with the commit.
//
// Everything here is a handful of SVG elements in world pixels inside the camera-scaled
// overlay layer, whatever the number of objects.

const EMPTY = { selection: null, local: null, remote: [] };

export function createMoveVectorStore() {
  let state = EMPTY;
  const listeners = new Set();
  const set = next => { state = { ...state, ...next }; for (const listener of listeners) listener(); };
  return {
    getSnapshot: () => state,
    subscribe: listener => { listeners.add(listener); return () => listeners.delete(listener); },
    /** `{ box, count }` of a selection too large to outline object by object, or null. */
    setSelection: selection => { if (selection !== state.selection) set({ selection }); },
    /** This user's drag: `{ box, count, dx, dy }` (normalized), or null. */
    setLocal: local => { if (local !== state.local) set({ local }); },
    /** Other people's drags: `[{ peerId, box, count, dx, dy, byId, color, name }]`. */
    setRemote: remote => { if (remote !== state.remote && (remote.length || state.remote.length)) set({ remote }); },
  };
}

function Vector({ move, width, height, px, color, label, ghost = true }) {
  const { box, dx = 0, dy = 0 } = move;
  const x = box.minX * width, y = box.minY * height, w = (box.maxX - box.minX) * width, h = (box.maxY - box.minY) * height;
  const ox = dx * width, oy = dy * height, length = Math.hypot(ox, oy);
  const cx = x + w / 2, cy = y + h / 2, head = px(9), angle = Math.atan2(oy, ox);
  const tip = { x: cx + ox, y: cy + oy };
  const wing = side => `${tip.x - head * Math.cos(angle + side * .45)},${tip.y - head * Math.sin(angle + side * .45)}`;
  return <g className="move-vector" style={{ color }}>
    {ghost && length > 0 && <rect className="move-vector-origin" x={x} y={y} width={w} height={h} />}
    <rect className="move-vector-box" x={x + ox} y={y + oy} width={w} height={h} />
    {length > px(4) && <>
      <line className="move-vector-arrow" x1={cx} y1={cy} x2={tip.x} y2={tip.y} />
      <polyline className="move-vector-arrow" points={`${wing(-1)} ${tip.x},${tip.y} ${wing(1)}`} />
    </>}
    {label && <text className="move-vector-label" x={x + ox} y={y + oy - px(6)} fontSize={px(11)}>{label}</text>}
  </g>;
}

export default function MoveVectorOverlay({ store, width, height, scale }) {
  const { selection, local, remote } = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  if (!selection && !local && !remote.length) return null;
  const px = value => value / (scale || 1);
  const shift = move => `${Math.round(move.dx * width)}, ${Math.round(move.dy * height)}`;
  const count = n => ui('{count}개').replace('{count}', Number(n).toLocaleString());
  return <svg className="move-vector-layer" width={width} height={height} aria-hidden="true" style={{ strokeWidth: px(1.5), '--move-dash': `${px(5)} ${px(4)}` }}>
    {selection && !local && <Vector move={selection} width={width} height={height} px={px} color="#7c5cc4" ghost={false} label={count(selection.count)} />}
    {local && <Vector move={local} width={width} height={height} px={px} color="#7c5cc4" label={`${count(local.count)} · ${shift(local)}`} />}
    {remote.map(move => <Vector key={move.peerId} move={move} width={width} height={height} px={px} color={move.color || '#3d7fb8'}
      label={`${move.name ? `${move.name} · ` : ''}${move.count ? count(move.count) : ''}${move.byId ? '' : ` · ${shift(move)}`}`} />)}
  </svg>;
}
