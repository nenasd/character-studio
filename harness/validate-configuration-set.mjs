import fs from 'node:fs/promises';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {createRequire} from 'node:module';
import {createServer} from 'node:http';
import {createHash} from 'node:crypto';
import {_electron as electron} from 'playwright';
import * as THREE from 'three';
import {unpack} from '../src/core/package.js';
const require=createRequire(import.meta.url),{appearanceEvidence}=require('../desktop/appearance-inventory.cjs');
const root=process.cwd();
const input=process.env.CONFIGURATION_ENTRIES,templateFile=process.env.CONFIGURATION_REQUEST_TEMPLATE;
if(!input||!templateFile)throw Error('Set CONFIGURATION_ENTRIES and CONFIGURATION_REQUEST_TEMPLATE. This opt-in check reads original game files and creates new exports.');
const out=path.resolve(process.env.CONFIGURATION_VALIDATION_OUTPUT??'reports/configuration-set-validation');await fs.mkdir(out,{recursive:true});
const entries=JSON.parse(await fs.readFile(input,'utf8')).filter(e=>appearanceEvidence(e).candidate),template=JSON.parse(await fs.readFile(templateFile,'utf8'));
const results=[];let app,server,served;
const save=()=>fs.writeFile(path.join(out,'results.json'),JSON.stringify({scope:'Fresh original-source exports and actual viewer diagnostics/screenshots. Visual review and source completeness are separate; no game runtime or motion verification.',version:JSON.parse(require('node:fs').readFileSync('package.json','utf8')).version,total:entries.length,completed:results.length,results},null,2));
const readJson=bytes=>JSON.parse(new TextDecoder().decode(bytes));
async function exportOne(requestFile,logFile){
 const log=await fs.open(logFile,'w');
 try{
  const p=spawn(process.execPath,['tools/extract-game.mjs','--request',requestFile],{cwd:root,windowsHide:true,stdio:['ignore',log.fd,log.fd]});
  return await new Promise((resolve,reject)=>{p.once('error',reject);p.once('close',resolve);});
 }finally{await log.close();}
}
try{
 server=createServer((q,r)=>{r.setHeader('Access-Control-Allow-Origin','*');r.end(served);});await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const env={...process.env,TEMP:path.join(root,'.cache/tmp'),TMP:path.join(root,'.cache/tmp')};delete env.ELECTRON_RUN_AS_NODE;
 app=await electron.launch({executablePath:path.join(root,'node_modules/electron/dist/electron.exe'),args:['harness/desktop.cjs'],env,timeout:60000});
 const page=await app.firstWindow(),errors=[];page.on('pageerror',e=>errors.push(e.message));await page.waitForFunction(()=>!!window.__studio);
 for(const [i,entry] of entries.entries()){
  const dir=path.join(out,`${String(i+1).padStart(2,'0')}-${entry.name.replace(/[^a-z0-9_-]/gi,'_')}-${entry.id.slice(-8)}`);await fs.mkdir(dir,{recursive:true});
  const row={index:i+1,id:entry.id,name:entry.name,cab:entry.cab,parentId:entry.parentId,dir};results.push(row);
  console.log(JSON.stringify({stage:'validate-source-configuration',index:i+1,total:entries.length,name:entry.name,id:entry.id}));
  try{
   const request={...template,selection:{id:entry.id,name:entry.name,pathId:entry.pathId,cab:entry.cab,sourceInput:entry.sourceInput??entry.sourceFile,sourceFile:entry.cab,source:entry.sourceInput??entry.sourceFile,type:entry.type},label:entry.name,includeMotions:false,includeHiddenParts:false,operation:'export',output:path.join(dir,'export')};
   const requestFile=path.join(dir,'request.json'),packageFile=path.join(dir,'character.charpack');
   const serialized=JSON.stringify(request);let reuse=false;
   try{reuse=await fs.readFile(requestFile,'utf8')===serialized&&!!(await fs.stat(packageFile)).size;}catch{}
   if(!reuse){await fs.writeFile(requestFile,serialized);const code=await exportOne(requestFile,path.join(dir,'extract.log'));if(code!==0){row.exportStatus='failed';row.exitCode=code;row.logTail=(await fs.readFile(path.join(dir,'extract.log'),'utf8')).split(/\r?\n/).slice(-8);await save();console.log(JSON.stringify({index:i+1,exportStatus:'failed',logTail:row.logTail}));continue;}}
   row.exportStatus='completed';row.reusedCurrentRunExport=reuse;served=await fs.readFile(packageFile);const pack=unpack(served),report=readJson(pack.files.get('extraction-report.json'));
   row.packageSha256=createHash('sha256').update(served).digest('hex');row.packageBytes=served.length;
   row.source=report.source;row.assemblyRoot=report.sourceAssemblyRoot;row.sourceMeshes=report.meshes;row.initialPose=pack.manifest.initialPose;row.assemblyStatus=pack.manifest.extraction?.assemblyStatus??'unverified';
   row.hairAudit=pack.manifest.hairAudit;row.faceAudit=pack.manifest.faceAudit;
   row.runtimeParts=(report.runtimePartSelections??[]).map(s=>({state:s.state,reason:s.reason,recipe:s.recipe,originalDefaultSelectionVerified:s.originalDefaultSelectionVerified}));
   const included=report.rendererRefs.filter(r=>r.included);
   row.includedRenderers=included.map(r=>({name:r.name,path:r.path,meshIdentity:r.meshIdentity,referencePresent:r.referencePresent,resolved:r.resolved,materialSlots:r.materialSlots}));
   row.assignedMaterialFailures=included.flatMap(r=>(r.materialSlots??[]).filter(s=>s.referencePresent&&!s.resolved).map(s=>({renderer:r.name,...s})));
   row.materialAudit=report.validation?.unityMaterials?.audit?.summary;
   const before=errors.length;
   async function captureCanvas(name){const base64=await page.evaluate(()=>{window.__studio.renderOnce();return window.__studio.screenshot().split(',')[1];});await fs.writeFile(path.join(dir,name),Buffer.from(base64,'base64'));}
   await page.evaluate(async url=>{await window.__studio.load('configuration.charpack',new Uint8Array(await(await fetch(url)).arrayBuffer()));window.__studio.pause();},`http://127.0.0.1:${server.address().port}`);
   await page.click('#fit');await page.waitForTimeout(160);
   const view=await page.evaluate(()=>({meshes:window.__studio.meshDiagnostics(),materials:window.__studio.materialDiagnostics(),pose:window.__studio.sourcePoseDiagnostics(),shaders:window.__studio.shaderDiagnostics()}));
   row.viewerErrors=errors.slice(before);row.viewerStatus='displayed';row.displayedMeshes=view.meshes.length;
   const expected=included.map(r=>THREE.PropertyBinding.sanitizeNodeName((report.framePaths?.[r.path]??r.path).split('/').at(-1))).sort();
   row.rendererInventoryMatches=JSON.stringify(expected)===JSON.stringify(view.meshes.map(m=>m.name).sort());
   row.finiteGeometry=view.meshes.length>0&&view.meshes.every(m=>m.triangles>0&&[...m.min,...m.max].every(Number.isFinite));
   row.degenerateTriangles=view.meshes.reduce((n,m)=>n+m.degenerate,0);row.shaderCompilation=view.shaders.every(s=>s.runnable);
   const slots=included.flatMap(r=>r.materialSlots??[]).filter(s=>s.referencePresent);
   row.sourceMaterialNamesMatch=slots.length>0&&slots.every(s=>view.materials.some(m=>m.name===s.name));
   row.originalSourceMatches=report.source.id===entry.id;
   row.structuralChecksPassed=row.originalSourceMatches&&row.rendererInventoryMatches&&row.finiteGeometry&&row.shaderCompilation&&!row.viewerErrors.length&&!row.assignedMaterialFailures.length&&row.sourceMaterialNamesMatch&&!row.runtimeParts.some(s=>s.state==='unresolved');
   await fs.writeFile(path.join(dir,'view.json'),JSON.stringify(view,null,2));
   await captureCanvas('front.png');
   const box=await page.locator('#viewport').boundingBox();await page.mouse.move(box.x+box.width*.7,box.y+box.height*.4);await page.mouse.down();await page.mouse.move(box.x+box.width*.7-box.height*.3976,box.y+box.height*.4,{steps:15});await page.mouse.up();await page.waitForTimeout(100);
   await captureCanvas('back.png');
   await page.click('#fit-all');await captureCanvas('all-parts.png');
   row.visualReview='pending';
   console.log(JSON.stringify({index:i+1,name:entry.name,exportStatus:row.exportStatus,meshes:row.displayedMeshes,structuralChecksPassed:row.structuralChecksPassed,runtimeParts:row.runtimeParts.map(s=>s.state)}));
  }catch(error){row.error=error.message;row.viewerStatus??='failed';console.log(JSON.stringify({index:i+1,name:entry.name,error:error.message}));}
  await save();
 }
 await save();
 const escape=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;');
 const html='<!doctype html><meta charset="utf-8"><style>body{background:#202733;color:#fff;font:14px sans-serif;margin:15px}main{display:grid;grid-template-columns:repeat(4,280px);gap:12px}article{background:#303b4b;padding:8px;height:340px;overflow:hidden;box-sizing:border-box}img{width:264px;height:260px;object-fit:contain}p{overflow-wrap:anywhere;margin:4px}</style><main>'+results.map(r=>`<article><p>${r.index}. ${escape(r.name)}</p><p>${escape(r.cab.slice(-10))} / ${r.displayedMeshes??0} meshes</p>${r.viewerStatus==='displayed'?`<img src="${escape(path.relative(out,path.join(r.dir,'front.png')).replaceAll('\\','/'))}">`:`<p>${escape(r.error??r.logTail?.filter(line=>line.includes('"status":"failed"')).at(-1)??'failed')}</p>`}</article>`).join('')+'</main>';
 await fs.writeFile(path.join(out,'contact-sheet.html'),html);
 // Keep the comparison sheet as HTML. Model screenshots above are the evidence;
 // an auxiliary static-page capture must not invalidate completed source checks.
 console.log(JSON.stringify({stage:'completed',total:entries.length,exports:results.filter(r=>r.exportStatus==='completed').length,structuralChecksPassed:results.filter(r=>r.structuralChecksPassed).length,report:path.join(out,'results.json'),contactSheet:path.join(out,'contact-sheet.html')}));
}finally{await app?.close();if(server)await new Promise(r=>server.close(r));}
