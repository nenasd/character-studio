import {resolveSourceMaterial} from './source-material.mjs';
import {expressionTextures,evaluateExpression,bakeMetalRoughness,bakeOpacity} from './material-bake.mjs';
import path from 'node:path';
const unit=v=>Math.max(0,Math.min(1,v));
// CUE4Parse glTF writer: UnitScale = 0.01 (Unreal units are centimetres, glTF is metres).
const GLTF_METERS_PER_UNREAL_UNIT=0.01;
// Enum values may carry their type prefix (instance overrides). UE5 EBlendMode declares
// BLEND_TranslucentGreyTransmittance as an alias of BLEND_Translucent (same value), so it is read as standard translucency.
const BLEND_ALIASES={BLEND_TranslucentGreyTransmittance:'BLEND_Translucent'};
export function sourceBlendMode(render){const raw=String(render?.blendMode?.value??'').replace(/^EBlendMode::/,'');return {raw:render?.blendMode?.value??null,value:raw?BLEND_ALIASES[raw]??raw:null,alias:BLEND_ALIASES[raw]?raw:null};}
const sourceShadingModel=render=>String(render?.shadingModel?.value??'').replace(/^EMaterialShadingModel::/,'')||null;
export async function applyMaterialSettings(doc,slot,targets,row,output,textureFor){
 const state=resolveSourceMaterial(slot);row.materialState=state;state.applied={};
 if(!slot.materialState)return;
 function numeric(role,inputName){
  const input=state.inputs[inputName];
  if(input?.status==='resolved'&&!expressionTextures(input.expression).size){try{const value=evaluateExpression(input.expression,()=>{throw Error('Unexpected texture');});if(typeof value==='number'&&Number.isFinite(value))return {value,evidence:input.evidence};}catch{}}
  return state.settings[role];
 }
 for(const m of targets){
  m.pbrMetallicRoughness??={};m.extras??={};const pbr=m.pbrMetallicRoughness;
  const render=state.renderState,blend=sourceBlendMode(render).value;
  if(blend==='BLEND_Opaque'){m.alphaMode='OPAQUE';state.applied.alphaMode={value:'OPAQUE',evidence:'source-render-state',source:render.blendMode.source};}
  else if(blend&&!['BLEND_Masked','BLEND_Translucent'].includes(blend))state.issues.push({role:'blendMode',code:'unsupported-blend-mode',value:blend});
  if(typeof render.twoSided?.value==='boolean'){m.doubleSided=render.twoSided.value;state.applied.doubleSided={value:m.doubleSided,evidence:'source-render-state',source:render.twoSided.source};}
  for(const [role,inputName,field] of [['roughness','Roughness','roughnessFactor'],['metallic','Metallic','metallicFactor']]){
   const setting=numeric(role,inputName);if(setting){pbr[field]=unit(setting.value);state.applied[role]={...setting,value:pbr[field]};}
  }
  const tint=state.settings.baseColor;if(tint){pbr.baseColorFactor??=[1,1,1,1];for(let i=0;i<3;i++)pbr.baseColorFactor[i]=unit(tint.value[i]);state.applied.baseColor=tint;}
  const normal=state.settings.normalStrength;if(normal&&m.normalTexture&&normal.value>=0){m.normalTexture.scale=normal.value;state.applied.normalStrength=normal;}
  const color=state.settings.emissiveColor,strength=state.settings.emissiveStrength;
  if(m.emissiveTexture&&(color||strength)){
   const rgb=(color?.value??[1,1,1]).slice(0,3).map(v=>Math.max(0,v)*Math.max(0,strength?.value??1));const hdr=Math.max(1,...rgb);m.emissiveFactor=rgb.map(v=>v/hdr);
   if(hdr>1){m.extensions??={};m.extensions.KHR_materials_emissive_strength={emissiveStrength:hdr};doc.extensionsUsed=[...new Set([...(doc.extensionsUsed??[]),'KHR_materials_emissive_strength'])];}
   state.applied.emissive={color,strength,rgb,evidence:'parameter-alias-approximation'};
  }
  m.extras.studioMaterialState={shadingModel:render.shadingModel?.value??null,alphaFunctionVerified:state.inputs.Opacity?.status==='resolved'||state.inputs.OpacityMask?.status==='resolved',sourceShaderReproduced:false,vertexColorPolicy:'preserve-as-source-data'};
 }
 // Compiled-shader translucent output whose opacity depends on the distance to the scene surface behind
 // the layer: colour must be a material constant and no texture term may be involved (texture-only opacity
 // goes through the opacity bake below). The viewer evaluates the same expression with a depth pre-pass.
 const blendInfo=sourceBlendMode(state.renderState),translucentOutput=slot.materialState.compiledInputs?.TranslucentOutput;let depthApplied=false;
 if(blendInfo.alias)state.applied.blendModeInterpretation={source:blendInfo.alias,as:blendInfo.value,evidence:'ue5-enum-alias'};
 // Compiled-shader translucent output that cannot be baked into a texture (scene depth, vertex attributes
 // or UV expressions): the viewer evaluates the expression per pixel (record version 3). Textures used by
 // the expression are added to the glTF; mesh attributes must exist on every primitive using the slot.
 const viewerEvaluated=translucentOutput?.status==='resolved'&&blendInfo.value==='BLEND_Translucent'&&(translucentOutput.uses?.sceneDepth||translucentOutput.uses?.vertex||translucentOutput.uses?.uvExpressions);
 if(viewerEvaluated)try{
  const prims=(doc.meshes??[]).flatMap(mesh=>mesh.primitives??[]).filter(p=>doc.materials?.[p.material]?.name===slot.slot),textures=[],bySource=new Map(),needs=new Set();
  async function rewrite(e){
   if(!e||typeof e!=='object')return e;
   if(e.kind==='swizzle'&&e.a?.kind==='texture'){
    const ref=e.a.ref;let i=bySource.get(ref.source);if(i===undefined){i=textures.length;bySource.set(ref.source,i);textures.push({index:await textureFor(ref),srgb:ref.srgb!==false,source:ref.source,parameter:ref.parameter??null});}
    const uv=e.a.uv??{x:{kind:'vertexUV',set:0,component:'x'},y:{kind:'vertexUV',set:0,component:'y'}};
    return {kind:'textureSample',texture:i,channel:e.channels,uv:{x:await rewrite(uv.x),y:await rewrite(uv.y)}};
   }
   if(e.kind==='vertexUV')needs.add('TEXCOORD_'+e.set);if(e.kind==='vertexColor')needs.add('COLOR_0');
   const out={...e};for(const k of ['a','b','min','max','condition'])if(e[k])out[k]=await rewrite(e[k]);return out;
  }
  const opacity=await rewrite(translucentOutput.opacity);
  const missing=[...needs].filter(attribute=>!prims.length||prims.some(p=>p.attributes?.[attribute]===undefined));
  if(missing.length)state.issues.push({role:'translucentOutput',code:'opacity-vertex-attribute-missing',attributes:missing});
  else{
   // Colour: a decoded material constant, or (when the colour involves textures) the existing base-colour binding unchanged.
   const color=translucentOutput.color?translucentOutput.color.map(unit):null;
   const record={version:3,color,colorEvidence:color?'compiled-shader-output':'existing-base-color-binding',opacity,textures,attributes:[...needs],metersPerSourceUnit:GLTF_METERS_PER_UNREAL_UNIT,sourceBlendMode:blendInfo.alias??blendInfo.value,evidence:translucentOutput.evidence,uses:translucentOutput.uses,engineGates:translucentOutput.provenance?.engineGates??[],shaderHashes:translucentOutput.provenance?.shaderHashes??[],uvEvidence:'vertex-factory-texcoord-packing-assumed-customized-uv-unverified',fullShaderReproduced:false};
   for(const m of targets){if(color){m.pbrMetallicRoughness.baseColorFactor=[...color,1];delete m.pbrMetallicRoughness.baseColorTexture;}m.alphaMode='BLEND';m.extras.studioDepthFade=record;}
   state.applied.depthFade={...record,engineGates:record.engineGates.length,opacity:'expression',textures:textures.length};depthApplied=true;
  }
 }catch(error){state.issues.push({role:'translucentOutput',code:'viewer-opacity-preparation-failed',detail:error.message});}
 const blend=depthApplied?null:blendInfo.value;
 if(['BLEND_Masked','BLEND_Translucent'].includes(blend)){
  const alpha=state.inputs[blend==='BLEND_Masked'?'OpacityMask':'Opacity'];
  if(alpha?.status!=='resolved'){
   state.issues.push({role:'opacity',code:'alpha-function-unresolved-render-state-deferred',sourceBlendMode:blend});
   if(blend==='BLEND_Masked'&&slot.materialState.compiledInputs?.MaskOutput?.status==='resolved')state.issues.push({role:'opacityMask',code:'compiled-mask-needs-viewer-evaluation-not-applied',uses:slot.materialState.compiledInputs.MaskOutput.uses});
   // A colorless unlit translucent layer cannot be represented by glTF's opaque white default.
   // Suppress that invented placeholder only; this is not recovered opacity or a reproduced effect.
   if(blend==='BLEND_Translucent'&&sourceShadingModel(state.renderState)==='MSM_Unlit')for(const m of targets){
    if(m.pbrMetallicRoughness.baseColorTexture||m.emissiveTexture||m.emissiveFactor?.some(v=>v!==0)||state.inputs.BaseColor?.status==='resolved'||state.settings.baseColor||state.inputs.EmissiveColor?.status==='resolved')continue;
    m.extras.studioPreviewPass={version:1,mode:'suppress-opaque-placeholder',status:'unresolved',sourceBlendMode:blend,sourceShadingModel:'MSM_Unlit',basis:'unrecovered-translucent-rgba-without-color-input'};
    state.issues.push({role:'translucentSurface',code:'unresolved-transparent-placeholder-not-rendered',sourceEffectReproduced:false});
   }
  }
  else try{
   for(const ref of expressionTextures(alpha.expression).values())if(doc.meshes?.some(mesh=>mesh.primitives?.some(p=>doc.materials?.[p.material]?.name===slot.slot&&p.attributes?.[`TEXCOORD_${ref.texCoord??0}`]===undefined)))throw Error('Source opacity UV set is not present on the mesh');
   const texture=doc.textures[targets[0].pbrMetallicRoughness.baseColorTexture?.index],image=doc.images[texture?.source],meta=targets[0].extras.studioTextureBindings?.map;let base;
   if(texture){if(!image?.uri||image.uri.startsWith('data:'))throw Error('Embedded color image alpha composition is unsupported');const file=path.resolve(output,image.uri);if(!file.startsWith(path.resolve(output)+path.sep))throw Error('Color texture escaped output directory');const sampler=doc.samplers[texture.sampler]??{};const address=v=>({10497:'TA_Wrap',33071:'TA_Clamp',33648:'TA_Mirror'}[v]??'TA_Wrap');base={file,source:meta?.source??image.uri,srgb:meta?.srgb??true,texCoord:targets[0].pbrMetallicRoughness.baseColorTexture.texCoord??0,wrapS:address(sampler.wrapS),wrapT:address(sampler.wrapT)};}
   const derived=await bakeOpacity(alpha.expression,base,output),index=await textureFor(derived);
   for(const m of targets){m.pbrMetallicRoughness.baseColorTexture={index,...(derived.texCoord?{texCoord:derived.texCoord}:{})};m.pbrMetallicRoughness.baseColorFactor??=[1,1,1,1];m.pbrMetallicRoughness.baseColorFactor[3]=1;m.alphaMode=blend==='BLEND_Masked'?'MASK':'BLEND';if(m.alphaMode==='MASK')m.alphaCutoff=unit(Number.isFinite(alpha.cutoff)?alpha.cutoff:state.renderState.alphaCutoff?.value??.3333);}
   state.applied.alphaMode={value:targets[0].alphaMode,evidence:'source-render-state-and-alpha-graph'};if(targets[0].alphaMode==='MASK')state.applied.alphaCutoff={value:targets[0].alphaCutoff,evidence:Number.isFinite(alpha.cutoff)?'compiled-clip-and-render-state':'source-render-state'};
   if(alpha.provenance?.sampleBias?.length)state.issues.push({role:'opacityMask',code:'compiled-mask-sample-bias-not-reproduced',sampleBias:alpha.provenance.sampleBias});
   if(alpha.provenance?.excludedStages?.length)state.applied.opacityMaskExcludedStages=alpha.provenance.excludedStages;
   state.applied.opacityGraph={evidence:alpha.evidence??'source-input-graph',width:derived.width,height:derived.height};
  }catch(error){state.issues.push({role:'opacity',code:'alpha-bake-failed-render-state-deferred',detail:error.message});}
 }
 const metal=state.inputs.Metallic,rough=state.inputs.Roughness;
 const mapMetal=metal?.status==='resolved'&&expressionTextures(metal.expression).size>0,mapRough=rough?.status==='resolved'&&expressionTextures(rough.expression).size>0;
 if(mapMetal||mapRough){
  const met=mapMetal?metal.expression:{kind:'constant',value:1},rou=mapRough?rough.expression:{kind:'constant',value:1};
  try{
   for(const ref of [...expressionTextures(met).values(),...expressionTextures(rou).values()])if(doc.meshes?.some(mesh=>mesh.primitives?.some(p=>doc.materials?.[p.material]?.name===slot.slot&&p.attributes?.[`TEXCOORD_${ref.texCoord??0}`]===undefined)))throw Error('Source mask UV set is not present on the mesh');
   const derived=await bakeMetalRoughness(met,rou,output),index=await textureFor(derived);
   const sources=[...new Set([...expressionTextures(met).keys(),...expressionTextures(rou).keys()])];
   for(const m of targets){const pbr=m.pbrMetallicRoughness;pbr.metallicRoughnessTexture={index,...(derived.texCoord?{texCoord:derived.texCoord}:{})};if(mapMetal)pbr.metallicFactor=1;if(mapRough)pbr.roughnessFactor=1;m.extras.studioTextureBindings??={};for(const property of ['metalnessMap','roughnessMap'])m.extras.studioTextureBindings[property]={srgb:false,source:derived.source,sourceTextures:sources,evidence:(property==='metalnessMap'?metal:rough)?.evidence??'unchanged-factor',channels:property==='metalnessMap'?'b':'g'};}
   const evidence=[mapMetal&&metal.evidence,mapRough&&rough.evidence].filter(Boolean);
   state.applied.metallicRoughness={evidence:evidence.includes('compiled-material-input')?'compiled-material-input':evidence.includes('compiled-shader-output')?'compiled-shader-output':'source-input-graph',metallic:!!mapMetal,roughness:!!mapRough,sources,width:derived.width,height:derived.height,texCoord:derived.texCoord,uvTransformVerified:derived.uvTransformVerified,samplingEvidence:derived.samplingEvidence};
  }catch(error){state.issues.push({role:'metallicRoughness',code:'graph-bake-failed',detail:error.message});}
 }
}
