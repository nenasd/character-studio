import path from 'node:path';import {bakeOpacity,expressionTextures} from './material-bake.mjs';
const constant=value=>({kind:'constant',value});
const imageReference=(base,file)=>({file,source:JSON.stringify(base.source),srgb:base.colorSpaceVerified===true?base.srgb===true:true,wrapS:({33071:'TA_Clamp',33648:'TA_Mirror'})[base.wrapS]??'TA_Wrap',wrapT:({33071:'TA_Clamp',33648:'TA_Mirror'})[base.wrapT]??'TA_Wrap'});
export function sourceBlend(state,source){
 const value=f=>f?.name&&f.name!=='<noninit>'?({...source.floats,...source.ints})[f.name]:f?.val;
 const b=state?.blend?.[0];if(!b)return null;
 const src=value(b.srcBlend),dst=value(b.destBlend),op=value(b.blendOp),mask=value(b.colMask);
 if(mask===0||src===0&&dst===1)return {mode:'no-color-write'};
 if(state.alphaToMask&&value(state.alphaToMask)!==0)return null;
 // Unity ColorWriteMask: R=8, G=4, B=2, A=1.
 if(![src,dst,op,mask].every(Number.isInteger)||op<0||op>4||src<0||src>10||dst<0||dst>10||(mask&14)!==14)return null;
 const mode=op!==0?'custom':src===1&&dst===0?'opaque':src===5&&dst===10?'alpha':src===1&&dst===10?'premultiplied':src===1&&dst===5?'transmittance':(src===1||src===5)&&dst===1?'additive':src===2&&dst===0||src===0&&dst===3?'multiply':src===1&&dst===6||src===4&&dst===1?'screen':'custom';
 return mode?{mode,src,dst,depthWrite:value(state.zWrite)}:null;
}

