const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {GameImports}=require('../desktop/game-imports.cjs');
const {registerWardrobe}=require('../desktop/wardrobe/ipc.cjs');
const unity='11111111-1111-4111-8111-111111111111',unreal='22222222-2222-4222-8222-222222222222';
const {compactMotionReference}=require('../desktop/motion-reference.cjs');
test('compact motion references preserve original morph identity without surface payloads',()=>{
 const metadata={version:1,sourceFramePath:'Actor/Face',channels:[{name:'Smile',sourceWeight:37.5,normalizationVerified:true}]};
 const source={nodes:[{name:'Face',mesh:0,extras:{studioSourceFramePath:'Actor/Face',unrelated:'discard'}}],meshes:[{primitives:[{attributes:{POSITION:0}}],extras:{studioSourceMorphs:metadata}}],buffers:[{uri:'huge.bin'}],images:[{uri:'face.png'}]};
 const ref=compactMotionReference(source);assert.deepEqual(ref.extras.studioSourceMorphBindings.surfaces,[metadata]);assert.deepEqual(ref.nodes[0].extras,{studioSourceFramePath:'Actor/Face'});for(const field of ['meshes','buffers','images'])assert.equal(ref[field],undefined);
 source.nodes[0].extras.studioSourceFramePath='Wrong';assert.throws(()=>compactMotionReference(source),/모프 연결 기록/);
});
async function fixture(run){const workspace=await fs.mkdtemp(path.join(os.tmpdir(),'studio-cache-')),write=async(name,data)=>{const file=path.join(workspace,name);await fs.mkdir(path.dirname(file),{recursive:true});await fs.writeFile(file,typeof data==='object'?JSON.stringify(data):data);return file;};try{await run({workspace,write,imports:new GameImports(workspace,process.execPath)});}finally{const resolved=await fs.realpath(workspace);assert.ok(path.basename(resolved).startsWith('studio-cache-'));await fs.rm(resolved,{recursive:true,force:true});}}

test('Unity glTF keeps a compact skeleton reference after cache removal and can resume its original source context',()=>fixture(async({workspace,write,imports})=>{
 const base='.cache/imports/jobs/'+unity+'/',context={engine:'unity',rootId:'root',entryId:'actor',fingerprint:'original',version:null};
 await write(base+'result.json',{sourceContext:context,manifest:{model:'model.gltf'}});
 await write(base+'prepared/model.gltf',{asset:{version:'2.0'},nodes:[{name:'Root',mesh:0},{name:'Bone',translation:[0,1,0]}],scenes:[{nodes:[0]}],skins:[{joints:[1],inverseBindMatrices:0}],buffers:[{uri:'large.bin'}],images:[{uri:'large.png'}]});
 const live=await imports.modelSource(unity);assert(live.reference.endsWith('model.gltf'));
 await imports.clearCache();const retained=await imports.modelSource(unity);assert.deepEqual(retained.context,context);
 const ref=JSON.parse(await fs.readFile(retained.reference,'utf8'));assert.equal(ref.nodes[1].name,'Bone');assert.equal(ref.nodes[0].mesh,undefined);assert.equal(ref.buffers,undefined);assert.equal(ref.images,undefined);
}));

