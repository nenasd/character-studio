import fs from 'node:fs/promises';
import path from 'node:path';
import {createServer} from 'node:http';
import {zipSync,strToU8} from 'fflate';
import {_electron as electron} from 'playwright';

const out=path.resolve('reports/unified-import/candidate-geometry',new Date().toISOString().replace(/[:.]/g,'-'));
await fs.mkdir(out,{recursive:true});
const pack=bad=>{
  const bytes=Buffer.alloc(42);[0,0,0,1,0,0,0,1,0].forEach((v,i)=>bytes.writeFloatLE(v,i*4));[0,1,bad?20:2].forEach((v,i)=>bytes.writeUInt16LE(v,36+i*2));
  const doc={asset:{version:'2.0'},scene:0,scenes:[{nodes:[0]}],nodes:[{mesh:0}],
    meshes:[{primitives:[{attributes:{POSITION:0},indices:1,material:0}]}],materials:[{}],
    buffers:[{uri:'model.bin',byteLength:42}],bufferViews:[{buffer:0,byteLength:36},{buffer:0,byteOffset:36,byteLength:6}],
    accessors:[{bufferView:0,componentType:5126,type:'VEC3',count:3,min:[0,0,0],max:[1,1,0]},{bufferView:1,componentType:5123,type:'SCALAR',count:3}]};
  return zipSync({'manifest.json':strToU8(JSON.stringify({version:1,character:{id:bad?'invalid':'valid',name:bad?'Invalid indices':'Valid independent triangle'},source:{engine:'fixture'},model:'model.gltf',animations:[]})),
    'model.gltf':strToU8(JSON.stringify(doc)),'model.bin':bytes});
};
const fixtures=[pack(false),pack(true)];
const server=createServer((q,r)=>{r.setHeader('Access-Control-Allow-Origin','*');r.end(fixtures[Number(q.url.slice(1))===1?1:0]);});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const result={status:'running',scope:'Actual candidate installation, decoded geometry and failure rollback on synthetic draw data; no original game assembly certificate',checks:[],errors:[]};
const check=(condition,label)=>{if(!condition)throw Error(label);result.checks.push(label);};let app;
try{
  const env={...process.env};delete env.ELECTRON_RUN_AS_NODE;
  app=await electron.launch({executablePath:path.resolve('node_modules/electron/dist/electron.exe'),args:['harness/desktop.cjs'],env});
  const page=await app.firstWindow();page.setDefaultTimeout(120000);page.on('pageerror',e=>result.errors.push(e.message));
  await page.waitForFunction(()=>!!window.__studio);await page.click('#sample');
  const state=()=>page.evaluate(()=>{window.__studio.pause();window.__studio.renderOnce();return{name:document.getElementById('character-name').textContent,
    snapshot:window.__studio.snapshot(),resources:window.__studio.resourceDiagnostics(),geometry:window.__studio.candidateGeometryDiagnostics(),assembly:window.__studio.candidateAssemblyDiagnostics()};});
  const load=async index=>page.evaluate(async url=>{
    try{await window.__studio.load('candidate.charpack',new Uint8Array(await(await fetch(url)).arrayBuffer()));return{loaded:true};}
    catch(e){return{loaded:false,error:e.message,code:e.code};}
  },`http://127.0.0.1:${server.address().port}/${index}`);
  const before=await state();const invalid=await load(1);const after=await state();result.invalid={load:invalid,before,after};
  check(!invalid.loaded&&/인덱스/.test(invalid.error),'A decoded out-of-range triangle is rejected by the new geometry check');
  check(before.name===after.name&&after.snapshot.loaded,'The working model remains installed');
  check(JSON.stringify(before.resources)===JSON.stringify(after.resources),'Rejected candidate resources are released');
  check(JSON.stringify(before.geometry)===JSON.stringify(after.geometry),'The existing model keeps its own geometry evidence');
  const valid=await load(0);result.valid=await state();
  check(valid.loaded&&result.valid.geometry.triangles===1&&result.valid.geometry.vertices===3,'A valid new static model installs without source-name exceptions');
  check(result.valid.assembly.checks.find(c=>c.id==='geometry').state==='verified','Actual decoded draw evidence advances geometry acceptance');
  check(result.valid.assembly.status==='failed'&&result.valid.assembly.diagnosticState==='unverified','Unknown source assembly is still not certified');
  await page.screenshot({path:path.join(out,'valid.png')});
  check(result.errors.length===0,'No uncaught renderer errors');result.status='passed';
}catch(e){result.status='failed';result.error=e.stack;process.exitCode=1;}
finally{await app?.close();await new Promise(resolve=>server.close(resolve));await fs.writeFile(path.join(out,'result.json'),JSON.stringify(result,null,2));}
console.log(JSON.stringify({out,status:result.status,checks:result.checks.length,error:result.error}));
