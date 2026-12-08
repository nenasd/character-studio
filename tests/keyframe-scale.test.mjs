import test from 'node:test';import assert from 'node:assert/strict';
import {Bone,Group,AnimationClip,QuaternionKeyframeTrack,Quaternion,Vector3} from 'three';
import {KeyframeScale,clipRotationStats,boneKey} from '../src/core/keyframe-scale.js';
import {RigController} from '../src/core/rig.js';

const axisX=new Vector3(1,0,0);
const q=deg=>new Quaternion().setFromAxisAngle(axisX,deg*Math.PI/180);
// Bone with a static 30 deg bind offset that sways 30 +- 20 deg over the clip.
const swayTrack=(name,base=30,amp=20)=>new QuaternionKeyframeTrack(name+'.quaternion',[0,.5,1],[...q(base).toArray(),...q(base+amp).toArray(),...q(base-amp).toArray()]);
const angleX=quat=>{const a=2*Math.acos(Math.min(1,Math.abs(quat.w)));return Math.sign(quat.x)*a*180/Math.PI;};
function rig(){const wrapper=new Group(),hips=new Bone();hips.name='Hips';wrapper.add(hips);const butt=new Bone();butt.name='Bone_Butt_L_01';butt.position.set(0,-.1,0);hips.add(butt);wrapper.updateMatrixWorld(true);return {wrapper,butt,hips};}

test('stats: mean rotation and swing per rotation track, positions ignored',()=>{
 const s=clipRotationStats(new AnimationClip('a',1,[swayTrack('Bone_Butt_L_01')]));const st=s.get('Bone_Butt_L_01');
 assert.ok(Math.abs(angleX(st.mean)-30)<.5);assert.ok(Math.abs(st.degrees-20)<.01);
});
test('1x is the clip unchanged; no selection changes nothing',()=>{
 const {butt}=rig(),k=new KeyframeScale(()=>[butt]);k.setClip(new AnimationClip('a',1,[swayTrack('Bone_Butt_L_01')]));
 butt.quaternion.copy(q(50));k.setSelected(['Bone_Butt_L_01']);assert.equal(k.apply(),0);
 k.setScale(2);k.setSelected([]);assert.equal(k.apply(),0);assert.ok(Math.abs(angleX(butt.quaternion)-50)<1e-6);
});
test('scale multiplies the sway around the clip mean, not the bind offset',()=>{
 const {butt}=rig(),k=new KeyframeScale(()=>[butt]);k.setClip(new AnimationClip('a',1,[swayTrack('Bone_Butt_L_01')]));k.setSelected(['Bone_Butt_L_01']);
 k.setScale(2);butt.quaternion.copy(q(50));k.apply();assert.ok(Math.abs(angleX(butt.quaternion)-70)<.6);
 k.setScale(0);butt.quaternion.copy(q(50));k.apply();assert.ok(Math.abs(angleX(butt.quaternion)-30)<.6);
});
test('rotating list keeps only bones that swing at least 1 degree, largest first',()=>{
 const k=new KeyframeScale(()=>[]);k.setClip(new AnimationClip('a',1,[swayTrack('Small',0,.2),swayTrack('Big',0,40),swayTrack('Mid',0,5)]));
 assert.deepEqual(k.rotating().map(r=>r.key),['Big','Mid']);
});
test('part prefixes are ignored when matching bone names',()=>{assert.equal(boneKey('parts__3__Bone_Butt_L_01'),'Bone_Butt_L_01');});
test('rig: scaled pose is applied after the mixer and never accumulates across evaluations',()=>{
 const {wrapper}=rig(),clip=new AnimationClip('a',1,[swayTrack('Bone_Butt_L_01')]),c=new RigController(wrapper,[clip]);c.selectClip(0);
 const butt=wrapper.getObjectByName('Bone_Butt_L_01');c.time=.5;c.evaluate(0);const original=angleX(butt.quaternion);
 c.keyframeScale.setSelected(['Bone_Butt_L_01']);c.keyframeScale.setScale(2);
 c.evaluate(0);const first=angleX(butt.quaternion);c.evaluate(0);c.evaluate(0);const again=angleX(butt.quaternion);
 assert.ok(Math.abs(original-50)<.6);assert.ok(Math.abs(first-70)<.6);assert.ok(Math.abs(again-first)<1e-6);
 c.keyframeScale.setScale(1);c.evaluate(0);assert.ok(Math.abs(angleX(butt.quaternion)-original)<1e-6);
});
