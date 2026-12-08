const test=require('node:test'),assert=require('node:assert/strict');
const {WorkerOutput}=require('../desktop/worker-output.cjs');

test('split stdout/stderr events preserve the original stage after resource accounting',()=>{
 const out=new WorkerOutput();out.append('{"stage":"convert"}\n{"status":"fail','stdout');
 out.append('native diagnostic\n','stderr');out.append('ed","code":"SOURCE_BROKEN","message":"bad input"}\n','stdout');
 out.append('{"stage":"worker-resources"}\n');
 assert.deepEqual(out.finish(1),{code:'SOURCE_BROKEN',message:'bad input',workerStage:'convert',exitCode:1,signal:null});
});
test('memory evidence survives eviction from the log tail',()=>{
 const out=new WorkerOutput(100);out.append('Unhandled exception. System.OutOfMemoryException: allocation failed\n');
 out.append(('later diagnostic\n').repeat(1000));const error=out.finish(-532462766);
 assert.equal(error.code,'WORKER_MEMORY_PRESSURE');assert.equal(error.exceptionCode,'0xe0434352');assert(out.tail.length<=100);
});
test('CLR crash alone is not mislabeled as memory exhaustion; filenames are not exceptions',()=>{
 for(const line of ['','Reading file System.OutOfMemoryException filename\n','Reading "MemoryError.mesh"\n']){
  const out=new WorkerOutput();out.append(line);assert.equal(out.finish(-532462766).code,'WORKER_RUNTIME_CRASH');
 }
});
test('a terminal failure with exit zero cannot promote stale result files to success',()=>{
 const out=new WorkerOutput();out.append('{"status":"failed","code":"INCOMPLETE_SOURCE","message":"missing"}');
 assert.equal(out.finish(0).code,'INCOMPLETE_SOURCE');
});
test('successful terminal event and ordinary successful workers are accepted',()=>{
 const out=new WorkerOutput();out.append('{"status":"completed"}\n');assert.equal(out.finish(0),null);
 assert.equal(new WorkerOutput().finish(0),null);
});
test('nested native exit code and exception identity survive parent exit one',()=>{
 const out=new WorkerOutput();out.append(JSON.stringify({status:'failed',code:'WORKER_RUNTIME_CRASH',message:'crashed',exitCode:3762504530,exceptionCode:'0xe0434352'})+'\n');
 assert.equal(out.finish(1).exceptionCode,'0xe0434352');
 const signalled=new WorkerOutput().finish(null,'SIGTERM');assert.equal(signalled.code,'WORKER_TERMINATED');
});
test('generic parent errors do not conceal a nested CLR or stack crash',()=>{
 for(const [exitCode,expected] of [[-532462766,'WORKER_RUNTIME_CRASH'],[0xc00000fd,'WORKER_STACK_OVERFLOW']]){
  const out=new WorkerOutput();out.append(JSON.stringify({status:'failed',code:'ANIME_STAGE_FAILED',message:'child failed',exitCode})+'\n');
  assert.equal(out.finish(1).code,expected);
 }
});
