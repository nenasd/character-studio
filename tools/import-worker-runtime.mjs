import os from 'node:os';
import {MAX_WORKER_MEMORY,workerMemoryTarget,capacityIncreased,memoryPressure} from './memory-work-queue.mjs';
import {runWorkerAttempt} from './worker-process.mjs';

export function createImportWorkerRuntime({emit,runAttempt=(executable,args,cwd)=>runWorkerAttempt(executable,args,cwd,{emit}),freeMemory=()=>os.freemem(),wait=()=>new Promise(resolve=>setTimeout(resolve,5000))}) {
async function run(executable, args, cwd, { reschedule = true } = {}) {
  let previous = 0;
  while (true) {
    if (previous && !capacityIncreased(previous, workerMemoryTarget(freeMemory()))) {
      const message = previous >= MAX_WORKER_MEMORY
        ? '단일 작업이 6GB 한도에 도달했습니다. 안전 한도를 유지하며 대기합니다. 취소할 수 있습니다.'
        : '메모리 여유가 늘어나면 같은 작업을 이어갑니다.';
      emit({ stage: 'waiting-memory', message });
    } else {
      try { return await runAttempt(executable, args, cwd); }
      catch (error) {
        if (!reschedule || !memoryPressure(error)) throw error;
        if(error.memoryBudget>=MAX_WORKER_MEMORY)throw Object.assign(error,{code:'WORKER_MEMORY_LIMIT_REACHED',message:'선택한 단일 작업이 6GB 메모리 한도에서 실패했습니다. 입력 분할 또는 판독기의 스트리밍 처리가 필요합니다.'});
        previous = error.memoryBudget ?? 0;
        emit({ stage: 'waiting-memory', message: '메모리 사용량을 조절하여 작업을 다시 예약합니다.' });
      }
    }
    await wait();
  }
}

  return run;
}
