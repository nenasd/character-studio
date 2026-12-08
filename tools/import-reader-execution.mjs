import {recoverNativeDefaults} from './native-component-defaults.mjs';
import {extractUnityMotionBatches} from './unity-motion-batches.mjs';
import {extractNativeMotionBatches} from './native-motion-batches.mjs';
import {assertBackendContract,assertBackendOperation} from './backend-contract.mjs';
import {indexReaders} from './reader-index.mjs';
import {omitUnrequestedCompositionNulls} from './source-assembly-contract.mjs';

import {memoryPressure} from './memory-work-queue.mjs';

import fs from 'node:fs/promises';
import path from 'node:path';

import {createRequire} from 'node:module';

import {scanKeyCandidates} from './key-candidates.mjs';

const require=createRequire(import.meta.url);
const {backends}=require('../desktop/extractor-backends.cjs');

// Reader identity, operation routing and private worker requests; no model conversion or packaging.
export async function readImportSource({req,backend,workspace,job,output,run,emit,setPhase,setCandidateFile}) {
  // Both native readers pass the same actual-executable identity check.
  const executable=path.join(workspace,backend.executable);
  const capabilityOutput=await run(executable,['--capabilities'],job);
  const capabilities=capabilityOutput.split(/\r?\n/).map(line=>{try{return JSON.parse(line);}catch{return null;}}).find(item=>item?.backend);
  emit({stage:'worker-identity',executable,expectedVersion:backend.version,actualVersion:capabilities?.version??null});
  assertBackendContract(req.backend,backend.version,capabilities);
  assertBackendOperation(capabilities,req.operation);
  const workerRequest=path.join(job,'worker-request.json');
  try {
  let result;
  let keyScan;
  setPhase(req.operation==='find-keys'?'key-scan':req.operation==='motions'?'motion-read':'read');
  if(req.operation==='find-keys'){
    const candidateFile=path.join(job,'key-candidates.private.jsonl');
    setCandidateFile(candidateFile);
    if(req.keySource==='supplied'){
      // The main process wrote pasted keys here; validate them only (no file scan, no network).
      const lines=(await fs.readFile(candidateFile,'utf8')).split('\n').filter(Boolean).length;
      if(!lines)throw new Error('확인할 키 후보가 없습니다.');
      keyScan={scope:'user-supplied keys only; no file scan, game execution or network',source:'user-supplied',filesEligible:0,filesScanned:0,bytesRead:0,candidates:lines,skipped:[],readErrors:[],complete:true,networkUsed:false,publicKeyHistoryUsed:false};
      emit({stage:'key-candidate-supplied',candidates:lines});
    } else if(req.keySource!==undefined)throw new Error('지원하지 않는 키 후보 출처입니다.');
    else keyScan=await scanKeyCandidates(req.root,candidateFile,{exclude:[workspace],progress:emit});
    req.candidatesFile=candidateFile;
  }
  if(req.operation==='index'&&req.readerBatches){
    result=await indexReaders(req,{workspace,output,registry:backends,run,emit});
  } else if (req.backend === 'cue4parse') {
    if(req.composition&&['inspect','export','blender'].includes(req.operation)){
      setPhase('composition-inspect');const probe=path.join(job,'connection-probe');await fs.mkdir(probe,{recursive:true});
      await fs.writeFile(workerRequest,JSON.stringify({...req,operation:'inspect',output:probe}));await run(path.join(workspace,backend.executable),[workerRequest],job);
      const source=JSON.parse(await fs.readFile(path.join(probe,'result.json'),'utf8'));
      if(source.compositionParts?.some(p=>!p.attachment)){
        try{req.nativeDefaultsFile=await recoverNativeDefaults({root:req.root,workspace,context:source.nativeContext,job,run});}
        catch(error){emit({stage:'native-defaults-unresolved',message:'정적 생성자 해석을 완료하지 못했습니다. 원본 연결 검증을 유지합니다.'});}
      }
    }
    setPhase(req.operation==='motions'?'motion-read':'read');
    await fs.writeFile(workerRequest, JSON.stringify({ ...req, output }));
    await run(executable, [workerRequest], job);
    result = omitUnrequestedCompositionNulls(JSON.parse(await fs.readFile(path.join(output, 'result.json'), 'utf8')),{compositionRequested:!!req.composition});
  } else {
    if(req.operation==='motions'&&backend.motionBatchProtocol==='native-clips-v1'){result=await extractNativeMotionBatches(req,output,job,(request,reschedule)=>run(executable,[request],job,{reschedule}),emit);}
    else if(req.operation==='motions'&&req.sourceIndexFile){result=await extractUnityMotionBatches(req,output,job,(request,reschedule)=>run(executable,[request],job,{reschedule}),emit);}
    else{
      // A whole-folder index that hits the worker memory limit resumes as per-source
      // paged batches instead of waiting forever. Only for workers that declare it.
      const pagedFallback=req.operation==='index'&&!req.sourceInputs&&capabilities?.pagedIndexFallback===true;
      await fs.writeFile(workerRequest, JSON.stringify({ ...req, output }));
        try { await run(executable, [workerRequest], job,{reschedule:!pagedFallback}); }
        catch(error){
          if(!pagedFallback||!memoryPressure(error))throw error;
          emit({stage:'index-paged-fallback',limitBytes:error.memoryBudget??null,message:'원본 전체를 한 번에 조사하다 메모리 한도에 도달해 원본 파일별 분할 조사로 이어갑니다. 6GB 안전 한도는 유지합니다.'});
          await fs.writeFile(workerRequest, JSON.stringify({ ...req, output, pagedIndex:true }));
          await run(executable, [workerRequest], job);
        }
      result = JSON.parse(await fs.readFile(path.join(output, 'result.json'), 'utf8'));}
  }
  if(keyScan)result.keyDiscovery.scan=keyScan;
  return result;
  } finally {
    await fs.rm(workerRequest,{force:true});
  }
}
