#!/usr/bin/env node
// Selective developer-side HIT2 extraction. Reads only catalog-whitelisted packages.
const fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process'),crypto=require('node:crypto');
const root=path.resolve(__dirname,'..');
const { motionPlan }=require('../desktop/hit2-motions.cjs');
const usage='node tools/extract-hit2-entry.cjs --entry <catalog-id> --output <file.charpack> [--class-code Bow] [--game-root F:/HIT2] [--job-dir directory] [--max-motions all]';
const argv=process.argv.slice(2),opts={};
for(let i=0;i<argv.length;i++){
 if(argv[i]==='--help'){console.log(usage);process.exit(0);}
 if(!['--entry','--output','--class-code','--game-root','--job-dir','--max-motions','--python','--hair'].includes(argv[i])||!argv[i+1]||argv[i+1].startsWith('--')){console.error(usage);process.exit(2);}
 opts[argv[i].slice(2)]=argv[++i];
}
function progress(phase,detail){console.log(JSON.stringify({type:'progress',phase,detail}));}
function walk(dir){return fs.existsSync(dir)?fs.readdirSync(dir,{withFileTypes:true}).flatMap(x=>x.isDirectory()?walk(path.join(dir,x.name)):x.isFile()?[path.join(dir,x.name)]:[]):[];}
function verify(folder){
 const manifest=JSON.parse(fs.readFileSync(path.join(folder,'manifest.json'),'utf8'));
 const doc=JSON.parse(fs.readFileSync(path.join(folder,manifest.model),'utf8'));
 if(!doc.meshes?.length||!doc.skins?.length||!doc.nodes?.length||!doc.animations?.length)throw Error('변환 결과에 메시·스킨·뼈·모션 중 일부가 없습니다.');
 const buffers=doc.buffers.map(x=>fs.readFileSync(path.join(folder,x.uri)));
 for(let i=0;i<buffers.length;i++)if(buffers[i].length!==doc.buffers[i].byteLength)throw Error('glTF buffer length mismatch');
 const widths={SCALAR:1,VEC2:2,VEC3:3,VEC4:4,MAT4:16},sizes={5120:1,5121:1,5122:2,5123:2,5125:4,5126:4};
 for(const a of doc.accessors){const v=doc.bufferViews[a.bufferView],width=widths[a.type],size=sizes[a.componentType];if(!width||!size||a.count<0)throw Error('Invalid glTF accessor');const last=(a.byteOffset||0)+Math.max(0,a.count-1)*(v.byteStride||width*size)+(a.count?width*size:0);if(last>v.byteLength||(v.byteOffset||0)+v.byteLength>buffers[v.buffer].length)throw Error('Accessor outside buffer');}
 for(const s of doc.skins)if(!s.joints.length||s.joints.some(j=>j<0||j>=doc.nodes.length)||doc.accessors[s.inverseBindMatrices].count!==s.joints.length)throw Error('Invalid skin/bone references');
 for(const m of doc.meshes)for(const p of m.primitives){if(!doc.accessors[p.attributes.POSITION]?.count||p.attributes.JOINTS_0===undefined||p.attributes.WEIGHTS_0===undefined)throw Error('Mesh has no vertices or skin weights');}
 for(const anim of doc.animations){if(!anim.channels.length||anim.channels.some(c=>!anim.samplers[c.sampler]||!doc.nodes[c.target.node]))throw Error('Animation has no valid bone channels');}
 for(const image of doc.images||[])if(!fs.existsSync(path.join(folder,image.uri)))throw Error('Missing exported image');
 return {meshes:doc.meshes.length,skins:doc.skins.length,nodes:doc.nodes.length,animations:doc.animations.length,images:(doc.images||[]).length,walkPresent:manifest.animations.some(x=>x.category==='walk'),scope:'structure only; visual and runtime animation QA remain separate'};
}
async function main(){
 if(!opts.entry||!opts.output)throw Error(usage);
 const catalog=JSON.parse(fs.readFileSync(path.join(root,'catalog/hit2-discovery.json'),'utf8'));
 const entry=catalog.appearanceEntries.find(x=>x.id===opts.entry);
 if(!entry){if(catalog.weaponEntries.some(x=>x.id===opts.entry))throw Error('무기 장착은 원본 소켓 검증 전이라 아직 지원하지 않습니다.');throw Error('카탈로그에 없는 HIT2 외형 ID입니다.');}
 if(!entry.selectable||!entry.defaultBody)throw Error('이 외형에는 확인된 본체 후보가 없습니다.');
 const hairCandidates=entry.componentPlan?.hair?.candidates||entry.hairCandidates.map(asset=>({asset,label:path.posix.basename(asset),appearanceLinkVerified:true}));
 const requestedHair=opts.hair;
 const hair=requestedHair==='none'?null:requestedHair?hairCandidates.find(c=>c.asset===requestedHair)?.asset:(entry.componentPlan?.hair?.selectedAsset||entry.hairCandidates[0]||null);
 if(requestedHair&&requestedHair!=='none'&&!hair)throw Error('이 체형의 카탈로그에 없는 머리카락 선택입니다.');
 const groupMap=catalog.animationFamilies[entry.family]||{};
 const wanted=opts['class-code']||entry.classCode||entry.animationSelection.classGroupOptions[0];
 const classGroup=Object.keys(groupMap).find(x=>x.toLowerCase()===String(wanted).toLowerCase()&&!['skin','mount','nonbattle'].includes(x.toLowerCase()));
 if(!classGroup)throw Error('선택 계열에 해당 직업의 원본 모션 그룹이 없습니다. 직업을 선택해주세요.');
 const inventory=motionPlan(catalog,entry,classGroup);
 const max=!opts['max-motions']||opts['max-motions']==='all'?inventory.paths.length:Number(opts['max-motions']);if(!Number.isSafeInteger(max)||max<1)throw Error('--max-motions must be all or an explicit positive integer');
 const output=path.resolve(opts.output);if(path.extname(output).toLowerCase()!=='.charpack')throw Error('출력은 .charpack 파일이어야 합니다.');
 const job=opts['job-dir']?path.resolve(opts['job-dir']):path.join(root,'local-assets/jobs',`hit2-${crypto.randomUUID()}`);
 if(job===root||job===path.parse(job).root)throw Error('Invalid job directory');
 fs.mkdirSync(job,{recursive:true});const exports=path.join(job,'exports'),prepared=path.join(job,'prepared'),logs=path.join(job,'logs'),tmp=path.join(job,'tmp');
 if(fs.existsSync(exports)||fs.existsSync(prepared))throw Error('작업 폴더는 새 경로여야 합니다.');
 for(const dir of [exports,prepared,logs,tmp])fs.mkdirSync(dir,{recursive:true});
 const env={...process.env,TEMP:tmp,TMP:tmp};const gameRoot=path.resolve(opts['game-root']||'F:/HIT2');
 const paks=path.join(gameRoot,'X/Content/Paks');if(!fs.existsSync(paks))throw Error('HIT2 Paks 폴더가 없습니다.');
 const umodel=path.join(root,'extraction/tools/umodel_addi/umodel_64.exe');if(!fs.existsSync(umodel))throw Error('로컬 UModel 추출기가 없습니다. extraction/README.md를 확인해주세요.');
 const keys=JSON.parse(fs.readFileSync(path.join(root,'extraction/local/keys.json'),'utf8'));if(!keys[0]?.key)throw Error('로컬 검증 키가 없습니다.');
 const key=keys[0].key;const aes=path.join(tmp,'aes.txt');fs.writeFileSync(aes,'0x'+key+'\n');
 const run=(file,args,label,timeout=180000,allowFailure=false,cwd=root)=>{const r=cp.spawnSync(file,args,{cwd,env,encoding:'utf8',timeout,maxBuffer:24*1024*1024,windowsHide:true});const text=((r.stdout||'')+(r.stderr||'')).replaceAll(key,'[REDACTED]');fs.writeFileSync(path.join(logs,label+'.log'),text);if((r.error||r.status!==0)&&!allowFailure)throw Error(`${label} 실패: ${r.error?.message||'exit '+r.status}; 로그 ${path.join(logs,label+'.log')}`);return text;};
 const virtual=p=>{if(!p.startsWith(`/Game/Art/Character/PC/${entry.family}/`))throw Error('카탈로그 외형 경로 검증 실패');return p.replace(/^\/Game\//,'/X/Content/');};
 const baseArgs=[`-path=${paks}`,'-game=ue4.25',`-aes=@${aes}`,'-export',`-out=${exports}`,'-png'];
 try{
  progress('model',entry.label);run(umodel,[...baseArgs,'-gltf',virtual(entry.defaultBody)],'body');
  if(hair){progress('hair',entry.label);run(umodel,[...baseArgs,'-gltf',virtual(hair)],'hair');}
  const motions=inventory.paths.slice(0,max);if(!motions.length)throw Error('선택한 원본 모션이 없습니다.');
  progress('animations',`${entry.family}/${classGroup}: ${motions.length}`);
  run(umodel,[...baseArgs,...motions.slice(1).map(p=>'-pkg='+virtual(p)),virtual(motions[0])],'animations');
  // Extra-package export varies among UModel builds. Retry only an absent selected clip.
  for(let i=0;i<motions.length;i++){const stem=path.posix.basename(motions[i],'.uasset');if(!walk(exports).some(f=>path.basename(f)===stem+'.psa'))run(umodel,[...baseArgs,virtual(motions[i])],`animation-${i}`);if(!walk(exports).some(f=>path.basename(f)===stem+'.psa'))throw Error(`원본 모션 내보내기 누락: ${stem}`);}
  const expectedName=p=>path.posix.basename(p,'.uasset')+'.gltf';
  const bodyFile=walk(exports).find(f=>path.basename(f)===expectedName(entry.defaultBody));const hairFile=hair?walk(exports).find(f=>path.basename(f)===expectedName(hair)):null;
  if(!bodyFile||hair&&!hairFile)throw Error('UModel이 선택 본체/머리카락 glTF를 만들지 못했습니다.');
  progress('convert',entry.label);const py=opts.python||'py';const pyargs=[...(opts.python?[]:['-3']),path.join(root,'tools/prepare-hit2.py'),'--exports',exports,'--output',prepared,'--body',bodyFile,'--id',entry.id,'--name',entry.id==='hit2:HF:class:Bow:002'?'HIT2 · 여성 인간 궁수 002':`HIT2 · ${entry.label}`];if(hairFile)pyargs.push('--hair',hairFile);
  run(py,pyargs,'convert');const validation=verify(prepared);
  // Preserve every PNG exported through source material dependencies, including
  // channels not yet bound by our renderer. No resampling or image recompression.
  progress('quality-source','LOD0·원본 텍스처 최대 크기 대조');
  const evidenceDir=path.join(prepared,'quality-source-evidence');fs.mkdirSync(evidenceDir,{recursive:true});
  const rawSource=path.join(job,'raw-source');fs.mkdirSync(rawSource,{recursive:true});
  const exportedPNGs=walk(exports).filter(f=>/\.png$/i.test(f)),observations={policy:'source-Texture2D-platform-dimensions',textures:[],unresolved:[]};
  for(let i=0;i<exportedPNGs.length;i++){
   const png=exportedPNGs[i],relative=path.relative(exports,png),portable=relative.split(path.sep).join('/');
   const copy=path.join(prepared,'source-assets/textures',relative);fs.mkdirSync(path.dirname(copy),{recursive:true});fs.copyFileSync(png,copy);
   // UModel's export layout drops /X/Content, and Engine/Content is shown as Engine/.
   const sourceAsset=(portable.startsWith('Engine/')?'/Engine/Content/'+portable.slice(7):'/X/Content/'+portable).replace(/\.png$/i,'.uasset');
   if(i>=128){observations.unresolved.push({exportedPNG:png,sourceAsset,reason:'bounded-source-probe-limit-128'});continue;}
   progress('quality-texture',`${i+1}/${exportedPNGs.length}: ${path.basename(png)}`);
   const output=run(umodel,[`-path=${paks}`,'-game=ue4.25',`-aes=@${aes}`,'-dump',sourceAsset],`quality-texture-${i}`,90000,true);
   const marker=output.lastIndexOf('Object info:');
   if(marker<0){observations.unresolved.push({exportedPNG:png,sourceAsset,reason:'source-Texture2D-dump-unavailable'});continue;}
   const name=path.basename(png,path.extname(png)),dumpName=`texture-${i}.json`;
   fs.writeFileSync(path.join(evidenceDir,dumpName),JSON.stringify({sourceAsset,exportedPNG:portable,output:output.slice(marker)},null,2));
   observations.textures.push({name,sourceAsset,exportedPNG:png,sourceDump:dumpName});
   const info=output.slice(marker),sx=info.match(/^\s*SizeX\s*=\s*(\d+)/m),sy=info.match(/^\s*SizeY\s*=\s*(\d+)/m),header=fs.readFileSync(png).subarray(0,24);
   if(sx&&sy&&(header.readUInt32BE(16)<Number(sx[1])||header.readUInt32BE(20)<Number(sy[1]))){
    // Declared platform dimensions can precede stripped cooked mips. Save only
    // mismatched textures to prove the first stored mip instead of upscaling.
    run(umodel,[`-path=${paks}`,'-game=ue4.25',`-aes=@${aes}`,'-save',sourceAsset],`quality-raw-${i}`,90000,true,rawSource);
   }
  }
  const observationPath=path.join(evidenceDir,'observations.json');fs.writeFileSync(observationPath,JSON.stringify(observations,null,2));
  run(py,[...(opts.python?[]:['-3']),path.join(root,'tools/inspect-hit2-texture-mip.py'),'--observations',observationPath,'--raw-root',rawSource,'--report',path.join(evidenceDir,'stored-mips.json')],'quality-stored-mips');
  const qualityPath=path.join(prepared,'quality-report.json');
  run(py,[...(opts.python?[]:['-3']),path.join(root,'tools/audit-hit2-quality.py'),'--input',prepared,'--exports',exports,'--report',qualityPath,'--source-observations',observationPath],'quality-audit');
  const qualityAudit=JSON.parse(fs.readFileSync(qualityPath,'utf8'));
  const hairCandidate=hairCandidates.find(c=>c.asset===hair);
  const componentPlan={body:{asset:entry.defaultBody,exported:bodyFile},hair:hair?{asset:hair,exported:hairFile,selection:requestedHair?'user-selected':'dedicated',appearanceLinkVerified:hairCandidate?.appearanceLinkVerified??entry.hairCandidates.includes(hair)}:null,hairCandidates};
  const componentPlanPath=path.join(job,'component-plan.json');fs.writeFileSync(componentPlanPath,JSON.stringify(componentPlan,null,2));
  progress('component-audit','머리카락·부착·재질·텍스처 대조');
  run(py,[...(opts.python?[]:['-3']),path.join(root,'tools/component_audit.py'),'--input',prepared,'--plan',componentPlanPath],'component-audit');
  const componentAudit=JSON.parse(fs.readFileSync(path.join(prepared,'component-audit.json'),'utf8'));
  const manifestPath=path.join(prepared,'manifest.json'),manifest=JSON.parse(fs.readFileSync(manifestPath,'utf8'));
  manifest.motionInventory={policy:inventory.policy,signature:inventory.signature,available:inventory.paths.length,exported:motions.length,truncated:motions.length<inventory.paths.length};
  manifest.quality={policy:'highest-available-cooked-assets-v1',status:qualityAudit.status,highestAvailableQualityVerified:qualityAudit.highestAvailableQualityVerified,report:'quality-report.json',lod:'UModel base glTF LOD0',pngPolicy:'first-readable-source-mip; fail below proven available size; declared-size mismatch without stored-mip evidence remains unknown; no resize',sourcePNGArchive:'source-assets/textures',exportedPNGCount:exportedPNGs.length,rawCookedPackageArchive:{status:'selective-mismatched-textures-only',directory:rawSource,files:walk(rawSource).length,reason:'Original PAKs remain read-only; uasset/uexp/ubulk saved selectively for mip evidence and retained in the job directory, not inside the charpack.'},renderingEquivalentToGame:false};
  manifest.pipeline={...(manifest.pipeline||{}),qualityPolicy:manifest.quality.policy,qualityReport:'quality-report.json',sourceTextureEvidence:'quality-source-evidence/observations.json'};
  fs.writeFileSync(manifestPath,JSON.stringify(manifest,null,2));
  const report={status:componentAudit.status==='passed'&&qualityAudit.status==='passed'?'ready':'ready-with-warnings',entryId:entry.id,family:entry.family,classGroup,defaultClassSelected:!opts['class-code']&&!entry.classCode,bodyAsset:entry.defaultBody,hairAsset:hair||null,motionAssets:motions,validation,componentAudit,qualityAudit,qualityPolicy:manifest.quality,gameItemMappingVerified:false,weaponEquipSupported:false,jobDirectory:job,packagePath:output};
  fs.writeFileSync(path.join(prepared,'selection-report.json'),JSON.stringify(report,null,2));
  progress('pack',entry.label);fs.mkdirSync(path.dirname(output),{recursive:true});const staging=path.join(job,'result.charpack');
  run(process.execPath,[path.join(root,'tools/pack-character.mjs'),'--input',prepared,'--manifest',path.join(prepared,'manifest.json'),'--output',staging],'pack');
  const {unzipSync}=require('fflate');const archive=unzipSync(fs.readFileSync(staging));if(!archive['manifest.json']||!archive['character.gltf'])throw Error('생성된 패키지 검증 실패');
  const publishing=output+'.'+crypto.randomUUID()+'.tmp';
  try{fs.copyFileSync(staging,publishing);fs.renameSync(publishing,output);}finally{if(fs.existsSync(publishing))fs.unlinkSync(publishing);}
  report.packageBytes=fs.statSync(output).size;report.reportPath=path.join(job,'extraction-report.json');fs.writeFileSync(report.reportPath,JSON.stringify(report,null,2));
  console.log(JSON.stringify({type:'result',...report}));
 }finally{try{fs.unlinkSync(aes);}catch{}}
}
main().catch(error=>{console.error(JSON.stringify({type:'error',message:error.message}));process.exitCode=1;});
