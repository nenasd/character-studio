import {spawn} from 'node:child_process';
import path from 'node:path';
import os from 'node:os';
import outputContract from '../desktop/worker-output.cjs';
import {MAX_WORKER_MEMORY,workerMemoryTarget} from './memory-work-queue.mjs';
const {WorkerOutput}=outputContract;

export async function runWorkerAttempt(executable,args,cwd,{emit=()=>{},write=data=>process.stdout.write(data),available=os.freemem()}={}) {
  if(available<1536*1024**2)throw Object.assign(Error('메모리 보호: 추출 작업을 시작할 여유 메모리가 부족합니다.'),{code:'WORKER_MEMORY_UNAVAILABLE'});
  const memoryBudget=workerMemoryTarget(available),temporary=path.resolve(cwd),output=new WorkerOutput();
  emit({stage:'worker-memory-policy',limitBytes:memoryBudget,maximumBytes:MAX_WORKER_MEMORY,availableBytes:available});
  const child=spawn(executable,args,{cwd,windowsHide:true,env:{...process.env,ELECTRON_RUN_AS_NODE:undefined,NODE_CHANNEL_FD:undefined,NODE_CHANNEL_SERIALIZATION_MODE:undefined,
    TEMP:temporary,TMP:temporary,TMPDIR:temporary,STUDIO_WORKER_MEMORY_LIMIT_BYTES:String(memoryBudget),STUDIO_WORKER_PARENT_PID:String(process.pid),
    DOTNET_GCHeapHardLimit:undefined,COMPlus_GCHeapHardLimit:undefined,DOTNET_GCConserveMemory:'9',COMPlus_GCConserveMemory:'9'},stdio:['ignore','pipe','pipe']});
  for(const [name,stream] of [['stdout',child.stdout],['stderr',child.stderr]]) {
    stream.setEncoding('utf8');stream.on('data',data=>{output.append(data,name);write(data);});
  }
  const {code,signal}=await new Promise((resolve,reject)=>{
    child.once('error',error=>reject(Object.assign(error,{memoryBudget})));
    child.once('close',(code,signal)=>resolve({code,signal}));
  });
  const failure=output.finish(code,signal);
  if(failure)throw Object.assign(Error(failure.message),failure,{memoryBudget});
  return output.tail;
}
