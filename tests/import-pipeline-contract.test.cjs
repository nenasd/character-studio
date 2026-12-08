const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),path=require('node:path'),crypto=require('node:crypto');
const {readerBinding,selectReader,entryReaderBinding,inventoryContract,modelContext,assertRequestReader}=require('../desktop/import-contract.cjs');
const {GameImports}=require('../desktop/game-imports.cjs'),{probeGame}=require('../desktop/game-probe.cjs');
const {backends,backendFor}=require('../desktop/extractor-backends.cjs');
const primary={id:'primary',engine:'unity',version:'p1',executable:'primary.exe'},secondary={id:'secondary',engine:'unity',version:'s1',executable:'secondary.exe'};
const registry={primary,secondary},context={rootId:'root',fingerprint:'source-generation'};

test('selected source reader survives an engine with multiple readers and registry reordering',()=>{
 const selected={readerBinding:readerBinding(secondary)},index={readerBinding:readerBinding(primary)};
 for(const r of [registry,{secondary,primary}])assert.equal(selectReader('unity',entryReaderBinding(selected,index),r).id,'secondary');
 assert.equal(selectReader('unity',entryReaderBinding({},index),registry).id,'primary');
 for(const b of [{...selected.readerBinding,id:'missing'},{...selected.readerBinding,id:'__proto__'}])assert.throws(()=>selectReader('unity',b,registry),{code:'READER_NOT_REGISTERED'});
 assert.throws(()=>selectReader('unity',{...selected.readerBinding,version:'old'},registry),{code:'READER_VERSION_CHANGED'});
 assert.throws(()=>selectReader('unreal',selected.readerBinding,registry),{code:'READER_ENGINE_MISMATCH'});
});
test('inventory normalization retains independent IDs and never claims input coverage',()=>{
 const entries=[{id:'container-a:9223372036854775807',name:'same'},{id:'container-b:9223372036854775807',name:'same'}];
 const result=inventoryContract({backend:primary.id,entries,totalObjects:3},primary,context);
 assert.equal(result.entries,entries);assert.equal(result.entries.length,2);assert.equal(result.readerPlan.inputCoverageVerified,false);
 assert.equal(result.readerPlan.mode,'single-reader-compatibility');assert.equal(result.sourceContext.fingerprint,context.fingerprint);
 assert.equal(result.assemblyVerified,undefined);
});
test('foreign, malformed and stale-reader inventories cannot be normalized as current success',()=>{
 for(const input of [{entries:null},{entries:[],entryShards:{}},{entries:[],backend:'other'},{entries:[],readerBinding:readerBinding(secondary)},{entries:[],sourceContext:{...context,engine:'unity',fingerprint:'old'}},{entries:[],sourceContext:{...context,engine:'unity',readerBinding:readerBinding(secondary)}}])assert.throws(()=>inventoryContract(input,primary,context));
});
test('model and separate motion requests retain reader identity, source generation and old-context compatibility',()=>{
 const c=modelContext({...context,engine:'unity',version:null,entryId:'actor',reader:secondary});
 const request={backend:'secondary',fingerprint:context.fingerprint,readerBinding:readerBinding(secondary),sourceContext:c};
 assert.deepEqual(assertRequestReader(request,secondary),readerBinding(secondary));
 assert.throws(()=>assertRequestReader(request,primary),{code:'READER_CONTEXT_MISMATCH'});
 assert.throws(()=>assertRequestReader({...request,fingerprint:'other'},secondary),{code:'SOURCE_CONTEXT_MISMATCH'});
 assert.throws(()=>assertRequestReader({...request,sourceContext:{...c,contractVersion:99}},secondary),{code:'SOURCE_CONTRACT_UNSUPPORTED'});
 const {contractVersion,readerBinding:ignored,...legacy}=c;
 assert.doesNotThrow(()=>assertRequestReader({fingerprint:context.fingerprint,sourceContext:legacy},primary));
});

