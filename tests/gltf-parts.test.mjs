import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mergePart } from '../tools/merge-gltf-parts.mjs';
const rig = () => ({ asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0, 2] }], nodes: [{ name: 'Root', children: [1] }, { name: 'Head', translation: [0, 1, 0] }, { name: 'Mesh', mesh: 0, skin: 0 }], meshes: [{ primitives: [] }], skins: [{ joints: [0, 1] }], buffers: [{ uri: 'geometry.bin', byteLength: 4 }] });

test('part opacity preview candidates retain their original textures after material index merging',()=>{
 const body=rig(),part=rig();body.textures=[{},{}];part.textures=[{},{}];part.materials=[{extras:{studioOpacityPreview:{candidates:[{id:'condition-zero',baseColorTexture:{index:0}},{id:'condition-nonzero',baseColorTexture:{index:1}}]}}}];mergePart(body,part,'parts/opacity',{kind:'shared'});assert.deepEqual(body.materials[0].extras.studioOpacityPreview.candidates.map(c=>c.baseColorTexture.index),[2,3]);assert.deepEqual(part.materials[0].extras.studioOpacityPreview.candidates.map(c=>c.baseColorTexture.index),[0,1]);
});

test('part reflection preview remaps saved textures and selector without changing runtime source IDs',()=>{
 const body=rig(),part=rig();body.textures=[{},{}];part.textures=[{},{}];part.materials=[{extras:{studioSurface:{matcapPreview:{selectorTexture:{index:0},layers:[{region:3,texture:{index:1},originalRuntimeLayerId:100}]}}}}];mergePart(body,part,'parts/reflection',{kind:'shared'});const preview=body.materials[0].extras.studioSurface.matcapPreview;assert.equal(preview.selectorTexture.index,2);assert.equal(preview.layers[0].texture.index,3);assert.equal(preview.layers[0].originalRuntimeLayerId,100);assert.equal(preview.layers[0].region,3);assert.equal(part.materials[0].extras.studioSurface.matcapPreview.selectorTexture.index,0);
});
test('part runtime surface programs keep their own textures after texture index merging',()=>{
 const body=rig(),part=rig();body.textures=[{},{},{}];part.textures=[{},{}];
 part.materials=[{extras:{studioSurface:{version:1,baseColor:{program:{nodes:[]},textures:[{index:1,srgb:true},{index:0,srgb:false}]},alphaMask:{program:{nodes:[]},textures:[{index:0,srgb:false}],cutoff:0.33}}}}];
 mergePart(body,part,'parts/runtime',{kind:'shared'});
 const s=body.materials[0].extras.studioSurface;assert.deepEqual(s.baseColor.textures.map(t=>t.index),[4,3]);assert.deepEqual(s.alphaMask.textures.map(t=>t.index),[3]);assert.equal(s.version,1);assert.equal(s.alphaMask.cutoff,0.33);
 assert.deepEqual(part.materials[0].extras.studioSurface.baseColor.textures.map(t=>t.index),[1,0]);
});

test('shared animation preserves separate source joints, rest poses and buffer paths', () => {
  const body = rig(), part = rig();
  const report = mergePart(body, part, 'parts/0', { kind: 'shared' });
  assert.equal(report.sharedJoints, 2); assert.deepEqual(body.skins[1].joints, [3, 4]); assert.equal(body.meshes.length, 2);
  assert.equal(body.buffers[1].uri, 'parts/0/geometry.bin');
  const bad = rig(); bad.nodes[1].translation[1] = 2;
  const other=rig();const changed=mergePart(other,bad,'parts/1',{kind:'shared'});assert.equal(changed.restPoseDifferences,1);assert.deepEqual(other.nodes[4].translation,[0,2,0]);assert.equal(other.nodes[4].extras.characterStudioPoseSource,'Head');assert.equal(other.nodes[1].translation[1],1);
});
test('independent part needs an explicit original joint; source nodes stay attached during body animation', () => {
  const body = rig(), part = rig(); part.nodes[0].name = 'IndependentRoot'; part.nodes[1].name = 'IndependentTip';
  assert.throws(() => mergePart(rig(), part, 'parts/0', { kind: 'shared' }), /공유 관절/);
  const report = mergePart(body, part, 'parts/0', { kind: 'bone', bone: 'Head' });
  const attached = body.nodes[1].children[0];
  assert.equal(body.nodes[attached].name, 'Attached part parts/0'); assert.equal(report.originalPartOwnershipVerified, false);
  assert.throws(() => mergePart(rig(), part, 'parts/0', { kind: 'bone', bone: 'invented' }), /없는/);
  assert.ok(body.nodes[3].name.startsWith('parts__0__'));
});

