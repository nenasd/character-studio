const fs=require('node:fs/promises'),path=require('node:path'),crypto=require('node:crypto'),{createReadStream}=require('node:fs');
const jobReference=/[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}/gi;
const {compactMotionReference,motionReferenceFields}=require('./motion-reference.cjs');
const {readJsonProjection}=require('./json-projection.cjs');
const {extractorCacheSlots}=require('./extractor-backends.cjs');
const jobSourceFields={sourceContext:true,manifest:{kind:true,model:true}};
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const normalized=file=>process.platform==='win32'?file.toLowerCase():file;
const inside=(root,file)=>normalized(file).startsWith(normalized(root)+path.sep);
const same=(a,b)=>normalized(a)===normalized(b);
const cacheFileBatchSize=16;
class ImportCache{
 constructor(workspace){this.workspace=path.resolve(workspace);this.base=path.join(this.workspace,'.cache/imports');}
 // Never follow a junction/symlink at any level, including the cache roots.
 async check(file){const full=path.resolve(file);if(!inside(this.workspace,full))throw Error('캐시 경로가 작업 폴더 밖입니다.');let at=this.workspace;for(const part of path.relative(this.workspace,full).split(path.sep)){at=path.join(at,part);let s;try{s=await fs.lstat(at);}catch(e){if(e.code==='ENOENT')return false;throw e;}if(s.isSymbolicLink())throw Error('링크로 연결된 캐시는 삭제하지 않습니다.');}const real=await fs.realpath(full),root=await fs.realpath(this.workspace);if(!inside(root,real))throw Error('캐시 실제 경로가 작업 폴더 밖입니다.');return true;}
 async read(file,{limit=64*1024**2,projection}={}){
  if(!await this.check(file))return null;
  const stat=await fs.stat(file);
  if(!stat.isFile())throw Error('캐시 연결 기록 크기가 비정상입니다.');
  if(stat.size<=limit)return JSON.parse(await fs.readFile(file,'utf8'));
  if(projection)return readJsonProjection(file,projection);
  throw Error('캐시 연결 기록 크기가 비정상입니다.');
 }
 async directory(dir){if(!inside(this.workspace,path.resolve(dir)))throw Error('잘못된 캐시 보존 경로입니다.');let at=this.workspace;for(const part of path.relative(this.workspace,dir).split(path.sep)){at=path.join(at,part);if(!await this.check(at))await fs.mkdir(at);}}
 async write(file,value){await this.directory(path.dirname(file));if(await this.check(file)){if(!(await fs.lstat(file)).isFile())throw Error('잘못된 캐시 연결 기록입니다.');}const temp=file+'.'+crypto.randomUUID()+'.tmp';await fs.writeFile(temp,JSON.stringify(value),{flag:'wx'});await fs.rename(temp,file);}
 cacheSlot(file){const parts=path.relative(this.workspace,path.resolve(file)).split(path.sep).map(normalized);return parts.length===4&&parts[0]==='.cache'&&parts[1]==='extractors'&&extractorCacheSlots.includes(parts[3]);}
 async extractorCacheTargets(){
  const extractors=path.join(this.workspace,'.cache','extractors');
  if(!await this.check(extractors))return [];
  const runtimes=await fs.readdir(extractors,{withFileTypes:true});
  return runtimes.filter(entry=>entry.isDirectory()&&/^unity-v\d+(?:-|$)/i.test(entry.name))
   .flatMap(entry=>extractorCacheSlots.map(slot=>path.join(extractors,entry.name,slot)));
 }
 async sharedCacheTarget(alias){
  await this.check(path.dirname(alias));
  if(!this.cacheSlot(alias))throw Error('허용되지 않은 캐시 링크입니다: '+alias);
  const validateTarget=target=>{
   if(!this.cacheSlot(target)||!same(path.basename(target),path.basename(alias)))throw Error('공유 캐시 링크가 삭제 가능한 작업 캐시 밖을 가리킵니다: '+alias);
  };
  let target;
  try{target=await fs.realpath(alias);}
  catch(error){
   if(error.code!=='ENOENT')throw error;
   const link=path.resolve(path.dirname(alias),await fs.readlink(alias));
   validateTarget(link);
   if(!await this.check(link))return null;
   throw error;
  }
  validateTarget(target);
  if(!await this.check(target)||!(await fs.lstat(target)).isDirectory())throw Error('공유 캐시 연결 대상이 폴더가 아닙니다.');
  return target;
 }
 async validateAliases(targets,onlyTarget){for(const [alias,expected]of targets.aliases??[]){if(onlyTarget&&!same(onlyTarget,expected))continue;await this.check(path.dirname(alias));const stat=await fs.lstat(alias);if(!stat.isSymbolicLink()||!same(await fs.realpath(alias),expected))throw Error('공유 캐시 연결이 변경됐습니다. 다시 시도하세요.');await this.check(expected);}}
 async targets(){
  const folders=['imports/jobs','imports/trash','imports/targets','imports/appearance-inventories','imports/catalogs','wardrobe','anime-source-inventory','anime-hierarchy-inventory','anime-protocol-inventory','anime-native-route-inventory','unity-shader-evidence','unity-vertex-evidence','native-component-defaults'];
  const raw=folders.map(p=>path.join(this.workspace,'.cache',p));
  raw.push(...await this.extractorCacheTargets());
  if(await this.check(this.base))for(const f of await fs.readdir(this.base))if(/^[a-f0-9]{64}\.json(?:\.tmp)?$/i.test(f))raw.push(path.join(this.base,f));
  const targets=[],aliases=new Map(),keepRoots=new Set(),seen=new Set();for(let target of raw){let stat;try{stat=await fs.lstat(target);}catch(e){if(e.code!=='ENOENT')throw e;}
   if(stat?.isSymbolicLink()){
    const real=await this.sharedCacheTarget(target);
    if(!real)continue;
    aliases.set(target,real);keepRoots.add(normalized(real));target=real;
   }
   const key=normalized(target);if(!seen.has(key)){seen.add(key);targets.push(target);}
  }return Object.assign(targets,{aliases,keepRoots});
 }
 validateCacheEntry(entry){
  if(entry.isSymbolicLink())throw Error('링크로 연결된 캐시는 삭제하지 않습니다.');
  if(!entry.isDirectory()&&!entry.isFile())throw Error('지원하지 않는 캐시 파일 종류입니다.');
 }
 async cacheDirectoryEntries(dir){
  const entries=await fs.readdir(dir,{withFileTypes:true});
  for(const entry of entries)this.validateCacheEntry(entry);
  return entries;
 }
 // Preflight every target before deleting any of them. Only directories need a
 // separate path check; the directory listing already identifies file and link types.
 async validateTree(file){
  if(!await this.check(file))return;
  const stat=await fs.lstat(file);
  this.validateCacheEntry(stat);
  if(!stat.isDirectory())return;
  for(const entry of await this.cacheDirectoryEntries(file)){
   if(entry.isDirectory())await this.validateTree(path.join(file,entry.name));
  }
 }
 async statCacheFile(file){
  let stat;
  try{stat=await fs.lstat(file);}
  catch(error){if(error.code==='ENOENT')return;throw error;}
  this.validateCacheEntry(stat);
  if(!stat.isFile())throw Error('정리 중 캐시 파일이 변경됐습니다. 다시 시도하세요.');
  return stat;
 }
 async visitFile(file,stat,remove,result){
  if(!stat)return;
  if(remove){
   try{await fs.unlink(file);}
   catch(error){if(error.code==='ENOENT')return;throw error;}
  }
  result.bytes+=stat.size;
  result.files++;
 }
 async visit(file,remove,result,keepRoots=new Set(),signal){
  signal?.throwIfAborted();
  if(!await this.check(file))return;
  const stat=await fs.lstat(file);
  this.validateCacheEntry(stat);
  if(stat.isFile()){
   if(!remove||await this.check(file))await this.visitFile(file,stat,remove,result);
   return;
  }

  const files=[];
  for(const entry of await this.cacheDirectoryEntries(file)){
   const child=path.join(file,entry.name);
   if(entry.isDirectory())await this.visit(child,remove,result,keepRoots,signal);
   else files.push(child);
  }
  for(let start=0;start<files.length;start+=cacheFileBatchSize){
   signal?.throwIfAborted();
   // Check the shared parent before reading the leaves and before starting
   // the unlinks. unlink itself never follows a leaf symlink.
   if(!await this.check(file))return;
   const batch=files.slice(start,start+cacheFileBatchSize);
   const stats=await Promise.all(batch.map(child=>this.statCacheFile(child)));
   signal?.throwIfAborted();
   if(remove&&!await this.check(file))return;
   const outcomes=await Promise.allSettled(batch.map((child,index)=>this.visitFile(child,stats[index],remove,result)));
   const failure=outcomes.find(outcome=>outcome.status==='rejected');
   if(failure)throw failure.reason;
  }
  if(remove&&!keepRoots.has(normalized(file))&&await this.check(file))await fs.rmdir(file);
 }
 async info(){const result={bytes:0,files:0};const targets=await this.targets();await this.validateAliases(targets);for(const file of targets)await this.visit(file,false,result,targets.keepRoots);return result;}
 async archiveJobs(){const jobs=path.join(this.base,'jobs');if(!await this.check(jobs))return;for await(const entry of await fs.opendir(jobs)){if(!entry.isDirectory()||!uuid.test(entry.name))continue;await this.archiveJob(path.join(jobs,entry.name),entry.name);}}
 // Keep the small source record (context + compact skeleton) so saved models can still add motions after the job folder is gone.
 async archiveJob(dir,name){
  // A superseded job can already have a saved reference and no prepared model.
  if(await this.sourceRecord(name))return;
  let result;
  try{result=await this.read(path.join(dir,'result.json'),{projection:jobSourceFields});}
  catch(error){if(error instanceof SyntaxError)return;throw error;}
  if(!result?.sourceContext||!result.manifest||result.manifest.kind==='deferred-motions')return;

  const context=result.sourceContext,model=result.manifest.model;
  if(!['unity','unreal'].includes(context.engine)||typeof model!=='string')throw Error('원본 연결 기록을 보존하지 못했습니다.');
  const prepared=path.join(dir,'prepared'),original=path.resolve(prepared,model);
  if(!inside(prepared,original)||!(context.engine==='unity'?/\.(fbx|gltf)$/i:/\.gltf$/i).test(original))throw Error('잘못된 모델 참조입니다.');

  const record={schemaVersion:1,sourceContext:context},destination=path.join(this.base,'source-records');
  if(/\.gltf$/i.test(original)){
   const ref=await this.read(original,{projection:motionReferenceFields});
   const skeleton=compactMotionReference(ref);
   record.reference=name+'.gltf';
   await this.write(path.join(destination,record.reference),skeleton);
  }
  await this.write(path.join(destination,name+'.json'),record);
 }
 // Superseded result of the same target: credentials and motion provenance kept, result.json/log kept as a husk,
 // everything else moved to trash (purged in the background) and its result cache removed.
 async retireJob(registry,dir,cacheFile){if(!await this.check(dir))return false;await this.preserveCredentials(registry,Object.assign([dir],{aliases:new Map()}));await this.archiveJob(dir,path.basename(dir));
  if(cacheFile&&await this.check(cacheFile))await fs.unlink(cacheFile);
  const bin=path.join(this.base,'trash',path.basename(dir)+'-'+crypto.randomUUID().slice(0,8));await this.directory(bin);
  for(const entry of await fs.readdir(dir))if(!['result.json','extract.log','pruned.json'].includes(entry)){await this.check(path.join(dir,entry));await fs.rename(path.join(dir,entry),path.join(bin,entry));}
  await this.write(path.join(dir,'pruned.json'),{retiredAt:new Date().toISOString(),reason:'superseded'});return true;}
 async purgeTrash(){const trash=path.join(this.base,'trash');if(!await this.check(trash))return;for(const entry of await fs.readdir(trash))await this.visit(path.join(trash,entry),true,{bytes:0,files:0});}

