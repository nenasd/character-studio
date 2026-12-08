const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {probeGame}=require('../desktop/game-probe.cjs');
const {inputReaderPlan,indexReaderBatches}=require('../desktop/input-reader-plan.cjs');
const native={id:'native',version:'1',engine:'unity',sourceFormats:['unity-bundle'],operations:['index','export']};
const protectedReader={id:'protected',version:'2',engine:'unity',sourceFormats:['mhy1'],operations:['index'],profiles:['P'],requiresProfileProbe:true};
test('renamed containers are inventoried by signature and mixed Unity readers stay separate',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'studio-input-plan-'));
 try{
  await fs.writeFile(path.join(dir,'native.renamed'),'UnityFS\0metadata');
  await fs.writeFile(path.join(dir,'protected.renamed'),'mhy1metadata');
  await fs.writeFile(path.join(dir,'unknown.blk'),'BBL\0metadata');
  await fs.writeFile(path.join(dir,'picture.png'),'ordinary media');
  const probe=await probeGame(dir),plan=inputReaderPlan(probe,[native,protectedReader]);
  assert.equal(probe.engine,'unity');assert.equal(probe.files,4);assert.equal(probe.sources.length,3);
  assert.deepEqual(plan.inputs.map(i=>[i.path,i.status]),[['native.renamed','planned'],['protected.renamed','profile-probe-required'],['unknown.blk','unresolved']]);
  assert.equal(plan.inputs[1].candidates[0].reader.id,'protected');
  assert.equal(plan.inputCoverageVerified,false);assert.equal(plan.assemblyVerified,false);
 }finally{assert.ok(path.basename(dir).startsWith('studio-input-plan-'));await fs.rm(dir,{recursive:true,force:true});}
});
test('automatic batches use bytes and declared profiles, preserving native restoration and unknown inputs',()=>{
 const registry={native,protected:protectedReader},base={root:path.resolve('source-with-no-game-name'),fingerprint:'gen',complete:true};
 assert.equal(indexReaderBatches({...base,sources:[{path:'encrypted.unknown',formats:[]}]},registry,native),null);
 const mixed=indexReaderBatches({...base,sources:[{path:'plain.any',formats:['unity-bundle']},{path:'hidden.any',formats:['mhy1']},{path:'unresolved.blk',formats:[]}]},registry,native);
 assert.deepEqual(mixed.readerBatches.map(b=>b.readerBinding.id),['native','protected']);assert.equal(mixed.readerBatches[1].readerProfile,'P');assert.equal(mixed.primary.id,'native');assert.equal(mixed.unresolvedInputs[0].path,'unresolved.blk');
 const only=indexReaderBatches({...base,sources:[{path:'hidden.any',formats:['mhy1']}]},registry,native);assert.equal(only.primary.id,'protected');assert.equal(only.readerBatches.length,1);
 const competing={...registry,other:{...protectedReader,id:'other'}};assert.throws(()=>indexReaderBatches({...base,sources:[{path:'hidden.any',formats:['mhy1']}]},competing,native),{code:'AMBIGUOUS_INPUT_READER'});
});
test('unsupported operations and multiple matching readers cannot become a silent default',()=>{
 const probe={fingerprint:'source',complete:true,sources:[{path:'a',formats:['mhy1']},{path:'b',formats:['unity-bundle']}]};
 const exportPlan=inputReaderPlan(probe,[native,protectedReader],{operation:'export'});
 assert.equal(exportPlan.inputs[0].status,'unresolved');assert.equal(exportPlan.inputs[1].status,'planned');
 const competing=inputReaderPlan(probe,[native,{...native,id:'other'},protectedReader]);
 assert.equal(competing.inputs[1].status,'ambiguous');assert.equal(competing.inputs[1].candidates.length,2);
 assert.deepEqual(competing.inputs.map(i=>i.id),inputReaderPlan(probe,[protectedReader,native]).inputs.map(i=>i.id));
});
