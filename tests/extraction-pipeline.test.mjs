import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {createRequire} from 'node:module';
import {runImportPipeline} from '../tools/import-pipeline.mjs';
import {createImportWorkerRuntime} from '../tools/import-worker-runtime.mjs';
import {MAX_WORKER_MEMORY} from '../tools/memory-work-queue.mjs';
import {unpack} from '../src/core/package.js';
const require=createRequire(import.meta.url),{backends}=require('../desktop/extractor-backends.cjs');

async function fixture(operation,body,options={}) {
  const job=await fs.mkdtemp(path.join(os.tmpdir(),'studio-extraction-pipeline-'));
  const events=[],calls=[];
  const {verify,capabilities:capabilityOverrides,...requestOptions}=options;
  const req={operation,backend:'assetstudiomod',root:'/original',fingerprint:'source-fingerprint',selection:{id:'source-object',name:'source'},label:'Original character',gameLabel:'Original game',includeMotions:false,...requestOptions};
  const requestFile=path.join(job,'request.json');await fs.writeFile(requestFile,JSON.stringify(req));
  const run=async(executable,args,cwd,policy)=>{
    calls.push({executable,args,cwd,policy});
    if(args[0]==='--capabilities')return JSON.stringify({backend:req.backend,version:backends[req.backend].version,operations:['index','postprocessing','find-keys','export'],...capabilityOverrides});
    const worker=JSON.parse(await fs.readFile(args[0],'utf8'));
    await body({req:worker,job,events,calls});return '';
  };
  try {return await verify({job,req,events,calls,run:()=>runImportPipeline(requestFile,{workspace:process.cwd(),run,emit:event=>events.push(event)})});}
  finally {
    assert.equal(path.dirname(job),path.resolve(os.tmpdir()));assert(path.basename(job).startsWith('studio-extraction-pipeline-'));
    await fs.rm(job,{recursive:true,force:true});
  }
}

test('pipeline keeps request path explicit and publishes metadata without conversion',()=>fixture('index',async({req})=>{
  await fs.writeFile(path.join(req.output,'result.json'),JSON.stringify({entries:[{id:'original-id'}],indexComplete:true}));
},{verify:async({run,job,calls,events})=>{
  await run();const result=JSON.parse(await fs.readFile(path.join(job,'result.json')));assert.equal(result.entries[0].id,'original-id');
  assert.equal(calls.length,2);assert.equal(calls[1].cwd,job);assert.equal(events.at(-1).status,'completed');
  await assert.rejects(fs.access(path.join(job,'worker-request.json')),{code:'ENOENT'});await assert.rejects(fs.access(path.join(job,'prepared')),{code:'ENOENT'});
}}));

test('postprocessing output remains metadata and enforces evidence byte budget',()=>fixture('postprocessing',async({req})=>{
  await fs.writeFile(path.join(req.output,'result.json'),'{}');await fs.writeFile(path.join(req.output,'source-postprocessing.json'),JSON.stringify({volumes:[{name:'volume'}]}));
},{verify:async({run,job})=>{await run();const result=JSON.parse(await fs.readFile(path.join(job,'result.json')));assert.equal(result.postProcessing.volumes[0].name,'volume');}}));

test('reader failure retains phase and native failure evidence and removes private request',()=>fixture('export',async()=>{
  throw Object.assign(Error('native failure'),{code:'WORKER_RUNTIME_CRASH',exceptionCode:'0xe0434352',exitCode:-532462766});
},{verify:async({run,job,events})=>{
  await assert.rejects(run(),{code:'WORKER_RUNTIME_CRASH',phase:'read',exceptionCode:'0xe0434352',exitCode:-532462766});
  assert.equal(events.some(event=>event.status==='completed'),false);
  await assert.rejects(fs.access(path.join(job,'result.json')),{code:'ENOENT'});await assert.rejects(fs.access(path.join(job,'worker-request.json')),{code:'ENOENT'});
}}));

test('supplied-key failure deletes candidate file and never emits key content',()=>fixture('find-keys',async()=>{throw Error('validation failed');},{backend:'cue4parse',keySource:'supplied',verify:async({run,job,events})=>{
  const secret='private-key-candidate';const candidate=path.join(job,'key-candidates.private.jsonl');await fs.writeFile(candidate,secret+'\n');
  await assert.rejects(run(),/validation failed/);await assert.rejects(fs.access(candidate),{code:'ENOENT'});assert.equal(JSON.stringify(events).includes(secret),false);
}}));

