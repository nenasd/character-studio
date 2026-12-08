import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { makeFixture } from '../src/fixture.js';
import { RigController } from '../src/core/rig.js';
import { MeshVisibility, markSourceNodes } from '../src/core/mesh-visibility.js';
import { safePath, validateManifest, validatePose, unpack } from '../src/core/package.js';
import { zipSync, strToU8 } from 'fflate';
const fixture=()=>{const {root,clips}=makeFixture();return new RigController(root,clips);};
test('optional mesh display overrides preserve body, hair, rig and original hidden states',()=>{
  const root=new THREE.Group();const meshes=['Body','Hair','Summer_Weapon_2A','Other_Phone','OriginalHidden'].map(name=>{const m=new THREE.Mesh(new THREE.BoxGeometry(),new THREE.MeshBasicMaterial());m.name=name;root.add(m);return m;});meshes[4].visible=false;
  const visibility=new MeshVisibility(root);visibility.hideOptional();assert.deepEqual(meshes.map(m=>m.visible),[true,true,false,false,false]);
  meshes[2].visible=true;visibility.apply();assert.equal(meshes[2].visible,false,'animation updates cannot undo display overrides');
  visibility.set(meshes[0].uuid,false);assert.equal(meshes[0].visible,false);visibility.reset();assert.deepEqual(meshes.map(m=>m.visible),[true,true,true,true,false]);
  assert.equal(root.children.length,5);assert.equal(new MeshVisibility(root).overrides.size,0,'new models do not inherit hidden choices');
});
test('optional mesh display also uses the source component name of an assembled part',()=>{
  const root=new THREE.Group(),part=(component,mesh)=>{const holder=new THREE.Group();holder.userData.sourceComponentInstance=`/Game/X/MAD_BP.MAD_BP_C:${component}_GEN_VARIABLE`;const m=new THREE.Mesh(new THREE.BoxGeometry(),new THREE.MeshBasicMaterial());m.name=mesh;holder.add(m);root.add(holder);return m;};
  const body=part('M2ActorSingleBody','MAD'),face=part('Face_Low','MAD_Face'),goggles=part('Weapon_Goggles','Googles'),missile=part('Weapon_MiniMissile','MAD_Mini_Missile');
  const visibility=new MeshVisibility(root);visibility.hideOptional();
  assert.deepEqual([body,face,goggles,missile].map(m=>m.visible),[true,true,false,false]);
  assert.equal(visibility.rows.find(r=>r.node===goggles).name,'Googles · Weapon_Goggles');
});
test('display groups follow the source component, then the glTF node, never the material split',()=>{
  const root=new THREE.Group(),mesh=name=>{const m=new THREE.Mesh(new THREE.BoxGeometry(),new THREE.MeshBasicMaterial());m.name=name;return m;};
  const comp=new THREE.Group();comp.userData.sourceComponentInstance='/Game/X/MAD_BP.MAD_BP_C:Weapon_Goggles_GEN_VARIABLE';const goggles=['Googles','Googles_1','Googles_2'].map(mesh);comp.add(...goggles);
  const splitNode=new THREE.Group();splitNode.name='Body';const body=['Body','Body_1'].map(mesh);splitNode.add(...body);
  const single=mesh('Hair'),loose=mesh('Loose');root.add(comp,splitNode,single,loose);
  const associations=new Map([[splitNode,{nodes:3}],[body[0],{meshes:0,primitives:0}],[body[1],{meshes:0,primitives:1}],[single,{nodes:4,meshes:1,primitives:0}]]);
  markSourceNodes({scene:root,parser:{associations}});
  const v=new MeshVisibility(root);
  assert.deepEqual(v.groups.map(g=>[g.name,g.kind,g.rows.length]),[['Weapon_Goggles','component',3],['Body','node',2],['Hair','node',1],['Loose','mesh',1]]);
  v.setGroup(v.groups[0].id,false);assert.deepEqual(goggles.map(m=>m.visible),[false,false,false]);assert.equal(v.groupState(v.groups[0].id),'hidden');
  v.set(body[1].uuid,false);assert.equal(v.groupState(v.groups[1].id),'mixed');
  v.reset();assert.ok([...goggles,...body].every(m=>m.visible));
});
test('animation moves actual bones; seeking is deterministic and speed is proportional',()=>{
  const c=fixture();c.selectClip(0);const b=c.bones.find(b=>b.name==='Rig_Thigh_L');c.seek(0);const q=b.quaternion.clone();c.seek(.25);assert.ok(q.angleTo(b.quaternion)>.3);
  const expected=b.quaternion.clone();c.seek(.7);c.seek(.25);assert.ok(expected.angleTo(b.quaternion)<1e-6);
  c.seek(0);c.playing=true;c.speed=2;c.update(.125);assert.ok(Math.abs(c.time-.25)<1e-8);
});
test('manual offset survives animation updates and does not accumulate',()=>{
  const c=fixture();c.selectClip(0);const b=c.bones.find(b=>b.name==='Rig_Shin_R');c.setOffset(b,[45,0,0]);c.seek(.25);const q=b.quaternion.clone();for(let i=0;i<100;i++)c.evaluate(0);assert.ok(q.angleTo(b.quaternion)<1e-6);assert.ok(q.angleTo(new THREE.Quaternion())>.7);c.resetPose();assert.ok(b.quaternion.angleTo(new THREE.Quaternion())<1e-6);
});
test('loop and one-shot clamp; pause freezes playback time',()=>{
  const c=fixture();c.selectClip(0);c.playing=true;c.update(1.25);assert.ok(Math.abs(c.time-.25)<1e-8);c.playing=false;c.update(.3);assert.ok(Math.abs(c.time-.25)<1e-8);c.loop=false;c.selectClip(0);c.playing=true;c.update(2);assert.equal(c.time,1);assert.equal(c.playing,false);
});
test('secondary spring responds to parent motion, is bounded, and can be disabled',()=>{
  const c=fixture();const hair=c.bones.find(b=>b.name==='Rig_Hair');c.physicsBones.add(hair.uuid);c.physics.enabled=true;c.selectClip(2);c.playing=true;
  let max=0;for(let i=0;i<60;i++){c.update(1/60);max=Math.max(max,hair.quaternion.angleTo(new THREE.Quaternion()));}assert.ok(max>0.001);assert.ok(max<1);const paused=hair.quaternion.clone();c.playing=false;c.update(.1);assert.ok(paused.angleTo(hair.quaternion)<1e-6);c.physics.enabled=false;c.evaluate(0);assert.ok(hair.quaternion.angleTo(new THREE.Quaternion())<1e-7);
});
test('package rejects traversal and missing references; retains source metadata',()=>{
  for(const p of ['../x','/x','C:/x','x/../y','x\\y'])assert.throws(()=>safePath(p));
  const manifest={version:1,character:{id:'a',name:'A'},source:{engine:'unreal',game:'HIT2'},model:'a.glb',animations:[]};
  assert.throws(()=>validateManifest(manifest,[]));
  const pack=zipSync({'manifest.json':strToU8(JSON.stringify(manifest)),'a.glb':new Uint8Array([1])});assert.equal(unpack(pack).manifest.source.game,'HIT2');
  assert.throws(()=>unpack(zipSync({'a.glb':new Uint8Array([1])})));
});
test('pose rejects mismatched model identities and invalid quaternions',()=>{
  assert.throws(()=>validatePose({version:1,characterKey:'other',bones:{}},'model',[]));
  assert.throws(()=>validatePose({version:1,characterKey:'model',bones:{a:[0,0,0,0]}},'model',['a']));
  assert.throws(()=>validatePose({version:1,characterKey:'model',bones:{a:[0,0,NaN,1]}},'model',['a']));
  assert.ok(validatePose({version:1,characterKey:'model',bones:{a:[0,0,0,1]}},'model',['a']));
});
test('shared FBX joint aliases keep skin hierarchy and receive one control rotation',()=>{
  const root=new THREE.Group(),joint=new THREE.Bone(),alias=new THREE.Bone();
  joint.name=alias.name='Head';joint.ID=alias.ID=17;root.add(joint);joint.add(alias);
  const c=new RigController(root);assert.equal(c.bones.length,1);assert.equal(c.allBones.length,2);
  c.setOffset(c.bones[0],[0,0,45]);c.update(0);
  assert.ok(joint.getWorldQuaternion(new THREE.Quaternion()).angleTo(alias.getWorldQuaternion(new THREE.Quaternion()))<1e-7);
  assert.ok(alias.quaternion.angleTo(new THREE.Quaternion())<1e-7);
  assert.ok(joint.quaternion.angleTo(new THREE.Quaternion())>.7);
});
test('in-place playback clamps an unweighted root in world space and preserves vertical motion',()=>{
  const root=new THREE.Group(),motion=new THREE.Group();motion.name='Motion';root.add(motion);
  const clip=new THREE.AnimationClip('move',1,[new THREE.VectorKeyframeTrack('Motion.position',[0,1],[0,0,0,0,2,4])]);
  const c=new RigController(root,[clip]);c.rootMotionNode=motion;c.inPlace=true;c.selectClip(0);c.seek(.25);
  assert.ok(Math.abs(motion.position.z)<1e-7);assert.ok(Math.abs(motion.position.y-.5)<1e-7);
  c.inPlace=false;c.seek(.25);assert.ok(Math.abs(motion.position.z-1)<1e-7);
});