function weightedPart(){
  const doc={asset:{version:'2.0'},scene:0,scenes:[{nodes:[0,3]}],nodes:[{name:'Root',children:[1,2]},{name:'Head',translation:[0,1,0]},{name:'B_Weapon_L_Shield',translation:[2,0,0]},{name:'Hair',mesh:0,skin:0}],skins:[{joints:[0,1,2]}],meshes:[{primitives:[{attributes:{POSITION:0,JOINTS_0:1,WEIGHTS_0:2}}]}],buffers:[{uri:'geometry.bin',byteLength:36}],bufferViews:[{buffer:0,byteOffset:0,byteLength:12},{buffer:0,byteOffset:12,byteLength:8},{buffer:0,byteOffset:20,byteLength:16}],accessors:[{bufferView:0,componentType:5126,count:1,type:'VEC3'},{bufferView:1,componentType:5123,count:1,type:'VEC4'},{bufferView:2,componentType:5126,count:1,type:'VEC4'}]};
  const data=Buffer.alloc(36);data.writeUInt16LE(1,12);data.writeUInt16LE(2,14);data.writeFloatLE(1,20);return {doc,data};
}
test('weighted and unused bone pose differences preserve source skinning; hierarchy conflicts still fail',()=>{
  const body=weightedPart(),hair=weightedPart();hair.doc.nodes[2].translation=[99,0,0];
  const report=mergePart(body.doc,hair.doc,'hair',{kind:'shared'},{sourceBuffers:[hair.data]});
  assert.equal(report.vertexInfluencesVerified,true);assert.equal(report.weightedJoints,1);assert.equal(report.preservedSkinJoints,3);assert.equal(report.poseMode,'per-part-skin-animation');
  assert.deepEqual(body.doc.skins[1].joints,[4,5,6]);assert.deepEqual(body.doc.nodes[6].translation,[99,0,0]);
  const usedShield=weightedPart();usedShield.doc.nodes[2].translation=[99,0,0];usedShield.data.writeFloatLE(.5,20);usedShield.data.writeFloatLE(.5,24);
  assert.equal(mergePart(weightedPart().doc,usedShield.doc,'hair',{kind:'shared'},{sourceBuffers:[usedShield.data]}).weightedJoints,2);
  const wrongHead=weightedPart();wrongHead.doc.nodes[1].translation=[0,2,0];
  assert.ok(mergePart(weightedPart().doc,wrongHead.doc,'hair',{kind:'shared'},{sourceBuffers:[wrongHead.data]}).restPoseDifferences>0);
  const wrongAncestor=weightedPart();wrongAncestor.doc.nodes[0].translation=[0,1,0];wrongAncestor.doc.nodes[1].translation=[0,0,0];
  assert.ok(mergePart(weightedPart().doc,wrongAncestor.doc,'hair',{kind:'shared'},{sourceBuffers:[wrongAncestor.data]}).restPoseDifferences>0);
  const hierarchy=weightedPart();hierarchy.doc.nodes[0].children=[2];hierarchy.doc.nodes[2].children=[1];assert.throws(()=>mergePart(weightedPart().doc,hierarchy.doc,'hair',{kind:'shared'},{sourceBuffers:[hierarchy.data]}),/계층/);
  assert.equal(mergePart(weightedPart().doc,hair.doc,'hair',{kind:'shared'}).vertexInfluencesVerified,false);
});
test('normalized and sparse weights prove unused bones; malformed buffers never bypass influence checks',()=>{
  const part=weightedPart();part.doc.nodes[2].translation=[99,0,0];
  part.doc.accessors[2].componentType=5121;part.doc.accessors[2].normalized=true;part.data.fill(0,20,36);part.data[20]=255;
  assert.equal(mergePart(weightedPart().doc,part.doc,'hair',{kind:'shared'},{sourceBuffers:[part.data]}).weightedJoints,1);
  const sparse=weightedPart();sparse.doc.nodes[2].translation=[99,0,0];sparse.doc.buffers.push({uri:'sparse.bin',byteLength:1});sparse.doc.bufferViews.push({buffer:1,byteLength:1});delete sparse.doc.accessors[2].bufferView;sparse.doc.accessors[2].sparse={count:1,indices:{bufferView:3,componentType:5121},values:{bufferView:2}};
  assert.equal(mergePart(weightedPart().doc,sparse.doc,'hair',{kind:'shared'},{sourceBuffers:[sparse.data,Buffer.from([0])]}).weightedJoints,1);
  assert.throws(()=>mergePart(weightedPart().doc,weightedPart().doc,'hair',{kind:'shared'},{sourceBuffers:[Buffer.alloc(1)]}),/버퍼 범위/);
});