test('cache cleanup preserves source and morph references from legacy JSON files larger than 64 MiB',()=>fixture(async({write,imports})=>{
 const job=id=>'.cache/imports/jobs/'+id+'/';
 const block=Buffer.alloc(1024**2,'x');
 async function writeLarge(name,prefix,suffix){
  const file=await write(name,prefix);
  const handle=await fs.open(file,'a');
  try{
   for(let i=0;i<64;i++)await handle.writeFile(block);
   await handle.writeFile(suffix);
  }finally{await handle.close();}
 }
 const escaped=JSON.stringify('escaped position \\ " }] sourceContext').slice(1,-1);
 const context={engine:'unreal',entryId:'원본',fingerprint:'generation'};
 const metadata={version:1,sourceFramePath:'Actor/Face',channels:[{name:'Smile',sourceWeight:37.5,normalizationVerified:true}]};
 const node={name:'Face',mesh:0,extras:{studioSourceFramePath:'Actor/Face'}};
 const indexPrefix='{"entries":[{"label":"';
 const boundaryEscape='x'.repeat(64*1024-indexPrefix.length-1)+'\\"';
 await writeLarge(job(unity)+'result.json',indexPrefix+boundaryEscape,escaped+'"}]}');
 await writeLarge(job(unreal)+'result.json','{"manifest":{"animations":[{"label":"',
  escaped+'"}],"m\\u006fdel":"face.gltf"},"sourceContext":'+JSON.stringify(context)+'}');
 await writeLarge(job(unreal)+'prepared/face.gltf','{"meshes":[{"primitives":[{"extras":{"payload":"',
  escaped+'"}}],"extras":{"studioSourceMorphs":'+JSON.stringify(metadata)+'}}],"nodes":['+JSON.stringify(node)+'],"scenes":[{"nodes":[0]}]}');
 const cleared=await imports.clearCache();
 assert.ok(cleared.bytes>192*1024**2);
 assert.equal((await imports.cacheInfo()).files,0);
 const source=await imports.modelSource(unreal);
 assert.deepEqual(source.context,context);
 const reference=JSON.parse(await fs.readFile(source.reference,'utf8'));
 assert.deepEqual(reference,compactMotionReference({nodes:[node],scenes:[{nodes:[0]}],meshes:[{extras:{studioSourceMorphs:metadata}}]}));
 assert.equal(await imports.cache.sourceRecord(unity),null);
}));

test('cache cleanup reuses an archived skeleton when a superseded job no longer has its prepared model',()=>fixture(async({workspace,write,imports})=>{
 const dir=path.join(workspace,'.cache/imports/jobs',unreal),base=path.relative(workspace,dir);
 const context={engine:'unreal',entryId:'actor',fingerprint:'generation'};
 await write(path.join(base,'result.json'),{sourceContext:context,manifest:{model:'model.gltf'}});
 const prepared=await write(path.join(base,'prepared/model.gltf'),{nodes:[{name:'Root'}]});
 const cacheFile=await write('.cache/imports/'+'c'.repeat(64)+'.json',{});
 await imports.cache.retireJob(imports.registry,dir,cacheFile);
 await assert.rejects(fs.access(prepared),{code:'ENOENT'});
 await imports.clearCache();
 const source=await imports.modelSource(unreal);
 assert.deepEqual(source.context,context);
 assert.deepEqual(JSON.parse(await fs.readFile(source.reference,'utf8')).nodes,[{name:'Root'}]);
}));

test('new reader caches are regenerable while exact model morph bindings and source context survive cleanup',()=>fixture(async({workspace,write,imports})=>{
 const metadata={version:1,sourceFramePath:'Actor/Face',channels:[{name:'OriginalSmile',sourceWeight:37.5,normalizationVerified:true}]};
 const context={engine:'unity',rootId:'original',entryId:'actor',fingerprint:'source-generation'},base='.cache/imports/jobs/'+unity+'/';
 await write(base+'result.json',{sourceContext:context,manifest:{model:'model.gltf'}});
 await write(base+'prepared/model.gltf',{asset:{version:'2.0'},nodes:[{mesh:0,extras:{studioSourceFramePath:'Actor/Face'}}],meshes:[{extras:{studioSourceMorphs:metadata}}],buffers:[{uri:'large.bin'}]});
 for(const cache of ['anime-source-inventory','anime-hierarchy-inventory','anime-protocol-inventory','anime-native-route-inventory'])await write('.cache/'+cache+'/regenerable.json',{cache});
 await write('library/characters/user-model.charpack','saved-user-model');await imports.clearCache();
 for(const cache of ['anime-source-inventory','anime-hierarchy-inventory','anime-protocol-inventory','anime-native-route-inventory'])await assert.rejects(fs.access(path.join(workspace,'.cache',cache)),{code:'ENOENT'});
 const source=await imports.modelSource(unity),reference=JSON.parse(await fs.readFile(source.reference,'utf8'));assert.deepEqual(source.context,context);assert.deepEqual(reference.extras.studioSourceMorphBindings.surfaces,[metadata]);assert.equal(reference.buffers,undefined);
 assert.equal(await fs.readFile(path.join(workspace,'library/characters/user-model.charpack'),'utf8'),'saved-user-model');
}));

