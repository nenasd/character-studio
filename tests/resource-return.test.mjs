import test from 'node:test';
import assert from 'node:assert/strict';
import {assessResourceReturn} from '../harness/lib/resource-return.mjs';
const fixture=()=>({version:1,scope:'harness-scene-draw-and-dispose-observation',memory:{geometries:3,textures:3},unattributedGeometryCount:1,
  geometries:[{uuid:'grid',environment:true,residentByEvents:true},{uuid:'floor',environment:true,residentByEvents:true},{uuid:'body',environment:false,residentByEvents:false}]});
test('established environment plus fully disposed candidates passes without a numeric allowance',()=>{
  assert.equal(assessResourceReturn(fixture(),fixture()).passed,true);
});
test('a stable residual candidate fails even when renderer counts are unchanged',()=>{
  const baseline=fixture(),current=fixture();current.geometries[2].residentByEvents=true;
  assert.equal(assessResourceReturn(baseline,current).passed,false);
});
test('unobserved residue and environment replacement cannot be hidden by an unchanged total',()=>{
  for(const mutate of [c=>c.unattributedGeometryCount++,c=>c.geometries[1].uuid='different',c=>c.memory.textures++]){
    const current=fixture();mutate(current);assert.equal(assessResourceReturn(fixture(),current).passed,false);
  }
});
test('missing ownership evidence is not a successful resource return',()=>{
  assert.equal(assessResourceReturn(fixture(),{memory:{geometries:3,textures:3}}).passed,false);
});
test('negative or inconsistent accounting cannot certify a stable return',()=>{
  for(const mutate of [c=>c.unattributedGeometryCount=-1,c=>c.geometries.push({...c.geometries[0]}),c=>c.memory.geometries=0,c=>c.geometries=[null]]){
    const value=fixture();mutate(value);assert.equal(assessResourceReturn(value,value).passed,false);
  }
});
