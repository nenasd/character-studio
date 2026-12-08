import fs from 'node:fs/promises';import path from 'node:path';
import {runMemoryQueue} from './memory-work-queue.mjs';
import {copyUnityOutput} from './copy-unity-output.mjs';
import {assertMotionTransport} from './unity-motion-batches.mjs';

export async function extractNativeMotionBatches(req,output,job,execute,emit=()=>{}){
 assertMotionTransport(req);
 if(req.motionSearchMode==='full')throw Object.assign(Error('이 판독기의 설치 전체 호환 모션 조사는 아직 연결되지 않았습니다. 원본 의존성 범위의 모션 조사를 사용하세요.'),{code:'FULL_MOTION_SEARCH_NOT_IMPLEMENTED'});
 const planDir=path.join(job,'native-motion-plan');await fs.mkdir(planDir,{recursive:true});
 const request=path.join(planDir,'request.json');await fs.writeFile(request,JSON.stringify({...req,operation:'motion-plan',output:planDir}));
 await execute(request,true);const planFile=path.join(planDir,'motion-plan.json'),plan=JSON.parse(await fs.readFile(planFile,'utf8'));
 if(plan.schemaVersion!==1||plan.fingerprint!==req.fingerprint||plan.entryId!==req.selection.id||plan.scope!=='selected-original-native-dependency-clips'||!Array.isArray(plan.clips)||plan.clips.some(c=>typeof c.source!=='string')||new Set(plan.clips.map(c=>c.source)).size!==plan.clips.length)throw Error('Invalid native motion source plan');
 if(!plan.clips.length)throw Object.assign(Error('선택 원본 의존성에서 모션을 찾지 못했습니다.'),{code:'SOURCE_MOTIONS_NOT_FOUND'});
 // Clips the selected controller does not reference were excluded before decoding (kept as a list, never deleted).
 const excluded=Array.isArray(plan.excludedClips)?plan.excludedClips:[],references=plan.controllerReferences??null;
 if(excluded.length)await fs.writeFile(path.join(output,'native-motion-excluded.json'),JSON.stringify({scope:plan.scope,rule:references?.rule??null,controllerReferences:references,excluded:excluded.map(c=>({source:c.source,name:c.name,cab:c.cab,pathId:c.pathId,reason:c.exclusionReason}))},null,2));
 emit({stage:'motion-search-plan',scope:plan.scope,candidates:plan.clips.length,excluded:excluded.length,controllerReferences:references,completeForAllGameAnimations:false});
 let attempt=0;
 const results=await runMemoryQueue(plan.clips.map(c=>c.source),async units=>{
  const number=attempt++,dir=path.join(job,'native-motion-work',String(number));await fs.mkdir(dir,{recursive:true});
  const file=path.join(dir,'request.json');await fs.writeFile(file,JSON.stringify({...req,operation:'motion-batch',output:dir,motionWorkRoot:job,nativeMotionPlanFile:planFile,motionClipSources:units}));
  const log=await execute(file,units.length<=1),result=JSON.parse(await fs.readFile(path.join(dir,'result.json'),'utf8'));
  if(result.backend!==req.backend||result.meshes!==0||result.textures!==0||!Array.isArray(result.motions)||!Array.isArray(result.motionFiles))throw Error('Invalid native motion conversion result');
  const original=new Set(units),done=new Set();
  for(const row of [...result.motions,...result.failures??[]]){if(!original.has(row.source)||done.has(row.source))throw Error('Motion result changed source identity');done.add(row.source);}
  if(done.size!==units.length)throw Error('Motion result omitted original candidates');
  for(const row of result.motions)if(row.motionAssessment?.version!==1||row.motionAssessment.scope!=='selected-original-hierarchy'||row.motionAssessment.requiredChannels!=='verified')throw Object.assign(Error('원본 모션의 필수 채널 검증 근거가 없습니다.'),{code:'MOTION_ASSESSMENT_MISSING'});
  const prefix=`motion-batches/${number}`;
  if(result.motions.length)await copyUnityOutput(dir,path.join(output,prefix),result.model,{models:result.motionFiles});
  const motions=result.motions.map(m=>({...m,file:prefix+'/'+path.relative(dir,m.file).split(path.sep).join('/'),lazy:true}));
  const rows=String(log??'').split(/\r?\n/).map(s=>{try{return JSON.parse(s);}catch{return null;}}),metrics=rows.findLast(r=>r?.stage==='worker-resources')?.metrics;
  return {...result,motions,resourceUsage:metrics?{peakCommitBytes:metrics.peakJobCommitBytes,limitBytes:metrics.jobCommitLimitBytes}:undefined};
 },{emit,adaptive:true,batchSize:req.motionBatchSize??32});
 const motions=results.flatMap(r=>r.motions),failures=results.flatMap(r=>r.failures??[]);
 const unresolved=failures.filter(f=>f.code!=='COMPATIBLE_CANDIDATE_NOT_REQUESTED');
 // Partial results: converted clips are added, failures are listed and never counted as success.
 if(failures.length)await fs.writeFile(path.join(output,'native-motion-failures.json'),JSON.stringify({scope:plan.scope,candidates:plan.clips.length,converted:motions.length,failures,sourcePlan:planFile},null,2));
 if(unresolved.length&&!motions.length)throw Object.assign(Error(`원본 모션 ${unresolved.length}개의 채널 연결을 복원하지 못했습니다. 현재 모델을 유지하고 모션 추가를 완료 처리하지 않습니다.`),{code:'MOTION_CHANNEL_BINDING_INCOMPLETE'});
 if(!motions.length)throw Object.assign(Error('원본 모션 후보가 현재 모델에 연결되지 않았습니다.'),{code:'SOURCE_MOTIONS_NOT_FOUND'});
 return {backend:req.backend,model:path.join(output,motions[0].file),motionFiles:[...new Set(motions.map(m=>path.join(output,m.file)))],motions,
         // Manifest-bound summary only; full audits stay in native-motion-failures.json.
         failures:failures.map(f=>({source:f.source,name:f.name,code:f.code})),
         meshes:0,textures:0,geometryExported:false,motionBatchCount:results.length,motionCompletenessVerified:false,
         motionAssessment:{version:1,scope:'selected-original-hierarchy',requiredChannels:'verified',
          runtimeControls:motions.some(m=>m.motionAssessment.runtimeControls==='unverified')?'unverified':'not-required',
          additiveComposition:'unverified',viewerVerified:false},
         motionScope:{scope:plan.scope,candidates:plan.clips.length,converted:motions.length,failures:failures.length,installationCoverageVerified:false,
          partial:unresolved.length>0,unresolved:unresolved.length,failedClips:unresolved.slice(0,50).map(f=>({name:f.name,code:f.code})),failuresFile:failures.length?'native-motion-failures.json':null,
          excluded:excluded.length,excludedFile:excluded.length?'native-motion-excluded.json':null,controllerReferences:references}};
}
