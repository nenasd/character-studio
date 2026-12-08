import test from 'node:test';import assert from 'node:assert/strict';
import {Bone,Group,AnimationClip,QuaternionKeyframeTrack,Quaternion,Vector3} from 'three';
import {ChainPhysics} from '../src/core/chain-physics.js';
import {KEYFRAME_PRIORITY_RATIO} from '../src/core/keyed-chains.js';

const doc={version:1,model:'kawaii-physics-chain-approximation',units:'unreal-centimeters',physics:[{nodePrefix:'',dataAsset:'X',chains:[
 {ModifyTarget:{RootBone:{BoneName:'Hair_01'},ExcludeBones:[]},General:{Damping:.2,Stiffness:.1},Advanced:{}}]}]};
function rig(){const wrapper=new Group(),hips=new Bone();hips.name='Hips';wrapper.add(hips);const head=new Bone();head.name='Head';head.position.set(0,1.6,0);hips.add(head);let parent=head;
 for(const i of [1,2,3]){const b=new Bone();b.name='Hair_0'+i;b.position.set(0,i===1?0:-.1,0);parent.add(b);parent=b;}wrapper.updateMatrixWorld(true);return wrapper;}
const rot=(name,deg)=>{const q=new Quaternion().setFromAxisAngle(new Vector3(1,0,0),deg*Math.PI/180);return new QuaternionKeyframeTrack(name+'.quaternion',[0,1],[0,0,0,1,...q.toArray()]);};

test('a clip that keys the chain joints keeps its keyframes (physics off for that chain)',()=>{
 const p=new ChainPhysics(rig(),doc);assert.equal(p.setClip(new AnimationClip('a',1,[rot('Hair_02',10)])).size,1);
});
test('parent/body motion does not count as chain keyframes',()=>{
 const p=new ChainPhysics(rig(),doc);assert.equal(p.setClip(new AnimationClip('b',1,[rot('Head',40),rot('Hips',30)])).size,0);
});
test('sub-threshold noise on chain joints leaves physics on; result is cached per clip',()=>{
 const p=new ChainPhysics(rig(),doc);
 // 0.1 m bone, height ~1.9 m: angle giving ~0.1x the threshold displacement.
 const deg=(KEYFRAME_PRIORITY_RATIO*.1*p.height/.1)*180/Math.PI,clip=new AnimationClip('c',1,[rot('Hair_01',deg)]);
 assert.equal(p.setClip(clip).size,0);assert.equal(p.setClip(clip),p.keyed);
});
test('keyed chains are not simulated or rotated',()=>{
 const wrapper=rig(),p=new ChainPhysics(wrapper,doc);p.setClip(new AnimationClip('a',1,[rot('Hair_02',10)]));p.setEnabled(true);
 const hair=['Hair_01','Hair_02'].map(n=>wrapper.getObjectByName(n)),before=hair.map(b=>b.quaternion.clone());
 const head=wrapper.getObjectByName('Head');for(let f=0;f<10;f++){head.position.x+=.05;wrapper.updateMatrixWorld(true);p.step(1/60,f/60);}
 assert.ok(hair.every((b,i)=>b.quaternion.equals(before[i])));
});
