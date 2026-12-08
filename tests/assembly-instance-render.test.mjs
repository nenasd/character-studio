import test from 'node:test';import assert from 'node:assert/strict';import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';import {Vector3} from 'three';import {mergePart,registerPrimaryInstance} from '../tools/merge-gltf-parts.mjs';
const rig=()=>({asset:{version:'2.0'},scene:0,scenes:[{nodes:[0]}],nodes:[{name:'Root',children:[1]},{name:'Head',translation:[0,1,0]}],skins:[{joints:[0,1]}]});
const near=(a,b)=>assert.ok(a.every((v,i)=>Math.abs(v-b[i])<1e-6),JSON.stringify({actual:a,expected:b}));
test('repeated asset instances retain independent transforms and nested parent-bone following in actual GLTFLoader',async()=>{
 const doc=rig();registerPrimaryInstance(doc,'body');const shared=rig();
 mergePart(doc,shared,'left',{kind:'bone',bone:'Head',parentInstance:'body',instanceId:'left',chain:[{id:'spacer',translation:[1,0,0]}]});
 mergePart(doc,shared,'right',{kind:'bone',bone:'Head',parentInstance:'body',instanceId:'right',translation:[-1,0,0]});
 mergePart(doc,shared,'child',{kind:'bone',bone:'Head',parentInstance:'left',instanceId:'child',chain:[{id:'holder',translation:[0,0,3]}]});
 const result=await new GLTFLoader().parseAsync(JSON.stringify(doc),'');const scene=result.scene;
 const left=scene.getObjectByName('left__Head'),right=scene.getObjectByName('right__Head'),child=scene.getObjectByName('child__Head');assert.ok(left&&right&&child);assert.notEqual(left,right);
 scene.updateMatrixWorld(true);near(left.getWorldPosition(new Vector3()).toArray(),[1,2,0]);near(right.getWorldPosition(new Vector3()).toArray(),[-1,2,0]);near(child.getWorldPosition(new Vector3()).toArray(),[1,3,3]);
 left.position.x=2;scene.updateMatrixWorld(true);near(child.getWorldPosition(new Vector3()).toArray(),[3,3,3]);near(right.getWorldPosition(new Vector3()).toArray(),[-1,2,0]);
 assert.deepEqual(shared,rig());assert.equal(doc.skins.length,4);
});
test('unknown and duplicate instance anchors fail instead of attaching to a same-name global joint',()=>{
 const doc=rig();registerPrimaryInstance(doc,'body');assert.throws(()=>mergePart(doc,rig(),'a',{kind:'bone',bone:'Head',parentInstance:'absent',instanceId:'a'}),/Missing/);
 mergePart(doc,rig(),'a',{kind:'bone',bone:'Head',parentInstance:'body',instanceId:'a'});assert.throws(()=>mergePart(doc,rig(),'a2',{kind:'bone',bone:'Head',parentInstance:'body',instanceId:'a'}),/Duplicate/);
});

test('ordered intermediate rotation and nonuniform scale are preserved without collapsing to TRS',async()=>{
 const doc=rig();registerPrimaryInstance(doc,'body');const q=Math.SQRT1_2;
 mergePart(doc,rig(),'ornament',{kind:'component',parentInstance:'body',instanceId:'ornament',chain:[{id:'rotated-scaled',rotation:[0,0,q,q],scale:[2,1,1]},{id:'translated',translation:[1,0,0]}]});
 const {scene}=await new GLTFLoader().parseAsync(JSON.stringify(doc),'');scene.updateMatrixWorld(true);
 near(scene.getObjectByName('ornament__Root').getWorldPosition(new Vector3()).toArray(),[0,2,0]);near(scene.getObjectByName('ornament__Head').getWorldPosition(new Vector3()).toArray(),[-1,2,0]);
});
test('malformed transform steps are rejected before merging any geometry',()=>{
 const doc=rig();registerPrimaryInstance(doc,'body');const before=structuredClone(doc);assert.throws(()=>mergePart(doc,rig(),'invalid',{kind:'component',parentInstance:'body',instanceId:'invalid',chain:[{translation:[NaN,0,0]}]}),/Invalid/);assert.deepEqual(doc,before);
});

