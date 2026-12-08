import fs from 'node:fs/promises';
import path from 'node:path';
import {applyMaterialSettings} from './material-settings.mjs';
import {withCompiledMaterial} from './compiled-material.mjs';
import {applySourceSurface} from './source-surface.mjs';
import {applyAion2EyeColor} from './aion2-eye-material.mjs';
import {aion2HairMaster,bindAion2HairColor} from './aion2-hair-color.mjs';
import {SM6_LAYOUT,sm6BaseColorProgram,sm6AlphaMaskProgram,sm6NormalProgram} from './compiled-material-sm6.mjs';

// Masked SM6 materials: coverage from the depth-only pass, evaluated per pixel by the viewer (discard below cutoff).
async function applySm6AlphaMask(doc,slot,snapshot,targets,row,textureFor,attributes){
 const blend=slot.materialState?.renderState?.blendMode?.value;if(!/BLEND_Masked/.test(String(blend??'')))return;
 try{
  const cutoff=slot.materialState?.renderState?.alphaCutoff?.value;
  const result=sm6AlphaMaskProgram(snapshot,slot,attributes,Number.isFinite(cutoff)?cutoff:undefined),textures=[];
  for(const ref of result.textures)textures.push({index:await textureFor(ref),srgb:!!ref.srgb});
  const program={...result.program,uvOrigin:'top-left'};
  for(const m of targets){m.extras??={};m.extras.studioSurface??={version:1};m.extras.studioSurface.alphaMask={program,textures,cutoff:result.cutoff,proof:result.proof};}
  const state=row.materialState??(row.materialState={applied:{},issues:[]});state.applied??={};state.applied.runtimeAlphaMask={model:'source-compiled-depth-pass-discard-viewer-evaluated',nodes:program.nodes.length,samplers:textures.length,cutoff:result.cutoff,evidence:'compiled-shader-output',proof:result.proof};
 }catch(error){const state=row.materialState??(row.materialState={applied:{},issues:[]});state.issues??=[];state.issues.push({role:'alphaMask',code:'sm6-runtime-alpha-mask-unavailable',detail:error.message});}
}
// Requested SM6 normal programs (GBufferA): only slots a caller asks for (options.normalPrograms(slot) -> live parameter
// names, or null), so materials nobody needs keep the viewer's static normal map. Fail-soft like the other roles.
async function applySm6Normal(slot,snapshot,targets,row,textureFor,attributes,liveParameters){
 if(!Array.isArray(liveParameters))return;
 try{
  const result=sm6NormalProgram(snapshot,slot,attributes,{liveParameters}),textures=[];
  for(const ref of result.textures)textures.push({index:await textureFor(ref),srgb:!!ref.srgb});
  const program={...result.program,uvOrigin:'top-left'};
  for(const m of targets){m.extras??={};m.extras.studioSurface??={version:1};m.extras.studioSurface.normal={program,textures,liveParameters:result.liveParameters,proof:result.proof};}
  const state=row.materialState??(row.materialState={applied:{},issues:[]});state.applied??={};state.applied.runtimeNormal={model:'source-compiled-base-pass-gbuffera-viewer-evaluated',nodes:program.nodes.length,samplers:textures.length,liveParameters:result.liveParameters,unusedLiveParameters:result.unusedLiveParameters,evidence:'compiled-shader-output',proof:result.proof};
 }catch(error){const state=row.materialState??(row.materialState={applied:{},issues:[]});state.issues??=[];state.issues.push({role:'normal',code:'sm6-runtime-normal-unavailable',detail:error.message});}
}
// UE5 Shader Model 6 materials: the cooked base pass (GBufferC) evaluated per pixel in the viewer.
// Fail-soft: any unresolved leaf leaves the static material unchanged and is reported on the row.
async function applySm6BaseColor(doc,slot,targets,row,textureFor,liveParameters=null,liveHair=false){
 const reference=slot.compiledMaterial;if(reference?.status!=='available'||reference.layout!==SM6_LAYOUT)return;
 try{
  const stat=await fs.stat(reference.file);if(stat.size>32*1024*1024)throw Error('sm6-snapshot-budget');
  const snapshot=JSON.parse(await fs.readFile(reference.file,'utf8'));if(snapshot.source!==reference.source)throw Error('sm6-source-mismatch');
  const primitives=(doc.meshes??[]).flatMap(m=>m.primitives??[]).filter(p=>targets.includes(doc.materials?.[p.material]));
  if(!primitives.length)throw Error('sm6-material-unused');
  // The writer emits 1 + ExtraUvs UV sets per LOD (one glTF mesh) and zero-fills the remaining TEXCOORD slots. A UV set
  // that is zero on every primitive of the meshes holding this material is that padding, not a source UV, and is not
  // offered to compiled programs. (A set zero on one section but filled on another of the same mesh is source data.)
  const zero=a=>{const x=doc.accessors?.[a];return Array.isArray(x?.min)&&Array.isArray(x?.max)&&[...x.min,...x.max].every(v=>v===0);};
  const lodPrimitives=(doc.meshes??[]).filter(m=>(m.primitives??[]).some(p=>primitives.includes(p))).flatMap(m=>m.primitives??[]);
  const attributes=Object.keys(primitives[0].attributes??{}).filter(a=>primitives.every(p=>a in (p.attributes??{})))
   .filter(a=>!/^TEXCOORD_\d+$/.test(a)||!lodPrimitives.every(p=>!(a in (p.attributes??{}))||zero(p.attributes[a])));
  // Independent roles: a mask failure does not affect the colour program and vice versa.
  await applySm6AlphaMask(doc,slot,snapshot,targets,row,textureFor,attributes);
  await applySm6Normal(slot,snapshot,targets,row,textureFor,attributes,liveParameters);
  let result;
  if(liveHair){
   try{result=sm6BaseColorProgram(snapshot,slot,attributes,{liveVectors:['RootColor','TipColor']});}
   catch(error){row.materialState.issues.push({role:'hairColor',code:'sm6-live-hair-color-unavailable',detail:error.message});}
  }
  result??=sm6BaseColorProgram(snapshot,slot,attributes);
  const textures=[];
  for(const ref of result.textures)textures.push({index:await textureFor(ref),srgb:!!ref.srgb});
  // CUE4Parse writes glTF UVs unchanged from the source (top-left origin, as UE).
  const program={...result.program,uvOrigin:'top-left'};
  for(const m of targets){m.extras??={};m.extras.studioSurface??={version:1};m.extras.studioSurface.baseColor={program,textures,proof:result.proof};}
  const state=row.materialState??(row.materialState={applied:{},issues:[]});state.applied??={};state.applied.runtimeBaseColor={model:'source-compiled-base-pass-gbufferc-viewer-evaluated',nodes:program.nodes.length,samplers:textures.length,evidence:'compiled-shader-output',proof:result.proof,originalLightingReproduced:false};
 }catch(error){const state=row.materialState??(row.materialState={applied:{},issues:[]});state.issues??=[];state.issues.push({role:'baseColor',code:'sm6-runtime-base-color-unavailable',detail:error.message});}
}

