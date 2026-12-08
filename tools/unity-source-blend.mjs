import {unityBlendState} from './unity-blend-state.mjs';
import {blendNeedsDestination} from '../src/core/blend-state.js';
export function applyUnitySourceBlend(material,source,row,recovered){
 if(material.extras?.studioStaticOutput)return;
 const proof=recovered.baselineOutput;if(!proof)return;const states=proof.states.map(s=>unityBlendState(s,source));
 if(!states.length||states.some(s=>!s)||new Set(states.map(s=>JSON.stringify(s))).size!==1){row.issues.push({code:'source-compositing-state-unresolved-or-disagrees'});return;}
 const state=states[0],usesAlpha=p=>[p.source,p.destination].some(f=>/source-alpha/.test(f)),needsAlpha=usesAlpha(state.color)||state.writeMask==='rgba'&&(state.alpha.source!=='zero'||usesAlpha(state.alpha));
 const baked=row.applied.compiledOpacity?.mode==='BLEND'&&row.applied.compiledOpacity.sourceMode!=='transmittance';
 const opaqueOne=material.alphaMode!=='BLEND'&&proof.alpha?.kind==='constant'&&proof.alpha.value===1;
 if(needsAlpha&&!baked&&!opaqueOne){row.issues.push({code:'source-compositing-alpha-not-restored'});return;}
 material.extras??={};material.extras.studioBlend={...state,provenance:{backend:'unity',selectedPassId:proof.selectedPassId,scope:'serialized-material-baseline',sourceRgbShaderReproduced:false,compositingTarget:'viewer-current-render-target'}};delete material.extras.studioUnityBlend;
 if(blendNeedsDestination(state))material.alphaMode='BLEND';row.applied.sourceBlend={...state,colorOutput:'viewer-material-approximation',evidence:'serialized-pass-state-normalized-to-engine-neutral-contract'};
}
