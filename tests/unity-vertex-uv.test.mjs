import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs/promises';import path from 'node:path';import crypto from 'node:crypto';import {deflateSync} from 'node:zlib';
import {compiledBaseUvTransform,compiledBlendState} from '../tools/unity-vertex-uv.mjs';

// Synthetic compiled evidence with arbitrary names; no game or shader names.
const envelope=value=>{const data=Buffer.from(JSON.stringify(value));return JSON.stringify({encoding:'zlib-base64',decodedBytes:data.length,sha256:crypto.createHash('sha256').update(data).digest('hex'),payload:deflateSync(data).toString('base64')});};
const vertexAssembly=(scale,offset,zOffset=offset+.5)=>['// Input signature:','// TEXCOORD                 0   xy          0     NONE   float   xy  ','// Output signature:','// TEXCOORD                 4   xyzw        1     NONE   float   xyzw','vs_4_0',
 `mad o1.xyzw, v0.xyxx, l(${scale}, 1.000000, ${scale}, 1.000000), l(${offset}, 0.000000, ${zOffset}, 0.000000)`,'ret'].join('\n');
// Two samples of the base texture through two halves; a weight from a UNORM mask
// minus a material value selects between them; the result reaches the output and a discard.
const pixelAssembly=['// Input signature:','// TEXCOORD                 4   xyzw        1     NONE   float   xyzw','// Output signature:','// SV_Target                0   xyzw        0   TARGET   float   xyzw','ps_4_0',
 'sample r0.xyzw, v1.xyxx, t0.xyzw, s0','sample r1.xyzw, v1.zyzz, t0.xyzw, s0','sample r2.xyzw, v1.xyxx, t1.xyzw, s1','add r2.x, -r2.x, cb0[0].x','mul_sat r2.x, r2.x, l(6.250000)',
 'add r1.xyzw, -r0.xyzw, r1.xyzw','mad r0.xyzw, r2.xxxx, r1.xyzw, r0.xyzw','add r3.x, r0.w, l(-0.990000)','lt r3.x, r3.x, l(0.000000)','discard_nz r3.x','mov o0.xyzw, r0.xyzw','ret'].join('\n');
