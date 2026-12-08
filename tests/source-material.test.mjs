import {test} from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs/promises';import os from 'node:os';import path from 'node:path';import pngjs from 'pngjs';
import {resolveSourceMaterial} from '../tools/source-material.mjs';import {bindMaterialTextures} from '../tools/material-textures.mjs';import {bakeMetalRoughness} from '../tools/material-bake.mjs';
const {PNG}=pngjs;
const link=(name,channel)=>({ExpressionName:name,...(channel?{Mask:1,['Mask'+channel]:1}:{})});
const node=(op,properties)=>({op:'MaterialExpression'+op,properties});
const doc=()=>({materials:[{name:'Surface',pbrMetallicRoughness:{roughnessFactor:.8,metallicFactor:0}}],meshes:[{primitives:[{material:0,attributes:{TEXCOORD_0:0}}]}]});
test('original input masks and arithmetic bake arbitrary named source channels into glTF roughness G / metallic B',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'source-mtl-'));try{
  const image=new PNG({width:1,height:1});image.data.set([51,102,204,255]);const file=path.join(dir,'opaque-id.png');await fs.writeFile(file,PNG.sync.write(image));
  const slot={slot:'Surface',source:'Materials/Child',textures:[{parameter:'PayloadX',source:'Assets/UnrelatedId',file,srgb:false}],materialState:{parameters:[{name:'Adjustment',value:.5,association:'GlobalParameter'}],inputs:{Metallic:link('Sample','B'),Roughness:link('Invert')},nodes:{Sample:node('TextureSampleParameter2D',{ParameterName:'PayloadX'}),Factor:node('ScalarParameter',{ParameterName:'Adjustment'}),Product:node('Multiply',{A:link('Sample','R'),B:link('Factor')}),Invert:node('OneMinus',{Input:link('Product')})}}};
  const d=doc(),[row]=await bindMaterialTextures(d,[slot],dir);assert.equal(row.materialState.applied.metallicRoughness.evidence,'source-input-graph');assert.equal(d.materials[0].pbrMetallicRoughness.metallicFactor,1);assert.equal(d.materials[0].pbrMetallicRoughness.roughnessFactor,1);
  const texture=d.textures[d.materials[0].pbrMetallicRoughness.metallicRoughnessTexture.index],result=PNG.sync.read(await fs.readFile(path.join(dir,d.images[texture.source].uri)));assert.equal(result.data[1],230);assert.equal(result.data[2],204);
  assert.equal(row.unresolved[0].reason,'remaining-mask-channels-not-established');
 }finally{await fs.rm(dir,{recursive:true,force:true});}
});
test('missing operations do not become stored fallback constants or inferred packed channel layouts',()=>{
 const resolved=resolveSourceMaterial({materialState:{parameters:[{name:'Roughness_power',value:3,association:'GlobalParameter'}],inputs:{Roughness:{ExpressionName:'MissingMultiply',UseConstant:false,Constant:.8}},nodes:{}}});
 assert.equal(resolved.inputs.Roughness.status,'unresolved');assert.equal(resolved.inputs.Roughness.code,'expression-not-retained');assert.equal(resolved.settings.roughness,undefined);
 const cyclic=resolveSourceMaterial({materialState:{inputs:{Metallic:link('Loop')},nodes:{Loop:node('OneMinus',{Input:link('Loop')})}}});assert.equal(cyclic.inputs.Metallic.code,'cyclic-or-deep-expression');
});
test('source render flags and approximate parameter values preserve RGB tint alpha independence and HDR emission',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'material-state-'));try{
  const image=new PNG({width:1,height:1});image.data.fill(255);const file=path.join(dir,'pixels.png');await fs.writeFile(file,PNG.sync.write(image));
  const slot={slot:'Surface',source:'M',textures:[{parameter:'glow',source:'T',file}],materialState:{inputs:{OpacityMask:{UseConstant:true,Constant:1}},parameters:[{name:'BaseColorTint',value:[.2,.3,.4,0],association:'GlobalParameter'},{name:'glow_col',value:[.1,.2,1,0],association:'GlobalParameter'},{name:'glow_level',value:50,association:'GlobalParameter'}],renderState:{blendMode:{value:'BLEND_Masked',source:'Parent'},twoSided:{value:true,source:'Parent'},alphaCutoff:{value:.33}}}};
  const d=doc();await bindMaterialTextures(d,[slot],dir);const m=d.materials[0];assert.deepEqual(m.pbrMetallicRoughness.baseColorFactor,[.2,.3,.4,1]);assert.equal(m.alphaMode,'MASK');assert.equal(m.alphaCutoff,.33);assert.equal(m.doubleSided,true);assert.deepEqual(m.emissiveFactor,[.1,.2,1]);assert.equal(m.extensions.KHR_materials_emissive_strength.emissiveStrength,50);assert.ok(d.extensionsUsed.includes('KHR_materials_emissive_strength'));assert.equal(m.extras.studioMaterialState.sourceShaderReproduced,false);
 }finally{await fs.rm(dir,{recursive:true,force:true});}
});
test('different source UV sets are rejected before baking',async()=>{
 const a={kind:'texture',ref:{source:'A',texCoord:0,file:'unused'}},b={kind:'texture',ref:{source:'B',texCoord:1,file:'unused'}};
 await assert.rejects(bakeMetalRoughness(a,b,'.'),/different source UV/);
});
test('a source translucent flag without its alpha function does not consume unrelated color alpha or hide geometry',async()=>{
 const d=doc(),[row]=await bindMaterialTextures(d,[{slot:'Surface',source:'M',textures:[],materialState:{renderState:{blendMode:{value:'BLEND_Translucent'},twoSided:{value:true}},parameters:[{name:'alpha_int',value:0,association:'GlobalParameter'}]}}],'.');assert.notEqual(d.materials[0].alphaMode,'BLEND');assert.equal(d.materials[0].pbrMetallicRoughness.baseColorFactor,undefined);assert.ok(row.materialState.issues.some(i=>i.code==='alpha-function-unresolved-render-state-deferred'));
});
test('retained streaming metadata can establish a UV channel while unresolved coordinate transforms remain explicit',()=>{
 const resolved=resolveSourceMaterial({textures:[{parameter:'Payload',source:'InstanceTexture',file:'unused'}],materialState:{textureCoordinates:[{source:'Parent',textureName:'DefaultSample',texCoord:0,samplingScale:1}],inputs:{Metallic:link('Sample','B')},nodes:{Sample:{...node('TextureSampleParameter2D',{ParameterName:'Payload',Texture:{ObjectName:"Texture2D'DefaultSample'"},Coordinates:link('MissingUVTransform')}),source:'Parent'}}}});
 assert.equal(resolved.inputs.Metallic.status,'resolved');assert.equal(resolved.inputs.Metallic.expression.channels,'b');assert.equal(resolved.inputs.Metallic.expression.a.ref.uvEvidence,'source-streaming-channel');assert.equal(resolved.inputs.Metallic.expression.a.ref.uvTransformVerified,false);
});
test('individual material pins are not treated as active when the original material uses an unresolved attributes path',()=>{
 const state=resolveSourceMaterial({materialState:{renderState:{useMaterialAttributes:{value:true}},inputs:{Metallic:{UseConstant:true,Constant:1}}}});assert.equal(state.inputs.Metallic.status,'unresolved');assert.equal(state.inputs.Metallic.code,'material-attributes-path-not-resolved');
});