test('cache removal keeps registered paths, settings, discovered credentials, saved models and compact motion provenance',()=>fixture(async({workspace,write,imports})=>{
 const base='.cache/imports/',job=id=>base+'jobs/'+id+'/',root=path.join(workspace,'original-game'),summary={id:'root',root,engine:'unity'},key=await write(job(unity)+'export/validated-keys.private.json','private-key'),settings={credentials:{keyFile:key},settings:{engine:'unity',version:null,engineMode:'manual'}};
 await imports.registry.write('root',summary,settings);await write('original-game/original.bundle','game');await write('library/characters/saved/model.charpack','saved');await write('reports/keep.txt','report');await write('.cache/upstream/dependency.dll','tool');await write('.cache/extractors/unity-v8-resource-schemes/CharacterStudio.Unity.exe','tool');
 for(const engine of ['unity','unreal']){const id=engine==='unity'?unity:unreal,model=engine==='unity'?'body.fbx':'body.gltf';await write(job(id)+'result.json',{sourceContext:{rootId:'root',engine,fingerprint:'original',entryId:'body',version:null},manifest:{model}});await write(job(id)+'character.charpack','large');await write(job(id)+'prepared/'+model,engine==='unity'?'large-fbx':{asset:{version:'2.0'},nodes:[{name:'Root',children:[1],mesh:0},{name:'Bone',translation:[0,1,0]}],scenes:[{nodes:[0]}],skins:[{joints:[1],inverseBindMatrices:1}],buffers:[{uri:'big.bin'}],images:[{uri:'texture.png'}]});}
 for(const name of ['.cache/unity-shader-evidence/a.json','.cache/unity-vertex-evidence/a.json','.cache/imports/appearance-inventories/a.json','.cache/extractors/unity-v8-resource-schemes/source-inventory/a.json','.cache/extractors/unity-v8-resource-schemes/source-asset-paths/a.json','.cache/extractors/unity-v8-resource-schemes/motion-bindings/a.json','.cache/native-component-defaults/a.json',base+'a'.repeat(64)+'.json'])await write(name,'regenerable');
 await write(base+'jobs/33333333-3333-4333-8333-333333333333/result.json',{sourceContext:{engine:'unity'},manifest:{kind:'deferred-motions',model:'motion-list.json'}});
 imports.roots.set('root',{probe:{fingerprint:'original'},credentials:settings.credentials,index:{entries:[]},settings:settings.settings});const before=await imports.cacheInfo();assert.ok(before.files>10);const result=await imports.clearCache();assert.equal(result.bytes,before.bytes);assert.equal(result.files,before.files);assert.equal((await imports.cacheInfo()).bytes,0);assert.deepEqual(await imports.registered(),[summary]);
 const saved=await imports.registry.settings('root');assert.deepEqual(saved.settings,settings.settings);assert.notEqual(saved.credentials.keyFile,key);assert.equal(await fs.readFile(saved.credentials.keyFile,'utf8'),'private-key');assert.equal(imports.roots.get('root').credentials.keyFile,saved.credentials.keyFile);assert.equal(imports.roots.get('root').index,null);
 for(const name of ['original-game/original.bundle','library/characters/saved/model.charpack','reports/keep.txt','.cache/upstream/dependency.dll','.cache/extractors/unity-v8-resource-schemes/CharacterStudio.Unity.exe'])await fs.access(path.join(workspace,name));
 const u=await imports.modelSource(unity);assert.equal(u.context.engine,'unity');assert.equal(u.reference,undefined);const r=await imports.modelSource(unreal),ref=JSON.parse(await fs.readFile(r.reference,'utf8'));assert.deepEqual(ref.nodes,[{name:'Root',children:[1]},{name:'Bone',translation:[0,1,0]}]);assert.equal(ref.buffers,undefined);assert.equal(ref.images,undefined);assert.deepEqual(ref.skins,[{joints:[1]}]);
 const resume=await imports.resumeModelMotions(unity);assert.equal(resume.needsIndex,true);assert.equal(resume.options.sourceJob,unity);assert.equal((await imports.clearCache()).bytes,0);
}));
test('active or starting jobs block cache cleanup without deleting data',()=>fixture(async({write,imports})=>{await write('.cache/unity-shader-evidence/a.json','keep');imports.active={};await assert.rejects(imports.clearCache(),/작업을 마친/);imports.active=null;imports.starting=true;await assert.rejects(imports.clearCache(),/작업을 마친/);imports.starting=false;assert.equal((await imports.cacheInfo()).files,1);}));
test('manual cleanup counts and removes wardrobe cache while preserving registered credentials and saved models',()=>fixture(async({workspace,write,imports})=>{
 const summary={id:'root',root:path.join(workspace,'game'),engine:'unreal'};
 await write('game/content.pak','game');
 const keyFile=await write('.cache/wardrobe/provider/key.json','key fixture');
 const mappingFile=await write('.cache/wardrobe/provider/mapping.usmap','mapping fixture');
 await imports.registry.write('root',summary,{credentials:{keyFile,mappingFile},settings:{version:'fixture'}});
 const catalog=await write('.cache/wardrobe/provider/catalog.json',{items:[]});
 const part=await write('.cache/wardrobe/provider/parts/part.charpack','cached part');
 const assembled=await write('.cache/wardrobe/provider/assembled/character.charpack','cached assembly');
 const saved=await write('library/characters/saved/model.charpack','saved model');
 const unrelated=await write('.cache/tmp/test-result.json','test data');
 const info=await imports.cacheInfo();
 assert.equal(info.files,5);
 assert.deepEqual(await imports.clearCache(),info);
 for(const file of [catalog,part,assembled,keyFile,mappingFile])await assert.rejects(fs.access(file),{code:'ENOENT'});
 assert.deepEqual(await imports.registered(),[summary]);
 const {credentials,settings}=await imports.registry.settings('root');
 assert.deepEqual(settings,{version:'fixture'});
 assert.equal(await fs.readFile(credentials.keyFile,'utf8'),'key fixture');
 assert.equal(await fs.readFile(credentials.mappingFile,'utf8'),'mapping fixture');
 assert.equal(await fs.readFile(saved,'utf8'),'saved model');
 assert.equal(await fs.readFile(unrelated,'utf8'),'test data');
}));

