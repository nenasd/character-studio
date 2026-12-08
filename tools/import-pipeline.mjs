import fs from 'node:fs/promises';
import path from 'node:path';

import {createRequire} from 'node:module';

const require=createRequire(import.meta.url);
const {backends}=require('../desktop/extractor-backends.cjs');

const {assertRequestReader}=require('../desktop/import-contract.cjs');

import {readImportSource} from './import-reader-execution.mjs';
import {prepareImportModel} from './import-model-preparation.mjs';
import {writeImportPackage} from './import-package.mjs';

export async function runImportPipeline(requestFile,{workspace,run,emit}) {
  let candidateFile,phase='setup';
  const setPhase=value=>{phase=value;};
  try {
  const req = JSON.parse(await fs.readFile(requestFile, 'utf8'));
  const backend = backends[req.backend]; if (!backend) throw new Error('Unknown backend');
  assertRequestReader(req,{...backend,id:req.backend});
  const job = path.dirname(path.resolve(requestFile));
  const output = path.join(job, 'export'); await fs.mkdir(output, { recursive: true });
  emit({ stage: req.operation, backend: req.backend, backendVersion: backend.version });
  let result=await readImportSource({req,backend,workspace,job,output,run,emit,setPhase,setCandidateFile:file=>{candidateFile=file;}});
  if(req.operation==='blender'){
    // Blender copy only: files stay in this job until the main process copies them to the user's folder.
    if(!result.blender?.meshes?.length)throw Error('블렌더용 내보내기 결과가 없습니다.');
    await fs.writeFile(path.join(job,'result.json'),JSON.stringify(result));emit({status:'completed',stage:'blender',count:result.blender.meshes.filter(m=>m.exported).length});
  } else if(req.operation==='postprocessing'){
    const file=path.join(output,'source-postprocessing.json');if((await fs.stat(file)).size>8*1024**2)throw Error('Postprocessing evidence byte budget exceeded');
    result={postProcessing:JSON.parse(await fs.readFile(file,'utf8'))};await fs.writeFile(path.join(job,'result.json'),JSON.stringify(result));emit({status:'completed',stage:'postprocessing',count:result.postProcessing.volumes?.length??0});
  } else if (!['export','motions'].includes(req.operation)) {
    await fs.writeFile(path.join(job, 'result.json'), JSON.stringify(result));
    emit({ status: 'completed', stage: req.operation, count: result.totalEntries??result.entries.length,unreadSources:result.unloadedArchives??0,indexComplete:result.indexComplete??null });
  } else {
    setPhase('convert');emit({ stage: 'validate-and-package' });
    const prepared=await prepareImportModel({req,result,backend,workspace,job,output,run});
    setPhase('audit');
    await writeImportPackage({req,result,backend,...prepared,job,emit,setPhase});
  }
  } catch(error) {
    error.phase??=phase;
    throw error;
  } finally {
    if(candidateFile)await fs.rm(candidateFile,{force:true});
  }
}
