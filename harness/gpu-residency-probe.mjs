// One bounded synthetic experiment; no game source, library or full E2E access.
import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {_electron as electron} from 'playwright';

const out=path.resolve('reports/unified-import/phase17-gpu-probe');
await fs.mkdir(out,{recursive:true});
const sourceFiles=['src/main.js','src/core/geometry-residency-audit.js','src/core/resource-scope.js','src/shadows.js','src/core/model-shadows.js','src/rendering.js','src/fixture.js','harness/desktop.cjs','harness/gpu-residency-probe.mjs','package.json','package-lock.json'];
const sources=[];
for(const file of sourceFiles)sources.push({file,sha256:createHash('sha256').update(await fs.readFile(file)).digest('hex')});
sources.sort((a,b)=>a.file.localeCompare(b.file));
const fingerprint=createHash('sha256').update(JSON.stringify(sources)).digest('hex');
const plan={startedAt:new Date().toISOString(),pid:process.pid,fingerprint,sources,
  hypothesis:'The extra geometry is the persistent shadow floor first GPU registration rather than an unfreed model/candidate geometry',
  falsification:'Additional known resident UUID is not the sole initial environment ShadowMaterial plane, candidate-owned draw geometry survives dispose, unobserved resident count grows, or repeated closed states grow',
  independentVariable:'Floor shadow visibility with the same synthetic model and fixed two explicit renders per phase',
  repeats:3,budgetMilliseconds:60000,result:path.join(out,'result.json'),
  scope:'Synthetic geometry ownership experiment only; historical eight-source test remains failed until its own corrected verification runs'};
await fs.writeFile(path.join(out,'execution.json'),JSON.stringify({...plan,state:'running'},null,2));
const report={status:'running',scope:plan.scope,fingerprint,checks:[],errors:[]};let app;
const check=(value,label)=>{report.checks.push({label,passed:!!value});if(!value)throw Error(label);};
let watchdog;
try{
  await Promise.race([(async()=>{
    const env={...process.env};delete env.ELECTRON_RUN_AS_NODE;
    app=await electron.launch({executablePath:path.resolve('node_modules/electron/dist/electron.exe'),args:['harness/desktop.cjs'],env,timeout:20000});
    const page=await app.firstWindow();page.setDefaultTimeout(15000);page.on('pageerror',error=>report.errors.push(error.message));
    await page.waitForFunction(()=>!!window.__studio?.geometryResidencyDiagnostics);
    report.observations=await page.evaluate(()=>{
      const studio=window.__studio;studio.stopAutomaticRendering();
      const control=document.getElementById('floor-shadow');
      const floor=enabled=>{control.checked=enabled;control.dispatchEvent(new Event('change'));};
      const capture=label=>{studio.renderOnce();studio.renderOnce();return studio.geometryResidencyDiagnostics(label);};
      floor(false);const cold=capture('empty-before-model');
      document.getElementById('sample').click();studio.pause();
      const disabled=capture('model-floor-disabled');floor(true);const enabled=capture('same-model-floor-enabled');
      studio.closeModel();const closed=capture('empty-after-first-model');
      const repeated=[];
      for(let i=0;i<3;i++){
        document.getElementById('sample').click();studio.pause();capture('repeat-loaded-'+i);
        studio.closeModel();repeated.push(capture('repeat-closed-'+i));
      }
      return {cold,disabled,enabled,closed,repeated};
    });
    const {cold,disabled,enabled,closed,repeated}=report.observations;
    const floors=enabled.geometries.filter(g=>g.environment&&g.owners.some(o=>o.materials.includes('ShadowMaterial')));
    check(floors.length===1,'Exactly one pre-existing environment geometry belongs to ShadowMaterial');
    const floorId=floors[0].uuid;
    const live=s=>new Set(s.geometries.filter(g=>g.residentByEvents).map(g=>g.uuid));
    const disabledLive=live(disabled),enabledLive=live(enabled),added=[...enabledLive].filter(id=>!disabledLive.has(id));
    check(!disabledLive.has(floorId)&&enabledLive.has(floorId),'The same persistent floor receives its first draw only when enabled');
    check(added.length===1&&added[0]===floorId&&enabled.memory.geometries===disabled.memory.geometries+1,'One-variable floor enable adds exactly the floor UUID and exactly one renderer geometry');
    check(cold.unattributedGeometryCount===disabled.unattributedGeometryCount&&disabled.unattributedGeometryCount===enabled.unattributedGeometryCount&&enabled.unattributedGeometryCount===closed.unattributedGeometryCount,'Unobserved renderer geometry count is unchanged through the controlled phases');
    check(closed.memory.geometries===cold.memory.geometries+1&&live(closed).has(floorId),'Cold versus closed count difference is the now-registered persistent floor');
    check([closed,...repeated].every(s=>s.geometries.filter(g=>!g.environment).every(g=>!g.residentByEvents)),'All observed candidate and dynamic-scene draw geometries have been disposed after close');
    check(repeated.every(s=>s.memory.geometries===closed.memory.geometries&&s.memory.textures===closed.memory.textures&&s.unattributedGeometryCount===cold.unattributedGeometryCount),'Three controlled replacements return to the same established environment resources without growth');
    check(report.errors.length===0,'No uncaught renderer errors');
    report.cause={classification:'persistent-environment-first-draw-baseline-timing',floorGeometry:floorId,
      coldMemory:cold.memory,establishedEnvironmentMemory:closed.memory,
      doesNotCertifyAllOriginalGameCases:true};
    report.status='passed';
  })(),new Promise((_,reject)=>{watchdog=setTimeout(()=>reject(Error('Synthetic probe exceeded its 60 second budget')),60000);})]);
}catch(error){report.status='failed';report.error=error.stack;process.exitCode=1;}
finally{
  clearTimeout(watchdog);await app?.close();report.finishedAt=new Date().toISOString();
  await fs.writeFile(path.join(out,'result.json'),JSON.stringify(report,null,2));
  await fs.writeFile(path.join(out,'execution.json'),JSON.stringify({...plan,state:'completed',status:report.status,finishedAt:report.finishedAt},null,2));
}
console.log('GPU 최소 반증 검사: '+(report.status==='passed'?'pass':'fail'));
if(report.error)console.log(report.error);
