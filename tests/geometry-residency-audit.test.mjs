import test from 'node:test';
import assert from 'node:assert/strict';
import {Group,Mesh,BoxGeometry,MeshBasicMaterial} from 'three';
import {createGeometryResidencyAudit} from '../src/core/geometry-residency-audit.js';
test('an environment first draw is distinct from a leaked candidate and prior callbacks retain this',()=>{
  const scene=new Group(),floor=new Mesh(new BoxGeometry(),new MeshBasicMaterial());scene.add(floor);let called;
  floor.onBeforeRender=function(){called=this;};let geometries=0;
  const audit=createGeometryResidencyAudit(scene,()=>({geometries,textures:0}));
  assert.equal(audit.capture('cold').knownResident,0);
  geometries++;floor.onBeforeRender();assert.equal(called,floor);
  const warm=audit.capture('warm');assert.equal(warm.knownResident,1);assert.equal(warm.unattributedGeometryCount,0);assert.equal(warm.geometries[0].environment,true);
  assert.equal(warm.geometries[0].disposeEvents,0);
});
test('candidate disposal and later re-registration are tracked by UUID instead of hiding a stable extra resource',()=>{
  const scene=new Group(),audit=createGeometryResidencyAudit(scene,()=>({geometries:1}));
  const root=new Group(),mesh=new Mesh(new BoxGeometry(),new MeshBasicMaterial());root.add(mesh);audit.watchCandidate(root);
  mesh.onBeforeRender();assert.equal(audit.capture('loaded').geometries[0].residentByEvents,true);
  mesh.geometry.dispose();const closed=audit.capture('closed');assert.equal(closed.geometries[0].residentByEvents,false);assert.equal(closed.unattributedGeometryCount,1);
  mesh.onBeforeRender();assert.equal(audit.capture('reused').geometries[0].residentByEvents,true);
});
test('shared geometry is counted once and repeated capture does not install duplicate observers',()=>{
  const scene=new Group(),geometry=new BoxGeometry(),a=new Mesh(geometry,new MeshBasicMaterial()),b=new Mesh(geometry,new MeshBasicMaterial());scene.add(a,b);
  const audit=createGeometryResidencyAudit(scene,()=>({geometries:1}));audit.capture('one');audit.capture('two');a.onBeforeRender();b.onBeforeRender();geometry.dispose();
  const result=audit.capture('done');assert.equal(result.geometries.length,1);assert.equal(result.geometries[0].owners.length,2);assert.equal(result.geometries[0].drawCallbacks,2);assert.equal(result.geometries[0].disposeEvents,1);
});
