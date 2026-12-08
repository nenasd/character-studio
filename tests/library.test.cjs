const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { zipSync, strToU8 } = require('fflate');
const { Library } = require('../desktop/legacy-catalog.cjs');

test('known separate hair invalidates an older body-only cache; matching source remains reusable', async t=>{
  const workspace=await fs.mkdtemp(path.join(os.tmpdir(),'studio-components-'));t.after(()=>{assert.ok(path.resolve(workspace).startsWith(path.resolve(os.tmpdir())+path.sep));return fs.rm(workspace,{recursive:true,force:true});});
  const l=new Library(workspace,process.execPath);
  const entry={id:'test:appearance',recipe:{game:'hit2',expectedHair:'/Game/Hair/SKEL/Hair001.uasset'}};
  const target=l.target(entry);await fs.mkdir(path.dirname(target),{recursive:true});
  const write=async hair=>fs.writeFile(target,zipSync({'manifest.json':strToU8(JSON.stringify({character:{id:'test'}})),'selection-report.json':strToU8(JSON.stringify({hairAsset:hair}))}));
  await write(null);assert.equal(await l.existing(entry),null);
  await write('/Game/Hair/SKEL/WrongStyle.uasset');assert.equal(await l.existing(entry),null);
  await write(entry.recipe.expectedHair);assert.equal(await l.existing(entry),target);
});

test('hair choices are catalog-bound and use independent cache identities',()=>{
  const l=new Library(process.cwd(),process.execPath);
  l.entries.set('actor',{id:'actor',hairOptions:[{id:'none'},{id:'/Game/Hair001'}],recipe:{game:'hit2',expectedHair:'/Game/Default'}});
  assert.throws(()=>l.configure('actor',{hair:'../../another-file'}));
  assert.throws(()=>l.configure('actor',{rebuild:'true'}));
  const selected=l.configure('actor',{hair:'/Game/Hair001'}),none=l.configure('actor',{hair:'none'});
  assert.notEqual(l.target(selected),l.target(none));assert.equal(selected.recipe.expectedHair,'/Game/Hair001');
  assert.equal(none.recipe.expectedHair,null);
});

test('runtime lock and missing source mesh produce different actionable errors',async()=>{
  const {explainExtractionFailure}=await import('../tools/extraction-errors.mjs');
  assert.equal(explainExtractionFailure('PermissionError: [WinError 32]').code,'RUNTIME_FILE_LOCKED');
  assert.equal(explainExtractionFailure('actor has no resolved mesh').code,'MESH_BINDING_UNRESOLVED');
});

test('HIT2 motion inventory keeps every shared emote and class clip beyond the old 12 cap',()=>{
  const {motionPlan}=require('../desktop/hit2-motions.cjs');
  const shared=Array.from({length:26},(_,i)=>`/Game/PC/NonBattle/Emote${i}.uasset`),role=Array.from({length:38},(_,i)=>`/Game/PC/Staff/Attack${i}.uasset`);
  const plan=motionPlan({animationFamilies:{HF:{NonBattle:shared,Staff:role}}},{family:'HF',classCode:'Staff'},'Staff');
  assert.equal(plan.paths.length,64);assert.ok(plan.paths.includes(shared[25]));assert.ok(plan.paths.includes(role[37]));
  assert.equal(plan.signature,motionPlan({animationFamilies:{HF:{NonBattle:[...shared].reverse(),Staff:role}}},{family:'HF',classCode:'Staff'},'Staff').signature);
});
