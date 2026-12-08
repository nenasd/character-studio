import test from 'node:test';
import assert from 'node:assert/strict';
import {Group,Mesh,MeshStandardMaterial,BoxGeometry,SkinnedMesh,MeshBasicMaterial} from 'three';
import {evaluatePreshaders,uniformBufferNames,liftTranslucentOutput,sharedLibraryInputs,ue5TextureBindings,UE5_SHARED_LAYOUT,UE4_SHARED_LAYOUT} from '../tools/compiled-material-ue5.mjs';
import {applyMaterialSettings,sourceBlendMode} from '../tools/material-settings.mjs';
import {evaluateExpression} from '../tools/material-bake.mjs';
import {applyDepthFadeMaterials,depthFadeGlsl,prepareCompiledOpacity} from '../src/core/depth-fade.js';
import {Texture} from 'three';

// Synthetic cooked data: arbitrary parameter names, offsets and registers (no game data).
const numeric=[
 {ParameterInfo:{Name:'EditorTint',Association:'GlobalParameter'},ParameterType:'Vector',Value:{R:0,G:0,B:0,A:0}},
 {ParameterInfo:{Name:'AmountA',Association:'GlobalParameter'},ParameterType:'Scalar',Value:0.5},
 {ParameterInfo:{Name:'SpanB',Association:'GlobalParameter'},ParameterType:'Scalar',Value:1},
 {ParameterInfo:{Name:'MixC',Association:'GlobalParameter'},ParameterType:'Scalar',Value:1}];
// field0 = P0.w, field1 = P0.xyz, field2 = rcp(P2), field3 = P1, field4 = P3
const program=Buffer.from([3,0,0,37,1,3,255,255,255, 3,0,0,37,3,0,1,2,255, 3,2,0,23, 3,1,0, 3,3,0]);
const uniforms=(data=program)=>({numeric,preshaderData:data.toString('base64'),
 preshaders:[{FieldIndex:0,NumFields:1,OpcodeOffset:0,OpcodeSize:9},{FieldIndex:1,NumFields:1,OpcodeOffset:9,OpcodeSize:9},{FieldIndex:2,NumFields:1,OpcodeOffset:18,OpcodeSize:4},{FieldIndex:3,NumFields:1,OpcodeOffset:22,OpcodeSize:3},{FieldIndex:4,NumFields:1,OpcodeOffset:25,OpcodeSize:3}],
 fields:[{BufferOffset:0,ComponentIndex:0,Type:'Float1'},{BufferOffset:1,ComponentIndex:0,Type:'Float3'},{BufferOffset:4,ComponentIndex:0,Type:'Float1'},{BufferOffset:5,ComponentIndex:0,Type:'Float1'},{BufferOffset:6,ComponentIndex:0,Type:'Float1'}]});
const slot=(params=[{name:'SpanB',value:4,depth:0,association:'GlobalParameter'}])=>({materialState:{parameters:params}});
const depthShader=({extra='',alphaGate='lt r3.x, l(0.000000), cb0[9].x'}={})=>`//
// Input signature:
// TEXCOORD                 0   xy          2     NONE   float   xy
// Output signature:
// SV_Target                0   xyzw        0   TARGET   float   xyzw
ps_5_0
dcl_input_ps_siv linear noperspective v1.xyzw, position
dcl_input_ps linear v2.xyzw
dcl_output o0.xyzw
add r0.xy, v1.xyxx, -cb0[2].xyxx
mul r0.xy, r0.xyxx, cb0[3].zwzz
sample_l_indexable(texture2d)(float,float,float,float) r0.x, r0.xyxx, t4.xyzw, s0, l(0.000000)
mad r0.y, r0.x, cb0[4].z, -cb0[4].w
div r0.y, l(1.000000, 1.000000, 1.000000, 1.000000), r0.y
mad r0.x, r0.x, cb0[4].x, cb0[4].y
add r0.x, r0.x, r0.y
mul r1.xyz, v1.xyzx, cb0[5].xyzx
mul r2.xyz, r0.xxxx, cb0[6].xyzx
add r2.xyz, r1.xyzx, -r2.xyzx
dp3 r0.x, r2.xyzx, r2.xyzx
sqrt r0.x, r0.x
mad_sat r0.x, -r0.x, cb3[1].x, l(1.000000)
mad r0.x, r0.x, cb3[1].y, -cb3[1].y
mad_sat r0.w, cb3[1].z, r0.x, cb3[1].y
${extra}
mul r1.xyz, cb3[0].yzwy, cb3[0].xxxx
max r1.xyz, r1.xyzx, l(0.000000, 0.000000, 0.000000, 0.000000)
${alphaGate}
if_nz r3.x
  mov o0.w, l(1.000000)
else
  mov o0.w, r0.w
endif
mad r1.xyz, r1.xyzx, v2.wwww, v2.xyzx
mul o0.xyz, r1.xyzx, cb0[10].xxxx
ret
`;
const texRef={parameter:'arbitrary',file:'unused.png',source:'/Game/T.T'};
const lift=(asm,params,textures=new Map())=>liftTranslucentOutput(asm,{materialBuffer:3,materialValues:evaluatePreshaders(uniforms(),slot(params)),textures});
const atDistance=(e,d)=>evaluateExpression(JSON.parse(JSON.stringify(e).replaceAll('{"kind":"sceneDepthDistance","units":"source"}',`{"kind":"constant","value":${d}}`)),()=>{throw Error('texture')});

