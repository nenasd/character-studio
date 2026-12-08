// Scheduling changes under memory pressure; the kernel guard remains authoritative.
export const MAX_WORKER_MEMORY=6*1024**3;
export const memoryPressure=e=>e?.code==='RESOURCE_BUDGET_EXCEEDED'||e?.code==='WORKER_MEMORY_PRESSURE'||e?.code==='WORKER_MEMORY_UNAVAILABLE';
export const workerMemoryTarget=(available,requested=MAX_WORKER_MEMORY)=>Math.max(512*1024**2,Math.min(MAX_WORKER_MEMORY,requested,Math.floor(available*.7)));
export const capacityIncreased=(previous,next)=>!previous||next>previous*1.1||(next===MAX_WORKER_MEMORY&&previous<MAX_WORKER_MEMORY);
export function nextMemoryBatch(current,usage,ceiling=Infinity){
 const peak=usage?.peakCommitBytes,limit=usage?.limitBytes;
 if(!Number.isFinite(peak)||!Number.isFinite(limit)||peak<=0||limit<=0||peak>limit)return current;
 const ratio=peak/limit;if(ratio>.8)return Math.max(1,Math.floor(current*.7));
 if(ratio<.55)return Math.max(1,Math.min(ceiling,current*2,Math.floor(current*.65/ratio)));
 return current;
}
export async function runMemoryQueue(units,execute,{emit=()=>{},wait=ms=>new Promise(r=>setTimeout(r,ms)),batchSize=32,adaptive=false,batchBytes=()=>Infinity,estimateBytes=()=>0}={}){
 if(!Number.isSafeInteger(batchSize)||batchSize<1)throw Error('Invalid memory batch size');
 const results=[];let completed=0,target=batchSize,pressureCeiling=Infinity,pressureUntil=0,empty=units.length===0;
 while(completed<units.length||empty){
  if(pressureUntil&&completed>=pressureUntil){pressureCeiling=Infinity;pressureUntil=0;}
  let count=Math.min(target,units.length-completed);const byteBudget=Math.max(batchBytes(),count?estimateBytes(units.slice(completed,completed+1)):0);
  // An oversized single source is attempted alone, never rejected by compressed size.
  if(count>1&&Number.isFinite(byteBudget)){if(estimateBytes(units.slice(completed,completed+count))>byteBudget){let low=1,high=count;while(low<high){const middle=Math.ceil((low+high)/2);if(estimateBytes(units.slice(completed,completed+middle))<=byteBudget)low=middle;else high=middle-1;}count=low;}}
  const batch=units.slice(completed,completed+count);const started=performance.now();
  try{const result=await execute(batch,results.length);results.push(result);completed+=batch.length;empty=false;
   emit({stage:'resolve-motions',completed,total:units.length,batchSize:batch.length,elapsedMs:Math.round(performance.now()-started),resourceUsage:result?.resourceUsage});
   if(adaptive&&completed<units.length){const next=nextMemoryBatch(Math.max(1,batch.length),result?.resourceUsage,pressureCeiling);if(next!==target)emit({stage:'adjust-memory-batch',from:target,to:next,reason:'measured-worker-commit',resourceUsage:result?.resourceUsage});target=next;}
  }catch(error){if(!memoryPressure(error))throw error;if(error.code==='WORKER_MEMORY_UNAVAILABLE'){emit({stage:'waiting-memory',message:'여유 메모리를 기다린 뒤 같은 묶음을 이어갑니다.'});await wait(5000);continue;}if(batch.length>1){target=Math.ceil(batch.length/2);pressureCeiling=Math.min(pressureCeiling,target);pressureUntil=Math.max(pressureUntil,completed+batch.length);emit({stage:'reduce-memory-batch',from:batch.length,to:target});}
   else{if(error.memoryBudget>=MAX_WORKER_MEMORY)throw Object.assign(error,{code:'WORKER_MEMORY_LIMIT_REACHED',message:'단일 입력이 6GB 메모리 한도에서 실패했습니다. 입력 분할 또는 스트리밍 처리가 필요합니다.'});emit({stage:'waiting-memory',message:'현재 원본을 처리할 메모리를 기다립니다. 6GB 안전 한도는 유지하며 취소할 수 있습니다.'});await wait(5000);}
  }
 }return results;
}
