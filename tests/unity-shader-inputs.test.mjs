import {test} from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs/promises';import os from 'node:os';import path from 'node:path';import crypto from 'node:crypto';import {deflateSync} from 'node:zlib';
import {traceUnityInputs,recoverUnityInputs} from '../tools/unity-shader-inputs.mjs';import {evaluateExpression,bakeMaterialImages} from '../tools/material-bake.mjs';
const c=value=>({kind:'constant',value});
const code=`// TEXCOORD 0 xyzw 0 NONE float xyzw
ps_5_0
mov r8.xy, v0.xyxx
sample_indexable(texture2d)(float,float,float,float) r1.xyzw, r8.xyxx, t7.xyzw, s0
mul r2.x, r1.y, cb3[0].x
mad r6.x, -r2.x, l(0.960000), l(0.960000)
add r7.xyz, v9.xyzx, l(-0.040000,-0.040000,-0.040000,0)
mad r7.xyz, r2.xxxx, r7.xyzx, l(0.040000,0.040000,0.040000,0)
mad r3.y, -r1.w, cb3[0].y, l(1.000000)
mul r3.y, r3.y, r3.y
mul r4.x, r1.x, l(5)
round_ni r4.x, r4.x
add r4.x, -r4.x, l(4)
max r4.x, r4.x, l(0)
ftoi r4.x, r4.x
ieq r4.y, r4.x, cb3[0].z
ret`;
const binding=()=>({uniforms:new Map([['cb3[0].x',c(.5)],['cb3[0].y',c(.7)],['cb3[0].z',c(1)]]),names:new Map([['cb3[0].x','_Metallic'],['cb3[0].y','_Glossiness'],['cb3[0].z','_SkinMatId']]),textures:new Map([[7,{source:'unfamiliar-object-id',file:'unused.png',parameter:'ArbitraryName',texCoord:0,srgb:false}]])});
test('compiled input boundaries reconstruct arbitrary texture bindings and skin selector math, independent of names or GBuffer layout',()=>{
 const outputs=traceUnityInputs(code,binding());assert.ok(outputs.Metallic&&outputs.Roughness&&outputs.SkinMask);
 for(const r of [0,.1,.21,.4,.62,.9,1]){const sample=()=>[r,.6,.2,.8];assert.ok(Math.abs(evaluateExpression(outputs.Metallic,sample)-.3)<1e-8);assert.ok(Math.abs(evaluateExpression(outputs.Roughness,sample)-.44)<1e-8);assert.equal(evaluateExpression(outputs.SkinMask,sample),Math.max(4-Math.floor(r*5),0)===1?1:0);}
});
test('unsupported register writes poison values and a scalar named Metallic alone does not prove the PBR input',()=>{
 assert.equal(traceUnityInputs(code.replace('mul r2.x, r1.y, cb3[0].x','unsupported r1.y, r1.y\nmul r2.x, r1.y, cb3[0].x'),binding()).Metallic,undefined);
 assert.equal(traceUnityInputs(code.replace('mad r7.xyz, r2.xxxx, r7.xyzx, l(0.040000,0.040000,0.040000,0)','mov r7.xyz, r2.xxxx'),binding()).Metallic,undefined);
 assert.throws(()=>traceUnityInputs(code.replace('ret','retc_nz r4.x'),binding()),/Unstructured/);
});
test('boundaries in an inactive branch are never promoted to unconditional material inputs',()=>{
 const inactive=code.replace('ps_5_0','ps_5_0\nif_z l(1)').replace('ret','endif\nret');assert.deepEqual(traceUnityInputs(inactive,binding()),{});
 assert.throws(()=>traceUnityInputs(code.replace('ret','if_nz v99.x\nret\nendif'),binding()),/Unstructured/);
});
test('single-target alpha is distinguished from MRT data even if an extra target writes only one channel',()=>{
 const single='// SV_Target 0 xyzw 0 TARGET float xyzw\nps_5_0\nmov o0.w, l(0.4)\nret';assert.equal(traceUnityInputs(single,binding()).FragmentAlpha.value,.4);
 assert.equal(traceUnityInputs('// SV_Target 1 x 1 TARGET float x\n'+single,binding()).FragmentAlpha,undefined);
});

