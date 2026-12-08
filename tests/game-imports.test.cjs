const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { probeGame } = require('../desktop/game-probe.cjs');
const { GameImports } = require('../desktop/game-imports.cjs');
const { backendFor } = require('../desktop/extractor-backends.cjs');

test('probe uses source signatures, preserves mixed-engine evidence and invalidates modified sources', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'studio-probe-'));
  try {
    await fs.writeFile(path.join(dir, 'not-unreal.pak'), 'not a package');
    assert.equal((await probeGame(dir)).engine, 'unknown');
    const pak = Buffer.alloc(80); Buffer.from([0xe1, 0x12, 0x6f, 0x5a]).copy(pak, 36); pak.writeInt32LE(9, 40);
    await fs.writeFile(path.join(dir, 'game.pak'), pak);
    const before = await probeGame(dir); assert.equal(before.engine, 'unreal'); assert.equal(before.compatibilityVerified, false);
    await fs.writeFile(path.join(dir, 'character.ab'), 'UnityFS\0' + 'source'.repeat(15));
    const mixed = await probeGame(dir); assert.equal(mixed.engine, 'mixed'); assert.notEqual(mixed.fingerprint, before.fingerprint);
    const excluded = path.join(dir, 'own-workspace'); await fs.mkdir(excluded); await fs.writeFile(path.join(excluded, 'ignored.bundle'), 'UnityFS\0');
    assert.equal((await probeGame(dir, { exclude: [excluded] })).sources.length, 3);
    const fingerprint = (await probeGame(dir)).fingerprint;
    await fs.writeFile(path.join(dir, 'sharedassets.resS'), 'external streaming pixels');
    assert.notEqual((await probeGame(dir)).fingerprint, fingerprint, 'external resource files invalidate cached exports too');
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('unknown or mixed formats never silently route to Unity', () => {
  assert.equal(backendFor('unreal').id, 'cue4parse'); assert.equal(backendFor('unity').id, 'assetstudiomod');
  for (const engine of ['unknown', 'mixed', 'other']) assert.throws(() => backendFor(engine), { code: 'UNSUPPORTED_ENGINE' });
});

test('postprocessing status exposes metadata without assuming a model or inventory result',async()=>{
 const imports=new GameImports(process.cwd(),process.execPath),doc={schemaVersion:1,engine:'unity',volumes:[],profiles:[]};
 imports.jobs.set('metadata',{id:'metadata',operation:'postprocessing',rootId:'original',state:'ready',log:'',result:{postProcessing:doc,privateSource:'not-public'}});
 assert.deepEqual(imports.status('metadata').result,{postProcessing:doc});
 imports.jobs.get('metadata').state='running';assert.equal(imports.status('metadata').result,null);
 await assert.rejects(imports.start('../../source','postprocessing',{engine:'unity'}),/다시 연결/);
 await assert.rejects(imports.open('metadata'),/추출이 완료된/);
});

test('renderer cannot start arbitrary paths, select foreign jobs or edit credentials during a job', async () => {
  const imports = new GameImports(process.cwd(), process.execPath);
  await assert.rejects(imports.start('../../game', 'export', { engine: 'unreal', version: 'GAME_UE4_25' }), /다시 연결/);
  await assert.rejects(imports.open('foreign'), /완료된/);
  imports.starting = true;
  await assert.rejects(imports.start('x', 'index', {}), /실행 중/);
  assert.throws(() => imports.setCredential('x', 'keyFile', 'file'), /완료 후/);
});

test('candidate pagination preserves access to every item in large game indexes', async () => {
  const { candidatePage } = await import('../src/core/candidate-pages.js');
  const entries = Array.from({ length: 104624 }, (_, i) => ({ id: String(i), name: 'model-' + i, source: 'source' }));
  const seen = new Set();
  for (let p = 0; p < Math.ceil(entries.length / 200); p++) for (const e of candidatePage(entries, '', p).entries) seen.add(e.id);
  assert.equal(seen.size, entries.length);
  assert.deepEqual(candidatePage(entries, 'model-104623').entries.map(e => e.id), ['104623']);
});

test('postprocessing service passes the selected original source index to its worker',async()=>{
 const temp=await fs.mkdtemp(path.join(os.tmpdir(),'studio-post-request-'));try{
  for(const folder of ['tools','desktop','src/core']){await fs.mkdir(path.join(temp,folder),{recursive:true});for(const entry of await fs.readdir(path.resolve(folder),{withFileTypes:true}))if(entry.isFile()&&/\.(mjs|cjs|js|py)$/.test(entry.name))await fs.copyFile(path.resolve(folder,entry.name),path.join(temp,folder,entry.name));}
  const backend=backendFor('unity');await fs.mkdir(path.dirname(path.join(temp,backend.executable)),{recursive:true});await fs.writeFile(path.join(temp,backend.executable),'fixture-worker-signature');
  const original=path.join(temp,'original');await fs.mkdir(original);await fs.writeFile(path.join(original,'source.bundle'),'UnityFS\0'+'content'.repeat(20));
  await fs.writeFile(path.join(temp,'tools/extract-game.mjs'),"import fs from 'node:fs/promises';import path from 'node:path';const file=process.argv[3],r=JSON.parse(await fs.readFile(file));await fs.writeFile(path.join(path.dirname(file),'received.json'),JSON.stringify(r));await fs.writeFile(path.join(path.dirname(file),'result.json'),JSON.stringify({postProcessing:{schemaVersion:1,engine:'unity',volumes:[],profiles:[]}}));");
  const imports=new GameImports(temp,process.execPath),probe=await probeGame(original),sourceIndexFile=path.join(temp,'source-catalog.json');await fs.writeFile(sourceIndexFile,'{}');const entry={id:'original-id',type:'Animator',name:'Model',cab:'CAB-source',sourceInput:path.join(original,'source.bundle')};
  const crypto=require('node:crypto'),config=crypto.createHash('sha256').update(JSON.stringify({backend:'assetstudiomod',version:null})).digest('hex');imports.roots.set('root',{probe,credentials:{},settings:{engine:'unity',version:null},indexConfig:config,index:{entries:[entry],sourceIndexFile},inspections:new Map(),partPlans:new Map()});
  const job=await imports.start('root','postprocessing',{engine:'unity',entryId:entry.id});let status;for(let i=0;i<200;i++){status=imports.status(job.id);if(!imports.active&&(status.state==='ready'||status.state==='failed'))break;await new Promise(r=>setTimeout(r,20));}assert.equal(status.state,'ready',status.log);const request=JSON.parse(await fs.readFile(path.join(temp,'.cache/imports/jobs',job.id,'received.json')));assert.equal(request.sourceIndexFile,sourceIndexFile);assert.equal(request.selection.id,entry.id);assert.equal(request.operation,'postprocessing');assert.equal(status.result.postProcessing.engine,'unity');
 }finally{assert.ok(path.basename(temp).startsWith('studio-post-request-'));await fs.rm(temp,{recursive:true,force:true});}
});

test('bounded parallel probing preserves depth-first source identity and cancellation',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'studio-probe-parallel-'));
 try{for(const part of ['a','z'])await fs.mkdir(path.join(dir,part));for(let i=0;i<40;i++)await fs.writeFile(path.join(dir,i%3===0?'a':i%3===1?'z':'',String(i)+'.bundle'),'UnityFS\0payload');const serial=await probeGame(dir,{concurrency:1}),parallel=await probeGame(dir,{concurrency:8});assert.deepEqual(parallel,serial);const abort=new AbortController();abort.abort();await assert.rejects(probeGame(dir,{signal:abort.signal}),/abort/i);}finally{await fs.rm(dir,{recursive:true,force:true});}
});

