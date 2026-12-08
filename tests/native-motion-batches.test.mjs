import {test} from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs/promises';import os from 'node:os';import path from 'node:path';
import {extractNativeMotionBatches} from '../tools/native-motion-batches.mjs';
test('native clip batches keep same-name sources, all glTF buffers and selected-only lazy references',async()=>{
 const job=await fs.mkdtemp(path.join(os.tmpdir(),'native-motion-')),output=path.join(job,'export');await fs.mkdir(output);
 const req={backend:'animestudio',fingerprint:'generation',selection:{id:'actor'},sourceContext:{rootId:'root'},motionTransport:'deferred-batches-v1',motionBatchSize:2};
 const clips=Array.from({length:5},(_,i)=>({source:'original:'+i,name:'same-name'}));
 try{
  const execute=async file=>{const r=JSON.parse(await fs.readFile(file));
   if(r.operation==='motion-plan'){await fs.writeFile(path.join(r.output,'motion-plan.json'),JSON.stringify({schemaVersion:1,fingerprint:req.fingerprint,entryId:'actor',scope:'selected-original-native-dependency-clips',clips}));return;}
   const motions=[];for(const [i,source] of r.motionClipSources.entries()){
    const dir=path.join(r.output,String(i));await fs.mkdir(dir);const model=path.join(dir,'character.gltf');await fs.writeFile(model,JSON.stringify({asset:{version:'2.0'},buffers:[{uri:'character.bin'}]}));await fs.writeFile(path.join(dir,'character.bin'),'original-bytes');
    motions.push({name:'same-name',source,file:model,clip:0,tracks:20,duration:1,motionAssessment:{version:1,scope:'selected-original-hierarchy',requiredChannels:'verified',runtimeControls:'unverified'}});
   }
   await fs.writeFile(path.join(r.output,'result.json'),JSON.stringify({backend:req.backend,meshes:0,textures:0,model:motions[0].file,motionFiles:motions.map(m=>m.file),motions,failures:[]}));
   return JSON.stringify({stage:'worker-resources',metrics:{peakJobCommitBytes:1024**3,jobCommitLimitBytes:6*1024**3}});
  };
  const result=await extractNativeMotionBatches(req,output,job,execute);
  assert.equal(result.motions.length,5);assert.equal(new Set(result.motions.map(m=>m.source)).size,5);assert.equal(result.motionBatchCount,2);
  for(const motion of result.motions){assert(motion.lazy);assert.equal(motion.clip,0);assert.equal(await fs.readFile(path.join(output,path.dirname(motion.file),'character.bin'),'utf8'),'original-bytes');}
 }finally{await fs.rm(job,{recursive:true,force:true});}
});
test('selected dependency support does not claim installation-wide motion coverage',async()=>{
 await assert.rejects(extractNativeMotionBatches({motionSearchMode:'full'},'unused','unused',()=>{}),{code:'FULL_MOTION_SEARCH_NOT_IMPLEMENTED'});
});

test('a claimed converted motion without required-channel assessment is not promoted',async()=>{
 const job=await fs.mkdtemp(path.join(os.tmpdir(),'native-motion-assessment-')),output=path.join(job,'export');await fs.mkdir(output);
 try{
  const execute=async file=>{const r=JSON.parse(await fs.readFile(file));
   if(r.operation==='motion-plan'){await fs.writeFile(path.join(r.output,'motion-plan.json'),JSON.stringify({schemaVersion:1,fingerprint:'x',entryId:'actor',scope:'selected-original-native-dependency-clips',clips:[{source:'one'}]}));return;}
   await fs.writeFile(path.join(r.output,'result.json'),JSON.stringify({backend:'reader',meshes:0,textures:0,motionFiles:[],motions:[{source:'one',file:'unverified.gltf'}],failures:[]}));
  };
  await assert.rejects(extractNativeMotionBatches({backend:'reader',fingerprint:'x',selection:{id:'actor'}},output,job,execute),{code:'MOTION_ASSESSMENT_MISSING'});
 }finally{await fs.rm(job,{recursive:true,force:true});}
});
test('unresolved originals are listed as a partial result and never counted as success (policy 2026-11-05)',async()=>{
 const job=await fs.mkdtemp(path.join(os.tmpdir(),'native-motion-failure-')),output=path.join(job,'export');await fs.mkdir(output);
 try{
  const req={backend:'reader',fingerprint:'x',selection:{id:'actor'}};
  const execute=async file=>{const r=JSON.parse(await fs.readFile(file));
   if(r.operation==='motion-plan'){await fs.writeFile(path.join(r.output,'motion-plan.json'),JSON.stringify({schemaVersion:1,fingerprint:'x',entryId:'actor',scope:'selected-original-native-dependency-clips',clips:[{source:'good'},{source:'unresolved'}]}));return;}
   const model=path.join(r.output,'clip.gltf');await fs.writeFile(model,JSON.stringify({asset:{version:'2.0'}}));
   await fs.writeFile(path.join(r.output,'result.json'),JSON.stringify({backend:'reader',meshes:0,textures:0,model,motionFiles:[model],motions:[{source:'good',file:model,clip:0,motionAssessment:{version:1,scope:'selected-original-hierarchy',requiredChannels:'verified'}}],failures:[{source:'unresolved',code:'MOTION_TRANSFORM_BINDING_UNRESOLVED',audit:{large:'x'.repeat(1000)}}]}));
  };
  const result=await extractNativeMotionBatches(req,output,job,execute);
  assert.equal(result.motions.length,1);assert.equal(result.motionScope.partial,true);assert.equal(result.motionCompletenessVerified,false);
  assert.deepEqual(result.motionScope.failedClips.map(f=>f.code),['MOTION_TRANSFORM_BINDING_UNRESOLVED']);
  assert.deepEqual(JSON.parse(JSON.stringify(result.failures)),[{source:'unresolved',code:'MOTION_TRANSFORM_BINDING_UNRESOLVED'}],'manifest-bound failures carry no large audit');assert.equal(result.motionScope.failuresFile,'native-motion-failures.json');
  const diagnostic=JSON.parse(await fs.readFile(path.join(output,'native-motion-failures.json')));assert.equal(diagnostic.candidates,2);assert.equal(diagnostic.converted,1);assert.equal(diagnostic.failures[0].source,'unresolved');assert.ok(diagnostic.failures[0].audit,'full audit kept in the failures file');
 }finally{await fs.rm(job,{recursive:true,force:true});}
});

