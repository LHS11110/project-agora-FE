import { logicGateCatalog, logicPorts } from '../logicGates.js';
import { ui } from '../../i18n/locale.js';

export const symbols = Object.fromEntries(logicGateCatalog.map(({id}) => [id.slice(6).toUpperCase(), id]));
export const types = ['IN', 'OUT', 'CLOCK', ...Object.keys(symbols), 'MUX', 'DFF'];
export function ports(type, direction) {
  if (Object.hasOwn(symbols, type)) return logicPorts(symbols[type]).filter(p => p.direction === direction).map(p => p.id);
  if (direction === 'output') return type === 'OUT' ? [] : ['out'];
  return ({ IN: [], CLOCK: [], OUT: ['in'], MUX: ['a','b','sel'], DFF: ['d','clk'] })[type];
}
const inputs = n => ports(n.type, 'input');
export const outputs = n => n.type === 'OUT' ? ['out'] : ports(n.type, 'output');
export const signals = c => c.nodes.flatMap(n => outputs(n).map(pin => n.id + '.' + pin));
export const label = key => key.replace(/\.out$/, '');
// Messages are fixed sentences with {v0}… slots, translated where they are raised.
const fail = (message, values) => { throw Error(ui(message, values)); };
const integer = (n, min, max) => Number.isInteger(n) && n >= min && n <= max;
const mask = c => 2 ** c.bits - 1;
const empty = () => ({ bits: 1, nodes: [], time: 0, frames: [] });
const node = (c, id) => c.nodes.find(n => n.id === id) || fail('없는 소자입니다 · {v0}', { v0: id });
const split = key => key.split('.');
export const display = value => value == null ? 'X' : String(value);

function numeric(text, max) {
  if (!/^(?:[0-9]+|0b[01]+|0x[0-9a-f]+)$/i.test(text) || !integer(Number(text), 0, max))
    fail('0~{v0} 정수를 입력하세요. 0b와 0x도 사용할 수 있습니다.', { v0: max });
  return Number(text);
}

// A null signal is unknown. Registers break combinational feedback paths.
export function evaluate(c) {
  const byId = new Map(c.nodes.map(n => [n.id, n]));
  const values = new Map(), visiting = new Set(), missing = [];
  const all = mask(c);
  function read(key) {
    if (values.has(key)) return values.get(key);
    const [id] = split(key), n = byId.get(id);
    if (visiting.has(id)) fail('조합 회로 순환 · {v0} 경로에 DFF가 필요합니다.', { v0: id });
    visiting.add(id);
    const args = n.type === 'DFF' ? [] : inputs(n).map(pin => n.inputs[pin] ? read(n.inputs[pin]) : null);
    const [a,b,s] = args;
    let value = null;
    if (['IN','CLOCK','DFF'].includes(n.type)) value = n.value;
    else if (n.type === 'MUX') value = s === null ? (a === b ? a : null) : s & 1 ? b : a;
    else if (n.type === 'FULL-ADDER') {
      const sum = args.includes(null) ? null : a + b + (s & 1);
      values.set(id + '.sum', sum === null ? null : sum & all);
      values.set(id + '.cout', sum === null ? null : Number(sum > all));
    } else if (['AND','NAND'].includes(n.type) && args.includes(0)) {
      value = n.type === 'AND' ? 0 : all;
    } else if (['OR','NOR'].includes(n.type) && args.includes(all)) {
      value = n.type === 'OR' ? all : 0;
    } else if (!args.includes(null)) {
      switch (n.type) {
        case 'OUT': case 'BUFFER': value = a; break;
        case 'NOT': value = all ^ a; break;
        case 'AND': value = a & b; break;
        case 'OR': value = a | b; break;
        case 'XOR': value = a ^ b; break;
        case 'NAND': value = all ^ (a & b); break;
        case 'NOR': value = all ^ (a | b); break;
        case 'XNOR': value = all ^ (a ^ b); break;
      }
    }
    if (n.type !== 'FULL-ADDER') values.set(id + '.out', value);
    visiting.delete(id);
    return values.get(key);
  }
  for (const n of c.nodes) for (const pin of inputs(n)) if (!n.inputs[pin]) missing.push(n.id + '.' + pin);
  const row = signals(c).map(read);
  return { values, row, missing };
}