async function fixture(script){
 const base=path.resolve('.cache/import-validation');await fs.mkdir(base,{recursive:true});const temp=await fs.mkdtemp(path.join(base,'pipeline-contract-'));
 for(const folder of ['tools','desktop','src/core']){
  await fs.mkdir(path.join(temp,folder),{recursive:true});for(const entry of await fs.readdir(path.resolve(folder),{withFileTypes:true}))if(entry.isFile()&&/\.(mjs|cjs|js|py)$/.test(entry.name))await fs.copyFile(path.resolve(folder,entry.name),path.join(temp,folder,entry.name));
 }
 const backend=backendFor('unity');await fs.mkdir(path.dirname(path.join(temp,backend.executable)),{recursive:true});await fs.writeFile(path.join(temp,backend.executable),'fixture signature');
 await fs.writeFile(path.join(temp,'tools/extract-game.mjs'),`import fs from 'node:fs/promises';import path from 'node:path';const file=process.argv[3],r=JSON.parse(await fs.readFile(file)),dir=path.dirname(file);await fs.writeFile(path.join(dir,'received.json'),JSON.stringify(r));${script}`);
 const original=path.join(temp,'source');await fs.mkdir(original);await fs.writeFile(path.join(original,'a.bundle'),'UnityFS\0fixture');
 const probe=await probeGame(original),imports=new GameImports(temp,process.execPath),config=crypto.createHash('sha256').update(JSON.stringify({backend:backend.id,version:null})).digest('hex');
 const root={probe,credentials:{},settings:{engine:'unity',version:null},indexConfig:config,index:{entries:[{id:'old',name:'old',type:'Animator'}]},inspections:new Map(),partPlans:new Map()};imports.roots.set('root',root);
 return {temp,imports,root,backend,async close(){assert.ok(path.resolve(temp).startsWith(base+path.sep));await fs.rm(temp,{recursive:true,force:true});}};
}
async function finish(imports,job){for(let i=0;i<500;i++){const state=imports.status(job.id);if(!imports.active)return state;await new Promise(r=>setTimeout(r,20));}throw Error('Fixture worker did not settle');}

