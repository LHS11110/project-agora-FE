import test from 'node:test';import assert from 'node:assert/strict';
import {defaultAnimation,validAnimation,validPlayback,validPortfolio,newPortfolio,animationFrames} from '../src/canvas/portfolio/portfolioModel.js';
import SceneViewModel from '../src/canvas/SceneViewModel.js';
import {needsVectorDom} from '../src/canvas/vectorHitTest.js';
import {planManifest,exportManifest} from '../src/canvas/asCode/manifest.js';
test('portfolio pages validate and roundtrip with animation configuration',()=>{const p=newPortfolio('team');p.portfolioPages=[{id:'a',title:'Project',notes:'Overview',objectIds:['shape']}];assert.ok(validPortfolio(p));assert.ok(!validPortfolio({...p,portfolioPages:[...p.portfolioPages,p.portfolioPages[0]]}));const a={...defaultAnimation(),effect:'fade',loop:true};const shape={kind:'shape',shapeType:'rectangle',x:0,y:0,width:.2,height:.2,animation:a,animationPlayback:{action:'play',runId:'test',startedAt:100,config:a},permission:'team'};assert.ok(validPlayback(shape.animationPlayback));const plan=planManifest(exportManifest({p,shape}),{},'team');assert.equal(plan.creates.length,2);assert.deepEqual(plan.creates.find(e=>e.id==='shape').item.animation,a);});
test('invalid and unbounded animation data is rejected',()=>{const a=defaultAnimation();for(const patch of [{effect:'script'},{duration:0},{delay:-1},{loop:1},{distance:Infinity},{easing:'custom'}])assert.equal(validAnimation({...a,...patch}),false);assert.equal(validPlayback({action:'play',runId:'',startedAt:0,config:a}),false);assert.equal(animationFrames({...a,effect:'float'}).length,3);});
test('playing animated vectors use a real DOM renderer and leave the static vector cache',()=>{const item={animationPlayback:{action:'play',startedAt:Date.now(),config:{duration:1000,delay:0,loop:true}},kind:'shape',shapeType:'rectangle',x:0,y:0,width:.1,height:.1,animation:{...defaultAnimation(),effect:'pulse'}};const scene=new SceneViewModel(),world={width:1600,height:1000},entries=[{id:'shape',item,bounds:{minX:0,minY:0,maxX:.1,maxY:.1}}];assert.equal(needsVectorDom('shape',item,new Set(),null,null,world,.1),true);const s=scene.update(entries,{shape:item},world,1,new Set(),new Set());assert.equal(s.depthLayers[0].vectors.shape,undefined);assert.equal(s.depthLayers[0].domObjects.length,1);});

test('playback starts when this client first sees it; old playbacks from a snapshot are not replayed', async () => {
  const { playbackStart, playbackOffset, hasRenderedAnimation } = await import('../src/canvas/portfolio/portfolioModel.js');
  const config = { effect: 'fade', duration: 1000, delay: 0, loop: false, easing: 'ease', distance: 40 };
  // A live commit: the server stamped its own clock (here 3 s apart from ours); timing is ours.
  const live = { runId: 'live-run', action: 'play', startedAt: 50_000 + 3000, config };
  assert.equal(playbackStart(live, 50_000), 50_000);
  assert.equal(playbackStart({ ...live, startedAt: 99 }, 51_000), 50_000);
  assert.equal(playbackOffset(live, 50_400), 400);
  // A playback found in the snapshot long after it ran keeps its server time, so it is already over.
  const old = { runId: 'old-run', action: 'play', startedAt: 1000, config };
  assert.equal(playbackStart(old, 600_000), 1000);
  assert.ok(playbackOffset(old, 600_000) > config.duration);
  // The author's optimistic playback renders immediately instead of waiting for the commit.
  assert.equal(hasRenderedAnimation({ kind: 'shape', animation: config, animationPlayback: { runId: 'mine', action: 'play', startedAt: 0, config } }), true);
  assert.equal(hasRenderedAnimation({ kind: 'shape', animation: config, animationPlayback: { runId: 'stopped', action: 'stop', startedAt: 0, config } }), false);
});

