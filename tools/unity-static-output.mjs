import path from 'node:path';
import {expressionTextureInputs,bakeMaterialImages} from './material-bake.mjs';
import {unityBlendState} from './unity-blend-state.mjs';
import {blendNeedsDestination} from '../src/core/blend-state.js';

export async function applyUnityStaticOutput(doc,material,source,row,recovered,output,texture){
 const proof=recovered.staticOutput;if(!proof)return false;
 const channels=[...proof.color,proof.alpha],refs=channels.flatMap(e=>expressionTextureInputs(e));
 if(refs.some(r=>r.colorSpaceVerified!==true||r.samplerVerified!==true||r.normalizedColorTransportVerified!==true||(r.texCoord??0)!==0)){row.issues.push({code:'static-output-texture-color-space-sampler-range-or-uv-unverified'});return false;}
 if(new Set(refs.map(r=>r.filterMode)).size>1){row.issues.push({code:'static-output-mixed-source-filters-not-representable'});return false;}
 const states=proof.states.map(s=>unityBlendState(s,source));if(states.some(s=>!s)||!states.length||new Set(states.map(s=>JSON.stringify(s))).size!==1){row.issues.push({code:'static-output-blend-state-unresolved-or-disagrees'});return false;}
 const state=states[0],maps=await bakeMaterialImages({staticOutput:channels},output),map=maps.staticOutput;
 if(map.statistics.some(s=>s.sourceMin<0||s.sourceMax>1)){row.issues.push({code:'static-output-outside-normalized-image-range',statistics:map.statistics});return false;}
 const t=await texture({file:path.relative(output,map.file),source:map.source,wrapS:map.wrapS,wrapT:map.wrapT,filterMode:map.filterMode},{data:true,transform:false});
 material.pbrMetallicRoughness={baseColorTexture:t.info,baseColorFactor:[1,1,1,1]};material.extensions={KHR_materials_unlit:{}};doc.extensionsUsed=[...new Set([...(doc.extensionsUsed??[]),'KHR_materials_unlit'])];
 for(const key of ['normalTexture','occlusionTexture','emissiveTexture','emissiveFactor','alphaCutoff'])delete material[key];
 material.alphaMode=blendNeedsDestination(state)?'BLEND':'OPAQUE';material.extras??={};delete material.extras.studioSurface;delete material.extras.studioUnityBlend;delete material.extras.studioUnityDepthWrite;
 material.extras.studioTextureBindings={map:{source:map.source,srgb:false,evidence:'verified-static-linear-fragment-rgba'}};material.extras.studioBlend={...state,provenance:{backend:'unity',selectedPassId:proof.selectedPassId,scope:'serialized-material-baseline',sourceRuntimePipelineReproduced:false,compositingTarget:'viewer-current-render-target'}};
 material.extras.studioStaticOutput={version:1,space:'linear-fragment-before-viewer-output',programHashes:proof.programHashes,selectedPassId:proof.selectedPassId,sourcePostProcessingReproduced:false};
 row.supersededInputs=Object.keys(row.applied).filter(k=>/^compiled|^regionPalette|^skinRegion|^directionalHair|^toon$/.test(k));for(const k of row.supersededInputs)delete row.applied[k];
 row.applied.compiledStaticOutput={width:map.width,height:map.height,colorSpaceVerified:true,alphaPreserved:true,evidence:proof.evidence,selectedPassId:proof.selectedPassId,programHashes:proof.programHashes,sourcePostProcessingReproduced:false};row.applied.sourceBlend={...state,evidence:'serialized-pass-state-normalized-to-engine-neutral-contract'};
 row.supersededIssues=row.issues.filter(i=>['custom-shader-packed-inputs-unresolved','custom-alpha-function-unresolved-mode-preserved','source-blend-requires-complete-static-output','unity-input-unresolved'].includes(i.code));row.issues=row.issues.filter(i=>!row.supersededIssues.includes(i));
 row.staticOutputInputs=channels;return true;
}
