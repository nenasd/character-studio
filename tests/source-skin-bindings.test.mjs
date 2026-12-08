import {test} from 'node:test';import assert from 'node:assert/strict';import * as THREE from 'three';
import {applySourceSkinBindings} from '../src/core/source-skin-bindings.js';import {restoreSourceBindPose} from '../src/core/source-bind-pose.js';
function fixture(){const root=new THREE.Group();root.name='model';const bone=new THREE.Bone();bone.name='joint';bone.position.y=2;root.add(bone);const geometry=new THREE.BufferGeometry();geometry.setAttribute('position',new THREE.Float32BufferAttribute([1,0,0],3));geometry.setAttribute('skinIndex',new THREE.Uint16BufferAttribute([0,0,0,0],4));geometry.setAttribute('skinWeight',new THREE.Float32BufferAttribute([1,0,0,0],4));const mesh=new THREE.SkinnedMesh(geometry,new THREE.MeshBasicMaterial());mesh.name='body';mesh.rotation.x=-Math.PI/2;root.add(mesh);root.updateMatrixWorld(true);mesh.bind(new THREE.Skeleton([bone]));const world=mesh.matrixWorld.clone(),inverse=bone.matrixWorld.clone().invert().multiply(world);return {root,bone,mesh,doc:{schemaVersion:2,coordinateSystem:'right-handed-y-up-x-reflected-from-unity',basis:'test-source',skins:[{path:'model/body',meshWorld:world.toArray(),bones:[{path:'model/joint',inverseBind:inverse.toArray()}]}]}};}
test('mesh-local source inverse bind is converted to world binding and preserves transformed mesh geometry',()=>{const {root,mesh,bone,doc}=fixture();mesh.bindMatrix.identity();mesh.skeleton.boneInverses=[new THREE.Matrix4()];applySourceSkinBindings(root,doc);bone.position.y=9;restoreSourceBindPose(root);assert.ok(Math.abs(bone.position.y-2)<1e-6);const actual=mesh.applyBoneTransform(0,new THREE.Vector3(1,0,0)).applyMatrix4(mesh.matrixWorld),expected=new THREE.Vector3(1,0,0).applyMatrix4(new THREE.Matrix4().fromArray(doc.skins[0].meshWorld));assert.ok(actual.distanceTo(expected)<1e-6);});
test('bone order, missing mesh and mismatched original world transforms are rejected',()=>{for(const kind of ['bone','path','world']){const {root,doc}=fixture();if(kind==='bone')doc.skins[0].bones[0].path='other';if(kind==='path')doc.skins[0].path='model/missing';if(kind==='world')doc.skins[0].meshWorld[12]=10;assert.throws(()=>applySourceSkinBindings(root,doc));}});
test('invalid later bindings do not partially update earlier skins',()=>{const {root,mesh,doc}=fixture();const before=mesh.skeleton.boneInverses[0].clone();doc.skins.push({...doc.skins[0],path:'model/missing'});assert.throws(()=>applySourceSkinBindings(root,doc));assert.deepEqual(mesh.skeleton.boneInverses[0].elements,before.elements);});
test('successful source binding records exact declared identities and ordered targets, without inventing original weight proof',()=>{
 const {root,mesh,bone,doc}=fixture();doc.skins[0].renderer={cab:'physical-cab',pathId:'9223372036854775807'};doc.skins[0].mesh={cab:'mesh-cab',pathId:'-9007199254740997'};
 applySourceSkinBindings(root,doc);const proof=root.userData.studioSourceSkinBindingEvidence;
 assert.equal(proof.skins[0].renderer.pathId,'9223372036854775807');assert.equal(proof.skins[0].sourceMesh.pathId,'-9007199254740997');
 assert.equal(proof.skins[0].outputMesh,mesh.uuid);assert.equal(proof.skins[0].joints[0].outputJoint,bone.uuid);
 assert.equal(proof.vertexWeightsComparedToOriginal,false);assert.equal(proof.sourceGeometryIdentityVerified,false);
});
test('a failing source binding does not publish a positive application receipt',()=>{
 const {root,doc}=fixture();doc.skins.push({...doc.skins[0],path:'missing'});
 assert.throws(()=>applySourceSkinBindings(root,doc));assert.equal(root.userData.studioSourceSkinBindingEvidence,undefined);
});
test('singular and nonfinite bind matrices are rejected before applying source pose',()=>{for(const value of [0,NaN]){const {root,mesh}=fixture();mesh.skeleton.boneInverses[0].elements.fill(value);assert.throws(()=>restoreSourceBindPose(root));}});
test('bind pose restoration accounts for a non-bone parent rotation',()=>{const {root,bone}=fixture();const container=new THREE.Group();container.rotation.z=.6;root.remove(bone);container.add(bone);root.add(container);root.updateMatrixWorld(true);const original=bone.getWorldPosition(new THREE.Vector3());root.traverse(n=>{if(n.isSkinnedMesh)n.skeleton.calculateInverses();});bone.position.y=7;restoreSourceBindPose(root);assert.ok(bone.getWorldPosition(new THREE.Vector3()).distanceTo(original)<1e-6);});

