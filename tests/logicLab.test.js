import test from 'node:test';
import assert from 'node:assert/strict';
import { execute, evaluate, newCircuit, truthTable, validateCircuit } from '../src/canvas/logic/simulator.js';
import { importCircuit } from '../src/canvas/logic/importCircuit.js';
import { buildCreatedObject } from '../src/canvas/objectCreation.js';
import { exportManifest, planManifest } from '../src/canvas/asCode/manifest.js';
import { generateAdderCanvas } from '../scripts/generate-adder-canvas.mjs';

const run = script => execute(newCircuit(),script).circuit;
const value = (c,id) => evaluate(c).values.get(id+'.out');

test('all half adder cases and all combinational operators',()=>{
  const half = newCircuit();
  assert.deepEqual(truthTable(half).rows.map(row=>row.slice(-2)),[[0,0],[1,0],[1,0],[0,1]]);
  assert.equal(value(half,'A'),1);
  for (const [type,expected] of Object.entries({AND:'0001',OR:'0111',XOR:'0110',NAND:'1110',NOR:'1000',XNOR:'1001'})) {
    const c = run('clear; add IN A; add IN B; add '+type+' G; wire A G.a; wire B G.b');
    assert.equal(truthTable(c).rows.map(row=>row.at(-1)).join(''),expected);
  }
  run('clear; add IN A; add NOT N; add BUFFER B; wire A N; wire N B; assert B 1; set A 1; assert B 0');
  run('clear; add IN A; add IN B; add IN S; add MUX M; wire A M.a; wire B M.b; wire S M.sel; set B 1; assert M 0; set S 1; assert M 1');
});

test('bounded bus widths, carry, and binary, decimal and hex input',()=>{
  const base=newCircuit('adder');
  assert.equal(value(base,'Sum'),0); assert.equal(value(base,'Carry'),1);
  run('demo adder; set A 0b00110101; set B 0x1b; assert Sum 80; assert Carry 0; set Cin 1; assert Sum 81');
  run('demo adder; width 16; set A 65535; set B 1; assert Sum 0; assert Carry 1');
  for (const text of ['set A 256','set A -1','set A 0b11x','set A 0.5','width 17','tick 257'])
    assert.throws(()=>execute(base,text));
  assert.throws(()=>truthTable(base));
});

test('clocks sample all registers simultaneously on rising edges',()=>{
  const c=run('clear; add IN D; add CLOCK C; add DFF R; add DFF S; wire D R.d; wire C R.clk; wire R S.d; wire C S.clk; set D 1; tick; assert R 1; assert S 0; set D 0; tick; assert R 1; tick; assert R 0; assert S 1');
  assert.equal(c.time,5);
  const long=execute(c,'tick 50').circuit;
  assert.equal(long.frames.length,32); assert.equal(long.time,55);
  assert.deepEqual(execute(long,'reset').circuit.frames,[[0,0,0,0]]);
  run('clear; add CLOCK C; add DFF Q; add NOT N; wire Q N; wire N Q.d; wire C Q.clk; tick; assert Q 1; tick 2; assert Q 0');
});

test('bad edits fail atomically, feedback is diagnosed, and floating pins propagate X',()=>{
  const c=newCircuit(), saved=JSON.stringify(c);
  for (const text of ['set B 1; wire X X.a','wire G X.a; wire X G.a','add IN A','rename A B','wire A Sum.in.extra','read Q','assert Sum 0','add IN __proto__','set A 1; invalid'])
    assert.throws(()=>execute(c,text),text);
  assert.equal(JSON.stringify(c),saved);
  const next=execute(c,'rename A AA; move AA 20 42; remove B').circuit;
  assert.equal(next.nodes.find(n=>n.id==='X').inputs.a,'AA.out');
  assert.equal(value(next,'Sum'),null);
  assert.throws(()=>validateCircuit({...next,frames:[[123]]}));
});

test('imports native pin names, value sources and the existing 8-bit example',()=>{
  const c=importCircuit({A:{kind:'value',valueNumber:12},G:{kind:'shape',shapeType:'logic-not'},w:{kind:'connector',from:'A',to:'G',toPort:'in'}});
  assert.equal(c.bits,4); assert.equal(value(c,'G'),3);
  const eight=importCircuit(generateAdderCanvas().items);
  const result=execute(eight,'set rca_A0 1; set rca_B0 1; assert rca_S0 0; assert rca_S1 1');
  assert.equal(result.message,'rca_S0=0 · rca_S1=1');
});

test('tool creation and canvas manifest preserve circuit and reject out-of-range inputs',()=>{
  const { item }=buildCreatedObject('logic-lab',{x:.4,y:.4},{permission:'default'});
  const manifest=exportManifest({lab:item});
  assert.deepEqual(planManifest(manifest,{}).creates[0].item.circuit,item.circuit);
  assert.throws(()=>planManifest({...manifest,items:{lab:{...item,circuit:{...item.circuit,bits:0}}}},{}));
});

test('simultaneous stimuli and controlling values on floating inputs',()=>{
  const c=run('set A 1 B 1; assert Carry 1; assert Sum 0');
  assert.equal(c.time,2);
  run('clear; add IN A; add AND G; wire A G.a; assert G 0');
  run('clear; add IN A; add OR G; wire A G.b; set A 1; assert G 1');
  assert.equal(execute(c,'start').play,true);
  assert.equal(execute(c,'stop').play,false);
});
