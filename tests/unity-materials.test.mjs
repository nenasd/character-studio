import {test} from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs/promises';import path from 'node:path';import os from 'node:os';import pngjs from 'pngjs';
import {applyUnityMaterials,prepareUnityMaterials} from '../tools/unity-materials.mjs';

test('same source image preserves different sampler contracts in albedo and normal slots',async()=>fixture(async dir=>{
 const image=new pngjs.PNG({width:1,height:1});image.data.set([128,128,255,255]);await fs.writeFile(path.join(dir,'source.png'),pngjs.PNG.sync.write(image));const m=material();m.textures=[{parameter:'_MainTex',source:{id:1},file:'source.png',wrapS:33071,wrapT:33071,magFilter:9728,minFilter:9984},{parameter:'_BumpMap',source:{id:1},file:'source.png',wrapS:10497,wrapT:10497,magFilter:9729,minFilter:9987}];const d=document();await applyUnityMaterials(d,snapshot(m),dir);const samplers=[d.materials[0].pbrMetallicRoughness.baseColorTexture,d.materials[0].normalTexture].map(t=>d.samplers[d.textures[t.index].sampler]);assert.deepEqual(samplers.map(s=>s.wrapS),[33071,10497]);assert.deepEqual(samplers.map(s=>s.magFilter),[9728,9729]);
}));
const material=(shader='Standard')=>({slot:'surface',source:{cab:'mat',pathId:'1'},shader:{name:shader},floats:{},ints:{},colors:{},textures:[]});
const document=()=>({asset:{version:'2.0'},materials:[{name:'surface',pbrMetallicRoughness:{metallicFactor:0,roughnessFactor:.8}}]});
const snapshot=m=>({schemaVersion:1,engine:'unity',materials:[m]});
test('verified linear albedo and independent filters survive a shared image and identical wrap modes',async()=>fixture(async dir=>{
 const image=new pngjs.PNG({width:1,height:1});image.data.set([128,128,255,255]);await fs.writeFile(path.join(dir,'source.png'),pngjs.PNG.sync.write(image));
 const header=filter=>({status:'verified',srgb:false,colorSpace:0,format:'RGBA32',settings:{m_FilterMode:filter,m_MipBias:0,m_WrapU:1,m_WrapV:1,m_WrapW:1},evidence:'fixture'}),m=material();m.textures=[{parameter:'_MainTex',source:{id:1},file:'source.png',header:header(0)},{parameter:'_BumpMap',source:{id:1},file:'source.png',header:header(2)}];
 const d=document();await applyUnityMaterials(d,snapshot(m),dir);const out=d.materials[0];assert.equal(out.extras.studioTextureBindings.map.srgb,false);assert.equal(out.extras.studioTextureBindings.map.evidence,'serialized-texture-prefix-color-space-and-identity');assert.notEqual(out.pbrMetallicRoughness.baseColorTexture.index,out.normalTexture.index);assert.deepEqual(d.samplers.map(s=>s.magFilter),[9728,9729]);assert.deepEqual(d.samplers.map(s=>s.wrapS),[33071,33071]);
}));
async function fixture(fn){const dir=await fs.mkdtemp(path.join(os.tmpdir(),'unity-material-'));try{await fn(dir);}finally{await fs.rm(dir,{force:true,recursive:true});}}
test('Unity Standard metallic R and smoothness A are converted to glTF B and inverse G without using RGB alpha as opacity',async()=>fixture(async dir=>{
 const p=new pngjs.PNG({width:2,height:1});p.data.set([64,10,20,128,192,30,40,255]);await fs.writeFile(path.join(dir,'mask.png'),pngjs.PNG.sync.write(p));
 const m=material();m.floats={_Metallic:.1,_GlossMapScale:.5,_Mode:0};m.textures=[{parameter:'_MetallicGlossMap',source:{cab:'tex',pathId:'2'},file:'mask.png',scale:[1,1],offset:[0,0],referencePresent:true}];
 const d=document(),audit=await applyUnityMaterials(d,snapshot(m),dir),out=d.materials[0],uri=d.images[d.textures[out.pbrMetallicRoughness.metallicRoughnessTexture.index].source].uri;
 const baked=pngjs.PNG.sync.read(await fs.readFile(path.join(dir,uri)));assert.equal(baked.data[2],64);assert.equal(baked.data[6],192);assert.equal(baked.data[1],191);assert.equal(baked.data[5],128);assert.equal(out.alphaMode,'OPAQUE');assert.equal(audit.summary.standard,1);
}));
test('URP uses source BaseMap scale/offset with flipped V and keeps alpha clip and cutoff',async()=>fixture(async dir=>{
 const p=new pngjs.PNG({width:1,height:1});p.data.set([255,0,0,128]);await fs.writeFile(path.join(dir,'color.png'),pngjs.PNG.sync.write(p));
 const m=material('Universal Render Pipeline/Lit');m.floats={_Smoothness:.2,_Metallic:.3,_AlphaClip:1,_Cutoff:.42,_Cull:0};m.textures=[{parameter:'_BaseMap',source:{cab:'x',pathId:'1'},file:'color.png',scale:[2,3],offset:[.1,.2]}];
 const d=document();await applyUnityMaterials(d,snapshot(m),dir);const out=d.materials[0];assert.deepEqual(out.pbrMetallicRoughness.baseColorTexture.extensions.KHR_texture_transform,{scale:[2,3],offset:[.1,-2.2]});assert.equal(out.alphaMode,'MASK');assert.equal(out.alphaCutoff,.42);assert.equal(out.doubleSided,true);assert.equal(out.pbrMetallicRoughness.roughnessFactor,.8);
}));
test('custom shaders sharing Unity property names do not become all-metal or transparent; original masks remain unresolved',async()=>fixture(async dir=>{
 const m=material('AnyVendor/AnyShader');m.floats={_Metallic:1,_Glossiness:1,_RenderType:2};const d=document();const a=await applyUnityMaterials(d,snapshot(m),dir);assert.equal(d.materials[0].pbrMetallicRoughness.metallicFactor,0);assert.equal(d.materials[0].alphaMode,undefined);assert.ok(a.materials[0].issues.some(x=>x.code==='custom-alpha-function-unresolved-mode-preserved'));
}));
test('toon approximation follows source shader palette features and records stages 4/5 as unreproduced',async()=>fixture(async dir=>{
 const p=new pngjs.PNG({width:1,height:1});p.data.set([200,100,50,0]);await fs.writeFile(path.join(dir,'color.png'),pngjs.PNG.sync.write(p));const m=material('Vendor/Unfamiliar');m.colors={_ShadowColor:[.5,.6,.7,1],_ShallowColor:[1,1,1,1]};m.textures=[{parameter:'_MainTex',source:{cab:'x',pathId:'1'},file:'color.png'}];const d=document(),a=await applyUnityMaterials(d,snapshot(m),dir);assert.equal(d.materials[0].extras.studioSurface.toon.model,'source-palette-banded-lighting-approximation');assert.equal(a.summary.toonApproximated,1);assert.equal(a.sourceShaderReproduced,false);assert.equal(d.materials[0].alphaMode,undefined);
 await fs.writeFile(path.join(dir,'unity-material-source.json'),JSON.stringify(snapshot(m)));const sidecar=await prepareUnityMaterials(dir,{model:'character.fbx'});assert.equal(sidecar.file,'unity-materials.gltf');
}));
test('duplicate material names and texture paths outside the extraction are rejected',async()=>fixture(async dir=>{
 const m=material(),d=document(),s=snapshot(m);s.materials.push({...m,source:{cab:'another',pathId:'1'}});const a=await applyUnityMaterials(d,s,dir);assert.equal(a.materials[0].issues[0].code,'missing-or-ambiguous-material-identity');m.textures=[{parameter:'_MainTex',source:'id',file:'../escape.png'}];await assert.rejects(applyUnityMaterials(document(),snapshot(m),dir),/escaped/);
}));
test('albedo alpha used for smoothness never becomes transparency in Standard cutout mode',async()=>fixture(async dir=>{
 const p=new pngjs.PNG({width:1,height:1});p.data.set([100,150,200,20]);await fs.writeFile(path.join(dir,'color.png'),pngjs.PNG.sync.write(p));const m=material();m.floats={_Mode:1,_SmoothnessTextureChannel:1};m.colors={_Color:[1,1,1,.7]};m.textures=[{parameter:'_MainTex',source:{cab:'x',pathId:'1'},file:'color.png'}];const d=document();await applyUnityMaterials(d,snapshot(m),dir);const out=d.materials[0],uri=d.images[d.textures[out.pbrMetallicRoughness.baseColorTexture.index].source].uri,actual=pngjs.PNG.sync.read(await fs.readFile(path.join(dir,uri)));assert.equal(actual.data[3],255);assert.equal(out.pbrMetallicRoughness.baseColorFactor[3],.7);assert.equal(out.alphaMode,'MASK');
}));
