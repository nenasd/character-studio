import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {parseAsset,disposeModelRoot} from '../src/model-assets.js';
import {prepareModelCandidate} from '../src/model-candidate.js';
import {createMotionPlayback,appendModelClips} from '../src/model-motion-playback.js';
import {makeFixture} from '../src/fixture.js';
import {RigController} from '../src/core/rig.js';
import {LoadBudget,loadLimits} from '../src/core/load-budget.js';

const gate=()=>{let resolve;const promise=new Promise(done=>{resolve=done;});return {promise,resolve};};
const budget=()=>new LoadBudget(loadLimits({totalMemory:8*1024**3,freeMemory:4*1024**3}));
function glb(document) {
  const json=new TextEncoder().encode(JSON.stringify(document)),length=Math.ceil(json.length/4)*4;
  const bytes=new Uint8Array(20+length);const view=new DataView(bytes.buffer);
  view.setUint32(0,0x46546c67,true);view.setUint32(4,2,true);view.setUint32(8,bytes.length,true);view.setUint32(12,length,true);view.setUint32(16,0x4e4f534a,true);
  bytes.fill(32,20);bytes.set(json,20);return bytes;
}

test('parser owns a real GLB scene and repeated disposal is safe',async()=>{
  const bytes=glb({asset:{version:'2.0'},scenes:[{nodes:[0]}],scene:0,nodes:[{name:'OriginalRoot'}]});
  const parsed=await parseAsset('model.glb',new Map([['model.glb',bytes]]),budget());
  assert.equal(parsed.root.children[0].name,'OriginalRoot');assert(parsed.root._studioResources);assert.equal(parsed.root._studioLoadBudget instanceof LoadBudget,true);
  disposeModelRoot(parsed.root);disposeModelRoot(parsed.root);assert.equal(parsed.root._studioResources.closed,true);
});

test('missing and corrupt model input reject before scene installation',async()=>{
  await assert.rejects(parseAsset('missing.glb',new Map(),budget()),/파일 누락/);
  await assert.rejects(parseAsset('bad.glb',new Map([['bad.glb',new Uint8Array([1,2,3])]]),budget()));
});

test('candidate keeps original transforms below its wrapper, orders clips and preserves evidence',()=>{
  const fixture=makeFixture();const position=fixture.root.position.clone();
  const candidate=prepareModelCandidate({...fixture,manifest:{animations:[{name:fixture.clips[1].name}]},maxAnisotropy:4});
  try {
    assert.equal(candidate.wrapper.children[0],fixture.root);assert.deepEqual(fixture.root.position.toArray(),position.toArray());
    assert.equal(candidate.controller.clips[0],fixture.clips[1]);assert.equal(candidate.wrapper.parent,null);assert(candidate.geometryEvidence);
    assert.notEqual(candidate.candidateAssessment.status,'verified');
  } finally {candidate.controller.dispose();disposeModelRoot(candidate.wrapper);}
});

test('invalid candidate cannot remove or mutate the installed scene',()=>{
  const scene=new THREE.Scene(),previous=new THREE.Group();scene.add(previous);
  assert.throws(()=>prepareModelCandidate({root:new THREE.Group(),clips:[],maxAnisotropy:4}),/모델 형상/);
  assert.equal(scene.children.length,1);assert.equal(scene.children[0],previous);
});

function motionFixture(loads) {
  const fixture=makeFixture();const controller=new RigController(fixture.root,[]);
  controller.clips=loads.map((load,index)=>{
    const clip=new THREE.AnimationClip('deferred-'+index,1,[]);clip.userData={deferred:true,loaded:false,load};return clip;
  });
  return {controller,dispose:()=>{controller.dispose();disposeModelRoot(fixture.root);},data:{duration:1,tracks:[new THREE.QuaternionKeyframeTrack('Rig_Head.quaternion',[0,1],[0,0,0,1,0,0,0,1])]}};
}

test('late deferred result never installs on a replaced model',async()=>{
  const entered=gate(),release=gate();let data;const f=motionFixture([async()=>{entered.resolve();await release.promise;return data;}]);data=f.data;
  let current=f.controller,selected=0;const playback=createMotionPlayback({current:()=>current,onSelected:()=>selected++});
  const choosing=playback.choose(0);await entered.promise;current=null;release.resolve();await choosing;
  assert.equal(selected,0);assert.equal(f.controller.clips[0].userData.loaded,false);f.dispose();
});

test('rapid deferred selections serialize decoding and only apply the latest clip',async()=>{
  const entered=gate(),release=gate();let data,active=0,peak=0;const f=motionFixture([
    async()=>{active++;peak=Math.max(peak,active);entered.resolve();await release.promise;active--;return data;},
    async()=>{active++;peak=Math.max(peak,active);active--;return data;},
  ]);data=f.data;
  const selected=[];const playback=createMotionPlayback({current:()=>f.controller,onSelected:target=>selected.push(target.clip.name)});
  const first=playback.choose(0);await entered.promise;const second=playback.choose(1);release.resolve();await Promise.all([first,second]);
  assert.equal(peak,1);assert.deepEqual(selected,['deferred-1']);assert.equal(f.controller.clips[0].userData.loaded,false);f.dispose();
});

test('deferred read failure releases the queue for a successful retry',async()=>{
  let attempt=0,data;const f=motionFixture([async()=>{if(++attempt===1)throw Error('bad motion');return data;}]);data=f.data;
  const errors=[];const playback=createMotionPlayback({current:()=>f.controller,onError:error=>errors.push(error.message)});
  await playback.choose(0);assert.deepEqual(errors,['bad motion']);assert.equal(f.controller.clip,null);
  await playback.choose(0);assert.equal(f.controller.clip,f.controller.clips[0]);assert.equal(f.controller.playing,true);f.dispose();
});

test('motion append validates every track before mutation and deduplicates source identity',()=>{
  const f=motionFixture([]);const valid=new THREE.AnimationClip('valid',1,f.data.tracks);valid.userData={sourceKey:'source#clip'};
  const invalid=new THREE.AnimationClip('invalid',1,[new THREE.NumberKeyframeTrack('Foreign.position[x]',[0,1],[0,1])]);
  assert.throws(()=>appendModelClips(f.controller,[valid,invalid]),/없는 모션 대상/);assert.equal(f.controller.clips.length,0);
  assert.equal(appendModelClips(f.controller,[valid,valid]),1);assert.equal(appendModelClips(f.controller,[valid]),0);f.dispose();
});


test('installed scene releases mixer and resources exactly once, even when controller release throws',async()=>{
  const {ModelScene}=await import('../src/model-scene.js');
  const scene=new THREE.Scene(),root=new THREE.Group();let resources=0,mixers=0;
  const models=new ModelScene({scene,disposeRoot:actual=>{assert.equal(actual,root);resources++;}});
  const controller={root,dispose(){mixers++;throw Error('mixer release failed');}};
  models.install(controller);assert.equal(models.controller,controller);assert.equal(root.parent,scene);
  assert.throws(()=>models.install({root:new THREE.Group()}),/해제/);
  assert.throws(()=>models.clear(),/mixer release failed/);
  assert.equal(models.controller,null);assert.equal(root.parent,null);assert.equal(resources,1);assert.equal(mixers,1);
  models.clear();assert.equal(resources,1);
});
