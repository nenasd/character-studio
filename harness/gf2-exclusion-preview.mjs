import fs from 'node:fs/promises';
import path from 'node:path';
import {createServer} from 'node:http';
import {_electron as electron} from 'playwright';
const root=process.cwd(), dir='reports/gf2-fx-without-gan';
const bytes=await fs.readFile(`${dir}/character.charpack`), errors=[];
const server=createServer((q,r)=>{r.setHeader('Access-Control-Allow-Origin','*');r.end(bytes);});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
let app;
try {
 const env={...process.env};delete env.ELECTRON_RUN_AS_NODE;
 app=await electron.launch({executablePath:path.join(root,'node_modules/electron/dist/electron.exe'),args:['harness/desktop.cjs'],env});
 const page=await app.firstWindow();page.on('pageerror',e=>errors.push(e.message));
 await page.waitForFunction(()=>!!window.__studio);
 await page.evaluate(async url=>{await window.__studio.load('diagnostic.charpack',new Uint8Array(await(await fetch(url)).arrayBuffer()));window.__studio.pause();},`http://127.0.0.1:${server.address().port}`);
 await page.click('#fit');
 const data=await page.evaluate(()=>{window.__studio.renderOnce();return {png:window.__studio.screenshot().split(',')[1],meshes:window.__studio.meshDiagnostics(),materials:window.__studio.materialDiagnostics(),sourcePose:window.__studio.sourcePoseDiagnostics()};});
 await fs.writeFile(`${dir}/viewer.png`,Buffer.from(data.png,'base64'));delete data.png;
 await fs.writeFile(`${dir}/viewer.json`,JSON.stringify({...data,errors},null,2));
 console.log(JSON.stringify({status:'loaded',errors,image:`${dir}/viewer.png`}));
} finally {await app?.close();await new Promise(r=>server.close(r));}
