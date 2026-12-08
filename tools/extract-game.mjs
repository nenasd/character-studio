import path from 'node:path';
import {bindControllerLifetime} from './worker-lifetime.mjs';
import {createImportWorkerRuntime} from './import-worker-runtime.mjs';
import {runImportPipeline} from './import-pipeline.mjs';

const emit=value=>console.log(JSON.stringify(value));
const releaseController=bindControllerLifetime();
try {
  if(process.argv[2]!=='--request'||!process.argv[3])throw Error('Usage: --request <main-process-request.json>');
  await runImportPipeline(process.argv[3],{workspace:path.resolve(import.meta.dirname,'..'),run:createImportWorkerRuntime({emit}),emit});
} catch(error) {
  emit({status:'failed',code:error.code??'EXTRACTION_FAILED',message:error.message,phase:error.phase??'setup',workerStage:error.workerStage??null,exitCode:error.exitCode??null,signal:error.signal??null,exceptionCode:error.exceptionCode??null,memoryBudget:error.memoryBudget??null});
  process.exitCode=1;
} finally { releaseController(); }