export function validateCircuit(c) {
  if (!c || Object.keys(c).length !== 4 || !integer(c.bits,1,16) || !integer(c.time,0,Number.MAX_SAFE_INTEGER) ||
      !Array.isArray(c.nodes) || c.nodes.length > 64 || !Array.isArray(c.frames) || c.frames.length > 32 ||
      c.frames.length > c.time + 1 || JSON.stringify(c).length > 48000) fail('회로 크기나 시간 범위를 확인하세요.');
  const ids = new Set();
  for (const n of c.nodes) {
    if (!n || Object.keys(n).length !== 6 || typeof n.id !== 'string' || !/^[A-Za-z][A-Za-z0-9_]{0,15}$/.test(n.id) || ids.has(n.id) ||
        !types.includes(n.type) || !integer(n.x,0,4000) || !integer(n.y,0,3000) ||
        !(integer(n.value,0,n.type === 'CLOCK' ? 1 : mask(c)) || (n.type === 'DFF' && n.value === null)) ||
        !n.inputs || typeof n.inputs !== 'object' || Array.isArray(n.inputs)) fail('소자 이름, 종류, 좌표와 값을 확인하세요.');
    ids.add(n.id);
  }
  for (const n of c.nodes) for (const [pin,key] of Object.entries(n.inputs)) {
    if (!inputs(n).includes(pin) || typeof key !== 'string' || split(key).length !== 2) fail('입력 핀을 확인하세요.');
    const [id,out] = split(key), from = node(c,id);
    if (!ports(from.type,'output').includes(out)) fail('출력 핀을 확인하세요 · {v0}', { v0: key });
    if (pin === 'clk' && !['CLOCK','IN'].includes(from.type)) fail('CLK에는 CLOCK 또는 IN을 연결하세요.');
  }
  const size = signals(c).length;
  for (const frame of c.frames) if (!Array.isArray(frame) || frame.length !== size ||
    frame.some(v => v !== null && !integer(v,0,mask(c)))) fail('파형 데이터를 확인하세요.');
  return evaluate(c);
}

function sample(c, before) {
  if (before) {
    const next = evaluate(c).values;
    // All registers sample the same pre-update data on a rising edge.
    for (const n of c.nodes) if (n.type === 'DFF') {
      const { clk, d } = n.inputs;
      if (before.has(clk) && !(before.get(clk) & 1) && (next.get(clk) & 1)) n.value = next.get(d) ?? null;
    }
    c.time++;
  } else { c.frames = []; c.time = 0; }
  c.frames.push(evaluate(c).row);
  if (c.frames.length > 32) c.frames.shift();
}

function endpoint(c, text, direction) {
  const [id,pin,...extra] = split(text);
  const options = ports(node(c,id).type,direction);
  const name = pin?.toLowerCase() ?? (options.length === 1 ? options[0] : '');
  if (extra.length || !options.includes(name)) fail('{v0} 핀을 지정하세요 · {v1}', { v0: text, v1: options.join(', ') });
  return [id,name];
}

export function truthTable(c) {
  const pins = c.nodes.filter(n => n.type === 'IN');
  if (c.bits !== 1 || pins.length > 8 || c.nodes.some(n => ['DFF','CLOCK'].includes(n.type)))
    fail('진리표는 입력 8개 이하의 1비트 조합 회로에서 사용할 수 있습니다.');
  const copy = structuredClone(c);
  const keys = [...pins.map(n => n.id+'.out'), ...signals(c).filter(key => !pins.some(n => key === n.id+'.out'))];
  const rows = Array.from({length:2 ** pins.length}, (_,i) => {
    pins.forEach((n,j) => { node(copy,n.id).value = (i >> (pins.length-j-1)) & 1; });
    const result = evaluate(copy);
    return keys.map(key => result.values.get(key));
  });
  return { keys, rows };
}

export const examples = {
  half: 'add IN A 52 60; add IN B 52 208; add XOR X 264 60; add AND G 264 208; add OUT Sum 496 60; add OUT Carry 496 208; wire A X.a; wire B X.b; wire A G.a; wire B G.b; wire X Sum; wire G Carry; set A 1',
  register: 'add IN D 52 60; add CLOCK CLK 52 208; add DFF FF 264 132; add OUT Q 496 132; wire D FF.d; wire CLK FF.clk; wire FF Q; set D 1; tick 2',
  adder: 'width 8; add IN A 52 20; add IN B 52 132; add IN Cin 52 244; add FULL-ADDER Add 264 132; add OUT Sum 496 60; add OUT Carry 496 208; wire A Add.a; wire B Add.b; wire Cin Add.cin; wire Add.sum Sum; wire Add.cout Carry; set A 255; set B 1',
};
export const newCircuit = (demo = 'half') => execute(empty(), examples[demo]).circuit;