 // Automatic retention. Never touches registrations, settings, the saved library or source records.
 // failed/cancelled jobs: intermediates removed, logs and archive diagnostics kept.
 // successful jobs: removed when no result cache points at them, or when least recently used above capBytes.
 async pruneFailedJob(registry,dir){if(!await this.check(dir))return 0;const r={bytes:0,files:0};await this.preserveCredentials(registry,Object.assign([dir],{aliases:new Map()}));
  for(const entry of await fs.readdir(dir,{withFileTypes:true})){const file=path.join(dir,entry.name);
   if(entry.isDirectory()){if(entry.name==='export'){for(const inner of await fs.readdir(file))if(!['archive-diagnostics.json','input-diagnostics.json'].includes(inner))await this.visit(path.join(file,inner),true,r);}else await this.visit(file,true,r);}
   else if(/private|key-candidates|\.usmap$/i.test(entry.name))await this.visit(file,true,r);}
  await this.write(path.join(dir,'pruned.json'),{prunedAt:new Date().toISOString(),bytes:r.bytes});return r.bytes;}
 async jobSize(dir,known,signal){const stat=await fs.stat(dir);if(known&&known.mtimeMs===stat.mtimeMs)return known.bytes;const r={bytes:0,files:0};await this.visit(dir,false,r,undefined,signal);return r.bytes;}
 async referencedJobs(file,stat,memo,next,signal){const name=path.basename(file).toLowerCase(),stamp=stat.size+':'+stat.mtimeMs,saved=memo?.[name];
  if(saved?.stamp===stamp&&Array.isArray(saved.ids)&&saved.ids.every(id=>typeof id==='string')){next[name]=saved;return new Set(saved.ids);}
  // Pieces overlap by one id length, so every id the whole-file scan found is found.
  const ids=new Set();let tail='';for await(const chunk of createReadStream(file,{encoding:'utf8',highWaterMark:1024*1024,signal})){const text=tail+chunk;for(const m of text.matchAll(jobReference))ids.add(m[0].toLowerCase());tail=text.slice(-35);}
  next[name]={stamp,ids:[...ids]};return ids;}
 async sweep(registry,{capBytes=30*1024**3,minAgeMs=24*3600e3,pinned=new Set(),busy=()=>new Set(),lock=async fn=>{await fn();return true;},dryRun=false,now=Date.now(),signal}={}){
  const jobs=path.join(this.base,'jobs'),report={dryRun,capBytes,failed:{jobs:0,bytes:0},orphan:{jobs:0,bytes:0},evicted:{jobs:0,bytes:0},kept:{jobs:0,bytes:0},skipped:[]};
  signal?.throwIfAborted();
  if(!await this.check(jobs))return report;
  const refs=new Map(),caches=[];
  // Job ids each result cache refers to. Read in 1 MiB pieces (results reach hundreds of MB; reading whole ones blocked the
  // app's main thread for most of a minute at startup) and reused while a file keeps its size and modification time.
  const refsFile=path.join(this.base,'cache-job-refs.json');let refMemo={};try{refMemo=await this.read(refsFile)??{};}catch{refMemo={};}const nextRefMemo={};
  for(const f of await fs.readdir(this.base))if(/^[a-f0-9]{64}\.json$/i.test(f)){signal?.throwIfAborted();const file=path.join(this.base,f);if(!await this.check(file))continue;const stat=await fs.stat(file),ids=await this.referencedJobs(file,stat,refMemo,nextRefMemo,signal);
   const cache={file,mtimeMs:stat.mtimeMs,ids};caches.push(cache);for(const id of ids){const r=refs.get(id)??{lastUsed:0,caches:[]};r.lastUsed=Math.max(r.lastUsed,stat.mtimeMs);r.caches.push(cache);refs.set(id,r);}}
  const sizesFile=path.join(this.base,'job-sizes.json');let sizes={};try{sizes=await this.read(sizesFile)??{};}catch{sizes={};}const nextSizes={};
  const failed=[],orphan=[],referenced=[];
  for(const entry of await fs.readdir(jobs,{withFileTypes:true})){if(!entry.isDirectory()||!uuid.test(entry.name))continue;const id=entry.name.toLowerCase(),dir=path.join(jobs,entry.name);
   signal?.throwIfAborted();
   let stat;try{stat=await fs.stat(path.join(dir,'result.json'));}catch(e){if(e.code!=='ENOENT')throw e;}const dirStat=await fs.stat(dir),mtimeMs=Math.max(dirStat.mtimeMs,stat?.mtimeMs??0);
   const guarded=pinned.has(id)||busy().has(id)||now-mtimeMs<minAgeMs;
   if(!stat){let pruned=false;try{await fs.access(path.join(dir,'pruned.json'));pruned=true;}catch{}if(!pruned&&!guarded)failed.push({id,dir});continue;}
   const bytes=await this.jobSize(dir,sizes[id],signal);nextSizes[id]={mtimeMs:dirStat.mtimeMs,bytes};
   const ref=refs.get(id);if(!ref){if(guarded){report.kept.jobs++;report.kept.bytes+=bytes;}else orphan.push({id,dir,bytes});continue;}
   referenced.push({id,dir,bytes,lastUsed:Math.max(ref.lastUsed,mtimeMs),guarded:guarded||now-ref.lastUsed<minAgeMs,caches:ref.caches});}
  signal?.throwIfAborted();
  if(!dryRun){await this.write(sizesFile,nextSizes);try{await this.write(refsFile,nextRefMemo);}catch{/* the memo only saves reading time */}}
  referenced.sort((a,b)=>b.lastUsed-a.lastUsed);let total=0;const evict=[];
  for(const job of referenced){if(job.guarded||total+job.bytes<=capBytes){total+=job.bytes;report.kept.jobs++;report.kept.bytes+=job.bytes;}else evict.push(job);}
  for(const job of failed){signal?.throwIfAborted();if(dryRun){report.failed.jobs++;report.failed.bytes+=(await this.jobSize(job.dir,undefined,signal)) ;continue;}
   try{if(!await lock(async()=>{if(busy().has(job.id))throw Error('busy');report.failed.bytes+=await this.pruneFailedJob(registry,job.dir);report.failed.jobs++;}))report.skipped.push({id:job.id,reason:'locked'});}catch(e){report.skipped.push({id:job.id,reason:e.message});}}
  const trash=path.join(this.base,'trash');
  const remove=async(job,kind)=>{signal?.throwIfAborted();if(dryRun){report[kind].jobs++;report[kind].bytes+=job.bytes;return;}
   try{const done=await lock(async()=>{if(busy().has(job.id))throw Error('busy');
     // A cache hit touches its file; skip anything used after planning.
     for(const cache of job.caches??[]){let stat;try{stat=await fs.stat(cache.file);}catch{continue;}if(stat.mtimeMs>cache.mtimeMs)throw Error('used during cleanup');}
     await this.preserveCredentials(registry,Object.assign([job.dir],{aliases:new Map()}));await this.archiveJob(job.dir,path.basename(job.dir));
     for(const cache of job.caches??[])if(await this.check(cache.file))await fs.unlink(cache.file);
     await this.directory(trash);await this.check(job.dir);await fs.rename(job.dir,path.join(trash,path.basename(job.dir)));});
    if(done){report[kind].jobs++;report[kind].bytes+=job.bytes;}else report.skipped.push({id:job.id,reason:'locked'});}catch(e){report.skipped.push({id:job.id,reason:e.message});}};
  for(const job of orphan)await remove(job,'orphan');
  for(const job of evict)await remove(job,'evicted');
  signal?.throwIfAborted();
  if(!dryRun&&await this.check(trash))for(const entry of await fs.readdir(trash)){signal?.throwIfAborted();await this.visit(path.join(trash,entry),true,{bytes:0,files:0});}
  if(!dryRun)await this.write(path.join(this.base,'sweep-report.json'),{...report,finishedAt:new Date().toISOString()});
  return report;
 }