test('wardrobe cache actions and desktop cleanup cannot overlap',()=>fixture(async({write,imports})=>{
 const cached=await write('.cache/wardrobe/provider/parts/part.charpack','cached part');
 const handlers=new Map();
 let releaseRead,releaseCleanup;
 const reading=new Promise(resolve=>{releaseRead=resolve;});
 const clearing=new Promise(resolve=>{releaseCleanup=resolve;});
 let ready=reading;
 const {clearImportCache}=registerWardrobe({handle:(name,handler)=>handlers.set(name,handler)},{getImports:async()=>{await ready;return imports;}});
 const catalog=handlers.get('wardrobe-catalog')(null,'missing');
 try{
  await assert.rejects(clearImportCache(),/옷장 작업을 마친/);
  await fs.access(cached);
 }finally{releaseRead();}
 await assert.rejects(catalog,/등록되지 않은 게임 폴더/);

 ready=clearing;
 const cleanup=clearImportCache();
 try{
  await assert.rejects(handlers.get('wardrobe-open')(),/캐시 정리가 끝난 뒤/);
  await fs.access(cached);
 }finally{releaseCleanup();}
 assert.equal((await cleanup).files,1);
 await assert.rejects(fs.access(cached),{code:'ENOENT'});
 await assert.rejects(handlers.get('wardrobe-open')(),/조립된 옷장 결과/);
}));

