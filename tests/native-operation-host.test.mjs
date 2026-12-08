import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url),{backends}=require('../desktop/extractor-backends.cjs');
const execute=(file,args,env=process.env)=>new Promise((resolve,reject)=>{
  execFile(file,args,{env,windowsHide:true,timeout:30000,maxBuffer:2*1024**2},(error,stdout,stderr)=>{
    if(error&&typeof error.code!=='number')reject(error);
    else resolve({code:error?.code??0,stdout,stderr,events:stdout.split(/\r?\n/).flatMap(line=>{try{return[JSON.parse(line)];}catch{return[];}})});
  });
});
for(const [id,backend] of Object.entries(backends))test(id+' published worker declares the registry identity and 6GiB maximum',async()=>{
  const result=await execute(path.resolve(backend.executable),['--capabilities']);assert.equal(result.code,0,result.stderr);
  const capabilities=result.events.find(event=>event.backend);assert.equal(capabilities.backend,id);assert.equal(capabilities.version,backend.version);assert.equal(capabilities.maximumWorkerMemoryBytes,6*1024**3);
});

async function animeFixture(operation,failScript,verify) {
  const workspace=await fs.mkdtemp(path.join(os.tmpdir(),'studio native operations '));const names=['anime-reader.py','anime-index-enrich.py','anime_reader_output.py','anime_model_worker.py','anime_motion_worker.py','probe-native-motion-conversion.py','probe-native-plan-load.py','probe-native-model-export.py','build-anime-source-plan.py'];
  await fs.mkdir(path.join(workspace,'tools'));
  try {
    for(const name of names)await fs.writeFile(path.join(workspace,'tools',name),`import json,sys,os\nprint(json.dumps({'stage':'fixture-script','script':os.path.basename(sys.argv[0]),'arguments':sys.argv[1:]}),flush=True)\nsys.exit(${name===failScript?7:0})\n`);
    const request=path.join(workspace,'request with spaces.json');await fs.writeFile(request,JSON.stringify({operation}));
    const result=await execute(path.resolve(backends.animestudio.executable),[request],{...process.env,STUDIO_WORKSPACE_ROOT:workspace});
    const metrics=result.events.find(event=>event.stage==='worker-resources')?.metrics;
    assert(metrics,'actual worker resources missing');assert.equal(metrics.jobCommitLimitBytes,6*1024**3);assert.equal(metrics.killDescendantsOnExit,true);assert.equal(metrics.interactiveErrorDialogs,false);
    await verify(result,result.events.filter(event=>event.stage==='fixture-script'),request);
  } finally {assert.equal(path.dirname(workspace),path.resolve(os.tmpdir()));assert(path.basename(workspace).startsWith('studio native operations '));await fs.rm(workspace,{recursive:true,force:true});}
}

test('actual Anime index host runs metadata, enrichment and inventory sequentially',()=>animeFixture('index',null,(result,scripts,request)=>{
  assert.equal(result.code,0,result.stdout);assert.deepEqual(scripts.map(script=>script.script),['anime-reader.py','anime-index-enrich.py','anime_reader_output.py']);
  for(const script of scripts)assert.deepEqual(script.arguments,[request]);
}));

test('actual Anime index stops after an enrichment failure',()=>animeFixture('index','anime-index-enrich.py',(result,scripts)=>{
  assert.equal(result.code,7);assert.deepEqual(scripts.map(script=>script.script),['anime-reader.py','anime-index-enrich.py']);
}));

test('actual Anime export and motion requests select only their operation scripts',async()=>{
  for(const [operation,expected] of [['export','anime_model_worker.py'],['motion-plan','anime_motion_worker.py'],['motion-batch','anime_motion_worker.py']])await animeFixture(operation,null,(result,scripts)=>{
    assert.equal(result.code,0,result.stdout);assert.deepEqual(scripts.map(script=>script.script),[expected]);
  });
});

test('actual Anime source-plan diagnostic preserves its explicit request option',()=>animeFixture('verify-actor-plan',null,(result,scripts,request)=>{
  assert.equal(result.code,0,result.stdout);assert.deepEqual(scripts.map(script=>script.script),['build-anime-source-plan.py']);assert.deepEqual(scripts[0].arguments,['--request',request]);
}));

test('published Unity and Cue workers keep failure outcomes on an empty source',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'studio-empty-native-'));
  try {
    for(const [id,operation,extra,code] of [['assetstudiomod','not-supported',{},'UNITY_WORKER_FAILED'],['cue4parse','index',{version:'GAME_UE4_27'},'ARCHIVE_INDEX_UNREADABLE']]){
      const output=path.join(root,id);const file=path.join(root,id+'.json');await fs.writeFile(file,JSON.stringify({operation,root,output,...extra}));
      const result=await execute(path.resolve(backends[id].executable),[file]);assert.equal(result.code,1);assert.equal(result.events.find(event=>event.status==='failed')?.code,code,result.stdout);assert.equal(result.events.some(event=>event.status==='completed'),false);
    }
  } finally {assert.equal(path.dirname(root),path.resolve(os.tmpdir()));assert(path.basename(root).startsWith('studio-empty-native-'));await fs.rm(root,{recursive:true,force:true});}
});
