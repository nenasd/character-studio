import fs from 'node:fs/promises';
import path from 'node:path';
import {bakeMetalRoughness,bakeOpacity} from './material-bake.mjs';
import {applyUnityCompiledInputs} from './unity-material-inputs.mjs';
import {unityTextureEvidence} from './unity-texture-evidence.mjs';
import {unityOutlinePlan,installUnityOutline} from './unity-outline.mjs';
import {compiledBaseUvTransform,compiledBlendState} from './unity-vertex-uv.mjs';

const clamp=v=>Math.max(0,Math.min(1,v));
const linear=v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4;
const constant=value=>({kind:'constant',value});
const product=(a,b)=>({kind:'multiply',a,b});
const invert=a=>({kind:'subtract',a:constant(1),b:a});
const channel=(ref,channels)=>({kind:'swizzle',a:{kind:'texture',ref},channels});
const standardShaders=new Set(['Standard','Universal Render Pipeline/Lit']);

// The same source schema is produced by the general Unity worker and the
// specialized container loader. No game/character/texture filename rules.
export async function applyUnityMaterials(doc,snapshot,output){
 if(snapshot.schemaVersion!==1||snapshot.engine!=='unity')throw Error('Unsupported Unity material snapshot');
 doc.materials??=[];doc.images??=[];doc.textures??=[];doc.samplers??=[];
 const rows=[],images=new Map(),used=new Set(),root=path.resolve(output);
 snapshot={...snapshot,materials:snapshot.materials.map(m=>({...m,textures:(m.textures??[]).map(unityTextureEvidence)}))};
 const extension=name=>{doc.extensionsUsed=[...new Set([...(doc.extensionsUsed??[]),name])];};
 async function texture(ref,{data=false,transform=true,sourceTransform=ref}={}){
  if(!ref?.file||!ref.source)throw Error('Original Unity texture reference is unavailable');
  const file=path.resolve(root,ref.file);if(!file.startsWith(root+path.sep))throw Error('Unity texture path escaped output');
  await fs.access(file);
  const address=v=>({TA_Wrap:10497,TA_Clamp:33071,TA_Mirror:33648})[v]??v??10497;
  const mag=ref.magFilter??(ref.filterMode===0?9728:[1,2].includes(ref.filterMode)?9729:null),min=ref.minFilter??[9984,9985,9987][ref.filterMode],sampler={wrapS:address(ref.wrapS),wrapT:address(ref.wrapT),...(mag?{magFilter:mag}:{}),...(min?{minFilter:min}:{})},source=JSON.stringify(ref.source),key=source+':'+ref.file+':'+JSON.stringify(sampler);
  let index=images.get(key);if(index===undefined){const image=doc.images.push({uri:path.relative(root,file).split(path.sep).join('/')})-1;index=doc.textures.push({source:image,sampler:doc.samplers.push(sampler)-1})-1;images.set(key,index);}
  const info={index};const scale=sourceTransform.scale??[1,1],offset=sourceTransform.offset??[0,0];
  if(![...scale,...offset].every(Number.isFinite))throw Error('Invalid Unity texture transform');
  // Exported vertex V is 1-UnityV. Conjugate Unity scale/offset accordingly.
  const gltfOffset=[offset[0],1-scale[1]-offset[1]];
  if(transform&&([...scale].some(v=>v!==1)||gltfOffset.some(v=>v!==0))){extension('KHR_texture_transform');info.extensions={KHR_texture_transform:{scale,offset:gltfOffset}};}
  return {info,binding:{source,parameter:ref.parameter,srgb:ref.colorSpaceVerified===true?ref.srgb===true:!data,evidence:ref.colorSpaceVerified===true?'serialized-texture-prefix-color-space-and-identity':'serialized-pptr-and-converter-identity'},file};
 }
 for(const m of doc.materials){
  const matches=snapshot.materials.filter(s=>s.slot===m.name),row={slot:m.name,source:matches[0]?.source,shader:matches[0]?.shader,applied:{},issues:[]};rows.push(row);
  if(matches.length!==1){row.issues.push({code:'missing-or-ambiguous-material-identity'});continue;}
  const s=matches[0],f={...s.floats,...s.ints},colors=s.colors??{},known=standardShaders.has(s.shader?.name),urp=s.shader?.name==='Universal Render Pipeline/Lit';
  const refs=s.textures??[],bound=new Set();
  function find(names){const candidates=refs.filter(t=>names.includes(t.parameter)&&t.referencePresent!==false);if(candidates.length>1&&new Set(candidates.map(t=>JSON.stringify(t.source))).size>1){row.issues.push({code:'ambiguous-texture-role',parameters:names});return null;}return candidates.find(t=>t.file&&t.source)??null;}
  let blendState=null;
  let base=find(known?[urp?'_BaseMap':'_MainTex']:['_BaseMap','_MainTex','_BaseColorMap','_AlbedoMap']);
  // A compiled vertex program may sample the base texture through a constant
  // affine copy of TEXCOORD0 (e.g. one half of an atlas). Applied only with an
  // identity TexEnv transform and a proof agreed by every surface program.
  if(base&&(base.scale??[1,1]).every(v=>v===1)&&(base.offset??[0,0]).every(v=>v===0)&&s.shader?.compiled?.vertex?.status==='available'){
   const uv=await compiledBaseUvTransform(s,root,base.parameter);
   if(uv.status==='verified'){blendState=await compiledBlendState(s,root,base.parameter,uv.transform);base={...base,scale:uv.transform.scale,offset:uv.transform.offset};row.applied.compiledBaseUv={parameter:uv.parameter,scale:uv.transform.scale,offset:uv.transform.offset,passes:uv.passes,programs:uv.programs,evidence:uv.evidence,scope:uv.scope};}
   else if(uv.status==='unverified')row.issues.push({code:'compiled-base-uv-unverified',reason:uv.reason});
  }
  m.extras??={};m.extras.studioTextureBindings??={};m.pbrMetallicRoughness??={};const pbr=m.pbrMetallicRoughness,bindings=m.extras.studioTextureBindings;
  if(base){const t=await texture(base);pbr.baseColorTexture=t.info;bindings.map=t.binding;bound.add(base.parameter);row.applied.baseColorTexture={...t.binding,width:base.width,height:base.height,scale:base.scale,offset:base.offset};}
  // Optional source state: the same base texture's alternate atlas region mixed by a
  // material scalar through a mask (proven from compiled code). Default stays the
  // serialized value; the viewer exposes it as an opt-in state, never as a part swap.
  if(base&&blendState?.status==='verified'){const maskRef=refs.find(t=>t.parameter===blendState.mask.parameter&&t.file&&t.source&&t.referencePresent!==false);
   if(maskRef){const mt=await texture(maskRef,{data:true,transform:false});m.extras.studioStateBlend={version:1,kind:'masked-two-state-base-texture',parameter:blendState.parameter,sourceValue:blendState.sourceValue,range:[Math.min(0,blendState.sourceValue),Math.max(blendState.fullyAlternateAt,blendState.sourceValue)],gain:blendState.gain,alternateUv:{scale:blendState.alternate.uvScale,offset:blendState.alternate.uvOffset},mask:{texture:{index:mt.info.index},channel:blendState.mask.channel,uvScale:blendState.mask.uvScale,uvOffset:blendState.mask.uvOffset},alphaCutoff:blendState.alphaCutoff,passAlphaCutoffs:blendState.passAlphaCutoffs,uvConvention:'gltf',evidence:blendState.evidence,programs:blendState.programs};bindings.studioStateMask=mt.binding;
    const cutoffApplied=blendState.alphaCutoff!==null&&(!m.alphaMode||m.alphaMode==='OPAQUE');if(cutoffApplied){m.alphaMode='MASK';m.alphaCutoff=blendState.alphaCutoff;}
    row.applied.stateBlend={alphaCutoffApplied:cutoffApplied,parameter:blendState.parameter,sourceValue:blendState.sourceValue,mask:blendState.mask,gain:blendState.gain,alphaCutoff:blendState.alphaCutoff,passAlphaCutoffs:blendState.passAlphaCutoffs,alphaCoverageApproximation:blendState.alphaCoverageApproximation,programs:blendState.programs,evidence:blendState.evidence};}
   else row.issues.push({code:'compiled-state-mask-texture-unavailable',parameter:blendState.mask.parameter});}
  const tint=colors[urp?'_BaseColor':'_Color'];
  if(tint?.length===4&&tint.every(v=>Number.isFinite(v)&&v>=0)){pbr.baseColorFactor=[...tint.slice(0,3).map(linear),known?clamp(tint[3]):1];row.applied.color={parameter:urp?'_BaseColor':'_Color',value:pbr.baseColorFactor,evidence:known?'unity-standard-contract':'parameter-alias-approximation'};}
  // Custom shaders may expose identically named globals gated by packed IDs.
  // Never make a whole character metallic because it stores _Metallic=1.
  if(known){
   if(urp&&f._WorkflowMode===0){row.issues.push({code:'specular-workflow-not-converted'});pbr.metallicFactor=0;}
   else{
    const mask=find(['_MetallicGlossMap']),alphaFromAlbedo=f._SmoothnessTextureChannel===1;
    const smoothScale=clamp(urp?(f._Smoothness??.5):(f._GlossMapScale??1));
    const reference=async ref=>{const t=await texture(ref,{data:true,transform:false});const st=base??ref;return {file:t.file,source:JSON.stringify(ref.source),srgb:false,texCoord:0,uvScale:st.scale??[1,1],uvOffset:[st.offset?.[0]??0,1-(st.scale?.[1]??1)-(st.offset?.[1]??0)],uvTransformVerified:true};};
    const met=mask?channel(await reference(mask),'r'):constant(clamp(f._Metallic??0));
    const smoothRef=alphaFromAlbedo?base:mask;
    const smooth=smoothRef?product(channel(await reference(smoothRef),'a'),constant(smoothScale)):constant(clamp(urp?(f._Smoothness??.5):(f._Glossiness??.5)));
    if(mask||smoothRef){const baked=await bakeMetalRoughness(met,invert(smooth),root),t=await texture({file:path.relative(root,baked.file),source:baked.source},{data:true,transform:false});pbr.metallicRoughnessTexture=t.info;pbr.metallicFactor=1;pbr.roughnessFactor=1;bindings.metalnessMap={...t.binding,srgb:false};bindings.roughnessMap={...t.binding,srgb:false};row.applied.metallicRoughness={evidence:'unity-standard-contract',width:baked.width,height:baked.height,metallicSource:mask?.source??null,smoothnessSource:smoothRef?.source??null,formula:'metal=map.r or scalar; roughness=1-smoothness',albedoAlphaSmoothness:alphaFromAlbedo};if(mask)bound.add(mask.parameter);}
    else{pbr.metallicFactor=met.value;pbr.roughnessFactor=1-smooth.value;row.applied.metallicRoughness={evidence:'unity-standard-contract',metallic:pbr.metallicFactor,roughness:pbr.roughnessFactor};}
   }
   const normal=find(['_BumpMap']);if(normal){const t=await texture(normal,{data:true,sourceTransform:base??normal});m.normalTexture={...t.info,scale:f._BumpScale??1};bindings.normalMap={...t.binding,normalConvention:'opengl'};bound.add(normal.parameter);row.applied.normal={evidence:'unity-standard-contract',source:normal.source};}
   const emission=find(['_EmissionMap']);if(emission){const t=await texture(emission,{sourceTransform:base??emission});m.emissiveTexture=t.info;bindings.emissiveMap=t.binding;bound.add(emission.parameter);}
   if(colors._EmissionColor){const rgb=colors._EmissionColor.slice(0,3).map(v=>Math.max(0,linear(v))),strength=Math.max(1,...rgb);m.emissiveFactor=rgb.map(v=>v/strength);if(strength>1){extension('KHR_materials_emissive_strength');m.extensions??={};m.extensions.KHR_materials_emissive_strength={emissiveStrength:strength};}}
   const cut=urp?f._AlphaClip===1:f._Mode===1,blend=urp?f._Surface===1:[2,3].includes(f._Mode);
   m.alphaMode=cut?'MASK':blend?'BLEND':'OPAQUE';if(cut)m.alphaCutoff=clamp(f._Cutoff??.5);
   if(f._SmoothnessTextureChannel===1&&base&&(cut||blend)){
    const original=await texture(base),baked=await bakeOpacity(constant(1),{file:original.file,source:JSON.stringify(base.source),srgb:true},root);
    const t=await texture({...base,file:path.relative(root,baked.file),source:baked.source});pbr.baseColorTexture=t.info;
    row.applied.alphaSource={evidence:'unity-standard-contract',value:'color-factor-only-albedo-alpha-is-smoothness'};
   }
   row.applied.opacity={evidence:'unity-standard-contract',mode:m.alphaMode,cutoff:m.alphaCutoff??null};
  }else{
   row.issues.push({code:'custom-shader-packed-inputs-unresolved',parameters:['_Metallic','_Glossiness'].filter(k=>k in f)});
   if(f._AlphaClip===1||f._RenderType>0||f._DstBlend>0)row.issues.push({code:'custom-alpha-function-unresolved-mode-preserved'});
   // A light-responsive viewer approximation selected by shader features,
   // never a character name. Region-specific masks and effects stay deferred.
   const shadow=colors._ShadowColor,shallow=colors._ShallowColor;
   if(base&&shadow?.length===4&&shallow?.length===4&&[...shadow,...shallow].every(v=>Number.isFinite(v)&&v>=0)){
    m.extras.studioSurface={version:1,toon:{model:'source-palette-banded-lighting-approximation',shadow:shadow.slice(0,3).map(linear),light:shallow.slice(0,3).map(linear)}};
    row.applied.toon={evidence:'source-palette-viewer-approximation',originalShader:s.shader?.name,shadow:shadow.slice(0,3),light:shallow.slice(0,3),fullShaderReproduced:false};
    row.issues.push({code:'skin-hair-region-masks-and-custom-light-functions-deferred'});
   }
   // Front-culled source outline pass -> optional viewer approximation.
   // Fail-soft: an outline planning error leaves the material exactly as before.
   try{const outline=unityOutlinePlan(s);
    if(outline){const region=find(['_OtherDataTex']);await installUnityOutline(m,row,outline,region?{ref:region,base}:null,texture);}}
   catch(error){if(m.extras)delete m.extras.studioOutline;delete row.outlinePreview;row.issues.push({code:'source-outline-plan-failed',reason:String(error?.message??error).slice(0,300)});}
  }
  if([0,1,2].includes(f._Cull)){m.doubleSided=f._Cull===0;row.applied.culling={source:f._Cull,evidence:known?'unity-standard-contract':'parameter-alias-approximation'};if(f._Cull===1)row.issues.push({code:'front-culling-approximated-by-back-culling'});}
  m.extras.studioMaterialState={engine:'unity',shader:s.shader?.name,sourceShaderReproduced:false,vertexColorPolicy:'preserve-as-source-data'};
  if(!known)await applyUnityCompiledInputs(doc,m,s,row,root,texture);
  m.extras.studioUnityConversion={standardContract:known,staticFragmentOutput:!!row.applied.compiledStaticOutput,colorApplied:!!row.applied.color||!!row.applied.compiledStaticOutput,cullingApplied:!!row.applied.culling,opacityApplied:!!row.applied.compiledOpacity||!!row.applied.stateBlend?.alphaCutoffApplied};
  const compiledChannels=new Map();
  for(const usage of row.runtimeTextureChannels??[]){if(!compiledChannels.has(usage.parameter))compiledChannels.set(usage.parameter,new Set());for(const c of usage.channels)compiledChannels.get(usage.parameter).add(c);}
  function channels(e){if(Array.isArray(e)){e.forEach(channels);return;}if(!e)return;if(e.kind==='swizzle'&&e.a?.kind==='texture'&&e.a.ref.parameter){const name=e.a.ref.parameter;if(!compiledChannels.has(name))compiledChannels.set(name,new Set());for(const c of e.channels)compiledChannels.get(name).add(c);}for(const key of ['a','b','condition','min','max'])channels(e[key]);}
  for(const [role,input] of Object.entries(row.compiledInputs??{}))if(role==='Metallic'&&row.applied.compiledMetallicRoughness?.metallic||role==='Roughness'&&row.applied.compiledMetallicRoughness?.roughness||role==='NormalXY'&&row.applied.compiledNormal||role==='AmbientOcclusion'&&row.applied.compiledOcclusion||role==='SkinMask'&&(row.applied.skinRegion||row.applied.emptySkinMask)||['ShadowColor','ShallowColor'].includes(role)&&row.applied.regionPalette)channels(input.expression);
  if(row.applied.skinRegion)row.issues=row.issues.map(i=>i.code==='skin-hair-region-masks-and-custom-light-functions-deferred'?{...i,code:'hair-directional-model-and-custom-light-functions-deferred'}:i);
  if(row.applied.directionalHair)row.issues=row.issues.map(i=>/^(skin-hair-region-masks|hair-directional-model)-and-custom-light-functions-deferred$/.test(i.code)?{...i,code:'original-hair-lobe-matcap-and-custom-light-functions-deferred'}:i);
  if(row.applied.compiledStaticOutput){
   const consumed=new Set();const visit=e=>{if(!e||typeof e!=='object')return;if(e.kind==='texture'&&e.ref?.parameter)consumed.add(e.ref.parameter);for(const v of Object.values(e))if(Array.isArray(v))v.forEach(visit);else if(v&&typeof v==='object')visit(v);};visit(row.staticOutputInputs);
   row.staticBaselineTextures=refs.filter(t=>t.referencePresent).map(t=>({parameter:t.parameter,source:t.source,status:consumed.has(t.parameter)?'baked-static-fragment-input':'not-used-by-proven-baseline-output'}));
   row.unresolvedTextures=[];
 }else row.unresolvedTextures=refs.filter(t=>t.referencePresent&&!bound.has(t.parameter)).map(t=>({parameter:t.parameter,source:t.source,available:!!t.file,...(compiledChannels.has(t.parameter)?{partiallyMapped:true,mappedChannels:[...compiledChannels.get(t.parameter)].sort(),reason:row.runtimeTextureChannels?.some(u=>u.parameter===t.parameter)?'runtime-surface-mapped-other-source-lighting-uses-unverified':'remaining-shader-channels-not-mapped'}:{reason:t.file?'shader-input-not-mapped':'source-texture-unavailable'})}));
  used.add(s.slot);
 }
 const summary={materials:rows.length,sourceMatched:used.size,textured:rows.filter(r=>r.applied.baseColorTexture).length,standard:rows.filter(r=>r.applied.opacity).length,toonApproximated:rows.filter(r=>r.applied.toon).length,compiledPbr:rows.filter(r=>r.applied.compiledMetallicRoughness).length,compiledNormals:rows.filter(r=>r.applied.compiledNormal).length,compiledOcclusion:rows.filter(r=>r.applied.compiledOcclusion).length,skinRegions:rows.filter(r=>r.applied.skinRegion).length,regionPalettes:rows.filter(r=>r.applied.regionPalette).length,directionalHair:rows.filter(r=>r.applied.directionalHair).length,compiledOpacity:rows.filter(r=>r.applied.compiledOpacity).length,unresolved:rows.reduce((n,r)=>n+r.issues.length+(r.unresolvedTextures?.length??0),0)};
 summary.opacityPreviews=rows.filter(r=>r.opacityPreview).length;
 summary.matcapPreviews=rows.filter(r=>r.matcapPreview).length;
 summary.outlinePreviews=rows.filter(r=>r.outlinePreview).length;
 summary.compiledStaticOutput=rows.filter(r=>r.applied.compiledStaticOutput).length;
 summary.sourceBlend=rows.filter(r=>r.applied.sourceBlend).length;
 summary.runtimeDiffuseViewTint=rows.filter(r=>r.applied.runtimeDiffuseViewTint).length;
 summary.runtimeDirectLobe=rows.filter(r=>r.applied.runtimeDirectLobe).length;
 return {schemaVersion:1,engine:'unity',summary,materials:rows,sourceShaderReproduced:false,stages:[{stage:1,status:'source-references'},{stage:2,status:summary.compiledPbr?'standard-contracts-and-compiled-surface-inputs-custom-alpha-partial':'standard-contracts-custom-shaders-partial'},{stage:3,status:summary.runtimeDirectLobe||summary.runtimeDiffuseViewTint?'source-runtime-surface-with-viewer-lighting-original-lighting-partial':summary.regionPalettes?'source-region-aware-toon-and-skin-lighting-approximation-hair-directional-model-deferred':'source-palette-toon-approximation-region-masks-deferred'},{stage:4,status:'custom-shaders-and-post-processing-not-reproduced'},{stage:5,status:'scene-lighting-and-runtime-state-not-provided'}]};
}

export async function prepareUnityMaterials(output,{model='character.gltf'}={}){
 const source=path.join(output,'unity-material-source.json');try{await fs.access(source);}catch{return null;}
 const snapshot=JSON.parse(await fs.readFile(source,'utf8'));
 const gltf=/\.gltf$/i.test(model),file=path.join(output,gltf?model:'unity-materials.gltf');
 const doc=gltf?JSON.parse(await fs.readFile(file,'utf8')):{asset:{version:'2.0'},scene:0,scenes:[{nodes:[]}],nodes:[],materials:[...new Set(snapshot.materials.map(m=>m.slot))].map(name=>({name,pbrMetallicRoughness:{metallicFactor:0,roughnessFactor:.8}}))};
 const audit=await applyUnityMaterials(doc,snapshot,output);await fs.writeFile(file,JSON.stringify(doc));await fs.writeFile(path.join(output,'unity-material-audit.json'),JSON.stringify(audit,null,2));return {file:path.basename(file),audit};
}
