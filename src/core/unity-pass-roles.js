// Unity serializes tag dictionaries with varying key case. LightMode denotes
// the pipeline role; a pass display name is not a surface contract.
export function unityPassLightMode(state){
 const entry=Object.entries(state?.tags??{}).find(([key])=>key.toLowerCase()==='lightmode');
 return typeof entry?.[1]==='string'?entry[1].toLowerCase():null;
}
// StencilShadowCaster is an explicitly recognized custom pipeline role. This
// does not reproduce its stencil target or its execution ordering in a game.
const auxiliary=new Set(['shadowcaster','stencilshadowcaster','depthonly','depthnormals','depthnormalsonly','motionvectors','meta','sceneselectionpass','picking']);
export function isAuxiliaryUnityPass(state){return auxiliary.has(unityPassLightMode(state));}
export function auxiliaryOnlyUnityPasses(states){
 if(!Array.isArray(states)||!states.length||!states.every(isAuxiliaryUnityPass))return null;
 return states.map(state=>({id:state.id,lightMode:unityPassLightMode(state)}));
}

export function isVerifiedAuxiliaryPreview(preview){
 return preview?.version===1&&preview.mode==='auxiliary-pipeline-only'&&preview.status==='verified'&&preview.basis==='serialized-lightmode-all-passes-auxiliary'&&Array.isArray(preview.passes)&&preview.passes.length>0&&preview.passes.every(p=>auxiliary.has(p?.lightMode));
}
