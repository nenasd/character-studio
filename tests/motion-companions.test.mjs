import test from 'node:test';
import assert from 'node:assert/strict';
import {assignMotionCompanions,MOTION_COMPANION_BASIS} from '../tools/motion-companions.mjs';
import {companionClips,mergeCompanionTracks} from '../src/core/motion-companions.js';

const state=(animator,stateHash,clips,extra={})=>({animator,animatorPath:animator,layer:0,stateHash,state:'Layer_Base.s'+stateHash,clips,...extra});

test('pairs clips of different Animators at the same state path, never by clip name', () => {
 const motions=[{source:'unity:body-dmg',name:'mot_char_x'},{source:'unity:face-dmg',name:'totally_different'},{source:'unity:body-stun',name:'stun'},{source:'unity:face-stun-end',name:'stun_end'}];
 const r=assignMotionCompanions(motions,[state('body',1,['unity:body-dmg']),state('face',1,['unity:face-dmg']),state('body',2,['unity:body-stun']),state('face',2,['unity:face-stun-end'])]);
 assert.equal(r.assigned,4);
 assert.deepEqual(motions[0].companions.map(c=>c.source),['unity:face-dmg']);
 assert.deepEqual(motions[2].companions.map(c=>c.name),['stun_end']);
 assert.equal(motions[1].companionBasis,MOTION_COMPANION_BASIS);
});

test('skips same-Animator states, blend trees, absent clips and ambiguous reuse', () => {
 const motions=[{source:'unity:a',name:'a'},{source:'unity:b',name:'b'},{source:'unity:idle',name:'idle'},{source:'unity:fidle',name:'fidle'}];
 const r=assignMotionCompanions(motions,[
  state('body',1,['unity:a']),state('body',1,['unity:a']),state('body2',1,['unity:a','unity:b']),// duplicate row, blend tree
  state('face',5,['unity:missing']),state('body',5,['unity:b']),// companion not converted
  state('body',7,['unity:idle']),state('face',7,['unity:fidle']),state('face',8,['unity:fidle']),state('body',8,['unity:idle','unity:a'])
 ]);
 assert.equal(motions[0].companions,undefined);
 assert.equal(motions[1].companions,undefined);
 assert.deepEqual(motions[2].companions.map(c=>c.source),['unity:fidle']);
 assert.equal(motions[3].companions,undefined,'face clip used by two face states is ambiguous');
 assert.equal(r.assigned,1);
});

test('two candidate clips in one other Animator yield no companion', () => {
 const motions=[{source:'unity:a',name:'a'},{source:'unity:f1',name:'f1'},{source:'unity:f2',name:'f2'}];
 assignMotionCompanions(motions,[state('body',1,['unity:a']),state('body',2,['unity:a']),state('face',1,['unity:f1']),state('face',2,['unity:f2'])]);
 assert.equal(motions[0].companions,undefined);
});

test('viewer merges disjoint companion tracks and keeps the primary on overlap', () => {
 const t=name=>({name});
 const merged=mergeCompanionTracks({tracks:[t('Hips.quaternion')],duration:1,sourceMorphTracks:[]},[{name:'face',data:{tracks:[t('Jaw.quaternion')],duration:2,sourceMorphTracks:[{m:1}]}},{name:'bad',data:{tracks:[t('Hips.quaternion')],duration:3}}]);
 assert.deepEqual(merged.tracks.map(x=>x.name),['Hips.quaternion','Jaw.quaternion']);
 assert.equal(merged.duration,2);
 assert.deepEqual(merged.applied,['face']);
 assert.equal(merged.skipped[0].reason,'overlapping-track');
 assert.equal(merged.sourceMorphTracks.length,1);
});

test('companionClips resolves rows by source key only', () => {
 const load=async()=>({});const a={userData:{companions:[{source:'unity:f',name:'face'}]}};const f={userData:{sourceKey:'unity:f#face',load}};const g={userData:{sourceKey:'unity:g#face',load}};
 assert.deepEqual(companionClips(a,[a,g,f]).map(x=>x.clip),[f]);
 assert.deepEqual(companionClips({userData:{}},[f]),[]);
});

test('summarizes non-base layers with clips by blending mode', async () => {
 const {summarizeAnimatorLayers}=await import('../tools/motion-companions.mjs');
 const rows=[state('body',1,['unity:a'],{layer:0}),state('body',2,['unity:acc'],{layer:1,layerName:'Add_Accent',layerBlending:1}),state('body',3,['unity:acc2'],{layer:1,layerName:'Add_Accent',layerBlending:1}),state('face',4,['unity:eye'],{layer:1,layerName:'Layer_Eye',layerBlending:0}),state('face',5,[],{layer:2,layerName:'Empty',layerBlending:0})];
 const s=summarizeAnimatorLayers(rows);
 assert.equal(s.layers,2);assert.equal(s.additive,1);assert.equal(s.override,1);assert.equal(s.animators,2);
 assert.equal(s.list.find(l=>l.layerName==='Add_Accent').states,2);
 assert.equal(summarizeAnimatorLayers([state('a',1,['unity:x'])]).layers,0);
});
