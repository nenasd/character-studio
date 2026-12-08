// Diagnostic preview of a freshly converted source model. This never registers
// a game, promotes an import result or writes to the user's SavedLibrary.
import fs from 'node:fs/promises';
import {createReadStream} from 'node:fs';
import path from 'node:path';
import {createServer} from 'node:http';
import {_electron as electron} from 'playwright';
import {prepareUnityMaterials} from '../tools/unity-materials.mjs';
import {streamCharacterPack} from '../tools/stream-character-pack.mjs';

const dir=path.resolve(process.argv[2]??''),stamp=new Date().toISOString().replace(/[:.]/g,'-');
if(!process.argv[2])throw Error('Provide a freshly converted model directory');
const report=JSON.parse(await fs.readFile(path.join(dir,'export-report.json'),'utf8'));
const model=path.basename(report.output),materialResult=await prepareUnityMaterials(dir,{model});
const stage=path.join(dir,'diagnostic-preview-'+stamp),out=path.resolve('reports/unified-import/native-model-preview',stamp);
await fs.mkdir(stage,{recursive:true});await fs.mkdir(out,{recursive:true});
const document=JSON.parse(await fs.readFile(path.join(dir,model),'utf8'));
const required=new Set([model,...[...document.buffers??[],...document.images??[]].map(row=>row.uri).filter(uri=>uri&&!uri.startsWith('data:'))]);
if(materialResult){required.add('unity-material-source.json');required.add('unity-material-audit.json');}
for(const relative of required){
 const source=path.resolve(dir,relative),target=path.resolve(stage,relative);
 if(!source.startsWith(dir+path.sep)||!target.startsWith(stage+path.sep))throw Error('Diagnostic model resource escaped output');
 await fs.mkdir(path.dirname(target),{recursive:true});await fs.copyFile(source,target);
}
const manifest={version:1,character:{id:'original-source-diagnostic',name:report.animator},source:{engine:'unity',synthetic:false,provenance:'Fresh original native-route conversion diagnostic; appearance acceptance remains unverified'},model,animations:[],extraction:{assemblyStatus:'unverified'}};
if(materialResult)manifest.sourceMaterials={audit:'unity-material-audit.json',source:'unity-material-source.json',summary:materialResult.audit.summary};
await fs.writeFile(path.join(stage,'manifest.json'),JSON.stringify(manifest,null,2));
const pack=path.join(dir,'diagnostic-preview-'+stamp+'.charpack');await streamCharacterPack(stage,pack);
let app;const errors=[];const server=createServer((q,r)=>{r.setHeader('Access-Control-Allow-Origin','*');createReadStream(pack).pipe(r);});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
try{
 const env={...process.env};delete env.ELECTRON_RUN_AS_NODE;
 app=await electron.launch({executablePath:path.resolve('node_modules/electron/dist/electron.exe'),args:['harness/desktop.cjs'],env,timeout:120000});
 const page=await app.firstWindow();page.on('pageerror',e=>errors.push(e.message));
 page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
 await page.waitForFunction(()=>!!window.__studio);page.setDefaultTimeout(120000);
 await page.evaluate(async url=>{await window.__studio.load('diagnostic.charpack',new Uint8Array(await(await fetch(url)).arrayBuffer()));window.__studio.pause();},`http://127.0.0.1:${server.address().port}`);
 await page.locator('#fit').click();
 await page.evaluate(()=>window.__studio.renderOnce());
 await page.screenshot({path:path.join(out,'viewer.png')});
 const state=await page.evaluate(()=>({snapshot:window.__studio.snapshot(),meshes:window.__studio.meshDiagnostics(),textures:window.__studio.textureQuality(),materials:window.__studio.materialDiagnostics()}));
 await fs.writeFile(path.join(out,'result.json'),JSON.stringify({scope:'Fresh source conversion diagnostic preview only; not appearance, folder import, motion, library or packaged-app acceptance',input:dir,pack,errors,state,assemblyVerified:false},null,2));
 console.log(JSON.stringify({out,loaded:state.snapshot.loaded,geometry:state.snapshot.geometry,errors,assemblyVerified:false}));
 if(errors.length)process.exitCode=1;
}catch(error){await fs.writeFile(path.join(out,'result.json'),JSON.stringify({scope:'Diagnostic preview failure, not model acceptance',errors,error:error.stack,assemblyVerified:false},null,2));throw error;}
finally{await app?.close();await new Promise(r=>server.close(r));}
