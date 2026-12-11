import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import DepthVectorLayer from '../../src/canvas/DepthVectorLayer.jsx';
import { itemSnapshot, changeItems } from '../../src/canvas/itemSnapshots.js';

// Saved ink with every brush, crossings, translucency, rotation and shadows.
const params = new URLSearchParams(location.search);
const world = { width: 1600, height: 1000 }, brushes = ['pen', 'ink', 'highlighter', 'spray', 'line'];
const bulk = Number(params.get('count')) || 0, shadows = params.get('shadow') !== '0';
const loop = (cx, cy, r) => Array.from({ length: 90 }, (_, i) => ({ x: (cx + Math.sin(i / 89 * Math.PI * 4) * r) / 1600, y: (cy + Math.sin(i / 89 * Math.PI * 6) * r * .7) / 1000, pressure: .3 + .5 * Math.abs(Math.sin(i / 9)) }));
const initial = {};
if (bulk) {
  for (let i = 0; i < bulk; i++) initial[`s${i}`] = { kind: 'stroke', brush: brushes[i % 2], color: '#2f4fa0', strokeWidth: 3, complete: true, points: loop(30 + i * 37 % 1140, 30 + i * 53 % 440, 22) };
} else brushes.forEach((brush, b) => [1, .5].forEach((opacity, o) => {
  initial[`${brush}-${opacity}`] = { kind: 'stroke', brush, opacity, color: ['#1d4ed8', '#b91c1c', '#eab308', '#15803d', '#7c3aed'][b], strokeWidth: 7, complete: true, rotation: o ? 25 : 0, ...(shadows ? {} : { shadowEnabled: false }), points: loop(130 + b * 230, 120 + o * 230, 85) };
}));
const empty = itemSnapshot({});
function Fixture() {
  const [items, setItems] = useState(() => itemSnapshot(initial));
  const [camera, setCamera] = useState({ x: 0, y: 0, scale: Number(params.get('scale')) || 1 });
  window.inkFixture = { items, setCamera, draft: null, patch: changes => setItems(current => changeItems(current, changes)) };
  return <div className="canvas-stage" style={{ position: 'relative', width: 1200, height: 500 }}>
    <DepthVectorLayer items={empty} inkItems={items} referenceItems={items} worldSize={world} camera={camera} onReady={draft => { window.inkDraft = draft; }} />
  </div>;
}
const style = document.createElement('style');
style.textContent = 'body{margin:0;background:#fff}';
document.head.appendChild(style);
createRoot(document.getElementById('root')).render(<Fixture />);
