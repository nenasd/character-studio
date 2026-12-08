import {test} from 'node:test';import assert from 'node:assert/strict';import * as THREE from 'three';
import {applySourceMaterialPasses} from '../src/core/source-material-passes.js';
function fixture(){const root=new THREE.Group();root.name='Actor';const geometry=new THREE.BufferGeometry();geometry.setAttribute('position',new THREE.Float32BufferAttribute(new Array(18).fill(0),3));geometry.morphAttributes.position=[geometry.attributes.position.clone()];geometry.addGroup(0,6,0);const first=new THREE.MeshStandardMaterial();first.name='first';const mesh=new THREE.SkinnedMesh(geometry,first);mesh.name='Body';root.add(mesh);return{root,mesh,geometry,first};}
const material=name=>{const m=new THREE.MeshStandardMaterial();m.name=name;return m;};
test('extra source slots repeat only the last submesh and preserve skin and morph data',()=>{
 const {root,mesh,geometry,first}=fixture(),skeleton=mesh.skeleton,morphs=geometry.morphAttributes.position;
 const a=material('second'),b=material('third');const map=new Map([['first',first],['second',a],['third',b]]);
 const result=applySourceMaterialPasses(root,{schemaVersion:1,renderers:[{path:'Actor/Body',submeshIndexCounts:[3,3],slots:['first','second','third']}]},map);
 assert.equal(result.extraPasses,1);assert.deepEqual(mesh.geometry.groups,[{start:0,count:3,materialIndex:0},{start:3,count:3,materialIndex:1},{start:3,count:3,materialIndex:2}]);
 assert.equal(mesh.skeleton,skeleton);assert.equal(mesh.geometry,geometry);assert.equal(mesh.geometry.morphAttributes.position,morphs);assert.deepEqual(mesh.material.map(m=>m.name),['first','second','third']);assert.ok(mesh.material[0].id<mesh.material[1].id&&mesh.material[1].id<mesh.material[2].id);
});
test('missing source material rejects the whole plan without changing existing geometry',()=>{
 const {root,mesh,geometry,first}=fixture();assert.throws(()=>applySourceMaterialPasses(root,{schemaVersion:1,renderers:[{path:'Actor/Body',submeshIndexCounts:[6],slots:['first','absent']}]},new Map([['first',first]])),/찾지 못/);
 assert.equal(mesh.material,first);assert.deepEqual(geometry.groups,[{start:0,count:6,materialIndex:0}]);
});
test('shared geometry is isolated and an explicit null extra slot does not invent a pass',()=>{
 const {root,mesh,geometry,first}=fixture(),other=new THREE.Mesh(geometry,first);other.name='Other';root.add(other);
 applySourceMaterialPasses(root,{schemaVersion:1,renderers:[{path:'Actor/Body',submeshIndexCounts:[6],slots:['first',null,'first']}]},new Map([['first',first]]));
 assert.notEqual(mesh.geometry,other.geometry);assert.equal(other.geometry.groups.length,1);assert.equal(mesh.geometry.groups.length,2);assert.equal(mesh.material.length,2);
});
test('ambiguous paths and wrong face ranges never guess a source renderer',()=>{
 const {root,mesh,first}=fixture();assert.throws(()=>applySourceMaterialPasses(root,{schemaVersion:1,renderers:[{path:'Actor/Body',submeshIndexCounts:[3],slots:['first','first']}]},new Map([['first',first]])),/기하/);
 const copy=mesh.clone();root.add(copy);assert.throws(()=>applySourceMaterialPasses(root,{schemaVersion:1,renderers:[{path:'Actor/Body',submeshIndexCounts:[6],slots:['first','first']}]},new Map([['first',first]])),/모호/);
});