test('nested junctions are rejected before any deletion and cannot affect external files',()=>fixture(async({workspace,write,imports})=>{const external=await fs.mkdtemp(path.join(os.tmpdir(),'studio-cache-external-'));try{await fs.writeFile(path.join(external,'keep'),'outside');await write('.cache/imports/jobs/a/keep','inside');await fs.symlink(external,path.join(workspace,'.cache/imports/jobs/a/link'),process.platform==='win32'?'junction':'dir');await assert.rejects(imports.clearCache(),/링크/);assert.equal(await fs.readFile(path.join(external,'keep'),'utf8'),'outside');await fs.access(path.join(workspace,'.cache/imports/jobs/a/keep'));assert.equal(imports.starting,false);await fs.unlink(path.join(workspace,'.cache/imports/jobs/a/link'));}finally{await fs.rm(external,{recursive:true,force:true});}}));
test('batched cleanup rejects a directory replaced by a junction after reading file metadata',()=>fixture(async({workspace,write,imports})=>{
 const target=path.dirname(await write('.cache/wardrobe/nested/keep','cache'));
 const original=path.dirname(await write('original-game/keep','original'));
 const moved=path.join(workspace,'moved-cache');
 const statCacheFile=imports.cache.statCacheFile.bind(imports.cache);
 imports.cache.statCacheFile=async file=>{
  const stat=await statCacheFile(file);
  await fs.rename(target,moved);
  await fs.symlink(original,target,process.platform==='win32'?'junction':'dir');
  return stat;
 };
 try{
  await assert.rejects(imports.clearCache(),/링크/);
  assert.equal(await fs.readFile(path.join(original,'keep'),'utf8'),'original');
  assert.equal(await fs.readFile(path.join(moved,'keep'),'utf8'),'cache');
 }finally{
  if((await fs.lstat(target)).isSymbolicLink())await fs.unlink(target);
 }
}));
test('saved library inside a cache target is protected instead of being erased',()=>fixture(async({workspace,write,imports})=>{const location=path.join(workspace,'.cache/imports/jobs/saved');await write('library/location.json',{path:location});await write('.cache/imports/jobs/saved/keep','saved');await assert.rejects(imports.clearCache(),/저장 라이브러리/);assert.equal(await fs.readFile(path.join(location,'keep'),'utf8'),'saved');}));
test('an external library alias pointing into a cache target is also protected',()=>fixture(async({workspace,write,imports})=>{const target=path.join(workspace,'.cache/imports/jobs/saved'),alias=path.join(workspace,'library-alias');await write('.cache/imports/jobs/saved/keep','saved');await fs.symlink(target,alias,process.platform==='win32'?'junction':'dir');try{await write('library/location.json',{path:alias});await assert.rejects(imports.clearCache(),/저장 라이브러리/);assert.equal(await fs.readFile(path.join(target,'keep'),'utf8'),'saved');}finally{await fs.unlink(alias);}}));
test('incomplete failed job results can be removed; invalid successful model references stop removal',()=>fixture(async({workspace,write,imports})=>{await write('.cache/imports/jobs/'+unity+'/result.json','{');assert.ok((await imports.clearCache()).files>0);await write('.cache/imports/jobs/'+unity+'/result.json',{sourceContext:{engine:'unreal'},manifest:{model:'../../outside.gltf'}});await assert.rejects(imports.clearCache(),/잘못된 모델 참조/);await fs.access(path.join(workspace,'.cache/imports/jobs',unity,'result.json'));assert.equal(imports.starting,false);}));