// The toolbar and the console both use this transaction. A failed line commits nothing.
export function execute(original, script, importCanvas) {
  if (script.length > 16384) fail('명령이 너무 깁니다.');
  const commands = script.split(/[;\n]/).map(line => line.trim()).filter(Boolean);
  if (!commands.length || commands.length > 256) fail('명령은 1~256개까지 입력하세요.');
  let c = structuredClone(original), view, play, steps = 0;
  const messages = [];
  for (const [index, line] of commands.entries()) {
    try {
      const [verb,...args] = line.split(/\s+/), [a,b,x,y] = args;
      const count = (...allowed) => { if (!allowed.includes(args.length)) fail('명령 인수 개수를 확인하세요.'); };
      let topology = true;
      switch (verb.toLowerCase()) {
        case 'clear': count(0); c = empty(); break;
        case 'demo':
          count(1); if (!Object.hasOwn(examples,a)) fail('half / adder / register');
          c = newCircuit(a); continue;
        case 'import': count(0); if (!importCanvas) fail('가져올 캔버스가 없습니다.'); c = importCanvas(); break;
        case 'width':
          count(1); c.bits = numeric(a,16); if (!c.bits) fail('폭은 1~16비트입니다.');
          for (const n of c.nodes) if (n.value !== null) n.value &= mask(c);
          break;
        case 'add': {
          count(2,4);
          const type = a.toUpperCase();
          let i = 0;
          while (c.nodes.some(n => Math.abs(n.x - (52 + i%4*144)) < 115 && Math.abs(n.y - (28 + Math.floor(i/4)*108)) < 92)) i++;
          c.nodes.push({id:b, type, x:x == null ? 52 + i%4*144 : numeric(x,4000),
            y:y == null ? 28 + Math.floor(i/4)*108 : numeric(y,3000), value:0, inputs:{}});
          break;
        }
        case 'move':
          count(3); Object.assign(node(c,a), {x:numeric(b,4000),y:numeric(x,3000)}); topology = false; break;
        case 'rename':
          count(2); node(c,a).id = b;
          for (const n of c.nodes) for (const [pin,key] of Object.entries(n.inputs))
            if (split(key)[0] === a) n.inputs[pin] = b + '.' + split(key)[1];
          topology = false; break;
        case 'remove':
          count(1); node(c,a); c.nodes = c.nodes.filter(n => n.id !== a);
          for (const n of c.nodes) for (const [pin,key] of Object.entries(n.inputs)) if (split(key)[0] === a) delete n.inputs[pin];
          break;
        case 'wire': {
          count(2);
          const source = endpoint(c,a,'output').join('.');
          const [id,pin] = endpoint(c,b,'input');
          node(c,id).inputs[pin] = source;
          break;
        }
        case 'unwire': {
          count(1); const [id,pin] = endpoint(c,a,'input'); delete node(c,id).inputs[pin]; break;
        }
        case 'set': {
          if (!args.length || args.length % 2) fail('입력 이름과 값을 쌍으로 지정하세요.');
          const before = evaluate(c).values;
          for (let i = 0; i < args.length; i+=2) {
            const n = node(c,args[i]);
            if (!['IN','CLOCK'].includes(n.type)) fail('IN 또는 CLOCK 값만 변경할 수 있습니다.');
            n.value = numeric(args[i+1],n.type === 'CLOCK' ? 1 : mask(c));
          }
          sample(c,before); continue;
        }
        case 'start': count(0); play = true; continue;
        case 'stop': count(0); play = false; continue;
        case 'run': case 'tick': {
          count(0,1); const times = numeric(a ?? '1',256);
          if (!times || (steps += times) > 256) fail('한 번에 1~256스텝을 실행하세요.');
          for (let i=0; i<times; i++) {
            const before = evaluate(c).values;
            for (const n of c.nodes) if (n.type === 'CLOCK') n.value ^= 1;
            sample(c,before);
          }
          continue;
        }
        case 'reset': count(0); for (const n of c.nodes) n.value = 0; break;
        case 'table': count(0); truthTable(c); view = 'table'; continue;
        case 'wave': count(0); view = 'wave'; continue;
        case 'read': case 'assert': {
          const check = verb.toLowerCase() === 'assert';
          count(check ? 2 : 1);
          const key = a.includes('.') ? a : a + '.out', values = evaluate(c).values;
          if (!values.has(key)) fail('없는 신호 · {v0}', { v0: a });
          const value = values.get(key);
          if (check && value !== numeric(b,mask(c))) fail('{v0} 실제 {v1} / 기대 {v2}', { v0: a, v1: display(value), v2: b });
          messages.push(a + '=' + display(value)); continue;
        }
        default: fail('지원하지 않는 명령 · {v0}', { v0: verb });
      }
      if (topology) { c.frames = []; c.time = 0; }
      validateCircuit(c);
      if (topology) sample(c);
    } catch (error) { fail('{v0}번째 명령 · {v1}', { v0: index + 1, v1: error.message }); }
  }
  validateCircuit(c);
  return { circuit:c, view, play, message:messages.join(' · ') };
}
