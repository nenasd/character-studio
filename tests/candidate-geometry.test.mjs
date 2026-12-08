import test from 'node:test';
import assert from 'node:assert/strict';
import {Group,Mesh,BufferGeometry,Float32BufferAttribute,Uint16BufferAttribute,MeshBasicMaterial,InterleavedBuffer,InterleavedBufferAttribute} from 'three';
import {inspectCandidateGeometry} from '../src/core/candidate-geometry.js';
import {assessCandidateAssembly} from '../src/core/assembly-assessment.js';
import {sourceAssemblyContract} from '../tools/source-assembly-contract.mjs';
const fixture=()=>{
  const root=new Group(),geometry=new BufferGeometry();geometry.setAttribute('position',new Float32BufferAttribute([0,0,0,1,0,0,0,1,0],3));
  const mesh=new Mesh(geometry,new MeshBasicMaterial());mesh.name='any original instance';root.add(mesh);return{root,mesh,geometry};
};
test('actual decoded geometry is positive evidence without certifying source or skin fidelity',()=>{
  const {root,mesh}=fixture();mesh.position.set(3,4,5);const report=inspectCandidateGeometry(root);
  assert.equal(report.status,'verified');assert.equal(report.triangles,1);assert.equal(report.vertices,3);
  assert.deepEqual(report.meshes[0].min,[3,4,5]);assert.deepEqual(report.meshes[0].max,[4,5,5]);
  assert.equal(report.originalSourceIdentityVerified,false);assert.equal(report.skinDeformationVerified,false);
});
test('nonfinite drawn values, invalid indices and invalid world transforms reject a candidate',()=>{
  for(const mutate of [({geometry})=>geometry.attributes.position.setX(1,NaN),({geometry})=>geometry.setIndex([0,1,20]),({mesh})=>mesh.scale.x=Infinity]){
    const f=fixture();mutate(f);assert.throws(()=>inspectCandidateGeometry(f.root),e=>e.code==='CANDIDATE_GEOMETRY_INVALID');
  }
});
test('drawing range determines required indices; unused padding does not fabricate a model failure',()=>{
  const {root,geometry}=fixture();geometry.setIndex([0,1,2,200,300,400]);geometry.setDrawRange(0,3);
  assert.equal(inspectCandidateGeometry(root).triangles,1);geometry.setDrawRange(0,6);
  assert.throws(()=>inspectCandidateGeometry(root),/인덱스/);
});
test('source invisible alternatives and material visibility use actual current draw state',()=>{
  const {root,mesh}=fixture(),hidden=new Mesh(new BufferGeometry(),new MeshBasicMaterial());hidden.visible=false;root.add(hidden);
  assert.equal(inspectCandidateGeometry(root).triangles,1);hidden.visible=true;
  assert.throws(()=>inspectCandidateGeometry(root),/정점/);hidden.visible=false;mesh.material.visible=false;
  assert.throws(()=>inspectCandidateGeometry(root),/삼각형/);
});
test('groups preserve independent material draws and missing slots are explicit failures',()=>{
  const {root,mesh,geometry}=fixture();mesh.material=[new MeshBasicMaterial(),new MeshBasicMaterial()];geometry.addGroup(0,3,0);geometry.addGroup(0,3,1);
  assert.equal(inspectCandidateGeometry(root).triangles,2);mesh.material.pop();assert.throws(()=>inspectCandidateGeometry(root),/슬롯/);
});
test('interleaved and normalized attribute access follows decoded buffer semantics',()=>{
  const {root,geometry}=fixture();const data=new InterleavedBuffer(new Float32Array([99,0,0,0,99,1,0,0,99,0,1,0]),4);
  geometry.setAttribute('position',new InterleavedBufferAttribute(data,3,1));geometry.setIndex(new Uint16BufferAttribute([0,1,2],1));
  assert.equal(inspectCandidateGeometry(root).vertices,3);
});
test('actual geometry evidence advances one source obligation without certifying the other five',()=>{
  const {root}=fixture(),geometry=inspectCandidateGeometry(root),contract=sourceAssemblyContract({meshes:1});
  const summary={version:1,modelRequested:true,assembly:contract.assembly};
  const candidate=assessCandidateAssembly(summary,geometry);
  assert.equal(candidate.checks.find(c=>c.id==='geometry').state,'verified');
  assert.equal(candidate.checks.filter(c=>c.state==='unknown').length,5);
  assert.equal(candidate.status,'failed');assert.equal(candidate.diagnosticState,'unverified');
  assert.equal(candidate.conversionGeometryVerified,true);assert.equal(candidate.originalGameAppearanceVerified,false);
  assert.equal(summary.assembly.checks.find(c=>c.id==='geometry').state,'unknown');
});
test('a successful decode cannot erase contradictory source missing geometry or accept a count-only receipt',()=>{
  const {root}=fixture(),geometry=inspectCandidateGeometry(root),contract=sourceAssemblyContract({meshes:0});
  const candidate=assessCandidateAssembly({version:1,modelRequested:true,assembly:contract.assembly},geometry);
  assert.equal(candidate.diagnosticState,'failed');assert.equal(candidate.checks.find(c=>c.id==='geometry').state,'missing');
  assert.throws(()=>assessCandidateAssembly(undefined,{version:1,status:'verified',triangles:200}),/actual candidate/);
  assert.throws(()=>assessCandidateAssembly({version:1,modelRequested:false,assembly:null},geometry),/motion-only/);
});
