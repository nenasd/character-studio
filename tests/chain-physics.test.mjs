import test from 'node:test';import assert from 'node:assert/strict';
import {Bone,Group,Vector3} from 'three';
import {ChainPhysics,validateSecondaryPhysics,ueRotatorToGltf} from '../src/core/chain-physics.js';

const doc=(over={})=>({version:1,model:'kawaii-physics-chain-approximation',units:'unreal-centimeters',physics:[{nodePrefix:'parts__0__',dataAsset:'X/Content/Data',chains:[{
 ModifyTarget:{RootBone:{BoneName:'Hair_01'},ExcludeBones:[]},
 General:{Damping:.3,DampingMap:[],Stiffness:.03,StiffnessMap:[{Key:'Hair_03',Value:.5}],Radius:3,RadiusMap:[],LimitAngle:70,LimitAngleMap:[]},
 Advanced:{TargetFramerate:60,CapsuleLimits:[]},...over}]}]});
function rig(){const wrapper=new Group(),head=new Bone();head.name='Head';wrapper.add(head);let parent=head;const bones=[];
 for(const [i,y] of [[1,0],[2,-.1],[3,-.1]]){const b=new Bone();b.name='parts__0__Hair_0'+i;b.position.set(0,y,0);parent.add(b);bones.push(b);parent=b;}
 wrapper.updateMatrixWorld(true);return {wrapper,head,bones};}

test('contract validation',()=>{assert.ok(validateSecondaryPhysics(doc()));for(const bad of [{version:2},{units:'m'},{physics:'x'}])assert.throws(()=>validateSecondaryPhysics({...doc(),...bad}),/secondary physics/i);});

test('chain is built from the original root bone with parent-first indices and per-bone map factors',()=>{
 const {wrapper}=rig(),p=new ChainPhysics(wrapper,doc());
 assert.equal(p.summary.chains,1);assert.deepEqual(p.chains[0].items.map(i=>i.parent),[-1,0,1]);
 assert.ok(Math.abs(p.chains[0].items[2].stiffness-.015)<1e-12,'map entry scales the base (0.03 x 0.5)');assert.equal(p.chains[0].items[1].stiffness,.03,'unlisted bone keeps the base');assert.equal(p.enabled,false,'off by default');
});

test('missing original root bone is skipped, not thrown',()=>{
 const {wrapper}=rig(),d=doc();d.physics[0].chains[0].ModifyTarget.RootBone.BoneName='Nope';const p=new ChainPhysics(wrapper,d);
 assert.equal(p.summary.chains,0);assert.equal(p.skipped[0].reason,'root-bone-missing');
});

test('disabled physics leaves the pose untouched; enabled physics lags behind motion and keeps bone lengths',()=>{
 const {wrapper,head,bones}=rig(),p=new ChainPhysics(wrapper,doc());const before=bones.map(b=>b.quaternion.clone());
 p.step(1/60,0);assert.ok(bones.every((b,i)=>b.quaternion.equals(before[i])),'off: no change');
 p.setEnabled(true);p.step(1/60,0);
 for(let f=1;f<=10;f++){head.position.x+=.05;wrapper.updateMatrixWorld(true);for(const b of bones)b.quaternion.identity();wrapper.updateMatrixWorld(true);p.step(1/60,f/60);}
 assert.ok(!bones[0].quaternion.equals(before[0]),'chain responds to motion');
 const a=bones[0].getWorldPosition(new Vector3()),b=bones[1].getWorldPosition(new Vector3()),c=bones[2].getWorldPosition(new Vector3());
 assert.ok(Math.abs(a.distanceTo(b)-.1)<1e-4&&Math.abs(b.distanceTo(c)-.1)<1e-4,'lengths preserved');
 assert.ok(c.x<head.getWorldPosition(new Vector3()).x,'tip trails the moving root');
});

test('a large time jump (seek or clip change) resets to the pose instead of snapping',()=>{
 const {wrapper,bones}=rig(),p=new ChainPhysics(wrapper,doc());p.setEnabled(true);p.step(1/60,0);p.step(1/60,5);
 assert.ok(bones.every(b=>Math.abs(b.quaternion.w)>.999),'reset keeps the original pose');
});

