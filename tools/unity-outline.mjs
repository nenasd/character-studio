import {isAuxiliaryUnityPass} from './unity-pass-roles.mjs';

// Source outline pass -> viewer inverted-hull approximation plan.
// Structural evidence: the material's own shader serializes a non-auxiliary
// pass with front-face culling, and the material stores outline width / depth
// offset / region colors. No game, character or asset-name rules.
// The vertex/pixel formula was read from disassembled outline-pass programs
// (reports/unified-import/phase21/graphics/outline-analysis.md); other shader
// hashes reuse it as an approximation and are marked unverified.
export const OUTLINE_ANALYZED_SHADERS=new Set(['a55186ed463702bd3ff185242166370c8b5fc932ffdb0d4f38eb7b8ddd953201']);
const linear=v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4;

export function unityOutlinePlan(source){
 const states=source?.shader?.compiled?.passStates;if(!Array.isArray(states))return null;
 const f={...source.floats,...source.ints},value=s=>s?.name&&s.name!=='<noninit>'?f[s.name]:s?.val;
 const passes=states.filter(s=>!isAuxiliaryUnityPass(s)&&value(s.culling)===1);
 if(!passes.length)return null;
 const width=f._OutlineWidth,zOffset=f._MaxOutlineZOffset??0;
 if(f._Outline===0||!Number.isFinite(width)||width<=0||!Number.isFinite(zOffset))return null;
 const names=['_OutlineColor','_OutlineColor2','_OutlineColor3','_OutlineColor4','_OutlineColor5'],colors=source.colors??{};
 if(!Array.isArray(colors._OutlineColor))return null;
 const pick=n=>{const c=Array.isArray(colors[n])&&colors[n].length>=3&&colors[n].slice(0,3).every(v=>Number.isFinite(v)&&v>=0)?colors[n]:colors._OutlineColor;return c.slice(0,3).map(linear);};
 const sha=source.shader?.compiled?.sha256??null;
 return {width,zOffset,colors:names.map(pick),missingColors:names.filter(n=>!Array.isArray(colors[n])),passes:passes.map(p=>({id:p.id,name:p.name})),shaderSha256:sha,formulaVerified:OUTLINE_ANALYZED_SHADERS.has(sha)};
}

export async function installUnityOutline(material,row,plan,regionRef,texture){
 let regionTexture=null;
 if(regionRef){try{regionTexture=(await texture(regionRef.ref,{data:true,sourceTransform:regionRef.base??regionRef.ref})).info;}catch(error){row.issues.push({code:'source-outline-region-texture-unavailable',reason:error.message});}}
 material.extras??={};
 material.extras.studioOutline={version:1,defaultEnabled:true,model:'source-front-cull-pass-inverted-hull-approximation',width:plan.width,zOffset:plan.zOffset,colors:plan.colors,
  regionThresholds:[0.8,0.6,0.4,0.2],regionTexture,vertexAttributes:{color:'_SOURCE_COLOR',tangent:'_SOURCE_TANGENT',normalTangentSpace:'_SOURCE_TEXCOORD_1'},
  tangentFrame:{bitangent:'-cross(normal,tangent)*w'},
  viewerChoices:{globalStyleScale:1,postOutlineTint:[1,1,1],depthScaleGlobal:1,lighting:'unlit-source-value-darkening-full-light'},
  evidence:{passes:plan.passes,shaderSha256:plan.shaderSha256,formulaVerified:plan.formulaVerified}};
 row.outlinePreview={status:'default-on-source-outline-approximation',passes:plan.passes,width:plan.width,zOffset:plan.zOffset,regionTexture:!!regionTexture,formulaVerified:plan.formulaVerified,missingColors:plan.missingColors};
 if(!plan.formulaVerified)row.issues.push({code:'source-outline-formula-reused-from-analyzed-shader'});
}
