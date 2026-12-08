import fs from 'node:fs/promises';
import path from 'node:path';
import {createRequire} from 'node:module';
import {assertBackendContract} from './backend-contract.mjs';
const require=createRequire(import.meta.url);
const {readerBinding,selectReader}=require('../desktop/import-contract.cjs');
const {mergeReaderInventories,validateInventoryIdentities}=require('../desktop/reader-inventory.cjs');

// Same run() callback as ordinary jobs: sequential children share cancellation,
// logging, temporary-directory and memory scheduling. No additional job system.
export async function indexReaders(request,{workspace,output,registry,run,emit=()=>{}}){
 if(request.operation!=='index'||!Array.isArray(request.readerBatches)||!request.readerBatches.length||typeof request.rootId!=='string')throw Error('Explicit reader batches and root context are required');
 const seen=new Set(),physical=new Set(),results=[];
 // Validate the complete plan before starting the first child.
 const batches=request.readerBatches.map(batch=>{
  const reader=selectReader(request.readerBinding.engine,batch.readerBinding,registry);
  if(seen.has(reader.id))throw Error('One index batch per reader is required');seen.add(reader.id);
  if(!Array.isArray(batch.sourceInputs)||!batch.sourceInputs.length)throw Error('Reader batch has no explicit inputs');
  for(const input of batch.sourceInputs){const rel=path.relative(request.root,path.resolve(input));if(!rel||rel.startsWith('..'+path.sep)||rel==='..'||path.isAbsolute(rel)||physical.has(path.resolve(input).toLowerCase()))throw Error('Source input escaped root or was assigned twice');physical.add(path.resolve(input).toLowerCase());}
  return {batch,reader};
 });
 if(!seen.has(request.readerBinding.id))throw Error('Primary reader has no index batch');
 for(const [at,{batch,reader}] of batches.entries()){
  const dir=path.join(output,'readers',String(at));await fs.mkdir(dir,{recursive:true});
  const executable=path.join(workspace,reader.executable);
  const capabilityOutput=await run(executable,['--capabilities'],dir);
  const caps=capabilityOutput.split(/\r?\n/).map(line=>{try{return JSON.parse(line);}catch{return null;}}).find(r=>r?.backend);
  assertBackendContract(reader.id,reader.version,caps);
  if(caps.operations&&!caps.operations.includes('index'))throw Error('Reader does not support indexing');
  if(reader.requiresExplicitInputs&&caps.explicitSourceInputs!==true)throw Error('Reader cannot honor explicit source inputs');
  const file=path.join(dir,'request.json');
  const {readerBatches,readerBinding:parentReader,sourceContext,...parentOptions}=request;
  const child={...parentOptions,backend:reader.id,operation:'index',root:request.root,output:path.join(dir,'export'),fingerprint:request.fingerprint,
   readerBinding:readerBinding(reader),sourceInputs:batch.sourceInputs,...(batch.readerProfile?{readerProfile:batch.readerProfile}:{})};
  await fs.writeFile(file,JSON.stringify(child));emit({stage:'index-reader',reader:reader.id,inputCount:batch.sourceInputs.length});
  try{await run(executable,[file],dir);}finally{await fs.rm(file,{force:true});}
  const result=JSON.parse(await fs.readFile(path.join(child.output,'result.json'),'utf8'));
  results.push({reader,result});
 }
 const combined=mergeReaderInventories(results,{primary:selectReader(request.readerBinding.engine,request.readerBinding,registry),rootId:request.rootId,fingerprint:request.fingerprint,unresolvedInputs:request.unresolvedInputs??[]});
 await validateInventoryIdentities(combined);return combined;
}