test('runtime-selected alpha alternatives remain diagnostic and retain their source uniform dependency',()=>{
 const b=binding();b.references=new Map([['cb7[6].z','UnknownGlobal']]);
 const shader='// SV_Target 0 xyzw 3 TARGET float xyzw\nps_5_0\nlt r4.y, cb7[6].z, l(0)\nmovc o3.w, r4.y, l(0.2), l(0.8)\nret';
 const outputs=traceUnityInputs(shader,b);assert.equal(outputs.FragmentAlpha,undefined);assert.deepEqual(outputs.FragmentAlphaAlternatives.selectorUniforms,['UnknownGlobal']);assert.equal(outputs.FragmentAlphaAlternatives.whenNonzero.value,.2);assert.equal(outputs.FragmentAlphaAlternatives.whenZero.value,.8);
 assert.deepEqual(traceUnityInputs(shader.replace('ps_5_0','ps_5_0\nif_nz v99.x\nmov r9.x,l(1)\nendif'),b).FragmentAlphaAlternatives.selectorUniforms,['UnknownGlobal']);
 assert.equal(traceUnityInputs(shader.replace('ret','unsupported o3.w, r1.x\nret'),b).FragmentAlphaAlternatives,undefined);
 assert.equal(traceUnityInputs('// SV_Target 1 x 2 TARGET float x\n'+shader,b).FragmentAlphaAlternatives,undefined);
 const identical=traceUnityInputs(shader.replace('l(0.2), l(0.8)','l(0.2), l(0.2)'),b);assert.equal(identical.FragmentAlpha.value,.2);assert.equal(identical.FragmentAlphaAlternatives,undefined);
});

test('DXBC comparison masks select raw floating-point bits and source-only nested branches can reconverge',()=>{
 const signature='// TEXCOORD 0 xyzw 0 NONE float xyzw\n// SV_Target 0 xyzw 0 TARGET float xyzw\nps_5_0\n';
 const shader=signature+'sample_indexable(texture2d)(float,float,float,float) r0.xyzw, v0.xyxx, t7.xyzw, s0\nlt r1.x,r0.x,l(0.5)\nand r1.x,r1.x,l(0x3f800000)\nmov o0.w,r1.x\nret';const alpha=traceUnityInputs(shader,binding()).FragmentAlpha;assert.equal(evaluateExpression(alpha,()=>[.2,0,0,0]),1);assert.equal(evaluateExpression(alpha,()=>[.8,0,0,0]),0);
 const fixed=signature+'ge r1.x,l(1),l(0.5)\nand r1.x,r1.x,l(0x3e800000)\nmov o0.w,r1.x\nret';assert.equal(traceUnityInputs(fixed,binding()).FragmentAlpha.value,.25);
 const vector=signature+'ge r1.x,l(1),l(0.5)\nand r1.yzw,r1.xxxx,l(0,0x3e800000,0x3f000000,0x3f400000)\nmov o0.w,r1.w\nret';assert.equal(traceUnityInputs(vector,binding()).FragmentAlpha.value,.75);
 const reconverged=signature+'if_nz cb9[99].x\nif_nz l(0)\nmov r1.x,l(0.8)\nelse\nmov r1.x,l(0.2)\nendif\nelse\nmov r1.x,l(0.2)\nendif\nmov o0.w,r1.x\nret';assert.equal(traceUnityInputs(reconverged,binding()).FragmentAlpha.value,.2);
});