// Keep both proven output branches available for inspection without inventing
// a runtime selector. These textures are opt-in viewer previews, never a source
// alpha conversion and never the package's default material.
async function prepareOpacityPreview(doc,material,source,row,relevant,mode,coverage,hasDiscard,output,texture){
 if(relevant.some(r=>r.candidate.targetCount!==1||!r.candidate.alphaAlternatives)||new Set(relevant.map(r=>r.candidate.sha256)).size<2)return;
 const alternatives=relevant.map(r=>r.candidate.alphaAlternatives);
 if(new Set(alternatives.map(a=>JSON.stringify(a))).size!==1)return;
 const first=alternatives[0];if(JSON.stringify(first.whenNonzero)===JSON.stringify(first.whenZero))return;
 const base=source.textures.find(t=>t.parameter===row.applied.baseColorTexture?.parameter&&t.file),baseTexture=material.pbrMetallicRoughness.baseColorTexture;
 if(!base||baseTexture?.extensions?.KHR_texture_transform||doc.meshes?.some(mesh=>mesh.primitives?.some(p=>doc.materials?.[p.material]===material&&p.attributes?.TEXCOORD_0===undefined)))return;
 const file=path.resolve(output,base.file);if(!file.startsWith(path.resolve(output)+path.sep))throw Error('Opacity preview base path escaped output');
 const candidates=[];
 for(const [id,expression] of [['condition-nonzero',first.whenNonzero],['condition-zero',first.whenZero]]){
  let alpha=mode==='transmittance'?{kind:'subtract',a:constant(1),b:expression}:expression;if(hasDiscard)alpha={kind:'multiply',a:alpha,b:coverage};
  if([...expressionTextures(alpha).values()].some(r=>(r.texCoord??0)!==0))return;
  const baked=await bakeOpacity(alpha,imageReference(base,file),output),t=await texture({source:baked.source,file:path.relative(output,baked.file),srgb:baked.srgb,colorSpaceVerified:true,wrapS:base.wrapS,wrapT:base.wrapT,magFilter:base.magFilter,minFilter:base.minFilter},{transform:false});
  candidates.push({id,baseColorTexture:t.info,width:baked.width,height:baked.height});
 }
 material.extras??={};material.extras.studioOpacityPreview={version:1,default:'preserve',sourceMode:mode,selectorUniforms:first.selectorUniforms,candidates,evidence:'all-appearance-variants-agree-on-both-source-output-branches',sourceRuntimeSelectionRecovered:false,sourceRgbShaderReproduced:false};
 row.opacityPreview={status:'opt-in-source-branch-preview',candidates:candidates.map(({baseColorTexture,...c})=>c),selectorUniforms:first.selectorUniforms,default:'preserve',sourceRuntimeSelectionRecovered:false};
}
export async function applyUnityOpacity(doc,material,source,row,recovered,output,texture){
 const relevant=[],minimumPrograms=recovered.appearanceScope==='serialized-material-baseline'?1:2;
 row.appearanceScope={mode:recovered.appearanceScope??'legacy-variant-consensus',selectedPassId:recovered.selectedPassId??null,sourceRuntimeGlobalsReproduced:false};
 for(const candidate of recovered.appearanceCandidates??[]){const states=candidate.states.map(s=>sourceBlend(s,source));if(!states.length||states.some(s=>!s)){const values={...source.floats,...source.ints},missingProperties=[...new Set(candidate.states.flatMap(s=>[...Object.values(s?.blend?.[0]??{}),s?.alphaToMask]).filter(f=>f?.name&&f.name!=='<noninit>'&&!Number.isFinite(values[f.name])).map(f=>f.name))];row.issues.push({code:'source-blend-state-runtime-or-unavailable',sha256:candidate.sha256,missingProperties});return;}for(const state of states)if(state.mode!=='no-color-write')relevant.push({candidate,state});}
 if(!relevant.length)return;
 const modes=new Set(relevant.map(r=>r.state.mode));if(modes.size!==1){row.issues.push({code:'source-blend-pass-disagreement'});return;}
 const mode=[...modes][0],hasDiscard=relevant.some(r=>r.candidate.hasDiscard);
 if(['multiply','screen','custom'].includes(mode)){row.issues.push({code:'source-blend-requires-complete-static-output',sourceMode:mode});return;}
 let coverage=constant(1);
 if(hasDiscard){
  const expressions=relevant.map(r=>r.candidate.hasDiscard?r.candidate.coverage:constant(1));
  if(expressions.some(e=>!e)||new Set(expressions.map(e=>JSON.stringify(e))).size!==1||new Set(relevant.map(r=>r.candidate.sha256)).size<minimumPrograms){row.issues.push({code:'source-cutout-function-unresolved-or-disagrees'});return;}
  coverage=expressions[0];
 }
 if(mode==='opaque'&&!hasDiscard){
  material.alphaMode='OPAQUE';row.applied.compiledOpacity={mode:'OPAQUE',evidence:'source-blend-state-without-coverage-discard'};
 }else{
  let alpha=coverage;
  if(mode!=='opaque'){
   if(relevant.some(r=>r.candidate.targetCount!==1||!r.candidate.alpha)){
    const alternatives=relevant.map(r=>r.candidate.alphaAlternatives).filter(Boolean),selectors=[...new Set(alternatives.flatMap(a=>a.selectorUniforms))];
    if(alternatives.length)row.runtimeOpacity={status:'runtime-selector-unresolved',selectorUniforms:selectors,sourceMode:mode,alternatives:[...new Map(alternatives.map(a=>[JSON.stringify(a),a])).values()],scope:'possible-source-output-alpha-values-not-defaults-or-viewer-opacity',programHashes:[...new Set(relevant.map(r=>r.candidate.sha256))]};
    await prepareOpacityPreview(doc,material,source,row,relevant,mode,coverage,hasDiscard,output,texture);
    row.issues.push({code:'source-alpha-runtime-or-coverage-unresolved',mode,...(selectors.length?{selectorUniforms:selectors}:{})});return;
   }
   const expressions=new Set(relevant.map(r=>JSON.stringify(r.candidate.alpha)));if(expressions.size!==1||new Set(relevant.map(r=>r.candidate.sha256)).size<minimumPrograms){row.issues.push({code:'source-alpha-permutation-disagreement'});return;}
   alpha=relevant[0].candidate.alpha;if(mode==='transmittance')alpha={kind:'subtract',a:constant(1),b:alpha};
   if(hasDiscard)alpha={kind:'multiply',a:alpha,b:coverage};
  }
  if([...expressionTextures(alpha).values()].some(r=>(r.texCoord??0)!==0)){row.issues.push({code:'source-alpha-uv-set-unverified'});return;}
  if(doc.meshes?.some(mesh=>mesh.primitives?.some(p=>doc.materials?.[p.material]===material&&p.attributes?.TEXCOORD_0===undefined))){row.issues.push({code:'source-alpha-uv-missing'});return;}
  const baseTexture=material.pbrMetallicRoughness.baseColorTexture,base=source.textures.find(t=>t.parameter===row.applied.baseColorTexture?.parameter&&t.file);if(!base||baseTexture?.extensions?.KHR_texture_transform){row.issues.push({code:'source-alpha-base-transform-unverified'});return;}
  const file=path.resolve(output,base.file);if(!file.startsWith(path.resolve(output)+path.sep))throw Error('Opacity base path escaped output');
  const baked=await bakeOpacity(alpha,imageReference(base,file),output),t=await texture({source:baked.source,file:path.relative(output,baked.file),srgb:baked.srgb,colorSpaceVerified:true,wrapS:base.wrapS,wrapT:base.wrapT,magFilter:base.magFilter,minFilter:base.minFilter},{transform:false});material.pbrMetallicRoughness.baseColorTexture=t.info;material.pbrMetallicRoughness.baseColorFactor??=[1,1,1,1];material.pbrMetallicRoughness.baseColorFactor[3]=1;material.alphaMode=mode==='opaque'?'MASK':'BLEND';if(mode==='opaque')material.alphaCutoff=.5;
  if(mode==='additive')material.extras.studioUnityBlend={mode:'additive'};
  row.applied.compiledOpacity={mode:material.alphaMode,sourceMode:mode,evidence:mode==='opaque'?'source-discard-predicate-consensus':'source-blend-and-single-target-alpha-consensus',sourceCoverageApplied:hasDiscard,width:baked.width,height:baked.height,originalColorShaderReproduced:false};
 }
 row.issues=row.issues.filter(i=>i.code!=='custom-alpha-function-unresolved-mode-preserved');
 const depths=new Set(relevant.map(r=>r.state.depthWrite));if(depths.size===1&&[0,1].includes([...depths][0])){material.extras??={};material.extras.studioUnityDepthWrite=[...depths][0]===1;}
}
