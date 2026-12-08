// Actual native readers, explicit diagnostic input scope. Not an app UI test.
import fs from 'node:fs/promises';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {createRequire} from 'node:module';
import {indexReaders} from '../tools/reader-index.mjs';
const require=createRequire(import.meta.url),{readerBinding,inventoryContract}=require('../desktop/import-contract.cjs');
const {inventoryRows}=require('../desktop/paged-inventory.cjs'),{sourceCatalogFor}=require('../desktop/reader-inventory.cjs');
const workspace=path.resolve(import.meta.dirname,'..');
const requestFile=process.argv[2];if(!requestFile)throw Error('Usage: node harness/routed-index.mjs <explicit-request.json>');
const request=JSON.parse(await fs.readFile(requestFile,'utf8')),output=path.join(path.dirname(path.resolve(requestFile)),'result');await fs.mkdir(output,{recursive:true});
const {backends:registry}=require('../desktop/extractor-backends.cjs');
let active=0,peakActive=0;const logs=[];
async function run(executable,args,cwd){
 active++;peakActive=Math.max(peakActive,active);let text='';
 try{
  const child=spawn(executable,args,{cwd,windowsHide:true,env:{...process.env,ELECTRON_RUN_AS_NODE:undefined,TEMP:cwd,TMP:cwd,TMPDIR:cwd,STUDIO_WORKER_MEMORY_LIMIT_BYTES:'6442450944'},stdio:['ignore','pipe','pipe']});
  for(const stream of [child.stdout,child.stderr])stream.on('data',chunk=>text=(text+chunk).slice(-30000));
  const code=await new Promise((resolve,reject)=>{child.once('error',reject);child.once('close',resolve);});
  logs.push({executable,args,cwd,code,tail:text});if(code!==0)throw Error(text);return text;
 }finally{active--;}
}
try{
 const merged=await indexReaders(request,{workspace,output,registry,run}),accepted=inventoryContract(merged,{id:request.readerBinding.id,...registry[request.readerBinding.id]},{rootId:request.rootId,fingerprint:request.fingerprint});
 await fs.writeFile(path.join(output,'inventory.json'),JSON.stringify(accepted));
 const samples=new Map();for(const row of accepted.entries)samples.set(row.readerBinding.id,row);
 for await(const row of inventoryRows(accepted.entryShards??[])){if(!samples.has(row.readerBinding.id))samples.set(row.readerBinding.id,row);}
 const checks=[];for(const [id,row] of samples){const catalog=sourceCatalogFor(row,accepted);await fs.access(catalog);checks.push({reader:id,id:row.id,catalog,readerBinding:row.readerBinding});}
 if(checks.length!==request.readerBatches.length||peakActive!==1)throw Error('Routed index invariant failed');
 const report={status:'passed',scope:'explicit real reader batches, merge and source catalog selection; no installation/UI/model acceptance',totalEntries:accepted.totalEntries,readerPlan:accepted.readerPlan,peakActiveReaders:peakActive,checks};
 await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report));
}finally{await fs.writeFile(path.join(output,'worker-logs.json'),JSON.stringify(logs,null,2));}
