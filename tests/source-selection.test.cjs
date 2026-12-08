const {test}=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const {referenceSourceFiles}=require('../desktop/source-selection.cjs');
const {preparationCommand}=require('../desktop/extraction-adapters.cjs');
test('equal mesh names without CAB identity never discard different source files',()=>{
 const refs=[{name:'Body',pathId:'9223372036854775806',source:'one.blk'},{name:'Body',pathId:'9223372036854775806',source:'two.blk'}];
 assert.deepEqual(referenceSourceFiles(refs),['one.blk','two.blk']);
});
test('confirmed CAB and 64-bit PathID can reuse an already selected embedded copy',()=>{
 const refs=[{name:'Body',cab:'CAB-source',pathId:'9223372036854775806',source:'one.blk'},{name:'Body',cab:'CAB-source',pathId:'9223372036854775806',source:'two.blk'}];
 assert.deepEqual(referenceSourceFiles(refs,['two.blk']),[path.normalize('two.blk')]);
});
test('engine-specific commands share the job contract without routing unknown games to Unity',()=>{
 const hit=preparationCommand({game:'hit2',entry:'source:id'},'result.charpack'),unity=preparationCommand({game:'zzz',character:'Actor',variant:'default'},'result.charpack');
 assert.equal(hit.engine,'unreal');assert.equal(unity.engine,'unity');assert.ok(hit.args.includes('source:id'));
 assert.throws(()=>preparationCommand({game:'unimplemented-game'},'out.charpack'),{code:'UNSUPPORTED_GAME_ADAPTER'});
});