test('known shared cache roots clear contents while preserving junctions, target roots and runtimes',()=>fixture(async({workspace,write,imports})=>{
 const aliases=[];for(const name of ['source-inventory','source-asset-paths']){const real=path.join(workspace,'.cache/extractors/old-runtime',name),alias=path.join(workspace,'.cache/extractors/unity-v8-resource-schemes',name);await write(path.relative(workspace,path.join(real,'nested/cache.json')),'regenerable');await fs.mkdir(path.dirname(alias),{recursive:true});await fs.symlink(real,alias,process.platform==='win32'?'junction':'dir');aliases.push({real,alias});}
 await write('.cache/extractors/old-runtime/CharacterStudio.Unity.dll','runtime');const before=await imports.cacheInfo();assert.equal(before.files,2);const cleared=await imports.clearCache();assert.equal(cleared.files,2);for(const {real,alias}of aliases){assert((await fs.lstat(alias)).isSymbolicLink());assert.equal(await fs.realpath(alias),await fs.realpath(real));assert.deepEqual(await fs.readdir(real),[]);}assert.equal(await fs.readFile(path.join(workspace,'.cache/extractors/old-runtime/CharacterStudio.Unity.dll'),'utf8'),'runtime');assert.equal((await imports.clearCache()).files,0);
}));
test('cache cleanup discovers new and retired Unity slots and skips a missing internal junction target',()=>fixture(async({workspace,write,imports})=>{
 const extractors=path.join(workspace,'.cache/extractors');
 const previous=await write('.cache/extractors/unity-v13-generated/source-inventory/index.json','old index');
 const future=await write('.cache/extractors/unity-v99-future/motion-bindings/facts.json','future bindings');
 const tool=await write('.cache/extractors/unity-v99-future/CharacterStudio.Unity.exe','runtime');
 const research=await write('.cache/extractors/cue-research/source-inventory/experiment.json','research');
 const alias=path.join(extractors,'unity-v13-generated','source-asset-paths');
 const missing=path.join(extractors,'unity-v12-retired','source-asset-paths');
 await fs.symlink(missing,alias,process.platform==='win32'?'junction':'dir');

 const before=await imports.cacheInfo();
 assert.equal(before.files,2);
 assert.deepEqual(await imports.clearCache(),before);
 for(const file of [previous,future])await assert.rejects(fs.access(file),{code:'ENOENT'});
 for(const file of [tool,research])await fs.access(file);
 assert.equal((await fs.lstat(alias)).isSymbolicLink(),true);
}));
test('shared cache aliases outside the allowed cache slots are rejected before deletion',()=>fixture(async({workspace,write,imports})=>{
 const outside=path.join(workspace,'reports/source-inventory'),alias=path.join(workspace,'.cache/extractors/unity-v8-resource-schemes/source-inventory');await write('reports/source-inventory/keep','saved');await write('.cache/imports/jobs/test/keep','cache');await fs.mkdir(path.dirname(alias),{recursive:true});await fs.symlink(outside,alias,process.platform==='win32'?'junction':'dir');await assert.rejects(imports.clearCache(),/작업 캐시 밖/);assert.equal(await fs.readFile(path.join(outside,'keep'),'utf8'),'saved');await fs.access(path.join(workspace,'.cache/imports/jobs/test/keep'));
}));
test('nested links inside an approved shared root still block all deletion',()=>fixture(async({workspace,write,imports})=>{
 const real=path.join(workspace,'.cache/extractors/old-runtime/source-inventory'),alias=path.join(workspace,'.cache/extractors/unity-v8-resource-schemes/source-inventory'),outside=path.join(workspace,'original-game');await write('original-game/keep','original');await write('.cache/extractors/old-runtime/source-inventory/keep','cache');await fs.mkdir(path.dirname(alias),{recursive:true});await fs.symlink(real,alias,process.platform==='win32'?'junction':'dir');await fs.symlink(outside,path.join(real,'nested-link'),process.platform==='win32'?'junction':'dir');await assert.rejects(imports.clearCache(),/링크/);assert.equal(await fs.readFile(path.join(outside,'keep'),'utf8'),'original');await fs.access(path.join(real,'keep'));
}));
test('saved library reached through an approved shared alias remains protected',()=>fixture(async({workspace,write,imports})=>{
 const real=path.join(workspace,'.cache/extractors/old-runtime/source-inventory'),alias=path.join(workspace,'.cache/extractors/unity-v8-resource-schemes/source-inventory');await write('.cache/extractors/old-runtime/source-inventory/saved/model.charpack','saved');await fs.mkdir(path.dirname(alias),{recursive:true});await fs.symlink(real,alias,process.platform==='win32'?'junction':'dir');await write('library/location.json',{path:path.join(alias,'saved')});await assert.rejects(imports.clearCache(),/저장 라이브러리/);assert.equal(await fs.readFile(path.join(real,'saved/model.charpack'),'utf8'),'saved');
}));
test('credentials inside an approved shared cache are migrated before cleanup',()=>fixture(async({workspace,write,imports})=>{
 const real=path.join(workspace,'.cache/extractors/old-runtime/source-inventory'),alias=path.join(workspace,'.cache/extractors/unity-v8-resource-schemes/source-inventory');await write('.cache/extractors/old-runtime/source-inventory/key.json','secret');await fs.mkdir(path.dirname(alias),{recursive:true});await fs.symlink(real,alias,process.platform==='win32'?'junction':'dir');await imports.registry.write('root',{id:'root',root:path.join(workspace,'original-game'),engine:'unity'},{credentials:{keyFile:path.join(alias,'key.json')},settings:{engine:'unity'}});await imports.clearCache();const record=await imports.registry.settings('root');assert.equal(await fs.readFile(record.credentials.keyFile,'utf8'),'secret');assert.deepEqual(await fs.readdir(real),[]);assert((await fs.lstat(alias)).isSymbolicLink());
}));