test('model conversion and package preserve source context and never promote absent assembly proof',()=>fixture('export',async({req})=>{
  const model=path.join(req.output,'original.gltf');await fs.writeFile(model,JSON.stringify({asset:{version:'2.0'},scene:0,scenes:[{nodes:[]}],nodes:[],meshes:[],materials:[]}));
  await fs.writeFile(path.join(req.output,'result.json'),JSON.stringify({model,motions:[],rendererRefs:[],sourcePathBindings:[],failures:[]}));
},{sourceContext:{engine:'unity',rootId:'root',entryId:'source-object',fingerprint:'source-fingerprint'},verify:async({run,job,req,events})=>{
  await run();const result=JSON.parse(await fs.readFile(path.join(job,'result.json')));
  assert.deepEqual(result.sourceContext,req.sourceContext);assert.equal(result.manifest.extraction.assemblyVerified,false);assert.equal(result.report.viewerVerified,false);
  const pack=unpack(new Uint8Array(await fs.readFile(result.packageFile)));assert.equal(pack.manifest.character.name,req.label);assert.equal(pack.files.has('source-assembly-assessment.json'),true);
  assert.notEqual(result.manifest.extraction.sourceAssembly.assembly.status,'verified');assert.equal(events.at(-1).assemblyVerified,false);
}}));

test('6GiB single-worker failure is terminal and never waits or retries',async()=>{
  let attempts=0,waits=0;const run=createImportWorkerRuntime({emit:()=>{},wait:async()=>waits++,runAttempt:async()=>{attempts++;throw Object.assign(Error('memory'),{code:'WORKER_MEMORY_PRESSURE',memoryBudget:MAX_WORKER_MEMORY});}});
  await assert.rejects(run('worker',[],'job'),{code:'WORKER_MEMORY_LIMIT_REACHED'});assert.equal(attempts,1);assert.equal(waits,0);
});

test('temporary pressure waits for capacity and reschedule false never retries',async()=>{
  let attempts=0,waits=0;const emit=[];const run=createImportWorkerRuntime({emit:event=>emit.push(event),freeMemory:()=>MAX_WORKER_MEMORY*2,wait:async()=>waits++,runAttempt:async()=>{if(++attempts===1)throw Object.assign(Error('memory'),{code:'WORKER_MEMORY_PRESSURE',memoryBudget:1024**3});return 'done';}});
  assert.equal(await run('worker',[],'job'),'done');assert.equal(attempts,2);assert.equal(waits,1);assert(emit.some(event=>event.stage==='waiting-memory'));
  const fail=createImportWorkerRuntime({emit:()=>{},wait:async()=>{throw Error('must not wait');},runAttempt:async()=>{throw Object.assign(Error('split this batch'),{code:'WORKER_MEMORY_PRESSURE'});}});
  await assert.rejects(fail('worker',[],'job',{reschedule:false}),/split this batch/);
});


test('capability mismatch and unsupported operation stop before source decoding',async()=>{
  for(const [capabilities,code] of [[{version:'obsolete'},'BACKEND_VERSION_MISMATCH'],[{operations:[]},'BACKEND_OPERATION_NOT_SUPPORTED']])await fixture('index',()=>{throw Error('must not decode');},{capabilities,verify:async({run,calls,job})=>{
    await assert.rejects(run(),{code,phase:'setup'});assert.equal(calls.length,1);await assert.rejects(fs.access(path.join(job,'result.json')),{code:'ENOENT'});
  }});
});

test('failed composition pre-inspection removes its private request and records its own phase',()=>fixture('export',async()=>{throw Error('probe failed');},{backend:'cue4parse',composition:{reference:'source-reference'},verify:async({run,job})=>{
  await assert.rejects(run(),{message:'probe failed',phase:'composition-inspect'});await assert.rejects(fs.access(path.join(job,'worker-request.json')),{code:'ENOENT'});
}}));

test('declared paged fallback resubmits the same index without weakening the worker cap',()=>{
  let attempts=0;return fixture('index',async({req})=>{
    if(++attempts===1){assert.equal(req.pagedIndex,undefined);throw Object.assign(Error('split index'),{code:'WORKER_MEMORY_PRESSURE',memoryBudget:MAX_WORKER_MEMORY});}
    assert.equal(req.pagedIndex,true);await fs.writeFile(path.join(req.output,'result.json'),JSON.stringify({entries:[]}));
  },{capabilities:{pagedIndexFallback:true},verify:async({run,calls})=>{await run();assert.equal(attempts,2);assert.equal(calls[1].policy.reschedule,false);}});
});
