import test from 'node:test';import assert from 'node:assert/strict';
import {liftScalarOutputs,readCompiledHeader,withCompiledMaterial,compiledConsensus} from '../tools/compiled-material.mjs';
import {evaluateExpression} from '../tools/material-bake.mjs';
import {resolveSourceMaterial} from '../tools/source-material.mjs';
import fs from 'node:fs/promises';import path from 'node:path';import os from 'node:os';
import {layoutViewPrefix} from '../tools/unreal-view-layout.mjs';
const constant=value=>({kind:'constant',value});
const bindings=()=>({registers:new Map([['cb7[2].w',constant(.4)]]),textures:new Map([[9,{parameter:'UnrelatedPayload',source:'T',file:'unused',srgb:false}]])});
const prefix=`// TEXCOORD 0 xyzw 5 NONE float xy
// SV_Target 0 xyzw 0 TARGET float xyzw
// SV_Target 1 xyzw 1 TARGET float xyzw
// SV_Target 2 xyzw 2 TARGET float xyzw
// SV_Target 3 xyzw 3 TARGET float xyzw
// SV_Target 4 xyzw 4 TARGET float xyzw
dcl_output o0.xyzw
dcl_output o1.xyzw
dcl_output o2.xyzw
dcl_output o3.xyzw
dcl_output o4.xyzw
sample_b_indexable(texture2d)(float,float,float,float) r8.xyzw, v5.xyxx, t9.xyzw, s0, cb0[142].y
mad r4.w, r8.z, cb7[2].w, -r8.z
mad_sat r1.x, r8.z, r4.w, r8.z
`;
test('SSA resolves bound arbitrary registers and parameters, including scalar destination lane swizzles',()=>{
 const out=liftScalarOutputs(prefix+'mov o2.x, r1.x',bindings());assert.ok(out.Metallic);const b=.8;assert.ok(Math.abs(evaluateExpression(out.Metallic,()=>[0,0,b,1])-(b+b*(b*.4-b)))<1e-12);assert.equal(out.Roughness,null);
});
test('GBuffer semantic targets are resolved from the signature instead of fixed output register numbers',()=>{
 const shuffled=prefix.replace('SV_Target 2 xyzw 2','SV_Target 2 xyzw 6').replace('dcl_output o2.xyzw','dcl_output o6.xyzw');
 assert.ok(liftScalarOutputs(shuffled+'mov o6.x, r1.x',bindings()).Metallic);
 assert.equal(liftScalarOutputs(shuffled+'mov o2.x, r1.x',bindings()).Metallic,null);
});
test('unknown writes and branch writes invalidate affected lanes instead of reviving old values',()=>{
 assert.equal(liftScalarOutputs(prefix+'deriv_rtx r1.x, r1.x\nmov o2.x, r1.x',bindings()).Metallic,null);
 assert.equal(liftScalarOutputs(prefix+'if_nz v0.x\nmov r1.x, l(0)\nendif\nmov o2.x, r1.x',bindings()).Metallic,null);
 assert.ok(liftScalarOutputs(prefix+'if_nz v0.x\nmov r1.y, l(0)\nendif\nmov o2.x, r1.x',bindings()).Metallic);
});
test('UV shifts, unknown resources and camera expressions do not become static baked channels',()=>{
 assert.equal(liftScalarOutputs(prefix.replace('v5.xyxx','r5.xyxx')+'mov o2.x, r1.x',bindings()).Metallic,null);
 assert.equal(liftScalarOutputs(prefix.replace('t9.xyzw','t1.xyzw')+'mov o2.x, r1.x',bindings()).Metallic,null);
 assert.equal(liftScalarOutputs(prefix+'mul r1.x, r1.x, cb0[1].x\nmov o2.x, r1.x',bindings()).Metallic,null);
});
test('unsupported pass/layout and malformed data fail closed',()=>{
 assert.throws(()=>liftScalarOutputs(prefix.replace('dcl_output o4.xyzw','')+'mov o2.x, r1.x',bindings()),/gbuffer/);
 assert.throws(()=>readCompiledHeader({schemaVersion:1,layout:'Other'}),/layout/);
 assert.throws(()=>readCompiledHeader({schemaVersion:1,layout:'UE4.24',header:'',rootStart:0,properties:[],packageNames:[]}),/truncated/);
});
test('compiled evidence is a fallback and retains provenance without overriding active retained graphs',()=>{
 const compiled={status:'resolved',expression:constant(.4),evidence:'compiled-shader-output',provenance:{shaderHashes:['A','B']}};
 const state={compiledInputs:{Metallic:compiled}};assert.equal(resolveSourceMaterial({materialState:state}).inputs.Metallic.evidence,'compiled-shader-output');
 assert.equal(resolveSourceMaterial({materialState:{...state,inputs:{Metallic:{UseConstant:true,Constant:.8}}}}).inputs.Metallic.expression.value,.8);
 assert.equal(resolveSourceMaterial({materialState:{...state,renderState:{useMaterialAttributes:{value:true}}}}).inputs.Metallic.status,'unresolved');
});
test('static permutation and missing snapshot reasons are preserved',async()=>{
 const slot=await withCompiledMaterial({compiledMaterial:{status:'unavailable',code:'COMPILED_INSTANCE_STATIC_PERMUTATION_UNRESOLVED'}});assert.equal(slot.materialState.compiledIssues[0].code,'COMPILED_INSTANCE_STATIC_PERMUTATION_UNRESOLVED');
});
test('consensus requires distinct shaders, complete decoding and identical output across every candidate',()=>{
 const a={sha256:'A',outputs:{Metallic:constant(.4)}},b={sha256:'B',outputs:{Metallic:constant(.4)}};
 assert.ok(compiledConsensus([a,b],'Metallic',2));assert.equal(compiledConsensus([a,a],'Metallic',2),null);assert.equal(compiledConsensus([a,b],'Metallic',3),null);
 assert.equal(compiledConsensus([a,{...b,outputs:{}}],'Metallic',2),null);assert.equal(compiledConsensus([a,{...b,outputs:{Metallic:constant(.5)}}],'Metallic',2),null);
});
test('multi-destination instructions invalidate both destinations, and expression growth is bounded',()=>{
 assert.equal(liftScalarOutputs(prefix+'sincos r4.x, r1.x, r8.x\nmov o2.x, r1.x',bindings()).Metallic,null);
 assert.equal(liftScalarOutputs(prefix+Array.from({length:20},()=>`add r1.x, r1.x, r1.x`).join('\n')+'\nmov o2.x, r1.x',bindings()).Metallic,null);
});
test('incomplete native shader evidence cannot silently fall back to a subset of candidates',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'compiled-evidence-'));try{
  const file=path.join(dir,'snapshot.json');await fs.writeFile(file,JSON.stringify({source:'ArbitraryMaterial',candidateFailures:1}));
  const result=await withCompiledMaterial({compiledMaterial:{status:'available',file,source:'ArbitraryMaterial'}});
  assert.deepEqual(result.materialState.compiledInputs,{});assert.equal(result.materialState.compiledIssues[0].code,'compiled-candidate-decoding-incomplete');
 }finally{await fs.rm(dir,{recursive:true,force:true});}
});
test('vector instructions read the pre-instruction state across overlapping lanes',()=>{
 const out=liftScalarOutputs(prefix+'mov r1.xy, l(0.2,0.8,0,0)\nmov r1.xy, r1.yxxx\nmov o2.x, r1.y',bindings());assert.equal(evaluateExpression(out.Metallic,()=>[]),.2);
 const broadcast=liftScalarOutputs(prefix+'mov r1.x, l(0.5)\nmul r1.xyz, r1.xxxx, l(2,3,4,0)\nmov o2.x, r1.z',bindings());assert.equal(evaluateExpression(broadcast.Metallic,()=>[]),2);
});
const roughnessBoundary=`mad r9.xyz, r9.xyzx, cb11[137].wwww, cb11[137].xyzx
mov r7.x, l(0.45)
mad r8.z, r7.x, cb11[138].y, cb11[138].x
if_nz v0.x
mul_sat r8.z, r8.z, cb15[3].x
endif
mov o2.z, r8.z`;
const viewBindings=()=>({...bindings(),view:{index:11,members:layoutViewPrefix(),abi:'UE4.24-reference'}});
test('original material roughness is captured before the anchored engine override and remains linked to the final target',()=>{
 const out=liftScalarOutputs(prefix+roughnessBoundary,viewBindings());assert.equal(evaluateExpression(out.Roughness,()=>[]),.45);assert.equal(out.details.Roughness.stage,'material-input-before-engine-overrides');assert.ok(out.details.Roughness.deferredStages.includes('subsequent-shading-model-corrections'));
 assert.equal(liftScalarOutputs(prefix+roughnessBoundary.replace('mov o2.z, r8.z','mov o2.z, cb15[4].x'),viewBindings()).Roughness,null);
});
test('view roughness extraction requires the named buffer, matching ABI anchor and consistent provenance',()=>{
 assert.equal(liftScalarOutputs(prefix+roughnessBoundary,bindings()).Roughness,null);
 assert.equal(liftScalarOutputs(prefix+roughnessBoundary.replace(/cb11\[137\]/g,'cb11[136]'),viewBindings()).Roughness,null);
 assert.equal(liftScalarOutputs(prefix+roughnessBoundary.replace('mad r8.z, r7.x, cb11[138].y, cb11[138].x','mad r8.xyz, r7.xxxx, cb11[138].yyyy, cb11[138].xxxx'),viewBindings()).Roughness,null);
 const a={sha256:'A',outputs:{Roughness:{kind:'constant',value:.4}}},b={sha256:'B',outputs:{Roughness:{kind:'constant',value:.4},details:{Roughness:{stage:'different-stage'}}}};assert.equal(compiledConsensus([a,b],'Roughness',2),null);
});
test('logarithms, exponentials and comparison selection preserve shader arithmetic without evaluating an unused invalid branch',()=>{
 const out=liftScalarOutputs(prefix+'mov r7.x, l(0.25)\nlog r7.x, r7.x\nmul r7.x, r7.x, l(0.5)\nexp r7.x, r7.x\nge r7.y, r7.x, l(0.4)\nmovc r7.z, r7.y, r7.x, l(0)\nmov o2.z, r7.z',bindings());assert.equal(evaluateExpression(out.Roughness,()=>[]),.5);
 assert.equal(evaluateExpression({kind:'select',condition:{kind:'constant',value:0},a:{kind:'unsupported'},b:{kind:'constant',value:.7}},()=>[]),.7);
});