// Cache causes: cache hits create no job folder; completed jobs the cache never points into lose their intermediates.
async function workerFixture(prefix,referenceJob,run){
 const temp=await fs.mkdtemp(path.join(os.tmpdir(),prefix));try{
  for(const folder of ['tools','desktop','src/core']){await fs.mkdir(path.join(temp,folder),{recursive:true});for(const entry of await fs.readdir(path.resolve(folder),{withFileTypes:true}))if(entry.isFile()&&/\.(mjs|cjs|js|py)$/.test(entry.name))await fs.copyFile(path.resolve(folder,entry.name),path.join(temp,folder,entry.name));}
  const backend=backendFor('unity');await fs.mkdir(path.dirname(path.join(temp,backend.executable)),{recursive:true});await fs.writeFile(path.join(temp,backend.executable),'fixture-worker-signature');
  const original=path.join(temp,'original');await fs.mkdir(original);await fs.writeFile(path.join(original,'source.bundle'),'UnityFS\0'+'content'.repeat(20));
  await fs.writeFile(path.join(temp,'tools/extract-game.mjs'),"import fs from 'node:fs/promises';import path from 'node:path';const file=process.argv[3],dir=path.dirname(file);await fs.mkdir(path.join(dir,'export'),{recursive:true});await fs.writeFile(path.join(dir,'export/intermediate.bin'),'x'.repeat(2048));await fs.writeFile(path.join(dir,'request.private.json'),'secret');await fs.writeFile(path.join(dir,'result.json'),JSON.stringify({postProcessing:{schemaVersion:1,engine:'unity',volumes:[],profiles:[]}"+(referenceJob?",packageFile:path.join(dir,'export/intermediate.bin')":"")+"}));");
  const imports=new GameImports(temp,process.execPath),probe=await probeGame(original),sourceIndexFile=path.join(temp,'source-catalog.json');await fs.writeFile(sourceIndexFile,'{}');const entry={id:'original-id',type:'Animator',name:'Model',cab:'CAB-source',sourceInput:path.join(original,'source.bundle')};
  const config=require('node:crypto').createHash('sha256').update(JSON.stringify({backend:'assetstudiomod',version:null})).digest('hex');imports.roots.set('root',{probe,credentials:{},settings:{engine:'unity',version:null},indexConfig:config,index:{entries:[entry],sourceIndexFile},inspections:new Map(),partPlans:new Map()});
  const finish=async()=>{const job=await imports.start('root','postprocessing',{engine:'unity',entryId:entry.id});for(let i=0;i<200&&(imports.active||!['ready','failed'].includes(imports.status(job.id).state));i++)await new Promise(r=>setTimeout(r,20));assert.equal(imports.status(job.id).state,'ready',imports.status(job.id).log);return job.id;};
  await run({temp,finish,imports,jobs:path.join(temp,'.cache/imports/jobs')});
 }finally{assert.ok(path.basename(temp).startsWith(prefix));await fs.rm(temp,{recursive:true,force:true});}
}
test('a completed job held entirely by its result cache keeps only top-level result files, and a cache hit creates no folder',()=>workerFixture('studio-job-prune-',false,async({finish,jobs})=>{
 const first=await finish();const dir=path.join(jobs,first);
 await fs.access(path.join(dir,'result.json'));
 for(const gone of ['export','request.private.json'])await assert.rejects(fs.access(path.join(dir,gone)),{code:'ENOENT'});
 const second=await finish();assert.notEqual(second,first);await assert.rejects(fs.access(path.join(jobs,second)),{code:'ENOENT'});assert.deepEqual(await fs.readdir(jobs),[first]);
}));
test('a completed job whose result cache points into its folder keeps its files',()=>workerFixture('studio-job-keep-',true,async({finish,jobs})=>{
 const first=await finish();await fs.access(path.join(jobs,first,'export/intermediate.bin'));
}));

