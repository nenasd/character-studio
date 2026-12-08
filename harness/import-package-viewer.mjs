// Open the exact package produced by extract-game, preserving its manifest and
// acceptance state. No diagnostic manifest rewrite or material re-preparation.
import fs from 'node:fs/promises';import path from 'node:path';
import {createServer} from 'node:http';import {createReadStream} from 'node:fs';
import {_electron as electron} from 'playwright';
if(!process.argv[2])throw Error('Provide an ordinary extraction job result.json');
const file=path.resolve(process.argv[2]),result=JSON.parse(await fs.readFile(file,'utf8'));
const pack=path.resolve(result.packageFile),job=path.dirname(file);
if(path.relative(job,pack).startsWith('..')||path.isAbsolute(path.relative(job,pack)))throw Error('Package escaped import job');
const stamp=new Date().toISOString().replace(/[:.]/g,'-'),out=path.resolve('reports/unified-import/package-viewer',stamp);await fs.mkdir(out,{recursive:true});
const errors=[];let app;const server=createServer((q,r)=>{r.setHeader('Access-Control-Allow-Origin','*');const stream=createReadStream(pack);stream.on('error',e=>{r.destroy(e);});stream.pipe(r);});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
try{
 const env={...process.env};delete env.ELECTRON_RUN_AS_NODE;
 app=await electron.launch({executablePath:path.resolve('node_modules/electron/dist/electron.exe'),args:['harness/desktop.cjs'],env,timeout:120000});
 const page=await app.firstWindow();page.setDefaultTimeout(120000);page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
 await page.waitForFunction(()=>!!window.__studio);
 const accepted=await page.evaluate(async url=>{const bytes=new Uint8Array(await(await fetch(url)).arrayBuffer());const result=await window.__studio.load('ordinary-import.charpack',bytes);window.__studio.pause();return result;},`http://127.0.0.1:${server.address().port}`);
 await page.locator('#fit').click();await page.evaluate(()=>window.__studio.renderOnce());
 const state=await page.evaluate(()=>({snapshot:window.__studio.snapshot(),meshes:window.__studio.meshDiagnostics(),materials:window.__studio.materialDiagnostics()}));
 await page.screenshot({path:path.join(out,'viewer.png')});
 const report={scope:'Common extraction package rendered in actual viewer; not GameImports UI entry, motion, library or portable acceptance',input:file,accepted,errors,state,assemblyVerified:result.manifest?.extraction?.assemblyVerified===true};
 await fs.writeFile(path.join(out,'result.json'),JSON.stringify(report,null,2));
 console.log(JSON.stringify({out,loaded:state.snapshot.loaded,geometry:state.snapshot.geometry,errors,assemblyVerified:report.assemblyVerified}));if(errors.length||!state.snapshot.loaded)process.exitCode=1;
}catch(error){await fs.writeFile(path.join(out,'result.json'),JSON.stringify({input:file,errors,error:error.stack,assemblyVerified:false},null,2));throw error;}
finally{await app?.close();await new Promise(r=>server.close(r));}