 // Content-addressed copy under imports/credentials, which no cache cleanup removes.
 async storeCredential(full,kind){if(!await this.check(full))throw Error('등록된 키·매핑 파일을 보존하지 못했습니다.');const stat=await fs.stat(full);if(!stat.isFile()||stat.size>64*1024**2)throw Error('등록된 키·매핑 파일 크기가 비정상입니다.');const bytes=await fs.readFile(full),digest=crypto.createHash('sha256').update(bytes).digest('hex'),dest=path.join(this.base,'credentials',digest+(kind==='mappingFile'?'.usmap':'.json'));await this.directory(path.dirname(dest));await this.check(dest);await fs.writeFile(dest,bytes);
  // A derived mapping keeps its manifest beside the stored copy (validated against these bytes when read).
  if(kind==='mappingFile'){let side=null;try{side=await fs.readFile(full+'.derivation.json');}catch(e){if(e.code!=='ENOENT')throw e;}if(side){if(side.length>1024**2)throw Error('파생 매핑 기록 크기가 비정상입니다.');await fs.writeFile(dest+'.derivation.json',side);}}
  return dest;}
 // Completed job whose result cache never points into its folder: drop sub-folders and private files, keep top-level result/log files.
 async pruneCompletedJob(dir){if(!await this.check(dir))return 0;const r={bytes:0,files:0};for(const entry of await fs.readdir(dir,{withFileTypes:true}))if(entry.isDirectory()||/private|key-candidates|\.usmap$/i.test(entry.name))await this.visit(path.join(dir,entry.name),true,r);return r.bytes;}
 async preserveCredentials(registry,targets){await registry.writes;for(const summary of await registry.all()){const settings=await registry.settings(summary.id),credentials={...settings.credentials};let changed=false;for(const [kind,file]of Object.entries(credentials)){if(typeof file!=='string')continue;let full=path.resolve(file);for(const [alias,real]of targets.aliases??[])if(same(full,alias)||inside(alias,full)){full=path.join(real,path.relative(alias,full));break;}if(!targets.some(t=>same(full,t)||inside(t,full)))continue;credentials[kind]=await this.storeCredential(full,kind);changed=true;}if(changed)await registry.write(summary.id,summary,{...settings,credentials});}}
 async clear(registry){
  const targets=await this.targets();
  await this.validateAliases(targets);
  let location;
  try{location=JSON.parse(await fs.readFile(path.join(this.workspace,'library/location.json'),'utf8')).path;}
  catch(error){if(error.code!=='ENOENT')throw error;}
  const protectedPaths=[location,process.env.CHARACTER_STUDIO_LIBRARY_DIR,...(await registry.all()).map(r=>r.root)].filter(p=>typeof p==='string'&&path.isAbsolute(p));
  for(const file of [...protectedPaths]){
   try{protectedPaths.push(await fs.realpath(file));}
   catch(error){if(error.code!=='ENOENT')throw error;}
  }
  const protectionTargets=[...targets,...targets.aliases.keys()];
  if(protectedPaths.some(p=>protectionTargets.some(t=>same(path.resolve(p),t)||inside(t,path.resolve(p)))))throw Error('등록한 원본 또는 저장 라이브러리가 작업 캐시 안에 있어 삭제를 중단했습니다.');

  for(const target of targets)await this.validateTree(target);
  await this.validateAliases(targets);
  await this.preserveCredentials(registry,targets);
  await this.archiveJobs();

  const result={bytes:0,files:0};
  await this.validateAliases(targets);
  for(const target of targets){
   if(targets.keepRoots.has(normalized(target)))await this.validateAliases(targets,target);
   await this.visit(target,true,result,targets.keepRoots);
  }
  return result;
 }
 async sourceRecord(job){if(!uuid.test(job))throw Error('잘못된 원본 기록 ID입니다.');const record=await this.read(path.join(this.base,'source-records',job+'.json'),{limit:4*1024**2});if(!record)return null;const c=record.sourceContext;if(record.schemaVersion!==1||!['unity','unreal'].includes(c?.engine))throw Error('잘못된 원본 연결 기록입니다.');if(c.engine==='unity'&&!record.reference)return{context:c};if(record.reference!==job+'.gltf')throw Error('잘못된 모션 골격 참조입니다.');const reference=path.join(this.base,'source-records',record.reference);if(!await this.check(reference))throw Error('모션 기준 골격이 없습니다.');return{context:c,reference};}
}
module.exports={ImportCache};
