import { isLogicGate, nearestLogicPort } from '../logicGates.js';
import { ui } from '../../i18n/locale.js';
import { symbols, validateCircuit } from './simulator.js';

// Copy only gates and their directly attached terminals. The diagram is an independent snapshot.
export function importCircuit(items) {
  const gates = Object.keys(items).filter(id => isLogicGate(items[id]?.shapeType));
  if (!gates.length) throw Error(ui('캔버스에 논리 게이트 도형을 먼저 놓으세요.'));
  const ids = new Set(gates);
  const edges = Object.values(items).filter(w => w?.kind === 'connector' &&
    (ids.has(String(w.from)) || ids.has(String(w.to))) && items[w.from] && items[w.to]);
  const sources = new Set(edges.map(w => String(w.from))), targets = new Set(edges.map(w => String(w.to)));
  const list = [...new Set([...gates,...sources,...targets])];
  if (list.length > 64) throw Error(ui('한 번에 소자 64개까지 가져올 수 있습니다.'));
  const used = new Set();
  const byId = new Map();
  const world = {width:1600,height:1000};
  const axis = (key, spacing) => {
    const coords = [...new Set(list.map(id => items[id][key] || 0))].sort((a,b) => a-b);
    return item => 28 + coords.indexOf(item[key] || 0) * spacing;
  };
  const horizontal = axis('x', 150), vertical = axis('y', 102);
  let bits = 1;
  const nodes = list.map((id,i) => {
    const item = items[id];
    const type = Object.keys(symbols).find(t => symbols[t] === item.shapeType) ||
      (sources.has(id) ? targets.has(id) ? 'BUFFER' : 'IN' : 'OUT');
    let name = String(item.label || id).replace(/[^A-Za-z0-9_]/g,'_').slice(0,16);
    if (!/^[a-zA-Z]/.test(name) || used.has(name)) name = 'N' + (i+1);
    while (used.has(name)) name = 'N' + name;
    used.add(name);
    const value = type === 'IN' && item.kind === 'value' ? Number(item.valueNumber ?? 0) : 0;
    if (!Number.isInteger(value) || value < 0 || value > 65535) throw Error(ui('{v0} 입력은 0~65535 정수여야 합니다.', { v0: name }));
    bits = Math.max(bits, value.toString(2).length);
    const n = { id:name, type, value, inputs:{}, x:horizontal(item), y:vertical(item) };
    byId.set(id,n);
    return n;
  });
  const center = n => ({x:(n.x + n.width/2)*world.width,y:(n.y + n.height/2)*world.height});
  for (const w of edges) {
    const from = byId.get(String(w.from)), to = byId.get(String(w.to));
    const source = w.fromPort || nearestLogicPort(items[w.from],'output',center(items[w.to]),world)?.id || 'out';
    const target = w.toPort || nearestLogicPort(items[w.to],'input',center(items[w.from]),world)?.id || 'in';
    if (Object.hasOwn(to.inputs,target)) throw Error(ui('{v0} 입력이 중복 연결되어 있습니다.', { v0: to.id + '.' + target }));
    to.inputs[target] = from.id + '.' + source;
  }
  // Compress large drawings to the board bounds, keeping the original relative order.
  for (const key of ['x','y']) {
    const factor = Math.min(1, (key === 'x' ? 4000 : 3000) / Math.max(...nodes.map(n => n[key])));
    for (const n of nodes) n[key] = Math.round(n[key] * factor);
  }
  const c = {bits,nodes,time:0,frames:[]};
  c.frames.push(validateCircuit(c).row);
  return c;
}
