// Consume exact common-extractor packages. This does not register a reader,
// rewrite acceptance metadata, or certify game-runtime channel equivalence.
import fs from 'node:fs/promises';import path from 'node:path';
import {createServer} from 'node:http';import {createReadStream} from 'node:fs';
import {_electron as electron} from 'playwright';
const [modelFile,motionFile,clipName]=process.argv.slice(2);if(!modelFile||!motionFile||!clipName)throw Error('Provide model result.json, motion result.json, and exact original clip name');
const model=JSON.parse(await fs.readFile(modelFile,'utf8')),motions=JSON.parse(await fs.readFile(motionFile,'utf8'));
const pack=(result,file)=>{const target=path.resolve(result.packageFile),base=path.dirname(path.resolve(file));if(path.relative(base,target).startsWith('..')||path.isAbsolute(path.relative(base,target)))throw Error('Package escaped job');return target;};
const packages=[pack(model,modelFile),pack(motions,motionFile)];
const out=path.resolve('reports/unified-import/native-motion-viewer',new Date().toISOString().replace(/[:.]/g,'-'));await fs.mkdir(out,{recursive:true});
let app;const checks=[],errors=[];const check=(condition,message)=>{if(!condition)throw Error(message);checks.push(message);};
const server=createServer((q,r)=>{const index=Number(q.url.slice(1));if(![0,1].includes(index)){r.writeHead(404).end();return;}r.setHeader('Access-Control-Allow-Origin','*');createReadStream(packages[index]).pipe(r);});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
try{
 const env={...process.env};delete env.ELECTRON_RUN_AS_NODE;
 app=await electron.launch({executablePath:path.resolve('node_modules/electron/dist/electron.exe'),args:['harness/desktop.cjs'],env,timeout:120000});const page=await app.firstWindow();page.setDefaultTimeout(120000);page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});await page.waitForFunction(()=>!!window.__studio);
 const load=async index=>page.evaluate(async({url,index})=>{const data=new Uint8Array(await(await fetch(url)).arrayBuffer());await window.__studio[index?'loadMotion':'load']('original.charpack',data);window.__studio.pause();},{url:`http://127.0.0.1:${server.address().port}/${index}`,index});
 await load(0);const before=await page.evaluate(()=>({geometry:window.__studio.snapshot().geometry,morphs:window.__studio.morphDiagnostics()}));await load(1);
 let state=await page.evaluate(()=>({snapshot:window.__studio.snapshot(),residency:window.__studio.motionResidency()}));
 check(state.residency.deferred===motions.manifest.animations.length&&state.residency.loaded===0,'All original clip identities are listed without eager motion decoding');
 const index=state.snapshot.clips.findIndex(c=>c.name===clipName);check(index>=0,'Requested clip identity is preserved');
 const sourceRow=motions.report.motions.find(m=>m.name===clipName);check(!!sourceRow,'Source output row exists');
 const sourceFile=path.resolve(path.dirname(path.resolve(motionFile)),'prepared',sourceRow.file);if(path.relative(path.dirname(path.resolve(motionFile)),sourceFile).startsWith('..'))throw Error('Motion source escaped job');
 const document=JSON.parse(await fs.readFile(sourceFile,'utf8'));const rows=document.extras.studioMorphAnimations.tracks;check(rows.length>0,'Source morph curves use explicit surface-free transport');
 await page.evaluate(async index=>{await window.__studio.selectClip(index);window.__studio.pause();},index);
 const selected=await page.evaluate(()=>({residency:window.__studio.motionResidency(),snapshot:window.__studio.snapshot()}));check(selected.residency.loaded===1,'Selecting the clip loads one deferred source');
 const time=selected.snapshot.clips[index].duration*.5;
 await page.evaluate(time=>{window.__studio.seek(time);window.__studio.renderOnce();},time);
 const sampled=await page.evaluate(()=>({geometry:window.__studio.snapshot().geometry,morphs:window.__studio.morphDiagnostics()}));
 const interpolate=(row,time)=>{let i=0;while(i+1<row.times.length&&row.times[i+1]<time)i++;if(time<=row.times[0])return row.values[0];if(i+1>=row.times.length)return row.values.at(-1);return row.values[i]+(row.values[i+1]-row.values[i])*(time-row.times[i])/(row.times[i+1]-row.times[i]);};
 let targets=0,nonzero=0;
 for(const row of rows){const surfaces=sampled.morphs.filter(m=>m.sourceFramePath===row.sourceFramePath);check(surfaces.length>0,'Original morph surface '+row.sourceFramePath);const expected=interpolate(row,time);if(Math.abs(expected)>1e-5)nonzero++;
  for(const surface of surfaces){const actual=surface.values[surface.channels[row.channelName]];if(!Number.isFinite(actual)||Math.abs(actual-expected)>2e-5)throw Error('Morph sample differs from source: '+row.channelName+' '+actual+' != '+expected);targets++;}}
 check(nonzero>0&&targets>=rows.length,'Nonzero facial curves match their original samples on every loaded primitive');check(JSON.stringify(sampled.geometry)===JSON.stringify(before.geometry),'Motion loading preserves installed geometry');await page.locator('#fit').click();await page.screenshot({path:path.join(out,'sampled.png')});
 const other=index===0?1:0;await page.evaluate(async i=>{await window.__studio.selectClip(i);window.__studio.pause();},other);state=await page.evaluate(()=>window.__studio.motionResidency());check(state.loaded===1,'Changing selection releases the previous deferred clip');
 await page.evaluate(()=>window.__studio.closeModel());state=await page.evaluate(()=>window.__studio.motionResidency());check(state.deferred===0&&state.loaded===0,'Closing the model releases all deferred clips');check(errors.length===0,'No renderer errors');
 const report={status:'passed',scope:'Exact common model and optional-motion packages in actual viewer; not production motion registration, full installation coverage, SavedLibrary, folder UI or portable acceptance',modelFile,motionFile,clipName,time,morphCurves:rows.length,sampledPrimitiveTargets:targets,nonzeroCurves:nonzero,checks,errors};await fs.writeFile(path.join(out,'result.json'),JSON.stringify(report,null,2));console.log(JSON.stringify({out,status:report.status,checks:checks.length,curves:rows.length,targets}));
}catch(error){await fs.writeFile(path.join(out,'result.json'),JSON.stringify({status:'failed',modelFile,motionFile,clipName,checks,errors,error:error.stack},null,2));throw error;}
finally{await app?.close();await new Promise(resolve=>server.close(resolve));}