function modularRig(){
  const root=new THREE.Group(),bodyRoot=new THREE.Bone(),bodyHead=new THREE.Bone(),partRoot=new THREE.Bone(),partHead=new THREE.Bone();
  bodyRoot.name='Root';bodyHead.name='Head';bodyHead.position.y=1;bodyRoot.add(bodyHead);
  partRoot.name='parts__0__Root';partRoot.userData.characterStudioPoseSource='Root';
  partHead.name='parts__0__Head';partHead.userData.characterStudioPoseSource='Head';partHead.position.y=2;partRoot.add(partHead);root.add(bodyRoot,partRoot);
  const geometry=new THREE.BufferGeometry();geometry.setAttribute('position',new THREE.Float32BufferAttribute([1,2,0],3));geometry.setAttribute('skinIndex',new THREE.Uint16BufferAttribute([1,0,0,0],4));geometry.setAttribute('skinWeight',new THREE.Float32BufferAttribute([1,0,0,0],4));
  const mesh=new THREE.SkinnedMesh(geometry,new THREE.MeshBasicMaterial());root.add(mesh);root.updateMatrixWorld(true);mesh.bind(new THREE.Skeleton([partRoot,partHead]));
  return {root,bodyRoot,bodyHead,partRoot,partHead,mesh};
}
test('separate skins keep their bind pose and animate real weighted vertices without a body-pose snap',()=>{
  const r=modularRig(),q=new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0,0,1),Math.PI/2);
  const clip=new THREE.AnimationClip('turn',1,[new THREE.QuaternionKeyframeTrack('Head.quaternion',[0,1],[0,0,0,1,...q.toArray()])]);
  const c=new RigController(r.root,[clip]);assert.equal(c.bones.length,2);assert.equal(c.allBones.length,4);
  const inverse=r.mesh.skeleton.boneInverses[1].clone();c.selectClip(0);c.seek(.5);
  assert.equal(r.partHead.position.y,2);assert.equal(r.bodyHead.position.y,1);
  assert.ok(r.partHead.quaternion.clone().normalize().angleTo(r.bodyHead.quaternion.clone().normalize())<1e-7);
  const v=r.mesh.applyBoneTransform(0,new THREE.Vector3(1,2,0));assert.ok(v.distanceTo(new THREE.Vector3(Math.SQRT1_2,2+Math.SQRT1_2,0))<1e-6);
  assert.deepEqual(r.mesh.skeleton.boneInverses[1].elements,inverse.elements);
  c.setOffset(r.bodyHead,[0,0,20]);const before=r.partHead.quaternion.clone();for(let i=0;i<20;i++)c.evaluate(0);assert.ok(before.clone().normalize().angleTo(r.partHead.quaternion.clone().normalize())<1e-7);
  c.selectClip(-1);assert.equal(r.partHead.position.y,2);c.resetPose();assert.ok(r.partHead.quaternion.angleTo(new THREE.Quaternion())<1e-7);
});
test('later motion clips reach preserved part joints; in-place clamps every linked root',()=>{
  const r=modularRig(),c=new RigController(r.root);
  c.clips.push(new THREE.AnimationClip('later',1,[new THREE.VectorKeyframeTrack('Root.position',[0,1],[0,0,0,0,2,4])]));
  c.selectClip(0);c.seek(.25);assert.ok(r.partRoot.position.distanceTo(r.bodyRoot.position)<1e-7);assert.ok(Math.abs(r.partRoot.position.z-1)<1e-7);
  c.rootMotionNode=r.bodyRoot;c.inPlace=true;c.evaluate(0);assert.equal(r.partRoot.position.z,0);assert.equal(r.bodyRoot.position.z,0);assert.ok(Math.abs(r.partRoot.position.y-.5)<1e-7);
  const original=c.clips[0];assert.equal(original.tracks.length,1);c.selectClip(0);const bound=c.bindClip(original);assert.equal(bound.tracks.length,2);assert.equal(bound.tracks[1].times,original.tracks[0].times);assert.equal(bound.tracks[1].values,original.tracks[0].values);assert.equal(bound.tracks[1].createInterpolant,original.tracks[0].createInterpolant);
});
test('constant animation channels survive repeated evaluation with different per-part bind poses',()=>{
  const r=modularRig(),q=new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0,0,1),.4);
  const c=new RigController(r.root,[new THREE.AnimationClip('constant',1,[new THREE.QuaternionKeyframeTrack('Head.quaternion',[0,1],[...q.toArray(),...q.toArray()]),new THREE.VectorKeyframeTrack('Head.position',[0,1],[0,3,0,0,3,0])])]);
  c.selectClip(0);for(let i=0;i<30;i++){c.seek(.5);c.setOffset(r.bodyHead,[0,0,10]);c.resetPose();}
  for(const head of [r.bodyHead,r.partHead]){assert.equal(head.position.y,3);assert.ok(head.quaternion.clone().normalize().angleTo(q)<1e-6);}
  c.selectClip(-1);assert.equal(r.bodyHead.position.y,1);assert.equal(r.partHead.position.y,2);
});