const binding={names:{0:'PerMaterial',1:'_MaskPower'},parameters:{m_ConstantBuffers:[{m_NameIndex:0,m_VectorParams:[{m_NameIndex:1,m_Index:0,m_Dim:1}]}],m_ConstantBufferBindings:[{m_NameIndex:0,m_Index:0}],m_TextureParams:[{m_Name:'_BaseTex',m_Index:0,m_Dim:2},{m_Name:'_MaskTex',m_Index:1,m_Dim:2}]}};
async function fixture({power=0,scale=.5,offset=0,zOffset,format='BC7',vertexBinding=binding,pixel:pixelCode=pixelAssembly}={}){
 const dir=await fs.mkdtemp(path.resolve('.cache/vertex-uv-test-'));
 const pass={id:'0/0',name:'Surface',tags:{LIGHTMODE:'UniversalForward'},culling:{val:2,name:'<noninit>'}},outline={id:'0/1',name:'Outline',tags:{LIGHTMODE:'UniversalForward'},culling:{val:1,name:'<noninit>'}};
 const pixel={schemaVersion:4,sha256:'p',allCandidatesVisited:true,failures:[],properties:{},bindings:{b:binding},programs:['a','b'].map(sha256=>({sha256,binding:'b',assembly:pixelCode,variants:[{pass:'Surface',passId:'0/0',keywords:[sha256],localKeywords:[]}]})).concat([{sha256:'outline',binding:'b',assembly:'ps_4_0\nmov o0.xyzw, l(0,0,0,1)\nret',variants:[{pass:'Outline',passId:'0/1',keywords:[],localKeywords:[]}]}])};
 const vertex={schemaVersion:3,stage:'vertex',sha256:'v',allCandidatesVisited:true,failures:[],properties:{},bindings:{b:vertexBinding},programs:[{sha256:'va',binding:'b',assembly:vertexAssembly(scale,offset,zOffset),variants:[{pass:'Surface',passId:'0/0',keywords:[],localKeywords:[]}]}]};
 await fs.writeFile(path.join(dir,'pixel.json'),envelope(pixel));await fs.writeFile(path.join(dir,'vertex.json'),envelope(vertex));
 const header={status:'verified',format};
 const source={shader:{compiled:{status:'available',file:'pixel.json',sha256:'p',passStates:[pass,outline],vertex:{status:'available',file:'vertex.json',sha256:'v'}}},floats:{_MaskPower:power},keywords:{status:'unavailable'},
  textures:[{parameter:'_BaseTex',file:'base.png',source:{id:1},header},{parameter:'_MaskTex',file:'mask.png',source:{id:2},header}]};
 return {dir,source};
}
test('a constant half-atlas vertex remap is applied when the serialized weight removes the other half',async()=>{
 const {dir,source}=await fixture();
 try{const r=await compiledBaseUvTransform(source,dir,'_BaseTex');assert.equal(r.status,'verified',JSON.stringify(r));assert.deepEqual(r.transform,{scale:[.5,1],offset:[0,0]});assert.deepEqual(r.passes,['0/0']);assert.equal(r.programs,2);}
 finally{await fs.rm(dir,{recursive:true});}
});
test('both halves stay live at a non-zero material weight, so no transform is claimed',async()=>{
 const {dir,source}=await fixture({power:.5});
 try{const r=await compiledBaseUvTransform(source,dir,'_BaseTex');assert.equal(r.status,'unverified');assert.equal(r.reason,'base-texture-live-samples-not-unique');}
 finally{await fs.rm(dir,{recursive:true});}
});
test('a mask texture of unknown numeric range is not assumed non-negative',async()=>{
 const {dir,source}=await fixture({format:'BC6H'});
 try{const r=await compiledBaseUvTransform(source,dir,'_BaseTex');assert.equal(r.status,'unverified');}
 finally{await fs.rm(dir,{recursive:true});}
});
test('an identity TEXCOORD0 copy is the ordinary path and is not analysed further',async()=>{
 const {dir,source}=await fixture({scale:1,offset:0,zOffset:0});
 try{const r=await compiledBaseUvTransform(source,dir,'_BaseTex');assert.equal(r.status,'not-applicable');}
 finally{await fs.rm(dir,{recursive:true});}
});
test('missing vertex evidence keeps the TexEnv binding',async()=>{
 const {dir,source}=await fixture();
 try{delete source.shader.compiled.vertex;const r=await compiledBaseUvTransform(source,dir,'_BaseTex');assert.equal(r.status,'unavailable');}
 finally{await fs.rm(dir,{recursive:true});}
});

const clean={scale:[.5,1],offset:[0,0]};
test('a masked two-state blend driven by one material scalar is proven numerically, with its discard threshold',async()=>{
 const {dir,source}=await fixture();
 try{const r=await compiledBlendState(source,dir,'_BaseTex',clean);assert.equal(r.status,'verified',JSON.stringify(r));
  assert.equal(r.parameter,'_MaskPower');assert.equal(r.sourceValue,0);assert.equal(r.gain,6.25);assert.deepEqual(r.mask,{parameter:'_MaskTex',channel:'r',uvScale:[.5,1],uvOffset:[0,0]});
  assert.deepEqual(r.alternate,{parameter:'_BaseTex',uvScale:[.5,1],uvOffset:[.5,0]});assert.equal(r.alphaCutoff,.99);assert.deepEqual(r.passAlphaCutoffs,{'0/0':.99});assert.equal(r.fullyAlternateAt,1.16);}
 finally{await fs.rm(dir,{recursive:true});}
});
test('a weight that is not a clamped linear mask threshold is not claimed',async()=>{
 const {dir,source}=await fixture({pixel:pixelAssembly.replace('mul_sat r2.x, r2.x, l(6.250000)','mul_sat r2.x, r2.x, r2.x')});
 try{const r=await compiledBlendState(source,dir,'_BaseTex',clean);assert.notEqual(r.status,'verified');}
 finally{await fs.rm(dir,{recursive:true});}
});
