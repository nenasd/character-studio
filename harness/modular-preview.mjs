import fs from 'node:fs/promises';import path from 'node:path';import assert from 'node:assert/strict';
import {createServer} from 'node:http';import {zipSync,strToU8} from 'fflate';import {_electron as electron} from 'playwright';
import {prepareCue} from '../tools/prepare-cue-gltf.mjs';import {mergePart} from '../tools/merge-gltf-parts.mjs';import {loadGltfBuffers} from '../tools/gltf-skin-usage.mjs';
const root=process.cwd(),input=process.env.CUE_REPORT;if(!input)throw Error('Set CUE_REPORT to a saved native export result.json');
const report=JSON.parse(await fs.readFile(input,'utf8')),motion=process.env.CUE_MOTION_REPORT?JSON.parse(await fs.readFile(process.env.CUE_MOTION_REPORT,'utf8')):null;
const temp=await fs.mkdtemp(path.join(root,'.cache/import-validation/modular-')),checks=[],parts=[];let app,server;
const check=(pass,message)=>{assert.ok(pass,message);checks.push(message);};
try{
 const base=await prepareCue({...report,motions:motion?.motions??report.motions},temp),doc=JSON.parse(await fs.readFile(path.join(temp,base.model),'utf8'));
 for(const [i,part] of (report.parts??[]).entries()){
  const prefix='parts/'+i,dir=path.join(temp,prefix);await fs.mkdir(dir,{recursive:true});const p=await prepareCue({...part,motions:[]},dir),incoming=JSON.parse(await fs.readFile(path.join(dir,p.model),'utf8'));const original=structuredClone(incoming),first=doc.skins.length;
  parts.push({source:part.source,...mergePart(doc,incoming,prefix,part.attachment??{kind:'shared'},{sourceBuffers:await loadGltfBuffers(incoming,dir)})});
  for(const [j,skin] of original.skins.entries()){
   const result=doc.skins[first+j];check(result.joints.length===skin.joints.length,'Part '+i+' retains all source skin joints');
   for(const [k,index] of skin.joints.entries()){const n=doc.nodes[result.joints[k]],old=original.nodes[index];for(const prop of ['translation','rotation','scale','matrix'])assert.deepEqual(n[prop],old[prop]);}
   if(skin.inverseBindMatrices!==undefined)check(doc.accessors[result.inverseBindMatrices].count===original.accessors[skin.inverseBindMatrices].count,'Part '+i+' retains inverse bind accessor');
  }
 }
 await fs.writeFile(path.join(temp,base.model),JSON.stringify(doc));
 const manifest={version:1,character:{id:'modular-preview',name:path.basename(report.source??report.model)},source:{engine:'unreal',game:'Modular preview verification'},model:base.model,animations:base.motions.map((m,i)=>({id:String(i),name:m.name,source:m.source,file:base.model,clip:i})),componentAudit:{warnings:[{message:'부품별 원본 스킨 표시 · 원본 게임 조합 허용 여부 미검증'}]}};
 const files={'manifest.json':strToU8(JSON.stringify(manifest))};for(const item of await fs.readdir(temp,{recursive:true,withFileTypes:true})){if(!item.isFile())continue;const full=path.join(item.parentPath??item.path,item.name);files[path.relative(temp,full).replaceAll('\\','/')]=new Uint8Array(await fs.readFile(full));}
 const pack=zipSync(files);if(process.env.MODULAR_OUTPUT)await fs.writeFile(process.env.MODULAR_OUTPUT,pack);
 server=createServer((req,res)=>{res.setHeader('Access-Control-Allow-Origin','*');res.end(pack);});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const env={...process.env,TEMP:path.join(root,'.cache/tmp'),TMP:path.join(root,'.cache/tmp')};delete env.ELECTRON_RUN_AS_NODE;
 app=await electron.launch({executablePath:path.join(root,'node_modules/electron/dist/electron.exe'),args:[path.join(root,'harness/desktop.cjs')],env,timeout:60000});const page=await app.firstWindow(),errors=[];page.on('pageerror',e=>errors.push(e.message));await page.waitForFunction(()=>!!window.__studio);
 await page.evaluate(async url=>{const data=await(await fetch(url)).arrayBuffer();await window.__studio.load('modular.charpack',Array.from(new Uint8Array(data)));},`http://127.0.0.1:${server.address().port}/`);
 await page.waitForTimeout(250);const before=await page.evaluate(()=>{window.__studio.pause();return {pose:window.__studio.modularPose(),snapshot:window.__studio.snapshot(),meshes:window.__studio.meshDiagnostics()};});
 check(before.pose.groups.length>0&&before.pose.totalJoints>before.pose.controls,'Independent part joints load with shared controls');
 check(before.meshes.every(m=>[...m.min,...m.max].every(Number.isFinite)),'All loaded skin bounds are finite');
 if(base.motions.length){
  const sample=await page.evaluate(()=>{const a=window.__studio;a.selectClip(0);a.pause();a.seek(0);const start=a.modularPose();a.seek(.5);return {start,end:a.modularPose()};});
  check(sample.end.groups.some((g,i)=>g.parts.some((p,j)=>p.q.some((v,k)=>Math.abs(v-sample.start.groups[i].parts[j].q[k])>1e-5))),'Original animation moves independent part joints');
  const tracked=new Set(doc.animations[0].channels.filter(c=>c.target.path==='rotation').map(c=>doc.nodes[c.target.node].name));
  const differences=sample.end.groups.filter(g=>g.parts.some(p=>p.q.some((v,i)=>Math.abs(v-g.q[i])>=1e-5))).map(g=>({source:g.source,tracked:tracked.has(g.source),q:g.q,parts:g.parts}));
  await fs.writeFile('reports/harness/modular-pose-diagnostics.json',JSON.stringify({tracked:tracked.size,differences},null,2));
  check(sample.end.groups.filter(g=>tracked.has(g.source)).every(g=>g.parts.every(p=>p.q.every((v,i)=>Math.abs(v-g.q[i])<1e-5))),'Original clip reaches tracked part rotations; absent tracks retain rest poses');
 }
 const pose=await page.evaluate(()=>{const a=window.__studio,g=a.modularPose().groups.find(g=>/Head/i.test(g.source))??a.modularPose().groups[0];a.setOffset(g.source,[0,0,25]);const one=a.modularPose().groups.find(x=>x.source===g.source);a.seek(.5);const two=a.modularPose().groups.find(x=>x.source===g.source);return {one,two};});
 check(pose.two.parts.every(p=>p.q.every((v,i)=>Math.abs(v-pose.two.q[i])<1e-5)),'Manual joint offset also reaches face and hair');
 await page.evaluate(()=>window.__studio.resetPose());await page.waitForTimeout(100);await page.screenshot({path:'reports/harness/modular-preview.png'});check(errors.length===0,'No renderer exceptions');
 if(process.env.MODULAR_PACKAGED==='1'){
  if(!process.env.MODULAR_OUTPUT)throw Error('MODULAR_PACKAGED requires MODULAR_OUTPUT');
  await app.close();app=null;const {version}=JSON.parse(await fs.readFile('package.json','utf8'));
  app=await electron.launch({executablePath:path.join(root,`release/${version}/win-unpacked/Character Studio.exe`),args:['--character',path.resolve(process.env.MODULAR_OUTPUT)],env,timeout:60000});const packaged=await app.firstWindow();packaged.on('pageerror',e=>errors.push(e.message));
  await packaged.waitForFunction(name=>document.querySelector('#character-name')?.textContent===name,manifest.character.name,{timeout:60000});
  check(await packaged.locator('.motion').count()===base.motions.length,'Packaged application loads the real modular package and source clip');
  check(!await packaged.evaluate(()=>!!window.__studio),'Packaged normal window exposes no harness bridge');
  await packaged.screenshot({path:'reports/harness/modular-preview-packaged.png'});check(errors.length===0,'Packaged modular preview has no renderer exceptions');
 }
 const result={status:'passed',packaged:process.env.MODULAR_PACKAGED==='1',scope:'Saved native meshes through production prepare/assembly, real GLTFLoader, RigController and renderer. Source-game appearance and allowed recipe remain unverified.',input,source:report.source,motionSources:base.motions.map(m=>m.source),checks,parts,geometry:before.snapshot.geometry,pose:{controls:before.pose.controls,totalJoints:before.pose.totalJoints,sharedControls:before.pose.groups.length},errors};await fs.writeFile('reports/harness/modular-preview.json',JSON.stringify(result,null,2));console.log(JSON.stringify(result));
}finally{if(app)await app.close();if(server)await new Promise(resolve=>server.close(resolve));await fs.rm(temp,{recursive:true,force:true});}