test('capsule limits belong to their own chain and use the converted original offsets',()=>{
 const {wrapper}=rig(),d=doc({Advanced:{TargetFramerate:60,CapsuleLimits:[{Radius:10,Length:20,bFromMesh:true,MeshBoneName:'Head',OffsetLocation:{X:1,Y:2,Z:3},OffsetRotation:{Pitch:0,Yaw:0,Roll:0}}]}});
 d.physics[0].chains.push({...d.physics[0].chains[0],Advanced:{TargetFramerate:60,CapsuleLimits:[]}});
 const p=new ChainPhysics(wrapper,d);
 assert.deepEqual(p.chains.map(c=>c.capsules.length),[1,0]);assert.equal(p.summary.capsules,1);
 const cap=p.chains[0].capsules[0];assert.deepEqual(cap.offset.toArray().map(v=>+v.toFixed(3)),[.01,.03,.02],'UE (X,Y,Z) cm -> glTF (X,Z,Y) m');assert.equal(cap.radius,.1);
});

test('DummyBoneLength adds a virtual tip so the leaf bone also rotates; without it the leaf stays',()=>{
 for(const [dummy,expectLeafMoves] of [[10,true],[0,false]]){
  const {wrapper,head,bones}=rig(),p=new ChainPhysics(wrapper,doc({Advanced:{TargetFramerate:60,CapsuleLimits:[],DummyBoneLength:dummy,BoneForwardAxis:'EBoneForwardAxis::X_Positive'}}));
  assert.equal(p.summary.dummies,dummy?1:0);assert.equal(p.summary.bones,3);p.setEnabled(true);p.step(1/60,0);
  for(let f=1;f<=10;f++){head.position.z+=.05;for(const b of bones)b.quaternion.identity();wrapper.updateMatrixWorld(true);p.step(1/60,f/60);}
  assert.equal(Math.abs(bones[2].quaternion.w)<.99999,expectLeafMoves,'leaf rotation with dummy='+dummy);
 }
});

test('a parent with several children keeps its pose rotation (single-child rule)',()=>{
 const {wrapper,head,bones}=rig(),extra=new Bone();extra.name='parts__0__Hair_0x';extra.position.set(.05,-.1,0);bones[0].add(extra);wrapper.updateMatrixWorld(true);
 const p=new ChainPhysics(wrapper,doc());p.setEnabled(true);p.step(1/60,0);
 for(let f=1;f<=10;f++){head.position.x+=.05;for(const b of [...bones,extra])b.quaternion.identity();wrapper.updateMatrixWorld(true);p.step(1/60,f/60);}
 assert.ok(Math.abs(bones[0].quaternion.w)>.99999,'branching bone not rotated');assert.ok(Math.abs(bones[1].quaternion.w)<.99999,'single-child bone rotated');
});

test('UE rotator offsets use the engine conversion (yaw about up, roll about forward)',()=>{
 const up=new Vector3(0,1,0),fwd=new Vector3(1,0,0);
 assert.ok(ueRotatorToGltf({}).equals(ueRotatorToGltf({Pitch:0,Yaw:0,Roll:0})));
 const yaw=new Vector3(1,0,0).applyQuaternion(ueRotatorToGltf({Yaw:90}));assert.ok(Math.abs(yaw.y)<1e-9&&Math.abs(Math.abs(yaw.z)-1)<1e-9,'yaw keeps forward horizontal');
 const roll=new Vector3(1,0,0).applyQuaternion(ueRotatorToGltf({Roll:90}));assert.ok(roll.distanceTo(fwd)<1e-9,'roll keeps forward');
 const rollUp=up.clone().applyQuaternion(ueRotatorToGltf({Roll:90}));assert.ok(Math.abs(rollUp.y)<1e-9,'roll 90 tips the up axis');
 const pitch=new Vector3(1,0,0).applyQuaternion(ueRotatorToGltf({Pitch:90}));assert.ok(Math.abs(pitch.y-1)<1e-9,'pitch 90 points forward up (UE nose-up)');
});