test('guarded MatCap preview inputs follow actual indexed arrays and source mask gates without enabling the original effect',()=>{
 const b=binding();b.arrayBindings=[{buffer:5,base:4,length:3,dimension:4,name:'_MatcapTintArray'},{buffer:5,base:9,length:3,dimension:4,name:'_MatcapControlsArray'}];b.uniforms.set('cb3[1].x',c(1));b.names.set('cb3[1].x','_UseMatCapMask');
 const code='// TEXCOORD 0 xyzw 0 NONE float xyzw\n// SV_Target 0 xyzw 0 TARGET float xyzw\nps_5_0\nsample_indexable(texture2d)(float,float,float,float) r0.xyzw,v0.xyxx,t7.xyzw,s0\nmul r2.x,r0.x,l(3)\nround_ni r2.x,r2.x\nif_nz cb9[99].x\nge r1.w,cb3[1].x,l(0.5)\nand r1.w,r1.w,l(0x3f800000)\nadd r3.y,r0.y,l(-1)\nmad r3.y,r1.w,r3.y,l(1)\nmov r8.x,cb5[r2.x + 4].x\nmov r8.y,cb5[r2.x + 9].y\nendif\nmov o0.w,l(1)\nret';
 const out=traceUnityInputs(code,b);assert.equal(evaluateExpression(out.MatcapRegion,()=>[.5,.4,0,0]),1);assert.ok(Math.abs(evaluateExpression(out.MatcapMask,()=>[.5,.4,0,0])-.4)<1e-8);assert.equal(out.FragmentAlpha.value,1);
 b.uniforms.set('cb3[1].x',c(0));assert.equal(evaluateExpression(traceUnityInputs(code,b).MatcapMask,()=>[.5,.4,0,0]),1);
 b.arrayBindings[1].base=15;assert.equal(traceUnityInputs(code,b).MatcapRegion,undefined);
});