test('manual cache cleanup waits for file writes after a worker reports a ready result',()=>workerFixture('studio-job-clear-ready-',true,async({imports,jobs})=>{
 let enterFinalization,releaseFinalization;
 const finalizing=new Promise(resolve=>{enterFinalization=resolve;});
 const release=new Promise(resolve=>{releaseFinalization=resolve;});
 const retire=imports.retireSuperseded.bind(imports);
 imports.retireSuperseded=async(...args)=>{
  enterFinalization();
  await release;
  return retire(...args);
 };

 const job=await imports.start('root','postprocessing',{engine:'unity',entryId:'original-id'});
 let timer;
 try{await Promise.race([finalizing,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Finalization did not start: '+JSON.stringify(imports.status(job.id)))),5000);})]);}
 finally{clearTimeout(timer);}
 const manual=imports.clearCache();
 try{
  assert.equal(imports.status(job.id).state,'ready');
  await fs.access(path.join(jobs,job.id,'result.json'));
 }finally{releaseFinalization();}
 const result=await manual;
 assert.ok(result.files>0);
 assert.equal(imports.active,null);
 assert.equal(imports.starting,false);
 assert.equal((await imports.cacheInfo()).files,0);
}));

test('each extraction target keeps its newest result and one previous; older results become husks, session results stay',()=>workerFixture('studio-job-supersede-',true,async({temp,finish,imports,jobs})=>{
 const tool=path.join(temp,'tools/extract-game.mjs'),base=path.join(temp,'.cache/imports'),caches=async()=>(await fs.readdir(base)).filter(f=>/^[a-f0-9]{64}\.json$/.test(f)).length;
 const versions=[];for(let v=0;v<3;v++){await fs.appendFile(tool,'\n// tool change '+v);versions.push(await finish());}
 for(const id of versions)await fs.access(path.join(jobs,id,'export/intermediate.bin'));assert.equal(await caches(),3,'results used in this session are never retired');
 imports.jobs.clear();imports.sessionJobs.clear();
 await fs.appendFile(tool,'\n// tool change 3');versions.push(await finish());
 for(let i=0;i<2;i++){await fs.access(path.join(jobs,versions[i],'result.json'));await assert.rejects(fs.access(path.join(jobs,versions[i],'export')),{code:'ENOENT'});}
 for(const id of versions.slice(2))await fs.access(path.join(jobs,id,'export/intermediate.bin'));
 assert.equal(await caches(),2);for(let i=0;i<20&&(await fs.readdir(path.join(base,'trash')).catch(()=>[])).length;i++)await new Promise(r=>setTimeout(r,25));
 assert.deepEqual(await fs.readdir(path.join(base,'trash')).catch(()=>[]),[]);
}));