test('all candidates unresolved still rejects the motion request',async()=>{
 const job=await fs.mkdtemp(path.join(os.tmpdir(),'native-motion-allfail-')),output=path.join(job,'export');await fs.mkdir(output);
 try{
  const execute=async file=>{const r=JSON.parse(await fs.readFile(file));
   if(r.operation==='motion-plan'){await fs.writeFile(path.join(r.output,'motion-plan.json'),JSON.stringify({schemaVersion:1,fingerprint:'x',entryId:'actor',scope:'selected-original-native-dependency-clips',clips:[{source:'a'}]}));return;}
   await fs.writeFile(path.join(r.output,'result.json'),JSON.stringify({backend:'reader',meshes:0,textures:0,model:null,motionFiles:[],motions:[],failures:[{source:'a',code:'MOTION_TRANSFORM_BINDING_UNRESOLVED'}]}));
  };
  await assert.rejects(extractNativeMotionBatches({backend:'reader',fingerprint:'x',selection:{id:'actor'}},output,job,execute),{code:'MOTION_CHANNEL_BINDING_INCOMPLETE'});
 }finally{await fs.rm(job,{recursive:true,force:true});}
});
test('clips excluded by controller references are listed, not batched',async()=>{
 const job=await fs.mkdtemp(path.join(os.tmpdir(),'native-motion-excluded-')),output=path.join(job,'export');await fs.mkdir(output);const batched=[];
 try{
  const execute=async file=>{const r=JSON.parse(await fs.readFile(file));
   if(r.operation==='motion-plan'){await fs.writeFile(path.join(r.output,'motion-plan.json'),JSON.stringify({schemaVersion:1,fingerprint:'x',entryId:'actor',scope:'selected-original-native-dependency-clips',clips:[{source:'own'}],excludedClips:[{source:'other',name:'Other_Ani_X',cab:'CAB-1',pathId:'2',exclusionReason:'not-referenced-by-selected-controller'}],controllerReferences:{version:1,status:'resolved',applied:true,excluded:1}}));return;}
   batched.push(...r.motionClipSources);const model=path.join(r.output,'clip.gltf');await fs.writeFile(model,JSON.stringify({asset:{version:'2.0'}}));
   await fs.writeFile(path.join(r.output,'result.json'),JSON.stringify({backend:'reader',meshes:0,textures:0,model,motionFiles:[model],motions:[{source:'own',file:model,clip:0,motionAssessment:{version:1,scope:'selected-original-hierarchy',requiredChannels:'verified'}}],failures:[]}));
  };
  const result=await extractNativeMotionBatches({backend:'reader',fingerprint:'x',selection:{id:'actor'}},output,job,execute);
  assert.deepEqual(batched,['own']);assert.equal(result.motionScope.excluded,1);assert.equal(result.motionScope.partial,false);
  const listed=JSON.parse(await fs.readFile(path.join(output,'native-motion-excluded.json')));assert.equal(listed.excluded[0].name,'Other_Ani_X');assert.equal(listed.excluded[0].reason,'not-referenced-by-selected-controller');
 }finally{await fs.rm(job,{recursive:true,force:true});}
});
