import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {indexReaders} from '../tools/reader-index.mjs';
const registry={a:{engine:'unity',version:'1',executable:'a.exe',requiresExplicitInputs:true},b:{engine:'unity',version:'2',executable:'b.exe',requiresExplicitInputs:true}};
const binding=id=>({contractVersion:1,id,engine:'unity',version:registry[id].version});
async function fixture(){const dir=await fs.mkdtemp(path.join(os.tmpdir(),'studio-index-readers-'));return {dir,request:{operation:'index',root:dir,rootId:'root',fingerprint:'generation',readerBinding:binding('a'),readerBatches:['a','b'].map(id=>({readerBinding:binding(id),sourceInputs:[path.join(dir,id+'.asset')],readerProfile:id==='b'?'P':undefined}))},async close(){assert.ok(path.basename(dir).startsWith('studio-index-readers-'));await fs.rm(dir,{recursive:true,force:true});}};}
test('real dispatcher runs reader batches sequentially and preserves physical inputs and catalogs',async()=>{
 const f=await fixture();let live=0,peak=0;const events=[];
 try{
  const run=async(executable,args,cwd)=>{live++;peak=Math.max(peak,live);try{await new Promise(r=>setTimeout(r,2));const id=path.basename(executable,'.exe');events.push([id,args[0]==='--capabilities'?'capabilities':'index']);
   if(args[0]==='--capabilities')return JSON.stringify({backend:id,version:registry[id].version,operations:['index'],explicitSourceInputs:true});
   const req=JSON.parse(await fs.readFile(args[0],'utf8'));assert.deepEqual(req.sourceInputs,[path.join(f.dir,id+'.asset')]);assert.equal(req.fingerprint,'generation');assert.deepEqual(req.readerBinding,binding(id));
   if(id==='b')assert.equal(req.readerProfile,'P');await fs.mkdir(req.output);await fs.writeFile(path.join(req.output,'result.json'),JSON.stringify({backend:id,entries:[{id,name:'Same',pathId:'9007199254740993'}],sourceIndexFile:path.join(cwd,id+'.json'),indexComplete:true}));return '';
  }finally{live--;}};
  const result=await indexReaders(f.request,{workspace:f.dir,output:path.join(f.dir,'output'),registry,run});
  assert.equal(peak,1);assert.deepEqual(events,[['a','capabilities'],['a','index'],['b','capabilities'],['b','index']]);assert.equal(result.totalEntries,2);assert.deepEqual(result.entries.map(r=>r.readerBinding.id),['a','b']);assert.equal(result.entries[1].pathId,'9007199254740993');assert.notEqual(result.readerInventories[0].sourceIndexFile,result.readerInventories[1].sourceIndexFile);
 }finally{await f.close();}
});
test('invalid plan is rejected before launching any reader and incapable readers cannot ignore inputs',async()=>{
 const f=await fixture();let calls=0;const run=async()=>{calls++;return JSON.stringify({backend:'a',version:'1',operations:['index']});};
 try{
  const opts={workspace:f.dir,output:path.join(f.dir,'output'),registry,run};
  await assert.rejects(indexReaders({...f.request,readerBatches:[{...f.request.readerBatches[0],sourceInputs:[path.resolve(f.dir,'..','foreign')]}]},opts),/escaped/);assert.equal(calls,0);
  await assert.rejects(indexReaders({...f.request,readerBatches:[f.request.readerBatches[1]]},opts),/Primary/);assert.equal(calls,0);
  await assert.rejects(indexReaders({...f.request,readerBatches:[f.request.readerBatches[0],{...f.request.readerBatches[1],sourceInputs:f.request.readerBatches[0].sourceInputs}]},opts),/assigned twice/);assert.equal(calls,0);
  await assert.rejects(indexReaders(f.request,opts),/explicit source inputs/);assert.equal(calls,1);
 }finally{await f.close();}
});
