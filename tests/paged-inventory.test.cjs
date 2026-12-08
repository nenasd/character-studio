const {test}=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs/promises');const os=require('node:os');const path=require('node:path');
const {inventoryPage,inventoryEntry}=require('../desktop/paged-inventory.cjs');
test('disk inventory exposes every page, final item and original source selection without loading a full index',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'studio-shards-'));
 try{
  const entryShards=[];let next=0;for(let s=0;s<4;s++){const count=[307,102,201,202][s],file=path.join(dir,s+'.jsonl'),rows=Array.from({length:count},(_,i)=>{const n=next++;return{id:String(n),name:'Model_'+n,type:n%2?'Animator':'Mesh',source:'original/CAB-'+s,sourceInput:'original/'+s+'.bin',hasAnimation:n%2===1};});await fs.writeFile(file,rows.map(r=>JSON.stringify(r)).join('\n')+'\n');entryShards.push({path:file,count:rows.length});}
  const index={entryShards,totalEntries:812};const seen=new Set();for(let p=0;p<5;p++){const page=await inventoryPage(index,{page:p});assert.equal(page.total,812);for(const entry of page.entries)seen.add(entry.id);}assert.equal(seen.size,812);
  assert.deepEqual((await inventoryPage(index,{query:'Model_811'})).entries.map(e=>e.id),['811']);assert.equal((await inventoryEntry(index,'811')).sourceInput,'original/3.bin');assert.equal(await inventoryEntry(index,'missing'),null);
  const animated=await inventoryPage(index,{kind:'animated'});assert.equal(animated.total,406);assert.ok(animated.entries.every(e=>e.type==='Animator'));
  await assert.rejects(inventoryPage(index,{cancelled:()=>true}),{code:'QUERY_SUPERSEDED'});
 }finally{await fs.rm(dir,{recursive:true,force:true});}
});
