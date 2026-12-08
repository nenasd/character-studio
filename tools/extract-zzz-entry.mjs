/** On-demand ZZZ map entry -> bounded source selection -> original glTF -> charpack.
 * stdout is one JSON result; extraction logs go to the per-job extract.log.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawn} from 'node:child_process';
import {randomUUID,createHash} from 'node:crypto';
import { explainExtractionFailure } from './extraction-errors.mjs';
import signatureModule from '../desktop/pipeline-signature.cjs';
import sourceSelection from '../desktop/source-selection.cjs';
const ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const argv=process.argv.slice(2),arg=n=>{const i=argv.indexOf(n);return i<0?undefined:argv[i+1];};
let stage='request',jobDir=null;
function problem(code,message){const e=new Error(message);e.code=code;throw e;}
function insideRoot(p){const rel=path.relative(ROOT,p);if(rel.startsWith('..'+path.sep)||rel==='..'||path.isAbsolute(rel))problem('OUTPUT_OUTSIDE_WORKSPACE','Output must be inside Character Studio workspace.');return p;}
function unique(xs){return [...new Set(xs)];}
const sourcePath=r=>path.normalize(r.source);
async function exists(p){try{return (await fs.stat(p)).isFile();}catch{return false;}}
async function run(executable,args,log){
 await fs.appendFile(log,`\n> ${path.basename(executable)} ${args.join(' ')}\n`);
 await new Promise((resolve,reject)=>{const child=spawn(executable,args,{cwd:ROOT,windowsHide:true,env:{...process.env,PYTHONDONTWRITEBYTECODE:'1',TMP:jobDir,TEMP:jobDir}});let writes=Promise.resolve();for(const stream of [child.stdout,child.stderr])stream.on('data',chunk=>{writes=writes.then(()=>fs.appendFile(log,chunk));});child.on('error',reject);child.on('close',code=>{writes.then(()=>code===0?resolve():reject(Object.assign(new Error(`${path.basename(executable)} exited ${code}; inspect ${log}`),{code:'EXTRACTION_STAGE_FAILED',exitCode:code}))).catch(reject);});});
}
async function main(){
 if(argv.includes('--help')){console.log(JSON.stringify({usage:'node tools/extract-zzz-entry.mjs --character Ellen --variant OnCampus --output local-assets/ZZZ-Ellen-OnCampus.charpack [--dry-run] OR --request request.json',request:{characterId:'Ellen',variantId:'OnCampus',output:'local-assets/ZZZ-Ellen-OnCampus.charpack',actorSource:'optional exact source path',actorPathID:'optional decimal string',clipNames:'optional exact name array'},result:'JSON stdout; jobDir/extract.log and config.json retained on failure'}));return;}
 const request=arg('--request')?JSON.parse(await fs.readFile(path.resolve(arg('--request')),'utf8')):{};
 if(request.actorPathID!==undefined&&(typeof request.actorPathID!=='string'||!/^[-]?[0-9]+$/.test(request.actorPathID)))problem('PATH_ID_MUST_BE_STRING','actorPathID must be a decimal string to preserve 64-bit precision.');
 const characterId=arg('--character')??request.characterId,variantId=arg('--variant')??request.variantId??'default';
 if(!characterId)problem('CHARACTER_REQUIRED','Specify --character or request.characterId.');
 const output=insideRoot(path.resolve(ROOT,arg('--output')??request.output??`local-assets/ZZZ-${characterId}-${variantId}.charpack`));
 if(!output.endsWith('.charpack'))problem('OUTPUT_EXTENSION','Output must end in .charpack.');
 const catalog=JSON.parse(await fs.readFile(path.join(ROOT,'catalog/zzz-discovery.json'),'utf8'));
 const character=catalog.characters.find(c=>c.id===characterId);if(!character)problem('CHARACTER_NOT_INDEXED',`Unknown ZZZ characterId: ${characterId}`);
 const variant=character.variants.find(v=>v.id===variantId);if(!variant)problem('VARIANT_NOT_INDEXED',`Unknown variantId for ${characterId}: ${variantId}`);
 const bindings=variant.sourceBindings;
 const converterVersion=await signatureModule.pipelineSignature(ROOT,'zzz');
 let config,selection;
 if(bindings.verifiedRecipe&&!request.actorSource&&!request.actorPathID&&!request.clipNames){const recipeText=await fs.readFile(bindings.verifiedRecipe,'utf8');config=JSON.parse(recipeText.replace(/("animatorPathID"\s*:\s*)(-?\d+)/,'$1"$2"'));config.animatorPathID=String(config.animatorPathID);
  selection={kind:'verifiedRecipe',recipe:bindings.verifiedRecipe};
 }else{
  stage='source-selection';
  let actors=bindings.actors.filter(r=>r.type==='Animator');
  if(request.actorSource)actors=actors.filter(r=>sourcePath(r)===path.normalize(request.actorSource));
  if(request.actorPathID)actors=actors.filter(r=>r.pathId===String(request.actorPathID));
  if(!actors.length)problem('NO_ACTOR_BINDING','No exact root Animator matches this request. NPC/UI/Transform aliases are not selected automatically.');
  const avatars=bindings.avatarCandidates;const meshes=bindings.meshes.entries.filter(r=>r.type==='Mesh'||r.name);
  if(!meshes.length)problem('NO_MESH_REFERENCES','No mesh candidates are indexed for this actor.');
  const counts=new Map();for(const a of actors)counts.set(a.pathId,(counts.get(a.pathId)??0)+1);
  const score=a=>(avatars.some(v=>sourcePath(v)===sourcePath(a))?100:0)+(a.map==='zzz'?10:0)+(counts.get(a.pathId)??0);
  actors.sort((a,b)=>score(b)-score(a)||sourcePath(a).localeCompare(sourcePath(b)));const actor=actors[0];
  let files=[sourcePath(actor)];
  if(!avatars.length)problem('NO_AVATAR_BINDING','No exact matching Avatar is indexed.');
  files=sourceSelection.referenceSourceFiles([...avatars,...meshes],files);
  const inheritedCandidate=bindings.baseVariantCandidate;
  const baseBindings=inheritedCandidate?catalog.characters.find(c=>c.id===inheritedCandidate.characterId)?.variants.find(v=>v.id===inheritedCandidate.variantId)?.sourceBindings:null;
  if(inheritedCandidate&&!baseBindings)problem('BASE_SOURCE_CANDIDATE_MISSING','Indexed base-variant candidate is missing from this catalog.');
  if(baseBindings)files=sourceSelection.referenceSourceFiles([...(baseBindings.avatarCandidates??[]),...(baseBindings.meshes?.entries??[])],files);
  const names=unique(bindings.animations.entries.map(r=>r.name));
  const clips=request.clipNames??names;
  if(!Array.isArray(clips)||!clips.length||clips.some(n=>typeof n!=='string'||!names.includes(n)))problem('INVALID_CLIPS','Choose exact clips indexed for this model. Default selection includes all indexed original motions.');
  for(const name of clips){const refs=bindings.animations.entries.filter(r=>r.name===name);if(!refs.some(r=>files.includes(sourcePath(r))))files.push(sourcePath(refs.find(r=>r.map===actor.map)??refs[0]));}
  const proxyNames=unique(bindings.excludedLodOrShadowMeshes.entries.map(r=>bindings.separateMeshPrefix&&r.name.startsWith(bindings.separateMeshPrefix)?r.name.slice(bindings.separateMeshPrefix.length):r.name));
  config={files:unique(files),animatorName:actor.name,animatorPathID:actor.pathId,clipNames:clips,excludeMeshNames:unique([...proxyNames,actor.name+'_LOD3',actor.name+'_LoD3',bindings.modelExactName.replace(/_Model$/,'')+'_LOD3']),cabMap:path.join(ROOT,'extraction/zzz/tools/AnimeStudioUltimate/Maps',actor.map==='zzz_patch'?'zzz_patch.bin':'zzz.bin'),format:'gltf'};
  if(actor.cab)config.animatorCab=actor.cab;
  selection={kind:'reference-graph-preflight',actor,baseSourceCandidate:inheritedCandidate??null,baseCandidatePolicy:'load-source-candidates-only; selected-actor-reference-graph-controls-export',meshFormats:unique(meshes.map(m=>bindings.separateMeshPrefix&&m.name.startsWith(bindings.separateMeshPrefix)?'split-mesh':'mesh')),sourceMeshReferences:meshes.map(m=>({name:m.name,pathId:String(m.pathId),cab:m.cab??null,source:m.source})),sourceMeshNames:unique(meshes.map(m=>m.name)),catalogReadiness:variant.readiness,warning:'Indexed candidates only seed source loading. Renderer PPtr and skin references must resolve and pass the source component audit before publication.'};
 }
 const allClipNames=unique(bindings.animations.entries.map(r=>r.name)).sort();
 config.clipNames=unique(request.clipNames??allClipNames);
 if(!config.clipNames.length||config.clipNames.some(n=>!allClipNames.includes(n)))problem('INVALID_CLIPS','Requested clip is absent from this source family.');
 config.files=unique(config.files.map(p=>path.normalize(p)));
 // Cover the complete motion inventory with source-indexed blocks. Reuse files
 // already selected for geometry; do not truncate motion count or block count.
 const missingClips=new Set(config.clipNames);
 for(const r of bindings.animations.entries)if(config.files.includes(sourcePath(r)))missingClips.delete(r.name);
 while(missingClips.size){
  const candidates=new Map();for(const r of bindings.animations.entries)if(missingClips.has(r.name)){const file=sourcePath(r);if(!candidates.has(file))candidates.set(file,new Set());candidates.get(file).add(r.name);}
  const best=[...candidates].sort((a,b)=>b[1].size-a[1].size||a[0].localeCompare(b[0]))[0];if(!best)problem('MOTION_SOURCE_MISSING','Indexed motion has no source block.');
  config.files.push(best[0]);for(const name of best[1])missingClips.delete(name);
 }
 config.files=unique(config.files);
 for(const file of [...config.files,config.cabMap])if(!await exists(file))problem('SOURCE_FILE_MISSING',`Required local source file is missing: ${file}`);
 const bytes=(await Promise.all(config.files.map(p=>fs.stat(p)))).reduce((n,s)=>n+s.size,0);
 const plan={characterId,variantId,output,selection,explicitSourceBytes:bytes,config};
 if(argv.includes('--dry-run')||request.dryRun){console.log(JSON.stringify({status:'planned',...plan}));return;}
 jobDir=insideRoot(path.join(ROOT,'.cache/extraction-jobs',`zzz-${characterId}-${variantId}-${randomUUID()}`));await fs.mkdir(jobDir,{recursive:true});
 config.output=path.join(jobDir,'prepared');await fs.mkdir(config.output,{recursive:true});
 const configPath=path.join(jobDir,'config.json'),metadataPath=path.join(jobDir,'metadata.json'),log=path.join(jobDir,'extract.log');
 await fs.writeFile(configPath,JSON.stringify(config,null,2));await fs.writeFile(path.join(jobDir,'selection.json'),JSON.stringify(plan,null,2));
 const metadata={id:`${character.internalRoot}:${variantId}`,name:`ZZZ · ${characterId==='Anbi'?'앤비':character.label}${variantId==='default'?'':` · ${variant.label}`}`,animationPrefixes:bindings.animationPrefixes,provenance:`Local ZZZ ${catalog.game.version}; original actor ${config.animatorName}, PathID ${config.animatorPathID}; ${config.files.length} explicitly indexed source blocks plus CAB dependency closure; AnimeStudioUltimate v1.7.0 managed loader/ModelConverter and native ACL; no generated motion. Original toon shaders approximated. ${selection.kind==='verifiedRecipe'?'Previously verified Anbi recipe.':'New extraction; viewer validation required.'}`};
 await fs.writeFile(metadataPath,JSON.stringify(metadata,null,2));
 stage='unity-export';console.error(JSON.stringify({stage,jobDir,characterId,variantId,explicitFiles:config.files.length}));
 const python=process.env.CHARACTER_STUDIO_PYTHON??'py';await run(python,[...(path.basename(python).toLowerCase().startsWith('py.')||python==='py'?['-3']:[]),path.join(ROOT,'tools/export-unity.py'),'--config',configPath],log);
 stage='export-validation';const report=JSON.parse(await fs.readFile(path.join(config.output,'export-report.json'),'utf8'));const gltf=JSON.parse(await fs.readFile(path.join(config.output,'character.gltf'),'utf8'));
 if(!gltf.meshes?.length||!gltf.skins?.length||!gltf.animations?.length)problem('INCOMPLETE_GLTF','Export has no meshes, skins or animation.');
 if(gltf.meshes.every(m=>/LOD3|HairShadow/i.test(m.name??'')))problem('PROXY_ONLY_GLTF','Export contains only proxy or shadow geometry.');
 if(config.clipNames.some(n=>!gltf.animations.some(a=>a.name===n)))problem('MISSING_EXPORTED_CLIP','A requested original clip is absent from glTF.');
 stage='prepare-manifest';await run(process.execPath,[path.join(ROOT,'tools/prepare-zzz.mjs'),config.output,metadataPath],log);
 const manifestPath=path.join(config.output,'manifest.json'),manifest=JSON.parse(await fs.readFile(manifestPath,'utf8'));
 manifest.motionInventory={policy:'actor-family-all-v1',signature:createHash('sha256').update(JSON.stringify(allClipNames)).digest('hex'),available:allClipNames.length,exported:report.animations.length,truncated:config.clipNames.length<allClipNames.length};
 manifest.preparationPipeline.signature=converterVersion;
 await fs.writeFile(manifestPath,JSON.stringify(manifest,null,2));
 stage='component-audit';await run(python,[...(path.basename(python).toLowerCase().startsWith('py.')||python==='py'?['-3']:[]),path.join(ROOT,'tools/component_audit.py'),'--input',config.output],log);
 stage='pack';const staged=path.join(jobDir,'result.charpack');await run(process.execPath,[path.join(ROOT,'tools/pack-character.mjs'),'--input',config.output,'--manifest',path.join(config.output,'manifest.json'),'--output',staged],log);
 const digest=createHash('sha256').update(await fs.readFile(staged)).digest('hex');
 const result={status:'extracted-needs-viewer-verification',characterId,variantId,output,jobDir,log,sha256:digest,actorPathID:config.animatorPathID,meshes:report.meshes,animations:report.animations.length,explicitSourceBytes:bytes,originalGamePhysics:'not_reconstructed'};
 await fs.writeFile(path.join(jobDir,'result.json'),JSON.stringify(result,null,2));stage='publish';await fs.mkdir(path.dirname(output),{recursive:true});const pending=path.join(path.dirname(output),'.'+path.basename(output)+'.'+randomUUID()+'.pending');await fs.copyFile(staged,pending);await fs.rename(pending,output);console.log(JSON.stringify(result));
}
main().catch(async error=>{
 let diagnostic='';if(jobDir)try{diagnostic=(await fs.readFile(path.join(jobDir,'extract.log'),'utf8')).slice(-10000);}catch{}
 if(jobDir&&stage==='unity-export')try{const report=JSON.parse(await fs.readFile(path.join(jobDir,'prepared/export-report.json'),'utf8'));if(report.code?.startsWith('QUALITY_')){error.code=report.code;error.message=report.code+': source texture resolution/mesh LOD policy rejected this export.';}}catch{}
 const detail=error.code==='EXTRACTION_STAGE_FAILED'?explainExtractionFailure(diagnostic):{code:error.code??'UNEXPECTED_ERROR',message:error.message};
 console.log(JSON.stringify({status:'failed',stage,...detail,originalMessage:error.message,diagnosticTail:diagnostic.slice(-2500),jobDir,log:jobDir?path.join(jobDir,'extract.log'):null}));process.exitCode=1;
});
