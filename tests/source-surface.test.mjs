import test from 'node:test';import assert from 'node:assert/strict';import {surfaceProgram,surfaceGlsl} from '../src/core/surface-program.js';
import {liftScalarOutputs,compiledConsensus} from '../tools/compiled-material.mjs';import {layoutViewPrefix} from '../tools/unreal-view-layout.mjs';import {evaluateExpression} from '../tools/material-bake.mjs';
const c=value=>({kind:'constant',value});
test('runtime alpha programs accept only bounded scalar operations and a single proven texture alpha',()=>{
 const t={kind:'texture',ref:{source:'arbitrary',file:'unused'}},e={kind:'multiply',a:{kind:'swizzle',a:t,channels:'a'},b:{kind:'surface-facing'}};const {program,ref}=surfaceProgram(e);assert.equal(ref.source,'arbitrary');assert.match(surfaceGlsl(program),/studioFacing/);assert.match(surfaceGlsl(program),/studioAlphaSample/);
 assert.throws(()=>surfaceProgram({kind:'swizzle',a:t,channels:'r'}),/alpha/);assert.throws(()=>surfaceGlsl({version:1,nodes:[{op:'injected shader code'}],output:0}),/Unsupported/);assert.throws(()=>surfaceGlsl({version:1,nodes:[{op:'add',a:1,b:1}],output:0}),/dependency/);
 assert.doesNotMatch(surfaceGlsl({version:1,nodes:[{op:'constant',value:1e21}],output:0}),/e\+21\.0/);
});
const signature=`// TEXCOORD 0 xyzw 5 NONE float xy
// TEXCOORD 11 xyzw 1 NONE float xyz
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
`;
const bindings={registers:new Map(),textures:new Map([[9,{source:'arbitrary',file:'unused'}]]),view:{index:11,members:layoutViewPrefix(),abi:'UE4.24-reference'}};
test('known pixel-dependent branches preserve the original subsurface mask rather than applying skin to the whole material',()=>{
 const a=liftScalarOutputs(signature+`mov r5.y, l(0.4)
lt r1.x, l(0), r5.y
if_nz r1.x
mov r5.x, cb17[1].x
else
mov r5.xy, l(0,0,0,0)
endif
mov o4.w, r5.y`,bindings);assert.equal(evaluateExpression(a.SubsurfaceWeight,()=>[]),.4);
});
const core=`sample_b_indexable(texture2d)(float,float,float,float) r0.w, v5.xyxx, t9.xyzw, s0, cb0[1].x
dp3 r0.x, r2.xyzx, v1.xyzx
mul r7.x, |r0.x|, r0.w
log r7.x, r7.x
mul r7.x, r7.x, l(0.5)
exp r7.x, r7.x
`;
test('coverage passes recover a strand alpha core without depending on a game or character name',()=>{
 const out=liftScalarOutputs(signature+core+`add r2.x, r7.x, l(-0.3333)
lt r2.x, r2.x, l(0)
discard_nz r2.x`,{...bindings,pass:'coverage'});assert.ok(out.HairOpacity);assert.ok(surfaceProgram(out.HairOpacity).program.nodes.some(n=>n.op==='facing'));
});
test('only an anchored Euclidean camera fade is removed; an arbitrary runtime multiplier is not bypassed',()=>{
 const fade=`mad r9.xyz, r9.xyzx, cb11[137].wwww, cb11[137].xyzx
add r5.xyz, r6.xyzx, -cb11[67].xyzx
dp3 r1.z, r5.xyzx, r5.xyzx
sqrt r3.w, r1.z
mul r3.w, r3.w, l(0.00125)
min r3.w, r3.w, l(1)
mad r3.w, r3.w, l(-0.6), l(0.6)
mul r7.x, r7.x, r3.w
mov o0.w, r7.x`;
 const a=liftScalarOutputs(signature+core+fade,{...bindings,pass:'translucent'});assert.ok(a.HairOpacity);assert.ok(a.details.HairOpacity.excludedStages.includes('verified-camera-distance-fade'));
 assert.equal(liftScalarOutputs(signature+core+fade.replace('cb11[67]','cb11[66]'),{...bindings,pass:'translucent'}).HairOpacity,null);
});
test('consensus permits commuted products but never reassociates arithmetic or changes the selected phase',()=>{
 const a={kind:'texture',ref:{source:'A'}},b={kind:'surface-facing'},z=c(.5),candidate=(sha,e,details)=>({sha256:sha,outputs:{HairOpacity:e,...(details?{details:{HairOpacity:details}}:{})}});
 assert.ok(compiledConsensus([candidate('A',{kind:'multiply',a,b}),candidate('B',{kind:'multiply',a:b,b:a})],'HairOpacity',2));
 assert.equal(compiledConsensus([candidate('A',{kind:'multiply',a:{kind:'multiply',a,b},b:z}),candidate('B',{kind:'multiply',a,b:{kind:'multiply',a:b,b:z}})],'HairOpacity',2),null);
 assert.equal(compiledConsensus([candidate('A',{kind:'multiply',a,b}),candidate('B',{kind:'multiply',a,b},{stage:'different-pass'})],'HairOpacity',2),null);
});
test('coverage interpretation can stop after the last unconditional discard, but not before later coverage tests',()=>{
 const completed=signature+core+`add r2.x, r7.x, l(-0.3333)
lt r2.x, r2.x, l(0)
discard_nz r2.x
if_nz v0.x
ret
endif`;
 assert.ok(liftScalarOutputs(completed,{...bindings,pass:'coverage'}).HairOpacity);
 assert.throws(()=>liftScalarOutputs(completed+'\ndiscard_nz r3.x',{...bindings,pass:'coverage'}),/control-flow/);
});