test('not-yet-created library under a shared logical cache path is still protected',()=>fixture(async({workspace,write,imports})=>{const real=path.join(workspace,'.cache/extractors/old-runtime/source-inventory'),alias=path.join(workspace,'.cache/extractors/unity-v8-resource-schemes/source-inventory');await write('.cache/extractors/old-runtime/source-inventory/keep','cache');await fs.mkdir(path.dirname(alias),{recursive:true});await fs.symlink(real,alias,process.platform==='win32'?'junction':'dir');await write('library/location.json',{path:path.join(alias,'future-library')});await assert.rejects(imports.clearCache(),/저장 라이브러리/);assert.equal(await fs.readFile(path.join(real,'keep'),'utf8'),'cache');}));

// Automatic retention (sweepCache): failed intermediates, orphan jobs, LRU above the byte cap.
const sweepJob=n=>`${'4'.repeat(8)}-4444-4444-8444-${String(n).padStart(12,'0')}`;
async function age(file,days){const t=new Date(Date.now()-days*86400e3);await fs.utimes(file,t,t);}
test('manual cleanup waits for the current automatic cleanup and stops it before the next job',()=>fixture(async({workspace,write,imports})=>{
 const base='.cache/imports/jobs/';
 for(const n of [1,2])await write(base+sweepJob(n)+'/export/temporary.bin','intermediate');
 const unrelated=await write('.cache/unity-shader-evidence/cache.json','keep until manual cleanup');
 let enterPrune,releasePrune,pruned=0;
 const pruning=new Promise(resolve=>{enterPrune=resolve;});
 const release=new Promise(resolve=>{releasePrune=resolve;});
 const prune=imports.cache.pruneFailedJob.bind(imports.cache);
 imports.cache.pruneFailedJob=async(...args)=>{
  pruned++;
  enterPrune();
  await release;
  return prune(...args);
 };

 const sweep=imports.sweepCache({minAgeMs:0});
 await pruning;
 const manual=imports.clearCache();
 try{
  await assert.rejects(imports.clearCache(),/작업을 마친/);
  await fs.access(unrelated);
 }finally{releasePrune();}
 await Promise.all([sweep,manual]);
 assert.equal(pruned,1);
 await assert.rejects(fs.access(path.join(workspace,base)),{code:'ENOENT'});
 await assert.rejects(fs.access(unrelated),{code:'ENOENT'});
 assert.equal(imports.starting,false);
}));

