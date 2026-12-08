import fs from 'node:fs/promises';
import path from 'node:path';
import {prepareUnityMaterials} from './unity-materials.mjs';
const dir=path.resolve(process.argv[2]??'local-assets/zzz-anbi-prepared');
const metadata=process.argv[3]?JSON.parse(await fs.readFile(path.resolve(process.argv[3]),'utf8')):null;
const report=JSON.parse(await fs.readFile(path.join(dir,'export-report.json'),'utf8'));
const prefixes=metadata?.animationPrefixes??['Avatar_Female_Size02_Anbi_Ani_'];
const labels={Idle:['대기','idle'],Idle_Loop:['대기','idle'],Idle_AFK:['대기 · 장기 동작','idle'],Walk:['걷기','walk'],Walk_Loop:['걷기','walk'],Run:['달리기','run'],Run_Loop:['달리기','run'],Taunt:['도발','emote'],Attack_Normal_01:['평타 · 1타','attack'],Attack_Normal_01_End:['평타 · 복귀','attack']};
const model=path.basename(report.output);
const unityMaterials=await prepareUnityMaterials(dir,{model});
const manifest={version:1,character:{id:metadata?.id??'Avatar_Female_Size02_Anbi',name:metadata?.name??'ZZZ · 앤비'},source:{game:'ZZZ',engine:'unity',synthetic:false,provenance:metadata?.provenance??'Local F:/ZenlessZoneZero Game v3.3.0 -> AnimeStudioUltimate v1.7.0 managed loader/ModelConverter reused by tools/export-unity.py; actor399591996.blk + SeparateMesh747952525.blk + Avatar4191483993.blk and original CAB dependencies; proxy/shadow helper meshes excluded; original toon shaders approximated'},model,animations:report.animations.map(a=>{const prefix=prefixes.find(p=>a.name.startsWith(p));const id=prefix?a.name.slice(prefix.length):a.name;const fallback=id.startsWith('Attack_Normal')?[`평타 · ${id.slice(14)}`,'attack']:id.startsWith('Idle')?[id,'idle']:[a.name,'other'];const [name,category]=labels[id]??fallback;return{id,file:model,clip:a.name,name,category};}),rig:metadata?.rig??(metadata?{}:{secondaryMotionDriver:'Bip001_Head',secondaryBones:['HairSL_01','HairSL_02','HairSL_03','HairSR_01','HairSR_02','HairSR_03']})};
const preferred=['Idle','Idle_Loop','Walk','Walk_Loop','Run','Run_Loop','Attack_Normal_01','Attack_Normal_01_End','Taunt','Idle_AFK'];
const order=id=>preferred.includes(id)?preferred.indexOf(id):preferred.length;
manifest.animations.sort((a,b)=>order(a.id)-order(b.id));
manifest.preparationPipeline={unityTopology:2};
if(unityMaterials){manifest.preparationPipeline.unityMaterials=1;manifest.sourceMaterials={audit:'unity-material-audit.json',source:'unity-material-source.json',summary:unityMaterials.audit.summary};}
if(report.qualityPolicy){manifest.preparationPipeline.qualityPolicy=report.qualityPolicy.version;manifest.sourceQuality={policy:report.qualityPolicy,textureSummary:report.textureQuality?.summary,textureChecks:report.textureQuality?.checks,warnings:report.textureQuality?.warnings??[],meshGlobalMaximumVerified:report.meshQuality?.globalInstalledMaximumVerified??false,limitations:report.textureQuality?.limitations??[]};}
if(!metadata)manifest.rig.rootMotionNode='Bip001';
else if(model.endsWith('.gltf')){const gltf=JSON.parse(await fs.readFile(path.join(dir,model),'utf8'));if(gltf.nodes?.some(n=>n.name==='Bip001'))manifest.rig.rootMotionNode='Bip001';}
await fs.writeFile(path.join(dir,'manifest.json'),JSON.stringify(manifest,null,2));
console.log('Prepared real ZZZ manifest:',manifest.animations.length,'original clips');
