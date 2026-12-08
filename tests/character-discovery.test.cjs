const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { roleOf, buildCharacterCatalog, hairCandidates } = require('../desktop/character-discovery.cjs');
const { auditHair } = require('../desktop/hair-audit.cjs');
const { GameImports } = require('../desktop/game-imports.cjs');
const { findWorkspace } = require('../desktop/workspace.cjs');
const entry = (name, kind = 'SkeletalMesh') => ({ id:name, name, source:`Game/PC/${name}.uasset`, type:'Package', kind });
test('character appearances retain original identity and shared hair can serve several classes', () => {
  const bow=entry('PC_HF_Class_Bow_002_SKEL'), staff=entry('PC_HF_Class_Staff_001_SKEL'), hair=entry('PC_HF_Hair_001_SKEL');
  const catalog=buildCharacterCatalog([bow,entry('PC_HF_Class_Bow_003_SKEL'),staff,hair,entry('PC_HF_Weapon_001_SKEL'),entry('PC_MM_Hair_001_SKEL')]);
  assert.equal(roleOf(bow.name),'model'); assert.equal(roleOf(staff.name),'model');
  assert.equal(catalog.characters.length,1); assert.equal(catalog.characters.find(c=>c.key==='game/pc/hf').variants.length,3);
  for(const body of [bow,staff]) { const candidates=hairCandidates(catalog,body.id);assert.equal(candidates.length,1);assert.equal(candidates[0].id,hair.id);assert.equal(candidates[0].styleVerified,false);assert.equal(candidates[0].geometryCompatibilityVerified,false); }
  assert.equal(catalog.hairPool.length,2);
});
test('duplicate Unity names remain separate appearance candidates',()=>{
  const catalog=buildCharacterCatalog([{id:'cab1',name:'Hero',type:'Animator'},{id:'cab2',name:'Hero',type:'Animator'}]);
  assert.equal(catalog.characters.length,1);assert.equal(catalog.characters[0].variants.length,2);
});
test('generic importing resolves a workspace without HIT2 or ZZZ preset catalogs',async()=>{
  const temp=await fs.mkdtemp(path.join(os.tmpdir(),'studio-generic-workspace-'));
  try{
    await fs.mkdir(path.join(temp,'tools'));await fs.mkdir(path.join(temp,'desktop'));
    for(const file of ['package.json','tools/extract-game.mjs','desktop/extractor-backends.cjs'])await fs.writeFile(path.join(temp,file),'');
    assert.equal(await findWorkspace([null,path.join(temp,'missing'),temp]),path.resolve(temp));
    await assert.rejects(findWorkspace([temp],['catalog/hit2-discovery.json']),/작업 폴더/);
  }finally{await fs.rm(temp,{recursive:true,force:true});}
});
test('hair audit distinguishes actual broken references, inactive parts and explicit confirmation',()=>{
  const body=entry('PC_HF_Class_Bow_002_SKEL');
  const missing={name:'Hair',referencePresent:true,resolved:false,active:true,included:false};
  assert.equal(auditHair({entry:body}).status,'unresolved');
  assert.equal(auditHair({entry:body,components:[missing],choice:'none'}).status,'missing-source-reference');
  assert.equal(auditHair({entry:body,components:[{...missing,active:false}]}).status,'unresolved');
  assert.equal(auditHair({entry:body,components:[{...missing,resolved:true,included:true}]}).status,'source-referenced');
  assert.equal(auditHair({entry:body,choice:'embedded'}).status,'user-confirmed-embedded');
  assert.equal(auditHair({entry:body,choice:'none'}).status,'user-confirmed-absent');
  const selected=auditHair({entry:body,parts:[{source:'Game/PC/Hair/HF_Hair_001.HF_Hair_001',attachment:{kind:'bone',bone:'Head'}}]});
  assert.equal(selected.status,'selected-shared-part');assert.equal(selected.originalStyleVerified,false);assert.equal(selected.weaponsRequired,false);
  assert.equal(auditHair({entry:entry('PC_HF_Weapon_001_SKEL')}).required,false);
});
test('registered game paths restore settings without exposing credential paths, and forgetting preserves files',async()=>{
  const temp=await fs.mkdtemp(path.join(os.tmpdir(),'studio-registry-'));
  try{
    const workspace=path.join(temp,'workspace'),source=path.join(temp,'game');await fs.mkdir(workspace);await fs.mkdir(source);await fs.writeFile(path.join(source,'source.bundle'),'UnityFS\0');
    const a=new GameImports(workspace,process.execPath);const root=await a.addRoot(source);await a.setCredential(root.id,'keyFile',path.join(temp,'private-keys.json'));
    const b=new GameImports(workspace,process.execPath);const rows=await b.registered();assert.equal(rows.length,1);assert.ok(!JSON.stringify(rows).includes('private-keys'));
    const restored=await b.restore(root.id);assert.equal(restored.hasKeyFile,true);await assert.rejects(b.restore('arbitrary-path'),/등록되지/);
    b.starting=true;await assert.rejects(b.restore(root.id),/진행 중/);b.starting=false;
    await b.forget(root.id);assert.deepEqual(await b.registered(),[]);await fs.access(path.join(source,'source.bundle'));
  }finally{await fs.rm(temp,{recursive:true,force:true});}
});