test('planar limit keeps chain bones on the normal side of the original plane',()=>{
 // Vertical plane just behind the chain (normal +X: UE local Z pitched -90). Without it the trailing chain crosses it.
 const run=(planes)=>{const {wrapper,head,bones}=rig(),p=new ChainPhysics(wrapper,doc({Advanced:{TargetFramerate:60,CapsuleLimits:[],PlanarLimits:planes}}));p.setEnabled(true);p.step(1/60,0);
  for(let f=1;f<=20;f++){head.position.x+=.03;for(const b of bones)b.quaternion.identity();wrapper.updateMatrixWorld(true);p.step(1/60,f/60);}
  return {p,minX:Math.min(...bones.slice(1).map(b=>b.getWorldPosition(new Vector3()).x))-head.getWorldPosition(new Vector3()).x};};
 const free=run([]),limited=run([{bFromMesh:true,MeshBoneName:'Head',OffsetLocation:{X:-1,Y:0,Z:0},OffsetRotation:{Pitch:-90,Yaw:0,Roll:0}}]);
 assert.equal(limited.p.summary.planes,1);assert.ok(free.minX<-.02,'free chain trails behind the plane position');assert.ok(limited.minX>=-.01-1e-6,'limited chain stays in front of the plane: '+limited.minX);
});

test('inline node settings (no per-bone maps, no forward axis) build the same chain',()=>{
 const {wrapper}=rig(),d=doc();d.physics[0].dataAsset=null;d.physics[0].settingsSource='inline-node';
 d.physics[0].chains[0]={ModifyTarget:{RootBone:{BoneName:'Hair_01'},ExcludeBones:[]},General:{Damping:.2,Stiffness:.08,Radius:8,LimitAngle:40,WorldDampingLocation:.9,WorldDampingRotation:.85},
  Advanced:{DummyBoneLength:50,SphericalLimits:[],CapsuleLimits:[],PlanarLimits:[],PlanarConstraint:'EPlanarConstraint::None',Gravity:{X:0,Y:0,Z:0},bEnableWind:false,WindScale:1}};
 const p=new ChainPhysics(wrapper,d);
 assert.equal(p.summary.chains,1);assert.equal(p.chains[0].items[1].stiffness,.08);assert.equal(p.summary.dummies,1,'unserialized axis uses the viewer default');
});

test('map factors above 1 and the None entry scale the base value',()=>{
 const {wrapper}=rig(),d=doc({General:{Damping:.5,DampingMap:[],Stiffness:.03,StiffnessMap:[{Key:'Hair_02',Value:4},{Key:'None',Value:.3}],Radius:3,RadiusMap:[],LimitAngle:40,LimitAngleMap:[{Key:'Hair_01',Value:1},{Key:'Hair_03',Value:2}]},Advanced:{TargetFramerate:60,CapsuleLimits:[],DummyBoneLength:10,BoneForwardAxis:'EBoneForwardAxis::X_Positive'}});
 const items=new ChainPhysics(wrapper,d).chains[0].items;
 assert.ok(Math.abs(items[1].stiffness-.12)<1e-12,'0.03 x 4');assert.ok(Math.abs(items[2].stiffness-.009)<1e-12,'unlisted bone uses None factor');
 assert.equal(items[2].limitAngle,80,'40 x 2');assert.ok(items[3].dummy&&Math.abs(items[3].stiffness-.009)<1e-12,'dummy uses None factor');
});

test('strength scales the simulated rotation: 0 = pose, 1 = original settings, 2 = double',()=>{
 const run=alpha=>{const {wrapper,head,bones}=rig(),p=new ChainPhysics(wrapper,doc());p.setScale(alpha);p.setEnabled(true);p.step(1/60,0);
  for(let f=1;f<=10;f++){head.position.x+=.05;wrapper.updateMatrixWorld(true);for(const b of bones)b.quaternion.identity();wrapper.updateMatrixWorld(true);p.step(1/60,f/60);}
  return bones[0].quaternion.angleTo(bones[0].quaternion.clone().identity());};
 const none=run(0),half=run(.5),full=run(1);
 assert.ok(none<1e-6,'alpha 0 keeps the animated pose');assert.ok(full>1e-3,'alpha 1 simulates');
 assert.ok(Math.abs(half-full/2)<full*.05,'alpha 0.5 is about half the rotation');
});

test('strength 2 doubles the simulated rotation angle',()=>{
 const run=s=>{const {wrapper,head,bones}=rig(),p=new ChainPhysics(wrapper,doc());p.setScale(s);p.setEnabled(true);p.step(1/60,0);
  for(let f=1;f<=10;f++){head.position.x+=.05;wrapper.updateMatrixWorld(true);for(const b of bones)b.quaternion.identity();wrapper.updateMatrixWorld(true);p.step(1/60,f/60);}
  return bones[0].quaternion.angleTo(bones[0].quaternion.clone().identity());};
 const one=run(1),two=run(2);assert.ok(Math.abs(two-2*one)<one*.05);
});
