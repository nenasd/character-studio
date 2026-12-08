const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const {readerBinding,inventoryContract}=require('../desktop/import-contract.cjs');
const {mergeReaderInventories,sourceCatalogFor,validateInventoryIdentities}=require('../desktop/reader-inventory.cjs');
const {inventoryEntry,inventoryPage}=require('../desktop/paged-inventory.cjs');
const {buildAppearanceInventory,appearanceEntry}=require('../desktop/appearance-inventory.cjs');
const a={id:'native',engine:'unity',version:'1'},b={id:'protected',engine:'unity',version:'2'};
const options={primary:a,rootId:'root',fingerprint:'fingerprint'};
const fixture=(reader,entries,catalog)=>({reader,result:{backend:reader.id,entries,sourceIndexFile:catalog,totalEntries:entries.length,indexComplete:true}});
test('combined inventories preserve independent IDs and route to their own source catalog',()=>{
 const merged=mergeReaderInventories([fixture(a,[{id:'a',name:'Same'}],'native.json'),fixture(b,[{id:'b',name:'Same'}],'protected.json')],options);
 const result=inventoryContract(merged,a,options);
 assert.deepEqual(result.entries.map(r=>r.id),['a','b']);assert.equal(result.readerPlan.mode,'per-reader-inventories');
 assert.equal(sourceCatalogFor(result.entries[0],result),'native.json');assert.equal(sourceCatalogFor(result.entries[1],result),'protected.json');
 assert.equal(result.sourceIndexFile,undefined);assert.equal(result.readerPlan.inputCoverageVerified,false);
 assert.throws(()=>sourceCatalogFor({readerBinding:readerBinding({...b,version:'3'})},result),{code:'SOURCE_READER_CATALOG_MISSING'});
 assert.throws(()=>inventoryContract({...merged,sourceIndexFile:'poison.json'},a,options),{code:'AMBIGUOUS_SOURCE_CATALOG'});
});
test('inline and shard rows remain searchable across a page boundary and ID conflicts cannot publish',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'studio-reader-inline-'));
 try{
  const file=path.join(dir,'rows.jsonl'),inline=Array.from({length:199},(_,i)=>({id:'inline'+i,name:'Actor'+i,type:'Animator',components:[{type:'SkinnedMeshRenderer',name:'Body'}]})),disk=Array.from({length:3},(_,i)=>({id:'disk'+i,name:'Other'+i,type:'Animator'}));
  await fs.writeFile(file,disk.map(r=>JSON.stringify(r)).join('\n')+'\n');
  const merged=mergeReaderInventories([fixture(a,inline,'a'),{reader:b,result:{entries:[],entryShards:[{path:file,count:3}],totalEntries:3,sourceIndexFile:'b'}}],options);
  assert.equal((await inventoryPage(merged,{page:0})).entries.length,200);assert.deepEqual((await inventoryPage(merged,{page:1})).entries.map(r=>r.id),['disk1','disk2']);
  assert.equal((await inventoryPage(merged,{query:'Actor198'})).entries[0].id,'inline198');assert.equal((await inventoryEntry(merged,'inline198')).readerBinding.id,'native');
  const appearances=await buildAppearanceInventory(dir,merged);assert.equal((await appearanceEntry(appearances,'inline198')).readerBinding.id,'native');
  assert.equal((await validateInventoryIdentities(merged)).count,202);
  await fs.writeFile(file,[...disk.slice(0,2),{...disk[2],id:'inline198'}].map(r=>JSON.stringify(r)).join('\n')+'\n');
  await assert.rejects(validateInventoryIdentities(merged),{code:'DUPLICATE_OR_INVALID_SOURCE_ID'});
 }finally{assert.ok(path.basename(dir).startsWith('studio-reader-inline-'));await fs.rm(dir,{recursive:true,force:true});}
});
test('foreign contexts, colliding IDs and count errors are rejected rather than combined',()=>{
 assert.throws(()=>mergeReaderInventories([fixture(a,[{id:'same'}],'a'),fixture(b,[{id:'same'}],'b')],options),{code:'DUPLICATE_SOURCE_ID'});
 const bad=fixture(a,[{id:'a'}],'a');bad.result.totalEntries=2;
 assert.throws(()=>mergeReaderInventories([bad],options),{code:'SOURCE_INVENTORY_COUNT_MISMATCH'});
 bad.result.totalEntries=1;bad.result.sourceContext={rootId:'foreign',fingerprint:'fingerprint',engine:'unity'};
 assert.throws(()=>mergeReaderInventories([bad],options),{code:'SOURCE_CONTEXT_MISMATCH'});
 const merged=mergeReaderInventories([fixture(a,[{id:'a'}],'a')],{...options,unresolvedInputs:['unknown.blk']});assert.equal(merged.indexComplete,false);
 const partial=fixture(a,[{id:'a'}],'a');partial.result.unloadedArchives=1;partial.result.sourceFailures=[{source:'unread.asset',message:'unsupported'}];
 const combined=mergeReaderInventories([partial],options);assert.equal(combined.indexComplete,false);assert.equal(combined.unloadedArchives,1);assert.equal(combined.sourceFailures[0].readerBinding.id,a.id);
});
test('shard paging and appearance byte locators both retain their reader after cache reload',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'studio-reader-shards-'));
 try{
  const file=path.join(dir,'rows.jsonl'),entry={id:'protected:actor',type:'Animator',name:'Character101',components:[{type:'SkinnedMeshRenderer',name:'Body'}]};
  await fs.writeFile(file,JSON.stringify(entry)+'\n');
  const second={reader:b,result:{backend:b.id,entries:[],entryShards:[{path:file,count:1}],sourceIndexFile:'protected.json',totalEntries:1,indexComplete:true}};
  const merged=mergeReaderInventories([fixture(a,[],'native.json'),second],options);
  assert.deepEqual((await inventoryEntry(merged,entry.id)).readerBinding,readerBinding(b));
  const appearances=await buildAppearanceInventory(dir,merged),reloaded=JSON.parse(JSON.stringify(appearances));
  const chosen=await appearanceEntry(reloaded,entry.id);assert.deepEqual(chosen.readerBinding,readerBinding(b));assert.equal(sourceCatalogFor(chosen,merged),'protected.json');
  const limited=mergeReaderInventories([fixture(a,[],'native.json'),{...second,reader:{...b,operations:['index']}}],options);
  assert.equal((await inventoryEntry(limited,entry.id)).extractable,false);
  const limitedAppearances=await buildAppearanceInventory(dir,limited);assert.notEqual(limitedAppearances.signature,appearances.signature);assert.equal((await appearanceEntry(limitedAppearances,entry.id)).extractable,false);
  // Changing a shard's owning reader invalidates the appearance locator cache.
  const changed={...merged,entryShards:[{...merged.entryShards[0],readerBinding:readerBinding(a)}]};
  const again=await buildAppearanceInventory(dir,changed);assert.notEqual(again.signature,appearances.signature);
  await fs.writeFile(file,JSON.stringify({...entry,readerBinding:readerBinding(a)})+'\n');
  await assert.rejects(inventoryEntry(merged,entry.id),{code:'READER_RESULT_MISMATCH'});
 }finally{assert.ok(path.basename(dir).startsWith('studio-reader-shards-'));await fs.rm(dir,{recursive:true,force:true});}
});
