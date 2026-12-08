import {_electron as electron} from 'playwright';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createServer} from 'node:http';
import {randomUUID,createHash} from 'node:crypto';
import {unpack} from '../src/core/package.js';
const root=process.cwd(),input=process.env.PROP_CHARPACK??'local-assets/ZZZ-Jufufu-all.charpack',bytes=await fs.readFile(input),{manifest}=unpack(bytes),token='/'+randomUUID();
const server=createServer((req,res)=>{if(req.url!==token){res.writeHead(404);res.end();return;}res.setHeader('Access-Control-Allow-Origin','*');res.end(bytes);});await new Promise(r=>server.listen(0,'127.0.0.1',r));
const checks=[],samples=[],label=manifest.character.id.replace(/[^a-zA-Z0-9_-]/g,'-');let app;
function check(value,name){if(!value)throw Error(name);checks.push(name);}
try{
 app=await electron.launch({executablePath:path.join(root,'node_modules/electron/dist/electron.exe'),args:[path.join(root,'harness/desktop.cjs')],env:{...process.env,TEMP:path.join(root,'.cache/tmp'),TMP:path.join(root,'.cache/tmp')},timeout:60000});
 const page=await app.firstWindow();await page.waitForFunction(()=>!!window.__studio);
 await page.evaluate(async url=>{const b=await(await fetch(url)).arrayBuffer();await window.__studio.load('prop.charpack',new Uint8Array(b));window.__studio.pause();},`http://127.0.0.1:${server.address().port}${token}`);
 const state=await page.evaluate(()=>window.__studio.snapshot());
 if(manifest.motionInventory)check(state.clips.length===manifest.motionInventory.available&&!manifest.motionInventory.truncated,'Entire indexed motion inventory loaded');
 else check(state.clips.length===manifest.animations.length&&state.clips.length>0,'Every clip emitted by the scoped generic conversion is loaded; game-wide completeness is not certified');
 const categoryEntries=['idle','walk','run','attack','emote'].map(category=>({category,m:manifest.animations.find(m=>m.category===category)})).filter(e=>e.m);
 if(!categoryEntries.length&&manifest.animations.length)categoryEntries.push(...(manifest.extraction?manifest.animations:manifest.animations.slice(0,1)).map((m,i)=>({category:'other-'+i,m})));
 for(const {category,m} of categoryEntries){
  const data=await page.evaluate(name=>{const a=window.__studio,i=a.snapshot().clips.findIndex(c=>c.name===name);a.selectClip(i);a.pause();const frames=[];for(const factor of [0,.15,.35,.6,.9]){a.seek(a.snapshot().clips[i].duration*factor);frames.push({factor,bounds:a.meshDiagnostics()});}return frames;},m.name);
  check(data.every(frame=>frame.bounds.every(b=>[...b.min,...b.max].every(Number.isFinite)&&!b.frustumCulled)),category+' animated meshes retain finite bounds and bypass stale culling');
  samples.push({category,sourceClip:m.clip,frames:data});await page.screenshot({path:path.join(root,'reports/harness/props-'+label+'-'+category+'.png')});
 }
 const report={status:'passed',scope:'Complete motion loading and animated mesh rendering/bounds. Original game runtime attachment logic is not certified.',input,sha256:createHash('sha256').update(bytes).digest('hex'),checks,samples};await fs.writeFile('reports/harness/props.json',JSON.stringify(report,null,2));await fs.writeFile('reports/harness/props-'+label+'.json',JSON.stringify(report,null,2));console.log(JSON.stringify({status:'passed',checks}));
}finally{if(app)await app.close();await new Promise(r=>server.close(r));}