test('preshader program fills the material buffer from cooked defaults and nearest parameter overrides',()=>{
 const v=evaluatePreshaders(uniforms(),slot());
 assert.deepEqual([...v.entries()].sort((a,b)=>a[0]-b[0]),[[0,0],[1,0],[2,0],[3,0],[4,0.25],[5,0.5],[6,1]]);
 assert.deepEqual(evaluatePreshaders(uniforms(),slot([{name:'Unbound',value:[1,0,0,1],depth:0}])).get(4),1);
 assert.equal(evaluatePreshaders(uniforms(),slot([{name:'SpanB',value:8,depth:1},{name:'SpanB',value:2,depth:0}])).get(4),0.5);
});
test('an unsupported preshader opcode leaves only its own field unknown',()=>{
 const bad=Buffer.from(program);bad[21]=19;const v=evaluatePreshaders(uniforms(bad),slot());
 assert.equal(v.has(4),false);assert.equal(v.get(5),0.5);assert.match(v.unresolved[0].code,/opcode-unsupported/);
 // A shader that reads the unknown field cannot resolve.
 assert.equal(liftTranslucentOutput(depthShader(),{materialBuffer:3,materialValues:v,textures:new Map()}),null);
});
test('scene-depth distance opacity becomes a general expression with a material colour',()=>{
 const r=lift(depthShader());
 assert.deepEqual(r.color,[0,0,0]);assert.deepEqual(r.uses,{textures:0,sceneDepth:1,vertex:0,uvExpressions:0});assert.equal(r.engineGates[0].taken,'else');
 assert.equal(atDistance(r.opacity,0),0.5);assert.equal(atDistance(r.opacity,2),0.25);assert.equal(atDistance(r.opacity,4),0);assert.equal(atDistance(r.opacity,9),0);
});
test('interpolants, material-gated branches, unknown factors and loops stay unresolved',()=>{
 assert.equal(lift(depthShader({extra:'mul r0.w, r0.w, v5.x'})),null); // interpolant that is not a mesh attribute
 assert.equal(lift(depthShader({alphaGate:'lt r3.x, l(0.000000), cb3[1].y'})),null);
 assert.equal(lift(depthShader().replace('mul r1.xyz, v1.xyzx, cb0[5].xyzx','mul r1.xyz, v2.xyzx, cb0[5].xyzx')),null);
 assert.throws(()=>lift(depthShader({extra:'discard_nz r0.w'})),/control-flow-unsupported/);
});
const opacityShader=(alpha=`max r1.x, r1.w, l(0.000000)
log r1.x, r1.x
mul r1.x, r1.x, cb3[1].y
exp r1.x, r1.x
min r2.w, r1.x, l(1.000000)`)=>`// Input signature:
// TEXCOORD                 0   xy          2     NONE   float   xy
// SV_Position              0   xyzw        4      POS   float   xyz
// Output signature:
// SV_Target                0   xyzw        0   TARGET   float   xyzw
ps_5_0
dcl_input_ps linear v2.xy
dcl_input_ps_siv linear noperspective v4.xyz, position
dcl_output o0.xyzw
sample_b_indexable(texture2d)(float,float,float,float) r1.xyzw, v2.xyxx, t6.xyzw, s0, cb0[1].y
${alpha}
lt r3.x, l(0.000000), cb0[9].x
if_nz r3.x
  mov o0.w, l(1.000000)
else
  mov o0.w, r2.w
endif
mov o0.xyz, r1.xyzx
ret
`;
test('texture alpha opacity (UV0 sample, material exponent) becomes a bakeable expression',()=>{
 const r=lift(opacityShader(),undefined,new Map([[6,texRef]]));assert.deepEqual(r.uses,{textures:1,sceneDepth:0,vertex:0,uvExpressions:0});assert.equal(r.color,null);
 // alpha = min(texture.a ^ AmountA, 1) with AmountA = 0.5
 assert(Math.abs(evaluateExpression(r.opacity,()=>[0,0,0,0.25])-0.5)<1e-9);
});
test('unbound textures stay unresolved; transformed UVs become viewer-evaluated expressions',()=>{
 assert.equal(lift(opacityShader()),null);
 const asm=opacityShader().replace('r1.xyzw, v2.xyxx, t6','r1.xyzw, r5.xyxx, t6').replace('sample_b','mul r5.xy, v2.xyxx, l(2.0, 2.0, 0, 0)'+String.fromCharCode(10)+'sample_b');
 const r=lift(asm,undefined,new Map([[6,texRef]]));assert.equal(r.uses.uvExpressions,1);
 assert.match(JSON.stringify(r.opacity),/"uv":\{"x":\{"kind":"multiply","a":\{"kind":"vertexUV"/);
});
function codeWithNames(names,table=Buffer.alloc(24)){
 const dxbc=Buffer.alloc(32);dxbc.write('DXBC',0,'ascii');dxbc.writeUInt32LE(32,24);
 const payload=[Buffer.alloc(4)];payload[0].writeUInt32LE(names.length);
 for(const n of names){const b=Buffer.from(n+'\0');const l=Buffer.alloc(4);l.writeUInt32LE(b.length);payload.push(l,b);}
 const body=Buffer.concat(payload),head=Buffer.alloc(5);head[0]=117;head.writeUInt32LE(body.length,1);
 const tail=Buffer.alloc(4);tail.writeUInt32LE(5+body.length+4);
 return {code:Buffer.concat([table,dxbc,head,body,tail]).toString('base64'),dxbcOffset:table.length};
}
test('the Material buffer index comes from the shader uniform-buffer name table',()=>{
 const a=codeWithNames(['View','Pass','Material']);assert.deepEqual(uniformBufferNames(a.code,a.dxbcOffset),['View','Pass','Material']);
 const t=codeWithNames(['View','Other','TranslucentBasePass','Material']),o=codeWithNames(['View','Material']);
 const snapshot={layout:UE5_SHARED_LAYOUT,schemaVersion:2,source:'/Game/Arbitrary.Arbitrary',resourceHash:'00',uniforms:uniforms(),candidateFailures:0,
  shaders:[{sha256:'a',...t,assembly:depthShader()},{sha256:'b',...o,assembly:'ps_5_0\nret'}]};
 const r=sharedLibraryInputs(snapshot,slot());assert.equal(r.inputs.TranslucentOutput.uses.sceneDepth,1);assert.equal(r.inputs.Opacity,undefined);
 snapshot.shaders.push({sha256:'c',...codeWithNames(['View','TranslucentBasePass','Other','Material']),assembly:depthShader({extra:'mul r0.w, r0.w, v2.x'})});
 assert.equal(sharedLibraryInputs(snapshot,slot()).inputs,undefined);
});
test('materials without a translucent base-pass shader produce neither evidence nor issues',()=>{
 const s={layout:UE5_SHARED_LAYOUT,schemaVersion:2,source:'/Game/A.A',resourceHash:'00',uniforms:{numeric:[],preshaders:[],fields:[],preshaderData:''},candidateFailures:1,shaders:[{sha256:'a',...codeWithNames(['View','OpaqueBasePass','Material']),assembly:'ps_5_0\nret'}]};
 assert.deepEqual(sharedLibraryInputs(s,slot()),{issues:[]});
});
test('UE5 texture tokens map Material buffer resources to texture parameters through the cooked layout',()=>{
 // bits, five tables (four empty), texture table: offsets for 3 buffers, token (buffer 2, resource 0, bind 7), end.
 const words=[0b100,0,0,0,0,5,0,0,3,(2<<24)|(0<<8)|7,0xffffffff];const table=Buffer.alloc(words.length*4);words.forEach((w,i)=>table.writeUInt32LE(w>>>0,i*4));
 const c=codeWithNames(['View','Other','Material'],table),names=['View','Other','Material'];
 const u={textures:[[{ParameterInfo:{Name:'Mask',Association:'GlobalParameter'},VirtualTextureLayerIndex:255}],[]],layout:[{MemberType:'UBMT_TEXTURE'},{MemberType:'UBMT_SAMPLER'},{MemberType:'UBMT_SAMPLER'}]};
 assert.equal(ue5TextureBindings(c,u,{textures:[{parameter:'Mask',file:'mask.png'}]},names).get(7).file,'mask.png');
 assert.throws(()=>ue5TextureBindings(c,{...u,layout:[{MemberType:'UBMT_SAMPLER'}]},{textures:[]},names),/texture-member-count-mismatch/);
});
const outputSlot=(opacity,{color=[0,0,0],blend='EBlendMode::BLEND_TranslucentGreyTransmittance',uses={textures:0,sceneDepth:1}}={})=>({slot:'arbitrary',materialState:{renderState:{blendMode:{value:blend},shadingModel:{value:'EMaterialShadingModel::MSM_Unlit'}},inputs:{},parameters:[],nodes:{},
 compiledInputs:{TranslucentOutput:{status:'resolved',opacity,color,uses,evidence:'compiled-shader-output',provenance:{engineGates:[],shaderHashes:['a']}}}}});
const run=async s=>{const m={name:'arbitrary',pbrMetallicRoughness:{},extras:{}},row={};await applyMaterialSettings({materials:[m],textures:[],images:[]},s,[m],row,'unused',()=>{throw Error('unexpected texture')});return {m,row};};
test('grey transmittance is read as the UE5 alias of standard translucency',()=>{
 assert.deepEqual(sourceBlendMode({blendMode:{value:'EBlendMode::BLEND_TranslucentGreyTransmittance'}}),{raw:'EBlendMode::BLEND_TranslucentGreyTransmittance',value:'BLEND_Translucent',alias:'BLEND_TranslucentGreyTransmittance'});
 assert.equal(sourceBlendMode({blendMode:{value:'EBlendMode::BLEND_Opaque'}}).value,'BLEND_Opaque');
});
test('a depth-distance opacity becomes a version 3 viewer record with its colour',async()=>{
 const opacity=lift(depthShader()).opacity;const {m,row}=await run(outputSlot(opacity,{color:[0.2,0,0]}));
 assert.equal(m.alphaMode,'BLEND');assert.deepEqual(m.pbrMetallicRoughness.baseColorFactor,[0.2,0,0,1]);assert.equal(m.extras.studioDepthFade.version,3);assert.equal(m.extras.studioDepthFade.metersPerSourceUnit,0.01);
 assert(!row.materialState.issues.some(i=>i.code==='unsupported-blend-mode'));assert.equal(row.materialState.applied.blendModeInterpretation.evidence,'ue5-enum-alias');
});
test('depth opacity with textures needs its mesh attributes; unknown colour keeps the existing binding',async()=>{
 const opacity=lift(depthShader()).opacity;
 // Texture + depth: the texture is added to the glTF and the mesh must carry the UV set it reads.
 const texOpacity={kind:'multiply',a:opacity,b:{kind:'swizzle',a:{kind:'texture',ref:{source:'/Game/T.T',file:'t.png',srgb:false}},channels:'r'}};
 const doc=g=>({materials:[{name:'arbitrary'}],meshes:[{primitives:[{material:0,attributes:g}]}],textures:[],images:[]});
 for(const [attributes,ok] of [[{TEXCOORD_0:1},true],[{},false]]){const m={name:'arbitrary',pbrMetallicRoughness:{},extras:{}},row={};
  await applyMaterialSettings(doc(attributes),outputSlot(texOpacity,{uses:{textures:1,sceneDepth:1,vertex:0,uvExpressions:0}}),[m],row,'unused',async()=>7);
  if(ok){assert.equal(m.extras.studioDepthFade.textures[0].index,7);assert.equal(m.extras.studioDepthFade.opacity.b.kind,'textureSample');}
  else{assert.equal(m.extras.studioDepthFade,undefined);assert(row.materialState.issues.some(i=>i.code==='opacity-vertex-attribute-missing'));}}
 const m={name:'arbitrary',pbrMetallicRoughness:{baseColorTexture:{index:0}},extras:{}},row={};
 await applyMaterialSettings({materials:[m],textures:[],images:[]},outputSlot(opacity,{color:null}),[m],row,'unused',()=>{throw Error('unexpected texture')});
 assert.equal(m.extras.studioDepthFade.color,null);assert.equal(m.extras.studioDepthFade.colorEvidence,'existing-base-color-binding');assert.deepEqual(m.pbrMetallicRoughness.baseColorTexture,{index:0});
});
test('viewer compiles the opacity expression and keeps version 1 records and other materials',async()=>{
 const opacity=lift(depthShader()).opacity;assert.match(depthFadeGlsl(opacity),/studioSourceDistance/);assert.throws(()=>depthFadeGlsl({kind:'texture'}),/unsupported/);
 const root=new Group();
 const fade=new MeshStandardMaterial();fade.userData={studioDepthFade:{version:2,color:[0,0,0],metersPerSourceUnit:0.01,opacity}};
 const legacy=new MeshStandardMaterial();legacy.userData={studioDepthFade:{version:1,color:[0,0,0],strength:0.5,fadeWeight:1,radiusMeters:0.03}};
 const other=new MeshStandardMaterial();other.userData={studioDepthFade:{version:2,color:[0,0,0],metersPerSourceUnit:0.01,opacity:{kind:'texture'}}};
 const a=new Mesh(new BoxGeometry(),fade),b=new Mesh(new BoxGeometry(),other),c=new SkinnedMesh(new BoxGeometry(),fade),d=new Mesh(new BoxGeometry(),legacy);root.add(a,b,c,d);
 assert.equal(applyDepthFadeMaterials(root),3);
 assert(a.material instanceof MeshBasicMaterial);assert.equal(a.material,c.material);assert.equal(a.material.depthWrite,false);
 assert.equal(b.material,other);assert(d.material instanceof MeshBasicMaterial);
});
test('loop regions only poison what they write; engine-only inline selects follow the engine-zero rule',()=>{
 const asm=depthShader().replace('mad_sat r0.w, cb3[1].z, r0.x, cb3[1].y',`mad_sat r0.w, cb3[1].z, r0.x, cb3[1].y
loop
  add r7.x, r7.x, l(1.000000)
  breakc_nz r7.x
endloop
ge r8.x, cb0[11].x, l(1.000000)
movc r0.w, r8.x, l(1.000000), r0.w`);
 const r=lift(asm);assert(r);assert.equal(atDistance(r.opacity,2),0.25);assert(r.engineGates.some(g=>g.inline&&g.taken==='second'));
 assert.equal(lift(asm.replace('mov o0.w, r0.w','mov o0.w, r7.x')),null);
});
test('scene linear depth and pixel depth comparisons stay as viewer-evaluated selects',()=>{
 const asm=`// Output signature:
// SV_Target                0   xyzw        0   TARGET   float   xyzw
ps_5_0
dcl_input_ps_siv linear noperspective v1.xyzw, position
dcl_output o0.xyzw
mul r0.xy, v1.xyxx, cb0[3].zwzz
sample_l_indexable(texture2d)(float,float,float,float) r0.x, r0.xyxx, t4.xyzw, s0, l(0.000000)
mad r0.y, r0.x, cb0[4].z, -cb0[4].w
div r0.y, l(1.000000, 1.000000, 1.000000, 1.000000), r0.y
mad r0.x, r0.x, cb0[4].x, cb0[4].y
add r0.x, r0.x, r0.y
add r0.z, r0.x, -v1.w
lt r0.z, l(0.000000), r0.z
movc r0.w, r0.z, cb3[1].y, l(0.000000)
mov o0.w, r0.w
mov o0.xyz, l(0,0,0,0)
ret
`;
 const r=lift(asm);assert(r);assert.equal(r.uses.sceneDepth,2);
 assert.match(depthFadeGlsl(r.opacity),/studioSceneLinearDepth/);assert.match(depthFadeGlsl(r.opacity),/studioPixelLinearDepth/);
});

test('UE4.25 split preshaders: float4 vectors, scalars packed after them, unknown opcodes isolated',()=>{
 // vector 0 = VectorParam(0).xyz; scalar 0 = ScalarParam(0)*2; scalar 1 = ScalarParam(0) then op24 (unsupported)
 const prog=Buffer.concat([Buffer.from([4,0,0,35,3,0,1,2,255]),Buffer.from([3,0,0,2]),Buffer.alloc(16),Buffer.from([7]),Buffer.from([3,0,0,24])]);
 for(let i=0;i<4;i++)prog.writeFloatLE(2,13+4*i);
 const u={format:'preshader-split',preshaderData:prog.toString('base64'),vectorPreshaders:[{OpcodeOffset:0,OpcodeSize:9}],scalarPreshaders:[{OpcodeOffset:9,OpcodeSize:21},{OpcodeOffset:30,OpcodeSize:4}],
  vectorParameters:[{ParameterName:'TintA',DefaultValue:{R:0.1,G:0.2,B:0.3,A:1}}],scalarParameters:[{ParameterName:'Gain',DefaultValue:3}]};
 const v=evaluatePreshaders(u,{materialState:{parameters:[{name:'Gain',value:5,depth:0}]}});
 assert.deepEqual([0,1,2,3].map(i=>+v.get(i).toFixed(3)),[0.1,0.2,0.3,0]);assert.equal(v.get(4),10);assert.equal(v.has(5),false);assert.match(v.unresolved[0].code,/opcode-unsupported:24/);
});
test('vertex colour and UV-expression opacity (fur shell pattern) resolve for viewer evaluation',()=>{
 const asm=['// Input signature:','// COLOR                    0   xyzw        2     NONE   float   xyz','// TEXCOORD                 0   xy          3     NONE   float   xy','// Output signature:','// SV_Target                0   xyzw        0   TARGET   float   xyzw','ps_5_0','dcl_input_ps linear v2.xyz','dcl_input_ps linear v3.xy','dcl_output o0.xyzw',
  'mul r0.xy, v3.xyxx, cb3[1].xyxx','sample_b_indexable(texture2d)(float,float,float,float) r0.x, r0.xyxx, t9.xyzw, s0, l(0.000000)','max r0.x, r0.x, l(0.000001)','log r0.x, r0.x','mul r0.y, v2.x, cb3[1].z','mul r0.x, r0.x, r0.y','exp r0.x, r0.x','mul_sat o0.w, r0.x, cb3[1].y','mov o0.xyz, l(0,0,0,0)','ret'].join(String.fromCharCode(10));
 const r=lift(asm,undefined,new Map([[9,texRef]]));assert(r);assert.deepEqual(r.uses,{textures:1,sceneDepth:0,vertex:3,uvExpressions:1});
});
test('viewer prepares version 3 records with glTF textures and keeps invalid ones',async()=>{
 const opacity={kind:'multiply',a:{kind:'textureSample',texture:0,channel:'r',uv:{x:{kind:'vertexUV',set:0,component:'x'},y:{kind:'vertexUV',set:1,component:'y'}}},b:{kind:'vertexColor',channel:'r'}};
 const good=new MeshStandardMaterial();good.userData={studioDepthFade:{version:3,color:null,opacity,textures:[{index:0,srgb:false}],metersPerSourceUnit:0.01}};
 const bad=new MeshStandardMaterial();bad.userData={studioDepthFade:{version:3,color:null,opacity,textures:[{index:5,srgb:false}],metersPerSourceUnit:0.01}};
 const root=new Group(),a=new SkinnedMesh(new BoxGeometry(),good),b=new Mesh(new BoxGeometry(),bad);root.add(a,b);
 const parser={json:{textures:[{}]},getDependency:async()=>new Texture()};
 assert.equal(await prepareCompiledOpacity({scene:root,parser}),1);assert(a.material instanceof MeshBasicMaterial);assert.equal(b.material,bad);
 const nl=String.fromCharCode(10),shader={uniforms:{},vertexShader:'#include <common>'+nl+'#include <project_vertex>',fragmentShader:'#include <common>'+nl+'#include <alphatest_fragment>'};a.material.onBeforeCompile(shader);
 assert.match(shader.vertexShader,/vStudioUv1=uv1/);assert.match(shader.vertexShader,/vStudioColor=vec4\(color\)/);assert.match(shader.fragmentShader,/studioSample0\(vec2\(vStudioUv0\.x,vStudioUv1\.y\)\)\.r/);
});

// ---- masked output (discard conditions) --------------------------------------------------------------------
import {liftMaskOutput,maskConsensus,interpretPixelShader} from '../tools/compiled-material-ue5.mjs';
const maskHeader=`//
// Input signature:
// TEXCOORD                 0   xy          2     NONE   float   xy
// Output signature:
// SV_Target                0   xyzw        0   TARGET   float   xyzw
ps_5_0
dcl_input_ps_siv linear noperspective v1.xy, position
dcl_input_ps linear v2.xy
dcl_output o0.xyzw
`;
// Material buffer = cb1; t3 is the Material-bound texture, t1 an engine noise texture.
const maskCore=`sample_b_indexable(texture2d)(float,float,float,float) r0.x, v2.xyxx, t3.xyzw, s0, cb1[0].x
mad_sat r0.x, r0.x, l(5.000000), l(-2.000000)
mad_sat r0.x, r0.x, cb1[0].y, -cb1[0].z
`;
const maskPlain=(cut='0.333300')=>maskHeader+maskCore+`add r0.x, r0.x, l(-${cut})
lt r0.x, r0.x, l(0.000000)
discard_nz r0.x
mov o0.xyzw, l(0,0,0,0)
ret
`;
// Engine dither around the same mask, plus an engine-only LOD fade discard in a primitive-data branch.
const maskDithered=maskHeader+maskCore+`ld_structured_indexable(structured_buffer, stride=16)(mixed,mixed,mixed,mixed) r0.y, l(0), l(0), t2.xxxx
ieq r0.y, r0.y, l(1)
if_nz r0.y
  mul r1.xy, v1.xyxx, l(0.015625, 0.015625, 0, 0)
  sample_indexable(texture2d)(float,float,float,float) r1.x, r1.xyxx, t1.xyzw, s1
  add r1.x, r1.x, l(-0.833300)
  lt r1.x, r1.x, l(0.000000)
  discard_nz r1.x
endif
mad r0.y, v1.y, l(2.000000), v1.x
add r0.y, r0.y, cb0[5].x
frc r0.y, r0.y
mad r0.x, r0.y, l(0.166667), r0.x
add r0.x, r0.x, l(-0.833300)
lt r0.x, r0.x, l(0.000000)
discard_nz r0.x
mov o0.xyzw, l(0,0,0,0)
ret
`;
const maskValues=new Map([[0,-1],[1,1],[2,0]]),maskTextures=Object.assign(new Map([[3,{parameter:'P',source:'/T/A',file:'a.png'}]]),{materialSlots:new Set([3])});
const liftMask=a=>liftMaskOutput(a,{materialBuffer:1,materialValues:maskValues,textures:maskTextures,materialSlots:maskTextures.materialSlots});
test('mask: discard condition splits into material mask, clip value, engine dither and engine-only discards',()=>{
 const plain=liftMask(maskPlain()),dith=liftMask(maskDithered);
 assert.equal(plain.cutoff,0.3333);assert.equal(dith.cutoff,null);assert.deepEqual(dith.ditheredThresholds,[0.8333]);assert.equal(dith.engineOnlyDiscards,0);assert.ok(dith.engineGates.some(g=>g.instruction==='if_nz r0.y'&&g.taken==='else'));
 assert.deepEqual(plain.mask,dith.mask);assert.deepEqual(plain.sampleBias,[-1]);assert.equal(plain.uses.textures,1);
 const v=evaluateExpression(plain.mask,()=>0.6);assert.ok(Math.abs(v-1)<1e-9); // sat(sat(0.6*5-2)*1-0)=1
 const r=maskConsensus([{sha256:'a',lifted:plain},{sha256:'b',lifted:dith},{sha256:'c',lifted:liftMask(maskPlain('0.003922'))}],{layout:'test'},{renderCutoff:0.3333});
 assert.equal(r.inputs.OpacityMask.cutoff,0.3333);assert.deepEqual(r.inputs.OpacityMask.provenance.auxiliaryThresholds,[0.003922]);
 assert.deepEqual(r.inputs.OpacityMask.provenance.excludedStages,['engine-dithered-opacity-mask']);
});
test('mask: disagreement, missing clip value and render-state mismatch stay unresolved',()=>{
 const other=liftMask(maskPlain().replace('cb1[0].y','l(2.000000)'));
 assert.equal(maskConsensus([{sha256:'a',lifted:liftMask(maskPlain())},{sha256:'b',lifted:other}],{}).issues[0].code,'compiled-mask-unresolved-or-permutation-disagreement');
 assert.equal(maskConsensus([{sha256:'a',lifted:liftMask(maskDithered)}],{}).issues[0].code,'compiled-mask-cutoff-only-dithered');
 assert.equal(maskConsensus([{sha256:'a',lifted:liftMask(maskPlain())}],{},{renderCutoff:0.5}).issues[0].code,'compiled-mask-cutoff-render-state-mismatch');
 assert.equal(maskConsensus([{sha256:'a',lifted:liftMask(maskPlain())},{sha256:'b',lifted:liftMask(maskPlain('0.5'))}],{}).issues[0].code,'compiled-mask-cutoff-disagreement');
 // A material discard under a material-dependent branch is not decided.
 const gated=maskHeader+maskCore+`lt r1.x, l(0.000000), cb1[0].w
if_nz r1.x
  add r0.x, r0.x, l(-0.333300)
  lt r0.x, r0.x, l(0.000000)
  discard_nz r0.x
endif
ret
`;
 assert.throws(()=>liftMask(gated),/mask-discard-in-undecided-branch/);
 // Translucent output keeps rejecting discards.
 assert.throws(()=>liftTranslucentOutput(maskPlain(),{materialBuffer:1,materialValues:maskValues,textures:maskTextures}),/discard/);
});
test('instruction tokens with spaced suffixes keep their destination writes',()=>{
 const {regs}=interpretPixelShader(`ps_5_0
mov r6.x, l(2.000000)
ld_structured_indexable(structured_buffer, stride=16)(mixed,mixed,mixed,mixed) r6.x, l(0), l(4), t2.xxxx
mov o0.x, r6.x
ret
`,{materialBuffer:1,materialValues:new Map()});
 assert.equal(regs.get('o0.x').k,'engine');assert.match(regs.get('o0.x').id,/^ld_structured_indexable:t2.xxxx:/);
});

// ---- GBuffer outputs (UE4.25-4.27 shared libraries) --------------------------------------------------------
import {liftGBufferOutputs,gbufferConsensus} from '../tools/compiled-material-ue5.mjs';
// View = cb0 at reference registers (NormalOverride 137, RoughnessOverride 138, PreExposure 134.y); Material = cb1.
const gbufferShader=({normalAnchor=true,model='0.694118'}={})=>`//
// Input signature:
// TEXCOORD                 0   xy          2     NONE   float   xy
// Output signature:
// SV_Target                0   xyzw        0   TARGET   float   xyzw
// SV_Target                1   xyzw        1   TARGET   float   xyzw
// SV_Target                2   xyzw        2   TARGET   float   xyzw
// SV_Target                3   xyzw        3   TARGET   float   xyzw
// SV_Target                4   xyzw        4   TARGET   float   xyzw
ps_5_0
dcl_input_ps linear v2.xy
sample_indexable(texture2d)(float,float,float,float) r3.xyz, v2.xyxx, t4.yxzw, s3
${normalAnchor?'mad r5.xyz, r5.xyzx, cb0[137].wwww, cb0[137].xyzx':'mov r5.xyz, r5.xyzx'}
mov_sat r3.xy, r3.xyxx
mad o2.z, r3.y, cb0[138].y, cb0[138].x
mov o2.x, r3.x
mul o0.xyz, r1.xyzx, cb0[134].yyyy
mov o2.yw, l(0,0.500000,0,${model})
ret
`;
const gbTextures=Object.assign(new Map([[4,{parameter:'Mask',source:'/T/M',file:'m.png'}]]),{materialSlots:new Set([4])});
test('gbuffer: metallic/roughness with the anchored View roughness override removed; shading model decoded',()=>{
 const out=liftGBufferOutputs(gbufferShader(),{materialBuffer:1,materialValues:new Map(),textures:gbTextures,view:0});
 assert.deepEqual(out.shadingModel,{id:1,selectiveOutputMask:11,encoded:0.694118});
 assert.equal(out.Metallic.kind,'clamp');assert.equal(out.Metallic.a.channels,'g'); // r3.x = t4.y
 assert.equal(out.Roughness.a.channels,'r');
 const r=gbufferConsensus([{sha256:'a',lifted:out},{sha256:'b',lifted:out}],{layout:'test'},'MSM_Unlit');
 assert.equal(r.inputs.ShadingModel.name,'MSM_DefaultLit');assert.equal(r.inputs.Roughness.status,'resolved');
 assert.deepEqual(r.issues.map(i=>i.code),['compiled-shading-model-differs-from-render-state']);
 // Without the normal-override anchor the View ABI is not trusted.
 assert.throws(()=>liftGBufferOutputs(gbufferShader({normalAnchor:false}),{materialBuffer:1,materialValues:new Map(),textures:gbTextures,view:0}),/gbuffer-view-abi-unverified/);
 // Hair BxDF: no metallic input.
 const hair=liftGBufferOutputs(gbufferShader({model:'0.654902'}),{materialBuffer:1,materialValues:new Map(),textures:gbTextures,view:0});
 const h=gbufferConsensus([{sha256:'a',lifted:hair}],{},'MSM_Hair');assert.equal(h.inputs.Metallic,undefined);assert.equal(h.inputs.ShadingModel.name,'MSM_Hair');
 assert.ok(h.issues.some(i=>i.code==='compiled-metallic-not-used-by-shading-model'));
});
