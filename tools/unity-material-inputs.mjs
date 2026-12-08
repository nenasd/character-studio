import path from 'node:path';import {expressionTextures,bakeMaterialImages} from './material-bake.mjs';import {recoverUnityInputs} from './unity-shader-inputs.mjs';
import {applyUnityOpacity} from './unity-opacity.mjs';
import {unityMatcapPreviewPlan,installUnityMatcapPreview} from './unity-matcap.mjs';
import {applyUnityStaticOutput} from './unity-static-output.mjs';
import {applyUnitySourceBlend} from './unity-source-blend.mjs';
import {applyUnityRuntimeMaterials} from './unity-runtime-materials.mjs';
const c=value=>({kind:'constant',value}),mul=(a,b)=>({kind:'multiply',a,b}),add=(a,b)=>({kind:'add',a,b}),min=(a,b)=>({kind:'minimum',a,b}),max=(a,b)=>({kind:'maximum',a,b}),div=(a,b)=>({kind:'divide',a,b});
export async function applyUnityCompiledInputs(doc,material,source,row,output,texture){
 delete material.extras?.studioOpacityPreview;delete material.extras?.studioSurface?.matcapPreview;
 delete material.extras?.studioSurface?.diffuseViewTint;delete material.extras?.studioSurface?.directLobe;
 let recovered;try{recovered=await recoverUnityInputs(source,output);}catch(error){row.compiledInputs={};row.issues.push({code:'compiled-unity-evidence-unavailable-preview-preserved',reason:error.message});return;}row.compiledInputs=recovered.inputs;row.issues.push(...recovered.issues);
 if(recovered.auxiliaryOnlyPasses){
  material.extras??={};material.extras.studioPreviewPass={version:1,mode:'auxiliary-pipeline-only',status:'verified',basis:'serialized-lightmode-all-passes-auxiliary',passes:recovered.auxiliaryOnlyPasses,sourceRuntimeTargetsReproduced:false};
  row.applied.auxiliaryPipelineOnly={passes:recovered.auxiliaryOnlyPasses,geometryPreserved:true,mainColorSurface:false,sourceRuntimeTargetsReproduced:false};return;
 }
 try{if(await applyUnityStaticOutput(doc,material,source,row,recovered,output,texture))return;}catch(error){row.issues.push({code:'static-fragment-output-conversion-deferred',reason:error.message});}
 const inputs=recovered.inputs,specs={},pbr=material.pbrMetallicRoughness;
 try{await applyUnityOpacity(doc,material,source,row,recovered,output,texture);}catch(error){row.issues.push({code:'source-alpha-conversion-failed-preview-preserved',reason:error.message});}
 applyUnitySourceBlend(material,source,row,recovered);
 try{await applyUnityRuntimeMaterials(material,source,row,recovered,output,texture);}catch(error){row.issues.push({code:'runtime-surface-evidence-unavailable',reason:error.message});}
 function accepted(role){const input=inputs[role];if(!input)return false;const expressions=Array.isArray(input.expression)?input.expression:[input.expression],refs=expressions.flatMap(e=>[...expressionTextures(e).values()]);if(refs.some(r=>(r.texCoord??0)!==0)||doc.meshes?.some(mesh=>mesh.primitives?.some(p=>doc.materials[p.material]?.name===material.name&&p.attributes?.TEXCOORD_0===undefined))){row.issues.push({code:'compiled-input-uv-set-not-supported-or-missing',role});return false;}return true;}
 let matcapPlan;try{matcapPlan=unityMatcapPreviewPlan(source,recovered);}catch(error){row.issues.push({code:'source-matcap-preview-contract-unavailable',reason:error.message});}if(matcapPlan?.issue)row.issues.push({code:matcapPlan.issue});else if(matcapPlan&&accepted('MatcapRegion')&&accepted('MatcapMask'))specs.matcapInputs=[div(matcapPlan.region,c(255)),matcapPlan.mask,c(0),c(1)];
 const metal=accepted('Metallic'),rough=accepted('Roughness');
 if(metal||rough)specs.metalRough=[c(1),rough?inputs.Roughness.expression:c(pbr.roughnessFactor??.8),metal?inputs.Metallic.expression:c(pbr.metallicFactor??0),c(1)];
 if(accepted('SkinMask'))specs.skin=[c(0),inputs.SkinMask.expression,c(0),c(1)];
 if(accepted('AmbientOcclusion'))specs.occlusion=[inputs.AmbientOcclusion.expression,c(0),c(0),c(1)];
 if(accepted('ShadowColor')&&accepted('ShallowColor')){specs.shadow=[...inputs.ShadowColor.expression,c(1)];specs.light=[...inputs.ShallowColor.expression,c(1)];}
 const directionalHair=!row.applied.runtimeDirectLobe&&source.keywords?.status==='verified'&&source.keywords.values.some(k=>/(^|_)HAIR(_|$)/i.test(k))&&accepted('NormalXY')&&accepted('SpecularColor');
 if(directionalHair){const srgb=x=>({kind:'select',condition:{kind:'compare',operator:'lt',a:x,b:c(.0031308)},a:mul(x,c(12.92)),b:add(mul({kind:'power',a:x,b:c(1/2.4)},c(1.055)),c(-.055))});specs.specularTint=[...inputs.SpecularColor.expression.map(srgb),c(1)];}
 if(accepted('NormalXY')){const [x,y]=inputs.NormalXY.expression,squared=add(mul(x,x),mul(y,y)),z={kind:'sqrt',a:add(c(1),mul(c(-1),min(squared,c(1))))},length={kind:'sqrt',a:max(add(squared,mul(z,z)),c(1e-10))};specs.normal=[...[x,y,z].map(n=>add(mul(div(n,length),c(.5)),c(.5))),c(1)];}
 if(!Object.keys(specs).length)return;
 const maps=await bakeMaterialImages(specs,output),bindings=material.extras.studioTextureBindings;
 if(maps.matcapInputs)try{await installUnityMatcapPreview(material,row,matcapPlan,maps.matcapInputs,output,texture);}catch(error){row.issues.push({code:'source-matcap-preview-texture-unavailable',reason:error.message});}
 async function info(name){const baked=maps[name],t=await texture({file:path.relative(output,baked.file),source:baked.source,wrapS:baked.wrapS,wrapT:baked.wrapT,filterMode:baked.filterMode},{data:true,transform:false});return t.info;}
 if(maps.metalRough){pbr.metallicRoughnessTexture=await info('metalRough');pbr.metallicFactor=1;pbr.roughnessFactor=1;for(const property of ['metalnessMap','roughnessMap'])bindings[property]={srgb:false,source:maps.metalRough.source,evidence:'compiled-unity-material-input-boundary'};row.applied.compiledMetallicRoughness={metallic:metal,roughness:rough,width:maps.metalRough.width,height:maps.metalRough.height,evidence:'compiled-unity-material-input-boundary'};}
 if(maps.normal){material.normalTexture=await info('normal');bindings.normalMap={srgb:false,source:maps.normal.source,normalConvention:'opengl',evidence:'compiled-normal-xy-and-positive-z-reconstruction'};row.applied.compiledNormal={width:maps.normal.width,height:maps.normal.height,evidence:'compiled-normal-xy-and-positive-z-reconstruction',tangentBasisFidelityVerified:false};}
 if(maps.occlusion){material.occlusionTexture=await info('occlusion');bindings.aoMap={srgb:false,source:maps.occlusion.source,evidence:'source-mask-at-indirect-SH-direct-light-boundary'};row.applied.compiledOcclusion={width:maps.occlusion.width,height:maps.occlusion.height,evidence:'source-mask-at-indirect-SH-direct-light-boundary',originalLightingReproduced:false};}
 material.extras.studioSurface??={version:1};
 const toon=material.extras.studioSurface.toon;
 if(directionalHair&&maps.normal&&maps.specularTint){const tint=await texture({file:path.relative(output,maps.specularTint.file),source:maps.specularTint.source},{data:false,transform:false});material.extensions??={};material.extensions.KHR_materials_specular={specularColorTexture:tint.info};material.extensions.KHR_materials_anisotropy={anisotropyStrength:.35,anisotropyRotation:Math.PI/2};doc.extensionsUsed=[...new Set([...(doc.extensionsUsed??[]),'KHR_materials_specular','KHR_materials_anisotropy'])];material.extras.studioDirectionalHair={model:'viewer-uv-v-directional-highlight-approximation',strength:.35,evidence:'explicit-source-hair-keyword-and-compiled-normal-specular-inputs',originalAnisotropyParameterApplied:false,sourceHairLobeReproduced:false};row.applied.directionalHair=material.extras.studioDirectionalHair;}
 if(maps.shadow&&toon){toon.shadowMap=await info('shadow');toon.lightMap=await info('light');toon.model='source-region-palette-banded-lighting-approximation';row.applied.regionPalette={width:maps.shadow.width,height:maps.shadow.height,evidence:'compiled-region-palette-selection-viewer-lighting-approximation'};}
 if(maps.skin){const coverage=maps.skin.statistics[1].nonzeroPixels/(maps.skin.width*maps.skin.height);if(coverage>0){const mask=await info('skin');material.extras.studioSurface.skinRegion={mask:{...mask,channel:'g'},evidence:'compiled-skin-material-id-comparison'};if(toon){toon.skinMask={...mask,channel:'g'};row.applied.skinRegion={width:maps.skin.width,height:maps.skin.height,textureCoverage:coverage,evidence:'compiled-skin-material-id-comparison',response:'viewer-softened-toon-lighting-approximation',originalSubsurfaceProfileReproduced:false};}}else row.applied.emptySkinMask={textureCoverage:0,evidence:'compiled-skin-material-id-comparison',note:'Source selector does not identify a skin region in this texture'};}
 row.issues.push({code:'compiled-inputs-use-front-face-and-uv0-viewer-approximation'});
 // Remove obsolete blanket messages only after their individual inputs really
 // reached a viewer map; remaining source inputs are still listed separately.
 if(metal&&rough)row.issues=row.issues.filter(i=>i.code!=='custom-shader-packed-inputs-unresolved');
}
