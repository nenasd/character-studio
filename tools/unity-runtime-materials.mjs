import fs from 'node:fs/promises';import path from 'node:path';import {recoverUnityRuntimeSurface} from './unity-runtime-surface.mjs';import {compileRuntimeSurface} from './runtime-surface-program.mjs';
export async function applyUnityRuntimeMaterials(material,source,row,recovered,output,texture){
 const base=row.applied.baseColorTexture?.source;if(!base)return;
 const result=await recoverUnityRuntimeSurface(source,output,recovered,base);row.runtimeSurfaceEvidence={vertex:result.vertexContract,programs:result.diagnostics};
 for(const [role,scope,record] of [['diffuseViewTint','diffuse','runtimeDiffuseViewTint'],['directLobe','direct','runtimeDirectLobe']]){
  const found=result[role];if(!found)continue;try{const compiled=compileRuntimeSurface(found.color,{scope}),textures=[];
   if(compiled.program.nodes.some(n=>n.op==='view-y')){const basis=JSON.parse(await fs.readFile(path.join(output,'source-skin-bindings.json'),'utf8'));if(basis.schemaVersion!==2||basis.coordinateSystem!=='right-handed-y-up-x-reflected-from-unity')throw Error('Source Y-axis conversion unverified');}
   for(const ref of compiled.textures){const t=await texture({file:path.relative(output,ref.file),source:ref.source,wrapS:ref.wrapS,wrapT:ref.wrapT,filterMode:ref.filterMode},{data:!ref.srgb,transform:false});textures.push({...t.info,srgb:ref.srgb});}
   material.extras.studioSurface??={version:1};material.extras.studioSurface[role]={program:compiled.program,textures,proof:found.proof};row.applied[record]={model:role==='directLobe'?'source-dynamic-texture-lobe-viewer-direct-lighting':'source-view-dependent-diffuse-color',nodes:compiled.program.nodes.length,samplers:textures.length,originalLightingReproduced:false,proof:found.proof};
   row.runtimeTextureChannels??=[];for(let i=0;i<compiled.textures.length;i++){const parameter=compiled.textures[i].parameter;if(parameter)row.runtimeTextureChannels.push({parameter,channels:[...new Set(compiled.program.nodes.filter(n=>n.op==='sample'&&n.sampler===i).map(n=>'rgba'[n.component]))].sort(),role});}
  }catch(error){row.issues.push({code:'runtime-surface-unsupported',role,reason:error.message});}
 }
}
