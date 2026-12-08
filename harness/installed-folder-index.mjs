// Explicit installed folder through the real app service. Isolated settings;
// no renderer, source execution, model conversion or portable acceptance.
import fs from 'node:fs/promises';import path from 'node:path';import os from 'node:os';import {createHash} from 'node:crypto';import {createRequire} from 'node:module';
const require=createRequire(import.meta.url),{GameImports}=require('../desktop/game-imports.cjs'),{ImportRegistry}=require('../desktop/import-registry.cjs');
const source=process.argv[2];if(!source)throw Error('Usage: node harness/installed-folder-index.mjs <installed-folder>');
const modelAt=process.argv.indexOf('--model-id'),modelId=modelAt<0?null:process.argv[modelAt+1];
const withMotions=process.argv.includes('--motions');if(withMotions&&!modelId)throw Error('--motions requires --model-id');
const workspace=process.cwd(),stamp=new Date().toISOString().replace(/[:.]/g,'-'),out=path.resolve('reports/unified-import','installed-index-'+stamp),isolated=path.resolve('.cache/import-validation','installed-index-'+stamp);await fs.mkdir(out,{recursive:true});
const settings=['.cache/imports/registered-games.json','.cache/imports/roots.private.json','library/location.json'];
const signatures=async()=>Object.fromEntries(await Promise.all(settings.map(async file=>[file,await fs.readFile(file).then(b=>createHash('sha256').update(b).digest('hex'),e=>{if(e.code==='ENOENT')return null;throw e;})])));
const before=await signatures(),report={scope:'actual installed-folder GameImports auto planning and index only; no UI, model or portable acceptance',source:path.resolve(source),availableMemoryBefore:os.freemem(),checks:[],errors:[]};
const imports=new GameImports(workspace,process.execPath);imports.registry=new ImportRegistry(isolated);
const check=(ok,label)=>{if(!ok)throw Error(label);report.checks.push(label);};
try{
 const root=await imports.addRoot(source);check(root.engine==='unity','Source signatures identify Unity');
 const job=await imports.start(root.id,'index',{engine:root.engine,engineMode:'auto'});report.jobId=job.id;
 await fs.writeFile(path.join(out,'live-job.json'),JSON.stringify({jobId:job.id,jobDir:imports.jobs.get(job.id).jobDir},null,2));console.log(JSON.stringify({out,jobId:job.id,stage:'started'}));
 let previous='';while(imports.active){await new Promise(r=>setTimeout(r,10000));const status=imports.status(job.id),last=status.log.trim().split(/\r?\n/).at(-1)??'';if(last!==previous){console.log(JSON.stringify({state:status.state,tail:last}));previous=last;}}
 const status=imports.status(job.id);check(status.state==='ready','Actual folder index completes through the shared coordinator');
 const state=imports.roots.get(root.id),index=state.index;
 check(index.readerPlan.mode==='per-reader-inventories','Automatic input batches are used');
 check(index.readerInventories.some(r=>r.readerBinding.id==='animestudio'),'Protected source reader is present');
 check(index.sourceContext.fingerprint===state.probe.fingerprint,'Source generation is retained');
 check(state.appearances.summary.appearanceCandidates>0,'Original renderer hierarchy produces appearance candidates');
 let protectedEntry;
 for(const group of state.appearances.characters){for(const v of group.variants){const entry=await imports.entry(state,v.entryId);if(entry.readerBinding?.id==='animestudio'){protectedEntry=entry;break;}}if(protectedEntry)break;}
 check(!!protectedEntry?.components?.length,'Selected protected candidate retains renderer ownership');
 check(protectedEntry.extractable!==false,'Model-capable reader preserves selectable original Animator candidates');
 report.summary={totalEntries:index.totalEntries,readerPlan:index.readerPlan,readerInventories:index.readerInventories,appearances:state.appearances.summary,protectedSample:{id:protectedEntry.id,name:protectedEntry.name,components:protectedEntry.components.length,readerBinding:protectedEntry.readerBinding},cached:status.cached};
 if(modelId){
  const entry=await imports.entry(state,modelId);check(!!entry&&entry.readerBinding.id==='animestudio','Requested original model is present in ordinary indexed inventory');
  const modelJob=await imports.start(root.id,'export',{engine:'unity',engineMode:'auto',entryId:entry.id,motionMode:'preview'});
  console.log(JSON.stringify({stage:'model-started',jobId:modelJob.id,entryId:entry.id}));
  while(imports.active){await new Promise(r=>setTimeout(r,10000));const status=imports.status(modelJob.id);console.log(JSON.stringify({stage:'model-running',state:status.state,tail:status.log.trim().split(/\r?\n/).at(-1)}));}
  const modelStatus=imports.status(modelJob.id);check(modelStatus.state==='ready','Ordinary GameImports model request produces a package without a reader override');
  const modelResult=imports.jobs.get(modelJob.id).result;
  check(modelResult.sourceContext.readerBinding.id==='animestudio','Export retains the original inventory reader context');
  report.model={jobId:modelJob.id,entryId:entry.id,resultFile:path.join(imports.jobs.get(modelJob.id).jobDir,'result.json'),packageFile:modelResult.packageFile,sourceContext:modelResult.sourceContext};
  report.scope='Actual installed-folder GameImports auto planning/index and selected model package; no UI, motion, library or portable acceptance';
  if(withMotions){
   const resumed=await imports.resumeModelMotions(modelJob.id);check(!resumed.needsIndex,'Original model resumes against the same reader inventory');
   const motionJob=await imports.start(resumed.rootId,'motions',{...resumed.options,motionTransport:'deferred-batches-v1'});
   console.log(JSON.stringify({stage:'motions-started',jobId:motionJob.id}));
   while(imports.active){await new Promise(r=>setTimeout(r,10000));const status=imports.status(motionJob.id);console.log(JSON.stringify({stage:'motions-running',state:status.state,tail:status.log.trim().split(/\r?\n/).at(-1)}));}
   const motionStatus=imports.status(motionJob.id);check(motionStatus.state==='ready','Ordinary GameImports optional motions complete without an execution override');
   const motionResult=imports.jobs.get(motionJob.id).result;
   check(motionResult.sourceContext.entryId===entry.id&&motionResult.sourceContext.readerBinding.id===modelResult.sourceContext.readerBinding.id,'Motions preserve the exact selected model and its reader context');
   check(motionResult.report.geometryExported===false&&motionResult.report.meshes===0&&motionResult.report.textures===0,'Motion-only worker exports no geometry or textures');
   check(motionResult.report.motionScope.candidates===motionResult.manifest.animations.length&&motionResult.report.motionScope.failures===0,'Every selected native dependency candidate is accounted for');
   check(motionStatus.result.motionAssessment.requiredChannels==='verified'&&motionStatus.result.motionAssessment.viewerVerified===false,'Public status separates channel acceptance from viewer/runtime verification');
   report.motions={jobId:motionJob.id,resultFile:path.join(imports.jobs.get(motionJob.id).jobDir,'result.json'),scope:motionStatus.result.motionScope,assessment:motionStatus.result.motionAssessment};
   report.scope='Actual installed-folder GameImports automatic index, model-only export, and optional selected-source motions; no UI, library or portable acceptance';
  }
 }
 report.status='passed';
}catch(error){report.status='failed';report.errors.push(error.stack);process.exitCode=1;}
finally{
 if(imports.active)try{await imports.cancel(imports.active.id);}catch(error){report.errors.push(error.message);}
 report.settingsUnchanged=JSON.stringify(before)===JSON.stringify(await signatures());if(!report.settingsUnchanged){report.status='failed';process.exitCode=1;}
 await fs.writeFile(path.join(out,'report.json'),JSON.stringify(report,null,2));console.log(JSON.stringify({out,status:report.status,checks:report.checks.length,errors:report.errors}));
}