const normalize=name=>(name??'').toLowerCase().replace(/[^a-z0-9]/g,'');
// Parameter semantics only: never infer a role from a character/texture filename.
const aliases={
  baseColor:new Set(['basecolor','basecolour','basecol','basecolormap','basecolortexture','basemap','albedo','albedomap','albedotexture','diffuse','diffusemap','diffusetexture','color','colour','col','maintex']),
  normal:new Set(['normal','normals','normalmap','normaltexture','basenormal','basenormalmap','nml','bumpmap']),
  emissive:new Set(['emissive','emissivemap','emissivetexture','emissivecolor','emission','emissionmap','glow'])
};
const wrap={TA_Wrap:10497,TA_Clamp:33071,TA_Mirror:33648};

export async function bindMaterialTextures(doc,slots,output,{normalPrograms=()=>null,aion2EyeColor=false}={}){
  doc.images??=[];doc.textures??=[];doc.samplers??=[];
  const images=new Map(),textures=new Map(),bindings=[];
  async function textureFor(ref){
    if(!ref.file||!ref.source)throw Error('원본 텍스처 파일 또는 참조가 없습니다.');
    if(!/\.png$/i.test(ref.file))throw Error('지원하지 않는 원본 텍스처 형식입니다.');
    const imageKey=JSON.stringify([ref.source,ref.layer??0]);
    let image=images.get(imageKey);
    if(image===undefined){
      const uri=`textures/${images.size}.png`;await fs.mkdir(path.join(output,'textures'),{recursive:true});await fs.copyFile(ref.file,path.join(output,uri));
      image=doc.images.length;doc.images.push({uri});images.set(imageKey,image);
    }
    const sampler={wrapS:wrap[ref.wrapS]??10497,wrapT:wrap[ref.wrapT]??10497};
    const key=JSON.stringify([imageKey,sampler]);if(textures.has(key))return textures.get(key);
    const index=doc.textures.length;const samplerIndex=doc.samplers.findIndex(s=>JSON.stringify(s)===JSON.stringify(sampler));
    const id=samplerIndex>=0?samplerIndex:doc.samplers.push(sampler)-1;doc.textures.push({source:image,sampler:id});textures.set(key,index);return index;
  }
  for(const originalSlot of slots??[]){
    const slot=await withCompiledMaterial(originalSlot);
    const targets=(doc.materials??[]).filter(m=>m.name===slot.slot);
    const row={slot:slot.slot,source:slot.source,parentChain:slot.parentChain??[],active:targets.length>0,channels:{},unresolved:[],warnings:slot.warnings??[]};bindings.push(row);
    if(!targets.length){row.status='unused-source-slot';continue;}
    if(new Set(slots.filter(s=>s.slot===slot.slot).map(s=>s.source)).size>1){row.status='ambiguous-material-slot';continue;}
    // Compiled non-parameter textures (ReferencedTexture) are bound only through the compiled shader path.
    const refs=(slot.textures??[]).filter(t=>!t.parameter?.startsWith('PM_')&&t.parameterAssociation!=='ReferencedTexture');
    const recognized=new Set();
    for(const [role,names] of Object.entries(aliases)){
      const candidates=refs.filter(t=>names.has(normalize(t.parameter)));
      candidates.forEach(t=>recognized.add(t));
      if(!candidates.length)continue;
      if(candidates.some(t=>t.parameterAssociation&&t.parameterAssociation!=='GlobalParameter')){row.channels[role]={status:'unsupported-material-layer',parameters:candidates.map(t=>t.parameter)};continue;}
      const sources=[...new Set(candidates.map(t=>t.source))];
      if(sources.length!==1||!sources[0]){row.channels[role]={status:'ambiguous-or-null-reference',sources};continue;}
      const ref=candidates.find(t=>t.file);
      if(!ref){row.channels[role]={status:'missing-exported-texture',source:sources[0]};continue;}
      const uv=ref.texCoord??0;
      if(!Number.isSafeInteger(uv)||uv<0||doc.meshes?.some(mesh=>mesh.primitives?.some(p=>(doc.materials?.[p.material]?.name===slot.slot)&&p.attributes?.[`TEXCOORD_${uv}`]===undefined))){row.channels[role]={status:'missing-source-uv',texCoord:uv,source:ref.source};continue;}
      const index=await textureFor(ref),info={index,...(uv?{texCoord:uv}:{})};
      const property={baseColor:'map',normal:'normalMap',emissive:'emissiveMap'}[role];
      const srgb=ref.srgb??(role!=='normal');
      for(const m of targets){
        m.pbrMetallicRoughness??={};m.extras??={};m.extras.studioTextureBindings??={};
        m.extras.studioTextureBindings[property]={srgb,source:ref.source,parameter:ref.parameter,...(role==='normal'?{normalConvention:ref.normalConvention??'directx'}:{})};
        if(role==='baseColor'){
          m.pbrMetallicRoughness.baseColorTexture=info;
          // Keep the existing generic PBR fallback until scalar material import.
          m.pbrMetallicRoughness.metallicFactor??=0;m.pbrMetallicRoughness.roughnessFactor??=.8;
        }else if(role==='normal')m.normalTexture=info;
        else {m.emissiveTexture=info;m.emissiveFactor??=[1,1,1];}
      }
      row.channels[role]={status:'bound',source:ref.source,parameter:ref.parameter,declaredBy:ref.declaredBy??slot.source,inheritanceDepth:ref.inheritanceDepth??null,evidence:'source-reference-and-parameter-alias',srgb,width:ref.width??null,height:ref.height??null,texCoord:uv,uvEvidence:ref.texCoord===undefined?'default-uv0-unverified':'source-uv-reference',...(role==='normal'?{normalConvention:ref.normalConvention??'directx'}:{})};
    }
    row.unresolved=refs.filter(t=>!recognized.has(t)).map(t=>({parameter:t.parameter,source:t.source,declaredBy:t.declaredBy,reason:/mask|rough|metal|orm|spec/i.test(t.parameter)?'channel-layout-not-established':'shader-input-not-mapped'}));
    await applyMaterialSettings(doc,slot,targets,row,output,textureFor);
    await applySourceSurface(doc,slot,targets,row,output,textureFor);
    await applySm6BaseColor(doc,originalSlot,targets,row,textureFor,normalPrograms(originalSlot),aion2EyeColor&&aion2HairMaster(originalSlot));
    if(aion2EyeColor){
      await applyAion2EyeColor(doc,slot,targets,row,output,textureFor);
      bindAion2HairColor(doc,slot,targets,row);
    }
    const mappedMasks=new Set(row.materialState?.applied.metallicRoughness?.sources??[]);
    row.unresolved=row.unresolved.map(r=>mappedMasks.has(r.source)?{...r,reason:'remaining-mask-channels-not-established',partiallyMapped:true}:r);
    row.status=Object.values(row.channels).some(c=>c.status==='bound')?'partially-bound':'unresolved';
  }
  return bindings;
}
