import test from 'node:test';import assert from 'node:assert/strict';
import {runWorkerAttempt} from '../tools/worker-process.mjs';
const options={available:16*1024**3,write:()=>{}};
test('real worker memory failure reaches the scheduler with its stage and budget',async()=>{
 await assert.rejects(runWorkerAttempt(process.execPath,['-e',`console.log(JSON.stringify({stage:'decode-model'}));console.error('System.OutOfMemoryException: bounded fixture');process.exitCode=1`],process.cwd(),options),e=>e.code==='WORKER_MEMORY_PRESSURE'&&e.workerStage==='decode-model'&&e.memoryBudget===6*1024**3);
});
test('explicit failure and exit zero is refused before reading a worker result',async()=>{
 await assert.rejects(runWorkerAttempt(process.execPath,['-e',`console.log(JSON.stringify({status:'failed',code:'INCOMPLETE',message:'not a result'}))`],process.cwd(),options),{code:'INCOMPLETE'});
});
test('start failure and successful worker settle without losing process state',async()=>{
 await assert.rejects(runWorkerAttempt('missing-studio-worker-94a1',[],process.cwd(),options),{code:'ENOENT'});
 assert.match(await runWorkerAttempt(process.execPath,['-e',`console.log(JSON.stringify({status:'completed'}))`],process.cwd(),options),/completed/);
});