test('complete model inventory retains parts, static meshes, unknown names and duplicate identities',()=>{
 const entries=[entry('PC_HF_Class_Bow_002_SKEL'),entry('PC_HF_Hair_001_SKEL'),entry('Weapon'),entry('ShadowProxy'),entry('UnnamedProp','StaticMesh'),{id:'mesh-orphan',name:'NoOwner',type:'Mesh',extractable:false},{id:'go-child',name:'Hero',type:'GameObject',hasSkin:true},{id:'go-other',name:'Hero',type:'GameObject'},entry('Mystery','unclassified')];
 const c=buildCharacterCatalog(entries);
 assert.equal(c.models.length,8);assert.equal(new Set(c.models.map(x=>x.id)).size,8);
 assert.equal(c.members.size,entries.length);assert.equal(c.coverage.unclassifiedEntries,1);
 assert.equal(c.coverage.knownModelsOutsideCharacterGroups,7);
 assert.equal(c.coverage.officialAppearanceMappingVerified,false);
 assert.equal(c.models.find(m=>m.id==='mesh-orphan').extractable,false);
});

test('actual component references outrank naming guesses without asserting style or rig compatibility',()=>{
 const body={...entry('UnrelatedBody'),source:'Game/PC/Alpha/Body/A.uasset',referenceIds:['actual-hair']};
 const actual={...entry('OtherHair'),id:'actual-hair',source:'Game/PC/Beta/Hair/B.uasset'};
 const guess={...entry('UnrelatedBody_Hair'),source:'Game/PC/Alpha/Hair/C.uasset'};
 const candidates=hairCandidates(buildCharacterCatalog([body,actual,guess]),body.id);
 assert.equal(candidates[0].id,'actual-hair');assert.equal(candidates[0].referenceVerified,true);
 assert.equal(candidates[0].geometryCompatibilityVerified,false);assert.equal(candidates[0].styleVerified,false);
});

test('category folders group class, skin, wing and lobby sources without dropping identities',()=>{
 const item=(id,source)=>({...entry(id),source});
 const items=[item('PC_KK_Class_Staff_10_SKEL','Game/Character/PC/KK/Class/Staff/10/SKEL/A.uasset'),item('PC_KK_Class_Staff_2_SKEL','Game/Character/PC/KK/Class/Staff/2/SKEL/A.uasset'),item('PC_KK_Wing_001_SKEL','Game/Character/PC/KK/Wing/001/SKEL/A.uasset'),item('PC_KK_Skin_001_SKEL','Game/Character/PC/KK/Skin/001/SKEL/A.uasset'),item('PC_KK_Staff_SKEL','Game/Character/PC/Lobby_PC/Staff/SKEL/A.uasset'),item('PC_HF_Class_001_SKEL','Game/Character/PC/HF/Class/001/SKEL/A.uasset'),item('Goblin','Game/Character/Monster/Goblin/Mesh/A.uasset')];
 const c=buildCharacterCatalog(items),kk=c.characters.find(g=>g.label==='KK');
 assert.equal(c.characters.length,3);assert.equal(kk.variants.length,5);assert.equal(kk.audience,'player');assert.equal(kk.ownershipVerified,false);
 assert.deepEqual(new Set(c.characters.flatMap(g=>g.variants.map(v=>v.entryId))),new Set(items.map(e=>e.id)));
 assert.ok(kk.variants.findIndex(v=>v.name.includes('Staff_2_'))<kk.variants.findIndex(v=>v.name.includes('Staff_10_')));
 assert.equal(c.characters.find(g=>g.label==='Goblin').audience,'creature');
});

test('source appearance identity stays separate from shared mesh and raw inventory',async()=>{
 const source='Game/Character/PC/Hero/Variants/Palette.uasset',composition={table:'Game/Data/Looks.uasset',row:'red',blueprint:source,reference:'Blueprint.AssetPathName'};
 const red={id:'appearance:red',name:'red',source,kind:'Appearance',composition},blue={...red,id:'appearance:blue',name:'blue',composition:{...composition,row:'blue'}};
 const c=buildCharacterCatalog([entry('Mesh'),red,blue]),g=c.characters.find(g=>g.label==='Hero');assert.equal(g.variants.length,2);assert.notEqual(g.variants[0].entryId,g.variants[1].entryId);assert.equal(c.members.get(red.id).composition.row,'red');
 const service=new GameImports(process.cwd(),process.execPath);service.roots.set('test',{index:{entries:[]},discovery:c});assert.equal((await service.entry(service.root('test'),blue.id)).composition.row,'blue');
 assert.equal(c.models.filter(e=>e.kind==='Appearance').length,2);
});

test('art meshes and referenced blueprint configurations share presentation family within one mount',()=>{
 const mesh={...entry('Body'),source:'Project/Content/Art/Character/PC/Hero/Body/Body.uasset'},config={id:'config',name:'Blue',kind:'Appearance',source:'Project/Content/Blueprints/Character/PC/Hero/Skins/Blue.uasset',composition:{row:'Blue'}},other={...config,id:'other',source:config.source.replace('Project/','Other/')};
 const c=buildCharacterCatalog([mesh,config,other]);assert.equal(c.characters.length,2);assert.equal(c.characters.find(g=>g.key.startsWith('project/')).variants.length,2);assert.equal(c.models.length,3);
});