test('failed new inventory preserves old index and does not publish a successful cache',async()=>{
 const f=await fixture(`await fs.writeFile(path.join(dir,'result.json'),JSON.stringify({entries:null}));`);
 try{const previous=f.root.index,job=await f.imports.start('root','index',{engine:'unity'}),status=await finish(f.imports,job);assert.equal(status.state,'failed');assert.equal(f.root.index,previous);
  assert.equal((await fs.readdir(path.join(f.temp,'.cache/imports'))).filter(n=>/^[a-f0-9]{64}\.json$/.test(n)).length,0);
 }finally{await f.close();}
});
test('a source changed during indexing cannot replace the previous valid inventory',async()=>{
 const f=await fixture(`await fs.writeFile(path.join(r.root,'changed.during-index'),'new source');await fs.writeFile(path.join(dir,'result.json'),JSON.stringify({backend:r.backend,entries:[{id:'new',name:'New',type:'Animator'}]}));`);
 try{const previous=f.root.index,job=await f.imports.start('root','index',{engine:'unity'}),status=await finish(f.imports,job);assert.equal(status.state,'failed');assert.equal(status.problem.code,'SOURCE_CHANGED_DURING_INDEX');assert.equal(f.root.index,previous);}
 finally{await f.close();}
});
test('folder index automatically requests declared input readers without a game path or prepared catalog',async()=>{
 const f=await fixture(`await fs.writeFile(path.join(dir,'result.json'),JSON.stringify({backend:r.backend,entries:[]}));`);
 try{
  const secondary=backends.animestudio;await fs.mkdir(path.dirname(path.join(f.temp,secondary.executable)),{recursive:true});await fs.writeFile(path.join(f.temp,secondary.executable),'reader host signature');
  for(const name of secondary.dependencyFiles){await fs.mkdir(path.dirname(path.join(f.temp,name)),{recursive:true});await fs.writeFile(path.join(f.temp,name),'fixture dependency signature');}
  await fs.writeFile(path.join(f.root.probe.root,'unfamiliar.extension'),'mhy1metadata');
  const job=await f.imports.start('root','index',{engine:'unity'}),status=await finish(f.imports,job);assert.equal(status.state,'ready',status.log);
  const req=JSON.parse(await fs.readFile(path.join(f.temp,'.cache/imports/jobs',job.id,'received.json'),'utf8'));
  assert.deepEqual(req.readerBatches.map(b=>b.readerBinding.id),['assetstudiomod','animestudio']);assert.equal(req.readerBatches[1].readerProfile,'ZZZ');assert.deepEqual(req.readerBatches[1].sourceInputs,[path.join(f.root.probe.root,'unfamiliar.extension')]);assert.equal(req.rootId,'root');
 }finally{await f.close();}
});
test('new index publishes source context and safe cache; a cache write failure does not discard a valid index',async()=>{
 const f=await fixture(`await fs.writeFile(path.join(dir,'result.json'),JSON.stringify({backend:r.backend,entries:[{id:'actor',name:'Actor',type:'Animator'}]}));`);
 try{const job=await f.imports.start('root','index',{engine:'unity'}),status=await finish(f.imports,job);assert.equal(status.state,'ready',status.log);assert.equal(f.root.index.readerBinding.id,f.backend.id);
  const cache=(await fs.readdir(path.join(f.temp,'.cache/imports'))).find(n=>/^[a-f0-9]{64}\.json$/.test(n));assert.ok(cache);const stored=JSON.parse(await fs.readFile(path.join(f.temp,'.cache/imports',cache),'utf8'));assert.deepEqual(stored.readerBinding,f.root.index.readerBinding);
  // Same valid operation, but its cache destination is unwritable (a directory).
  const target=path.join(f.temp,'.cache/imports',cache);await fs.unlink(target);await fs.mkdir(target);
  const retry=await f.imports.start('root','index',{engine:'unity'}),again=await finish(f.imports,retry);assert.equal(again.state,'ready',again.log);assert.match(again.log,/cache-write-warning/);assert.equal(f.root.index.entries[0].id,'actor');
 }finally{await f.close();}
});
test('real job request follows an entry reader instead of the engine default and keeps its source catalog',async()=>{
 const f=await fixture(`await fs.writeFile(path.join(dir,'result.json'),JSON.stringify({postProcessing:{schemaVersion:1,engine:'unity',volumes:[],profiles:[]}}));`);
 const id='fixture-secondary';backends[id]={engine:'unity',version:'fixture-v1',executable:'.cache/extractors/fixture-secondary/worker.exe'};
 try{await fs.mkdir(path.dirname(path.join(f.temp,backends[id].executable)),{recursive:true});await fs.writeFile(path.join(f.temp,backends[id].executable),'secondary signature');
  const binding=readerBinding({id,...backends[id]}),entry={id:'actor',type:'Animator',name:'actor',readerBinding:binding};f.root.index={entries:[entry],readerBinding:readerBinding(f.backend),sourceIndexFile:'original-catalog'};
  const job=await f.imports.start('root','postprocessing',{engine:'unity',entryId:entry.id}),status=await finish(f.imports,job);assert.equal(status.state,'ready',status.log);
  const request=JSON.parse(await fs.readFile(path.join(f.temp,'.cache/imports/jobs',job.id,'received.json'),'utf8'));assert.equal(request.backend,id);assert.deepEqual(request.readerBinding,binding);assert.equal(request.sourceIndexFile,'original-catalog');
  f.root.index={...f.root.index,sourceIndexFile:undefined,readerInventories:[{readerBinding:readerBinding(f.backend),sourceIndexFile:'native-catalog'},{readerBinding:binding,sourceIndexFile:'secondary-catalog'}]};
  const next=await f.imports.start('root','postprocessing',{engine:'unity',entryId:entry.id}),done=await finish(f.imports,next);assert.equal(done.state,'ready',done.log);
  const mixedRequest=JSON.parse(await fs.readFile(path.join(f.temp,'.cache/imports/jobs',next.id,'received.json'),'utf8'));assert.equal(mixedRequest.sourceIndexFile,'secondary-catalog');assert.equal(mixedRequest.backend,id);
 }finally{delete backends[id];await f.close();}
});