test('loader-added unnamed wrappers do not change original object paths',()=>{const {root,doc}=fixture();const wrapper=new THREE.Group();wrapper.add(root);assert.equal(applySourceSkinBindings(wrapper,doc).skins,1);});
test('same-ID FBX joint aliases collapse only the alias portion of source paths',()=>{const {root,mesh,doc}=fixture();const outer=new THREE.Bone(),inner=new THREE.Bone();outer.name=inner.name='same';outer.ID=inner.ID=88;root.remove(mesh);root.add(outer);outer.add(inner);inner.add(mesh);root.updateMatrixWorld(true);doc.skins[0].path='model/same/body';assert.equal(applySourceSkinBindings(root,doc).skins,1);});

test('a displayed skin omitted from the original binding inventory is rejected',()=>{const {root,doc}=fixture();doc.skins=[];assert.throws(()=>applySourceSkinBindings(root,doc),/바인드 연결/);});

test('full-path identity repairs wrong same-name joints and follows declared-joint motion across pose modes',async()=>{
 const {runStateContractProbes}=await import('../harness/lib/state-contract-probes.mjs');
 const cases=(await runStateContractProbes()).filter(c=>c.id.includes('same-leaf'));
 assert.equal(cases.length,3);
 for(const row of cases){assert.equal(row.actual.accepted,true);assert.equal(row.actual.boundToDeclaredJoint,true);assert.equal(row.actual.restPositionMatches,true);assert.equal(row.actual.declaredJointMotionMatches,true);}
});
test('a missing full bone path cannot fall back to another same-name joint',()=>{
 const {root,mesh,doc}=fixture();doc.skins[0].bones[0].path='absent/'+doc.skins[0].bones[0].path.split('/').at(-1);
 const before=mesh.skeleton;assert.throws(()=>applySourceSkinBindings(root,doc),/관절 경로/);assert.equal(mesh.skeleton,before);assert.notEqual(mesh.userData.sourceSkinBindingVerified,true);
});
test('two raw skin paths normalized to the same mesh are rejected atomically',()=>{
 const {root,mesh,doc}=fixture();const before=mesh.skeleton.boneInverses[0].clone();doc.skins.push({...doc.skins[0],path:doc.skins[0].path+':'});
 assert.throws(()=>applySourceSkinBindings(root,doc),/중복/);assert.deepEqual(mesh.skeleton.boneInverses[0].elements,before.elements);
});

test('a permutation of valid joints cannot silently reinterpret vertex weight indices',()=>{
 const {root,mesh,bone,doc}=fixture();const other=new THREE.Bone();other.name='extra';root.add(other);root.updateMatrixWorld(true);
 mesh.skeleton=new THREE.Skeleton([other,bone]);doc.skins[0].bones.push({path:root.name+'/extra',inverseBind:new THREE.Matrix4().toArray()});
 const before=mesh.skeleton;assert.throws(()=>applySourceSkinBindings(root,doc),/가중치/);assert.equal(mesh.skeleton,before);
});

test('an existing bound joint does not excuse an ambiguous complete source path',()=>{
 const {root,mesh,bone,doc}=fixture();const duplicate=new THREE.Bone();duplicate.name=bone.name;bone.parent.add(duplicate);
 assert.throws(()=>applySourceSkinBindings(root,doc),/모호/);assert.notEqual(mesh.userData.sourceSkinBindingVerified,true);
});