test('retention prunes failed-job intermediates but keeps logs, diagnostics and registered keys',()=>fixture(async({workspace,write,imports})=>{
 const dir='.cache/imports/jobs/'+sweepJob(1)+'/',root=path.join(workspace,'game');
 await write(dir+'export/huge.bin','x'.repeat(4096));await write(dir+'export/archive-diagnostics.json',{ok:1});await write(dir+'extract.log','log');await write(dir+'prepared/model.gltf','{}');
 const key=await write(dir+'export/validated-keys.private.json','private-key');await imports.registry.write('root',{id:'root',root,engine:'unreal'},{credentials:{keyFile:key},settings:{}});
 await age(path.join(workspace,dir),3);const report=await imports.sweepCache({minAgeMs:86400e3});
 assert.equal(report.failed.jobs,1);assert.ok(report.failed.bytes>=4096);
 for(const kept of ['export/archive-diagnostics.json','extract.log','pruned.json'])await fs.access(path.join(workspace,dir,kept));
 for(const gone of ['export/huge.bin','prepared','export/validated-keys.private.json'])await assert.rejects(fs.access(path.join(workspace,dir,gone)),{code:'ENOENT'});
 const saved=(await imports.registry.settings('root')).credentials.keyFile;assert.notEqual(saved,key);assert.equal(await fs.readFile(saved,'utf8'),'private-key');
 assert.equal((await imports.sweepCache({minAgeMs:0})).failed.jobs,0,'already pruned jobs are not re-scanned');
}));
test('retention removes orphan and least-recently-used jobs but keeps motion provenance, recent, pinned and session jobs',()=>fixture(async({workspace,write,imports})=>{
 const base='.cache/imports/',job=n=>base+'jobs/'+sweepJob(n)+'/';
 const make=async n=>{await write(job(n)+'result.json',{sourceContext:{engine:'unity',rootId:'root',entryId:'e'+n,fingerprint:'f'},manifest:{model:'body.fbx'}});await write(job(n)+'prepared/body.fbx','m'.repeat(1000));await write(job(n)+'character.charpack','p'.repeat(1000));};
 for(const n of [1,2,3,4,5,6])await make(n);
 // 1: orphan (no cache). 2: cached, used 10 days ago. 3: cached, used 2 days ago. 4: cached recently (guarded). 5: orphan but pinned. 6: orphan but in this session.
 const cache=async(n,days)=>{const f=await write(base+String(n).repeat(64).slice(0,64)+'.json',{packageFile:path.join(workspace,job(n),'character.charpack')});await age(f,days);return f;};
 const c2=await cache(2,10),c3=await cache(3,2),c4=await cache(4,0);
 for(const n of [1,2,3,4,5,6]){await age(path.join(workspace,job(n),'result.json'),20);await age(path.join(workspace,job(n)),20);}
 await write(base+'pinned-jobs.json',{jobs:[sweepJob(5)]});imports.jobs.set(sweepJob(6),{state:'ready'});
 const dry=await imports.sweepCache({capBytes:4500,minAgeMs:86400e3,dryRun:true});assert.equal(dry.orphan.jobs,1);assert.equal(dry.evicted.jobs,1);for(const n of [1,2])await fs.access(path.join(workspace,job(n)));
 const report=await imports.sweepCache({capBytes:4500,minAgeMs:86400e3});
 assert.equal(report.orphan.jobs,1);assert.equal(report.evicted.jobs,1);assert.deepEqual(report.skipped,[]);
 for(const n of [1,2])await assert.rejects(fs.access(path.join(workspace,job(n))),{code:'ENOENT'});
 for(const n of [3,4,5,6])await fs.access(path.join(workspace,job(n),'character.charpack'));
 await assert.rejects(fs.access(c2),{code:'ENOENT'});await fs.access(c3);await fs.access(c4);
 for(const n of [1,2])assert.deepEqual((await imports.modelSource(sweepJob(n))).context.entryId,'e'+n);
 await assert.rejects(fs.access(path.join(workspace,base,'trash',sweepJob(1))),{code:'ENOENT'});
}));
test('credential store is content addressed and outside every cleanup target',()=>fixture(async({workspace,write,imports})=>{
 const key=await write('.cache/imports/jobs/'+sweepJob(9)+'/export/validated-keys.private.json','k1');const a=await imports.cache.storeCredential(key,'keyFile'),b=await imports.cache.storeCredential(key,'keyFile');
 assert.equal(a,b);assert.ok(a.includes(path.join('imports','credentials')));await imports.clearCache();assert.equal(await fs.readFile(a,'utf8'),'k1');
}));