test('discard coverage follows nested source conditions and rejects unknown runtime or loop-dependent coverage',()=>{
 const prefix=`// TEXCOORD 0 xyzw 0 NONE float xyzw\nps_5_0\nsample_indexable(texture2d)(float,float,float,float) r1.xyzw, v0.xyxx, t7.xyzw, s0\n`;
 const shader=prefix+'lt r2.x, r1.w, l(0.5)\ndiscard_nz r2.x\nret';
 const coverage=traceUnityInputs(shader,binding()).Coverage;assert.ok(coverage);
 assert.equal(evaluateExpression(coverage,()=>[0,0,0,.2]),0);assert.equal(evaluateExpression(coverage,()=>[0,0,0,.8]),1);
 const conditional=traceUnityInputs(prefix+'lt r2.x, r1.x, l(0.5)\nif_nz r2.x\ndiscard_z r1.y\nelse\ndiscard_nz r1.z\nendif\nret',binding()).Coverage;
 for(const [r,g,b,expected] of [[.2,0,0,0],[.2,1,1,1],[.8,0,0,1],[.8,1,1,0]])assert.equal(evaluateExpression(conditional,()=>[r,g,b,1]),expected);
 assert.equal(traceUnityInputs(prefix+'if_nz cb9[99].x\ndiscard_nz r1.x\nendif\nret',binding()).Coverage,undefined);
 assert.equal(traceUnityInputs(prefix+'loop\ndiscard_nz r1.x\nendloop\nret',binding()).Coverage,undefined);
 assert.equal(traceUnityInputs(prefix+'if_nz l(0)\ndiscard_nz cb9[99].x\nendif\nret',binding()).Coverage.value,1);
});
test('normal XY reconstruction accepts relocated destination lanes but requires the original positive-Z sequence',()=>{
 const b=binding();b.uniforms.set('cb3[1].x',c(1));b.names.set('cb3[1].x','_BumpScale');const normal=`
mad r5.zw, r1.xxxg, l(0,0,2,2), l(0,0,-1,-1)
mul r5.zw, r5.zzzw, cb3[1].xxxx
dp2 r6.x, r5.zwzz, r5.zwzz
min r6.x, r6.x, l(1.000000)
add r6.x, -r6.x, l(1.000000)
sqrt r6.x, r6.x
`;
 // Use valid DXBC component letters only; swizzles refer to original R/G.
 const valid=normal.replace('r1.xxxg','r1.xxxy');assert.ok(traceUnityInputs(code.replace('ret',valid+'ret'),b).NormalXY);assert.equal(traceUnityInputs(code.replace('ret',valid.replace('sqrt r6.x, r6.x','mov r6.x, r6.x')+'ret'),b).NormalXY,undefined);
});
async function fixture(fn){const dir=await fs.mkdtemp(path.join(os.tmpdir(),'compiled-unity-'));try{await fn(dir);}finally{await fs.rm(dir,{force:true,recursive:true});}}
test('consensus rejects disagreement or an unresolved relevant variant, and uses pass-local keyword scopes',async()=>fixture(async dir=>{
 const b={names:{1:'PerMaterial',2:'_Metallic',3:'_Glossiness',4:'_SkinMatId',5:'TextureInput'},parameters:{m_ConstantBufferBindings:[{m_NameIndex:1,m_Index:3}],m_ConstantBuffers:[{m_NameIndex:1,m_VectorParams:[{m_NameIndex:2,m_Index:0,m_Dim:1},{m_NameIndex:3,m_Index:4,m_Dim:1},{m_NameIndex:4,m_Index:8,m_Dim:1}]}],m_TextureParams:[{m_NameIndex:5,m_Index:7,m_Dim:2}]}},source={shader:{compiled:{status:'available',file:'shader.json',sha256:'source'}},floats:{_Metallic:.5,_Glossiness:.7,_SkinMatId:1},keywords:{status:'verified',values:['FEATURE']},textures:[{parameter:'TextureInput',source:{cab:'x',pathId:'5'},file:'texture.png'}]};
 async function run(second){const payload={schemaVersion:1,sha256:'source',allCandidatesVisited:true,failures:[],properties:{},bindings:{b},programs:[{sha256:'first',binding:'b',assembly:code,variants:[{pass:'base',localKeywords:['FEATURE']}]},{sha256:'second',binding:'b',assembly:second,variants:[{pass:'base',localKeywords:['FEATURE']}]},{sha256:'other-pass',binding:'b',assembly:'ps_5_0\nret',variants:[{pass:'depth',localKeywords:[]}]}]},data=Buffer.from(JSON.stringify(payload)),file=crypto.randomUUID()+'.json';source.shader.compiled.file=file;await fs.writeFile(path.join(dir,file),JSON.stringify({encoding:'zlib-base64',decodedBytes:data.length,sha256:crypto.createHash('sha256').update(data).digest('hex'),payload:deflateSync(data).toString('base64')}));return recoverUnityInputs(source,dir);}
 assert.ok((await run(code)).inputs.Metallic);assert.equal((await run(code.replace('r1.y, cb3[0].x','r1.z, cb3[0].x'))).inputs.Metallic,undefined);const unresolved=await run(code.replace('mul r2.x,','unsupported r1.y, r1.y\nmul r2.x,'));assert.equal(unresolved.inputs.Metallic,undefined);assert.ok(unresolved.issues.some(i=>i.code==='unity-input-permutation-disagreement'));
}));
test('multi-image bake retains scalar and RGB channels and identifies a genuinely empty skin mask',async()=>fixture(async dir=>{
 const result=await bakeMaterialImages({palette:[c(.2),c(.4),c(.6),c(1)],skin:[c(0),c(0),c(0),c(1)]},dir);assert.equal(result.skin.statistics[1].nonzeroPixels,0);assert.equal(result.palette.statistics[0].min,.2);assert.equal(result.palette.width,1);
}));