test('nested shared-pose instances resolve their motion source to the original controller',async()=>{
 const {RigController}=await import('../src/core/rig.js');const doc=rig();registerPrimaryInstance(doc,'body');
 mergePart(doc,rig(),'first',{kind:'shared',parentInstance:'body',instanceId:'first'});
 mergePart(doc,rig(),'second',{kind:'shared',parentInstance:'first',instanceId:'second'});
 const {scene}=await new GLTFLoader().parseAsync(JSON.stringify(doc),'');const controller=new RigController(scene,[]);const bone=controller.bones.find(b=>b.name==='Root');assert.ok(bone);assert.equal(controller.poseFollowers.get(bone.uuid).length,2);
 controller.setOffset(bone,[0,0,.4]);controller.evaluate(0);
 assert.ok(scene.getObjectByName('first__Root').quaternion.angleTo(bone.quaternion)<1e-6);assert.ok(scene.getObjectByName('second__Root').quaternion.angleTo(bone.quaternion)<1e-6);
});

test('repeated geometry keeps separate material assignments, skin joints and deformed vertices',async()=>{
 globalThis.ProgressEvent??=class ProgressEvent{constructor(type,values){this.type=type;Object.assign(this,values);}};
 const asset=rig(),bytes=Buffer.alloc(224);[0,0,0,1,0,0,0,1,0].forEach((x,i)=>bytes.writeFloatLE(x,i*4));for(let i=0;i<3;i++){bytes[36+i*4]=1;bytes.writeFloatLE(1,48+i*16);}
 const identity=[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1],head=identity.slice();head[13]=-1;[...identity,...head].forEach((x,i)=>bytes.writeFloatLE(x,96+i*4));
 asset.buffers=[{uri:'data:application/octet-stream;base64,'+bytes.toString('base64'),byteLength:224}];asset.bufferViews=[{buffer:0,byteOffset:0,byteLength:36},{buffer:0,byteOffset:36,byteLength:12},{buffer:0,byteOffset:48,byteLength:48},{buffer:0,byteOffset:96,byteLength:128}];asset.accessors=[{bufferView:0,componentType:5126,count:3,type:'VEC3',min:[0,0,0],max:[1,1,0]},{bufferView:1,componentType:5121,count:3,type:'VEC4'},{bufferView:2,componentType:5126,count:3,type:'VEC4'},{bufferView:3,componentType:5126,count:2,type:'MAT4'}];asset.skins[0].inverseBindMatrices=3;asset.materials=[{pbrMetallicRoughness:{baseColorFactor:[1,0,0,1]}}];asset.meshes=[{primitives:[{attributes:{POSITION:0,JOINTS_0:1,WEIGHTS_0:2},material:0}]}];asset.nodes.push({name:'Triangle',mesh:0,skin:0});asset.scenes[0].nodes.push(2);
 const blue=structuredClone(asset);blue.materials[0].pbrMetallicRoughness.baseColorFactor=[0,0,1,1];const doc=rig();registerPrimaryInstance(doc,'body');
 mergePart(doc,asset,'red',{kind:'bone',bone:'Head',parentInstance:'body',instanceId:'red',translation:[2,0,0]});mergePart(doc,blue,'blue',{kind:'bone',bone:'Head',parentInstance:'body',instanceId:'blue',translation:[-2,0,0]});
 const {scene}=await new GLTFLoader().parseAsync(JSON.stringify(doc),'');scene.updateMatrixWorld(true);const a=scene.getObjectByName('red__Triangle'),b=scene.getObjectByName('blue__Triangle');assert.ok(a.isSkinnedMesh&&b.isSkinnedMesh);assert.notEqual(a.skeleton,b.skeleton);near(a.material.color.toArray(),[1,0,0]);near(b.material.color.toArray(),[0,0,1]);
 const vertex=m=>{m.skeleton.update();return m.getVertexPosition(0,new Vector3()).applyMatrix4(m.matrixWorld).toArray();};near(vertex(a),[2,1,0]);near(vertex(b),[-2,1,0]);scene.getObjectByName('red__Head').position.x=.5;scene.updateMatrixWorld(true);near(vertex(a),[2.5,1,0]);near(vertex(b),[-2,1,0]);
});

test('identity lookup uses stored instance entries and does not mutate on missing parents',()=>{
 const doc=rig();registerPrimaryInstance(doc,'body');const incoming=rig();incoming.extensionsUsed=['KHR_materials_unlit'];const before=structuredClone(doc);
 assert.throws(()=>mergePart(doc,incoming,'x',{kind:'component',instanceId:'x',parentInstance:'toString'}),/Missing/);assert.deepEqual(doc,before);
});
