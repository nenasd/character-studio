import {bakeMetalRoughness} from './material-bake.mjs';
import {surfaceProgram,surfaceGlsl} from '../src/core/surface-program.js';
const constant=value=>({kind:'constant',value});
export async function applySourceSurface(doc,slot,targets,row,output,textureFor){
 const state=row.materialState,graph=slot.materialState;if(!state||!graph)return;
 function requireUV(){if(doc.meshes?.some(mesh=>mesh.primitives?.some(p=>doc.materials?.[p.material]?.name===slot.slot&&p.attributes?.TEXCOORD_0===undefined)))throw Error('Source surface UV0 is not present on the mesh');}
 const profile=graph.subsurfaceProfile,mask=state.inputs.SubsurfaceWeight;
 if(profile&&state.renderState.shadingModel?.value==='MSM_SubsurfaceProfile'){
  try{
   if(mask?.status!=='resolved')throw Error('Original subsurface region mask is unresolved');
   requireUV();
   const settings=profile.settings,raw=settings.MeanFreePathColor??settings.SubsurfaceColor,color=raw&&[raw.R,raw.G,raw.B],distance=settings.MeanFreePathDistance;
   if(!color?.every(v=>Number.isFinite(v)&&v>=0)||!Number.isFinite(distance)||distance<0)throw Error('Original scattering color or distance is unavailable');
   const baked=await bakeMetalRoughness(constant(1),mask.expression,output),index=await textureFor(baked);
   for(const m of targets){m.extras??={};m.extras.studioSurface??={version:1};m.extras.studioSurface.skin={model:'source-profile-wrapped-diffuse-approximation',mask:{index,channel:'g'},scatterColor:color,distanceCm:distance,profileSource:profile.source,originalSettings:settings};}
   state.applied.skin={evidence:'source-profile-and-compiled-region-mask',profile:profile.source,model:'wrapped-diffuse-approximation',shaderReproduced:false,width:baked.width,height:baked.height,deferred:['screen-space/Burley diffusion','dual-lobe skin specular']};
  }catch(e){state.issues.push({role:'skin',code:'skin-surface-deferred',detail:e.message});}
 }
 const alpha=graph.compiledInputs?.HairOpacity;
 if(alpha?.status==='resolved'){
  try{
   if(!['BLEND_Masked','BLEND_Translucent'].includes(state.renderState.blendMode?.value))throw Error('Source strand blend mode unsupported');
   const {program,ref}=surfaceProgram(alpha.expression);surfaceGlsl(program);if((ref.texCoord??0)!==0)throw Error('Runtime strand UV channel unsupported');requireUV();
   const index=await textureFor(ref),power=graph.parameters.find(p=>p.association==='GlobalParameter'&&['specpow','specularpower'].includes(p.name.toLowerCase().replace(/[^a-z0-9]/g,'')))?.value;
   const second=graph.parameters.some(p=>p.association==='GlobalParameter'&&['specpowsubt','secondaryspecularpower'].includes(p.name.toLowerCase().replace(/[^a-z0-9]/g,'')));
   for(const m of targets){m.extras??={};m.extras.studioSurface??={version:1};m.extras.studioSurface.hair={model:'compiled-strand-card-approximation',alphaTexture:{index},program,uvOffset:ref.uvOffset??[0,0],provenance:alpha.provenance};
    m.alphaMode=state.renderState.blendMode?.value==='BLEND_Masked'?'MASK':'BLEND';if(m.alphaMode==='MASK')m.alphaCutoff=state.renderState.alphaCutoff?.value??.3333;
    if(second&&Number.isFinite(power)&&power>0){m.extensions??={};m.extensions.KHR_materials_anisotropy={anisotropyStrength:Math.min(.95,1-Math.sqrt(2/(power+2))),anisotropyRotation:Math.PI/2};doc.extensionsUsed=[...new Set([...(doc.extensionsUsed??[]),'KHR_materials_anisotropy'])];}
   }
   state.applied.hair={evidence:'compiled-alpha-core-with-viewer-facing-approximation',model:'strand-card-approximation',alphaMode:targets[0].alphaMode,anisotropy:!!targets[0].extensions?.KHR_materials_anisotropy,direction:'UV-V-approximation',excluded:alpha.provenance.excludedStages,shaderHashes:alpha.provenance.shaderHashes,shaderReproduced:false};
   state.issues=state.issues.filter(i=>!['alpha-function-unresolved-render-state-deferred','alpha-bake-failed-render-state-deferred'].includes(i.code));state.issues.push({role:'opacity',code:'compiled-strand-core-applied-with-viewer-approximation',excluded:alpha.provenance.excludedStages});
   state.applied.alphaMode={value:targets[0].alphaMode,evidence:state.applied.hair.evidence};if(targets[0].alphaMode==='MASK')state.applied.alphaCutoff={value:targets[0].alphaCutoff,evidence:'source-render-state'};
  }catch(e){state.issues.push({role:'hair',code:'strand-surface-deferred',detail:e.message});}
 }
}
