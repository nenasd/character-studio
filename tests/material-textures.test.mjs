import {test} from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs/promises';import os from 'node:os';import path from 'node:path';
import * as THREE from 'three';import {bindMaterialTextures} from '../tools/material-textures.mjs';import {applySourceTextureMetadata} from '../src/core/source-textures.js';
import pngjs from 'pngjs';
import { PRESHADER_OPCODES, SM6_LAYOUT } from '../tools/compiled-material-sm6.mjs';
const doc=()=>({materials:[{name:'Surface'}],meshes:[{primitives:[{material:0,attributes:{TEXCOORD_0:0}}]}]});
test('AION2 eye masks produce a portable pupil and iris map only on the supported source material and UV', async () => {
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'aion2-eye-material-'));
 try {
  const {PNG}=pngjs, iris=new PNG({width:8,height:8}), pupil=new PNG({width:8,height:8});
  iris.data.fill(220);pupil.data.fill(255);
  for(let y=3;y<5;y++)for(let x=3;x<5;x++)pupil.data.fill(0,(y*8+x)*4,(y*8+x)*4+3);
  const textures=await Promise.all([['IrisMasks',iris],['PupilTex',pupil]].map(async([parameter,image])=>{
   const file=path.join(dir,parameter+'.png');await fs.writeFile(file,PNG.sync.write(image));
   return {parameter,file,source:parameter,parameterAssociation:'GlobalParameter'};
  }));
  const parameters=Object.entries({IrisColor_Mid:[.08,.04,.02,1],IrisColor_Edge:[.12,.06,.03,1],Pupil_Color:[0,0,0,1],Sclera_Color:[1,1,1,1]}).map(([name,value])=>({name,value,association:'GlobalParameter'}));
  const slot={slot:'Surface',source:'eye',parentChain:['/Game/Material/Chr/MM/Cstm/CMM_Eye.CMM_Eye'],textures,materialState:{parameters}};
  const model={...doc(),accessors:[{type:'VEC2',min:[0,0],max:[1,1]}]};
  const [result]=await bindMaterialTextures(model,[slot],dir,{aion2EyeColor:true});
  assert.equal(result.materialState.applied.eyeColor.originalShaderReproduced,false);
  const tex=model.textures[model.materials[0].pbrMetallicRoughness.baseColorTexture.index];
  const baked=PNG.sync.read(await fs.readFile(path.join(dir,model.images[tex.source].uri)));
  const rgb=(x,y)=>Array.from(baked.data.subarray((y*baked.width+x)*4,(y*baked.width+x)*4+3));
  assert.deepEqual(rgb(128,128),[0,0,0]);
  const ring=rgb(154,128);assert.ok(ring[0]>ring[1]&&ring[1]>ring[2]&&ring[2]>0);
  assert.deepEqual(rgb(5,5),[255,255,255]);
  const wrongUV={...doc(),accessors:[{type:'VEC2',min:[0,0],max:[0,0]}]};
  assert.equal((await bindMaterialTextures(wrongUV,[slot],dir,{aion2EyeColor:true}))[0].materialState.issues.at(-1).code,'aion2-eye-bake-unavailable');
  assert.equal(wrongUV.materials[0].pbrMetallicRoughness?.baseColorTexture,undefined);
 }finally{await fs.rm(dir,{recursive:true,force:true});}
});
test('Unreal shader vertex data does not blacken fallback skin; ordinary glTF colors remain enabled',()=>{
 const root=new THREE.Group(),geometry=new THREE.BufferGeometry();
 geometry.setAttribute('color',new THREE.Float32BufferAttribute([0,0,0],3));
 const states=[{shadingModel:'MSM_SubsurfaceProfile',sourceShaderReproduced:false},{vertexColorPolicy:'preserve-as-source-data'},{vertexColorPolicy:'base-color-multiply'},null];
 const materials=states.map(state=>{const m=new THREE.MeshStandardMaterial({vertexColors:true});if(state)m.userData.studioMaterialState=state;root.add(new THREE.Mesh(geometry,m));return m;});
 applySourceTextureMetadata(root);
 assert.deepEqual(materials.map(m=>m.vertexColors),[false,false,true,true]);
 assert.deepEqual(Array.from(geometry.attributes.color.array),[0,0,0]);
});
test('source parameters bind color, normals and emissive while unknown packed masks stay unassigned',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'material-refs-'));try{
  const file=path.join(dir,'source.png');await fs.writeFile(file,Buffer.from([1,2,3]));
  const refs=['base_col','normal','glow','mask_roug_metal'].map(parameter=>({parameter,source:'Assets/'+parameter,file,srgb:parameter!=='normal',declaredBy:'Materials/Parent',inheritanceDepth:1,parameterAssociation:'GlobalParameter',normalConvention:'directx'}));
  const d=doc(),rows=await bindMaterialTextures(d,[{slot:'Surface',source:'Materials/Child',textures:refs}],dir);
  assert.ok(d.materials[0].pbrMetallicRoughness.baseColorTexture);assert.ok(d.materials[0].normalTexture);assert.ok(d.materials[0].emissiveTexture);
  assert.equal(d.materials[0].pbrMetallicRoughness.metallicRoughnessTexture,undefined);assert.equal(rows[0].channels.normal.srgb,false);assert.equal(rows[0].unresolved[0].reason,'channel-layout-not-established');assert.equal(rows[0].channels.baseColor.inheritanceDepth,1);
  const bytes=await fs.readFile(path.join(dir,d.images[0].uri));assert.deepEqual(bytes,Buffer.from([1,2,3]));
 }finally{await fs.rm(dir,{recursive:true,force:true});}
});
test('ambiguous roles, missing references, material layers and absent UVs never silently select a texture',async()=>{
 const d=doc(),refs=[{parameter:'base_color',source:'A',file:'unused.png'},{parameter:'albedo',source:'B',file:'unused.png'},{parameter:'normal',source:'N'}];
 const [r]=await bindMaterialTextures(d,[{slot:'Surface',source:'M',textures:refs}],'.');assert.equal(r.channels.baseColor.status,'ambiguous-or-null-reference');assert.equal(r.channels.normal.status,'missing-exported-texture');assert.equal(d.materials[0].normalTexture,undefined);
 const [layer]=await bindMaterialTextures(doc(),[{slot:'Surface',source:'M',textures:[{parameter:'base_color',source:'A',file:'unused.png',parameterAssociation:'LayerParameter'}]}],'.');assert.equal(layer.channels.baseColor.status,'unsupported-material-layer');
 const uv=doc();delete uv.meshes[0].primitives[0].attributes.TEXCOORD_0;
 const [missingUV]=await bindMaterialTextures(uv,[{slot:'Surface',source:'M',textures:[{parameter:'col',source:'A',file:'unused.png'}]}],'.');assert.equal(missingUV.channels.baseColor.status,'missing-source-uv');
 const [guessed]=await bindMaterialTextures(doc(),[{slot:'Surface',source:'M',textures:[{parameter:'PM_Diffuse',source:'Assets/body_albedo',file:'unused.png'},{parameter:'unknown',source:'Assets/body_albedo',file:'unused.png'}]}],'.');assert.equal(guessed.channels.baseColor,undefined);
});
test('an SM6 material uniform selects an array layer and both sampled layers keep separate images', async () => {
 const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'sm6-layers-'));
 try {
  const layer0 = path.join(dir, 'Array_LAYER0.png'), layer2 = path.join(dir, 'Array_LAYER2.png');
  await Promise.all([fs.writeFile(layer0, 'layer 0'), fs.writeFile(layer2, 'layer 2')]);
  const assembly = `; Output signature:
${[0, 1, 2, 3, 4].map(i => `; SV_Target      ${i}   xyzw      ${i}   TARGET   float   xyzw`).join('\n')}
;
;
; Material_Texture2DArray_0 texture f32 2darray T0 t0 1
; UniformBufferConstants_Material cbuffer NA NA CB0 cb0 1
define void @MainPS() {
  %1 = call %dx.types.Handle @dx.op.createHandleFromBinding(i32 217, %dx.types.ResBind zeroinitializer, i32 0, i1 false)
  %2 = call %dx.types.Handle @dx.op.createHandleFromBinding(i32 217, %dx.types.ResBind { i32 0, i32 0, i32 0, i8 2 }, i32 0, i1 false)
  %3 = call %dx.types.CBufRet.f32 @dx.op.cbufferLoadLegacy.f32(i32 59, %dx.types.Handle %2, i32 0)
  %4 = extractvalue %dx.types.CBufRet.f32 %3, 0
  %5 = call %dx.types.ResRet.f32 @dx.op.sample.f32(i32 60, %dx.types.Handle %1, %dx.types.Handle %1, float 0.0, float 0.0, float %4, float undef, i32 0, i32 0, i32 undef, float undef)
  %6 = call %dx.types.ResRet.f32 @dx.op.sample.f32(i32 60, %dx.types.Handle %1, %dx.types.Handle %1, float 0.0, float 0.0, float 0.0, float undef, i32 0, i32 0, i32 undef, float undef)
  %7 = extractvalue %dx.types.ResRet.f32 %5, 0
  %8 = extractvalue %dx.types.ResRet.f32 %6, 1
  call void @dx.op.storeOutput.f32(i32 5, i32 3, i32 0, i8 0, float %7)
  call void @dx.op.storeOutput.f32(i32 5, i32 3, i32 0, i8 1, float %8)
  call void @dx.op.storeOutput.f32(i32 5, i32 3, i32 0, i8 2, float 0.0)
  ret void
}`;
  const file = path.join(dir, 'compiled.json');
  const src = '/Game/Material';
  await fs.writeFile(file, JSON.stringify({ layout: SM6_LAYOUT, schemaVersion: 2, source: src, engineVersion: '5.3',
   shaders: [{ type: 'TBasePassPS', assembly }],
   uniforms: { preshaderData: Buffer.from([PRESHADER_OPCODES['5.3'].indexOf('Parameter'), 0, 0]).toString('base64'),
    preshaders: [{ OpcodeOffset: 0, OpcodeSize: 3, FieldIndex: 0, NumFields: 1 }],
    fields: [{ Type: 'Float1', BufferOffset: 0, ComponentIndex: 0 }],
    numeric: [{ ParameterInfo: { Name: 'Slice' }, ParameterType: 'Scalar', Value: 2 }],
    textures: [[], [], [{ ParameterInfo: { Name: 'Array' } }]] } }));
  const d = doc();
  const slot = { slot: 'Surface', source: src, textures: [{ parameter: 'Array', source: '/Game/Array', file: layer0 }],
   compiledMaterial: { status: 'available', layout: SM6_LAYOUT, source: src, file } };
  const [row] = await bindMaterialTextures(d, [slot], dir);
  assert.equal(row.materialState.applied.runtimeBaseColor.samplers, 2);
  const textures = d.materials[0].extras.studioSurface.baseColor.textures;
  const files = textures.map(t => d.images[d.textures[t.index].source].uri);
  assert.deepEqual(await Promise.all(files.map(uri => fs.readFile(path.join(dir, uri), 'utf8'))), ['layer 2', 'layer 0']);
 } finally { await fs.rm(dir, { recursive: true, force: true }); }
});
test('an SM6 non-parameter texture binds the owner ReferencedTextures entry and never the parameter binder', async () => {
 const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'sm6-referenced-'));
 try {
  const flake = path.join(dir, 'Flake.png'), decoy = path.join(dir, 'Decoy.png');
  await Promise.all([fs.writeFile(flake, 'flake'), fs.writeFile(decoy, 'decoy')]);
  const assembly = `; Output signature:
${[0, 1, 2, 3, 4].map(i => `; SV_Target      ${i}   xyzw      ${i}   TARGET   float   xyzw`).join('\n')}
;
;
; Material_Texture2D_0 texture f32 2d T0 t0 1
define void @MainPS() {
  %1 = call %dx.types.Handle @dx.op.createHandleFromBinding(i32 217, %dx.types.ResBind zeroinitializer, i32 0, i1 false)
  %2 = call %dx.types.ResRet.f32 @dx.op.sample.f32(i32 60, %dx.types.Handle %1, %dx.types.Handle %1, float 0.0, float 0.0, float undef, float undef, i32 0, i32 0, i32 undef, float undef)
  %3 = extractvalue %dx.types.ResRet.f32 %2, 0
  call void @dx.op.storeOutput.f32(i32 5, i32 3, i32 0, i8 0, float %3)
  call void @dx.op.storeOutput.f32(i32 5, i32 3, i32 0, i8 1, float %3)
  call void @dx.op.storeOutput.f32(i32 5, i32 3, i32 0, i8 2, float %3)
  ret void
}`;
  const file = path.join(dir, 'compiled.json'), src = '/Game/Master';
  const snapshot = { layout: SM6_LAYOUT, schemaVersion: 2, source: src, engineVersion: '5.3', shaders: [{ type: 'TBasePassPS', assembly }],
   uniforms: { preshaderData: '', preshaders: [], fields: [], numeric: [], textures: [[{ TextureIndex: 28, ParameterInfo: { Name: 'None' } }]] } };
  await fs.writeFile(file, JSON.stringify(snapshot));
  const compiledMaterial = { status: 'available', layout: SM6_LAYOUT, source: src, file };
  const referenced = { parameter: 'ReferencedTextures[28]', source: '/Game/Flake', file: flake, parameterAssociation: 'ReferencedTexture', parameterIndex: 28 };
  // Another index of the same list must not be picked.
  const other = { parameter: 'ReferencedTextures[27]', source: '/Game/Decoy', file: decoy, parameterAssociation: 'ReferencedTexture', parameterIndex: 27 };
  const d = doc();
  const [row] = await bindMaterialTextures(d, [{ slot: 'Surface', source: src, textures: [other, referenced], compiledMaterial }], dir);
  assert.equal(row.materialState.applied.runtimeBaseColor.samplers, 1);
  const [t] = d.materials[0].extras.studioSurface.baseColor.textures;
  assert.equal(await fs.readFile(path.join(dir, d.images[d.textures[t.index].source].uri), 'utf8'), 'flake');
  assert.deepEqual(row.unresolved, []);
  // Without the exported entry the old refusal stays.
  const [missing] = await bindMaterialTextures(doc(), [{ slot: 'Surface', source: src, textures: [other], compiledMaterial }], dir);
  assert.equal(missing.materialState.applied.runtimeBaseColor, undefined);
  assert.ok(JSON.stringify(missing.materialState.issues).includes('texture-not-a-parameter:Material_Texture2D_0:28'));
 } finally { await fs.rm(dir, { recursive: true, force: true }); }
});
test('a solid-colour texture sample becomes its constant and frees the sampler', async () => {
 const { PNG } = (await import('pngjs')).default;
 const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'sm6-solid-'));
 try {
  const png = (pixels) => { const p = new PNG({ width: 2, height: 1 }); pixels.flat().forEach((v, i) => { p.data[i] = v; }); return PNG.sync.write(p); };
  const solid = path.join(dir, 'Solid.png'), varied = path.join(dir, 'Varied.png');
  await fs.writeFile(solid, png([[255, 183, 0, 255], [255, 183, 0, 255]])); await fs.writeFile(varied, png([[0, 0, 0, 255], [255, 255, 255, 255]]));
  const assembly = `; Output signature:
${[0, 1, 2, 3, 4].map(i => `; SV_Target      ${i}   xyzw      ${i}   TARGET   float   xyzw`).join('\n')}
;
;
; Material_Texture2D_0 texture f32 2d T0 t0 1
; Material_Texture2D_1 texture f32 2d T1 t1 1
define void @MainPS() {
  %1 = call %dx.types.Handle @dx.op.createHandleFromBinding(i32 217, %dx.types.ResBind zeroinitializer, i32 0, i1 false)
  %2 = call %dx.types.Handle @dx.op.createHandleFromBinding(i32 217, %dx.types.ResBind { i32 1, i32 1, i32 0, i8 0 }, i32 1, i1 false)
  %3 = call %dx.types.ResRet.f32 @dx.op.sample.f32(i32 60, %dx.types.Handle %1, %dx.types.Handle %1, float 0.0, float 0.0, float undef, float undef, i32 0, i32 0, i32 undef, float undef)
  %4 = call %dx.types.ResRet.f32 @dx.op.sample.f32(i32 60, %dx.types.Handle %2, %dx.types.Handle %1, float 0.0, float 0.0, float undef, float undef, i32 0, i32 0, i32 undef, float undef)
  %5 = extractvalue %dx.types.ResRet.f32 %3, 1
  %6 = extractvalue %dx.types.ResRet.f32 %4, 0
  call void @dx.op.storeOutput.f32(i32 5, i32 3, i32 0, i8 0, float %5)
  call void @dx.op.storeOutput.f32(i32 5, i32 3, i32 0, i8 1, float %6)
  call void @dx.op.storeOutput.f32(i32 5, i32 3, i32 0, i8 2, float %5)
  ret void
}`;
  const file = path.join(dir, 'compiled.json'), src = '/Game/Master';
  await fs.writeFile(file, JSON.stringify({ layout: SM6_LAYOUT, schemaVersion: 2, source: src, engineVersion: '5.3', shaders: [{ type: 'TBasePassPS', assembly }],
   uniforms: { preshaderData: '', preshaders: [], fields: [], numeric: [], textures: [[{ ParameterInfo: { Name: 'Solid' } }, { ParameterInfo: { Name: 'Varied' }, SamplerSource: 'SSM_Clamp_WorldGroupSettings' }]] } }));
  const textures = [{ parameter: 'Solid', source: '/Game/Solid', file: solid, srgb: false }, { parameter: 'Varied', source: '/Game/Varied', file: varied, srgb: false }];
  const d = doc();
  const [row] = await bindMaterialTextures(d, [{ slot: 'Surface', source: src, textures, compiledMaterial: { status: 'available', layout: SM6_LAYOUT, source: src, file } }], dir);
  assert.equal(row.materialState.applied.runtimeBaseColor.samplers, 1);
  const program = d.materials[0].extras.studioSurface.baseColor.program;
  assert.ok(program.nodes.some(n => n.op === 'constant' && n.value === 183 / 255));
  assert.equal(program.nodes.filter(n => n.op === 'sample').length, 1);
  // The compiled sampler source (shared clamp sampler) overrides the asset addressing (wrap by default).
  const [binding] = d.materials[0].extras.studioSurface.baseColor.textures; const sampler = d.samplers[d.textures[binding.index].sampler];
  assert.deepEqual([sampler.wrapS, sampler.wrapT], [33071, 33071]);
 } finally { await fs.rm(dir, { recursive: true, force: true }); }
});
test('source color spaces and DirectX normal convention are applied without changing another material sharing the image',()=>{
 const root=new THREE.Group(),shared=new THREE.Texture();shared.colorSpace=THREE.SRGBColorSpace;
 const one=new THREE.MeshStandardMaterial({map:shared,normalMap:new THREE.Texture()}),two=new THREE.MeshStandardMaterial({emissiveMap:shared});
 one.userData.studioTextureBindings={map:{srgb:false},normalMap:{srgb:false,normalConvention:'directx'}};two.userData.studioTextureBindings={emissiveMap:{srgb:true}};
 root.add(new THREE.Mesh(new THREE.BufferGeometry(),one),new THREE.Mesh(new THREE.BufferGeometry(),two));applySourceTextureMetadata(root);applySourceTextureMetadata(root);
 assert.equal(one.map.colorSpace,THREE.NoColorSpace);assert.equal(two.emissiveMap.colorSpace,THREE.SRGBColorSpace);assert.equal(one.normalScale.y,-1);assert.equal(one.normalScale.x,1);assert.equal(one.normalMap.colorSpace,THREE.NoColorSpace);
});