test('tagged color passes recover opacity without skin/PBR properties and duplicate pass names keep distinct states',async()=>fixture(async dir=>{
 const state=(id,lightMode)=>({id,name:'Repeated',tags:{LightMode:lightMode},culling:{val:2,name:'<noninit>'}}),source={shader:{compiled:{status:'available',file:'shader.json',sha256:'source',passStates:[state('0/0','ForwardBase'),state('0/1','ShadowCaster')]}},keywords:{status:'verified',values:[]},textures:[],floats:{},ints:{}};
 const assembly='// SV_Target 0 xyzw 0 TARGET float xyzw\nps_5_0\nmov o0.w, l(0.3)\nret',binding={names:{},parameters:{m_ConstantBuffers:[],m_ConstantBufferBindings:[],m_TextureParams:[]}},payload={schemaVersion:2,sha256:'source',allCandidatesVisited:true,failures:[],properties:{},bindings:{b:binding},programs:['a','b'].map(sha256=>({sha256,binding:'b',assembly,variants:[{pass:'Repeated',passId:'0/0',localKeywords:[]}]})).concat([{sha256:'depth',binding:'b',assembly,variants:[{pass:'Repeated',passId:'0/1',localKeywords:[]}]}])},data=Buffer.from(JSON.stringify(payload));
 await fs.writeFile(path.join(dir,'shader.json'),JSON.stringify({encoding:'zlib-base64',decodedBytes:data.length,sha256:crypto.createHash('sha256').update(data).digest('hex'),payload:deflateSync(data).toString('base64')}));
 const result=await recoverUnityInputs(source,dir);assert.equal(result.appearanceCandidates.length,2);assert.ok(result.appearanceCandidates.every(c=>c.states[0].id==='0/0'));assert.equal(result.appearanceCandidates[0].alpha.value,.3);
}));

test('an uppercase-tagged shadow pass cannot replace a later multi-target surface with constant white',async()=>fixture(async dir=>{
 const state=(id,role)=>({id,name:'Repeated',tags:{LIGHTMODE:role},culling:{val:2,name:'<noninit>'}});
 const source={shader:{compiled:{status:'available',file:'shader.json',sha256:'source',passStates:[state('0/0','ShadowCaster'),state('0/1','CustomDeferredSurface')]}},keywords:{status:'verified',values:[]},textures:[],floats:{},ints:{}};
 const white='// SV_Target 0 xyzw 0 TARGET float xyzw\nps_5_0\nmov o0.xyzw, l(1,1,1,1)\nret';
 const surface='// SV_Target 0 xyzw 0 TARGET float xyzw\n// SV_Target 1 xyzw 1 TARGET float xyzw\nps_5_0\nmov o0.xyzw, l(0.2,0.3,0.4,1)\nmov o1.xyzw, l(0,0,0,1)\nret';
 const binding={names:{},parameters:{m_ConstantBuffers:[],m_ConstantBufferBindings:[],m_TextureParams:[]}};
 const payload={schemaVersion:2,sha256:'source',allCandidatesVisited:true,failures:[],properties:{},bindings:{b:binding},programs:[{sha256:'shadow',binding:'b',assembly:white,variants:[{pass:'Repeated',passId:'0/0',localKeywords:[]}]},{sha256:'surface',binding:'b',assembly:surface,variants:[{pass:'Repeated',passId:'0/1',localKeywords:[]}]}]};
 const bytes=Buffer.from(JSON.stringify(payload));await fs.writeFile(path.join(dir,'shader.json'),JSON.stringify({encoding:'zlib-base64',decodedBytes:bytes.length,sha256:crypto.createHash('sha256').update(bytes).digest('hex'),payload:deflateSync(bytes).toString('base64')}));
 const result=await recoverUnityInputs(source,dir);
 assert.equal(result.selectedPassId,'0/1');assert.equal(result.staticOutput,null);assert.equal(result.appearanceCandidates.length,1);
 assert.equal(result.appearanceCandidates[0].states[0].id,'0/1');
 payload.programs.pop();source.shader.compiled.passStates.pop();const depth=Buffer.from(JSON.stringify(payload));
 await fs.writeFile(path.join(dir,'shader.json'),JSON.stringify({encoding:'zlib-base64',decodedBytes:depth.length,sha256:crypto.createHash('sha256').update(depth).digest('hex'),payload:deflateSync(depth).toString('base64')}));
 const onlyShadow=await recoverUnityInputs(source,dir);assert.equal(onlyShadow.staticOutput,null);assert.equal(onlyShadow.appearanceCandidates.length,0);
}));
