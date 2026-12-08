'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {normalizeInventory,validateInventoryContract}=require('../desktop/inventory.cjs');
const appearance={id:'hit2:HF:class:Bow:003',kind:'class-appearance',family:'HF',classCode:'Bow',variant:'003',bodyCandidates:['/Game/Class/Bow/003/body.uasset'],hairCandidates:[],componentPlan:{hair:{blueprint:'/Game/Bluprints/HF_Bow_Grade3_003.uasset',selectedAsset:'/Game/Hair/001/hair.uasset',sourceCompositionVerified:true}},itemMappingVerified:false};
const costume={id:'hit2:HF:skin:001',kind:'skin-appearance',family:'HF',classCode:null,variant:'001',bodyCandidates:['/Game/Skin/001/body.uasset'],hairCandidates:[],animationSelection:{classGroupOptions:['Bow','Staff']},itemMappingVerified:false};
const weapon={id:'hit2:weapon:bow:001',kind:'weapon-model',weaponCode:'Bow',canonicalClassCode:'Bow',variant:'001',meshCandidates:['/Game/Weapon/Bow/001/weapon.uasset'],itemMappingVerified:false,equipSocketVerified:false};
function hit(){return{appearanceEntries:[structuredClone(appearance),structuredClone(costume)],weaponEntries:[structuredClone(weapon)]};}
function zzz(){return{characters:[{id:'InternalAgent',label:'InternalAgent',internalRoot:'Avatar_Female_Size02_InternalAgent',variants:[{id:'Default',label:'Default',kind:'default',skinSelectableInGame:'not_verified',sourceBindings:{actorExactNames:['Avatar_Female_Size02_InternalAgent'],actors:[{name:'Avatar_Female_Size02_InternalAgent',pathId:'-5190961823965403357',source:'F:/game/actor.blk',offset:123}],avatarCandidates:[{name:'Avatar_ModelAvatar',pathId:'8578534294737160388',source:'F:/game/avatar.blk'}],separateMeshPrefix:'SeparateMesh_Avatar_',meshes:{uniqueNames:1,entries:[{name:'SeparateMesh_Avatar_Body'}]},animations:{uniqueNames:7}}}]}]};}
test('HIT2 separates actual weapon models, class appearances and costumes without inferring rarity',()=>{
 const raw=hit(),before=JSON.stringify(raw),n=normalizeInventory(raw,'hit2');assert.equal(JSON.stringify(raw),before);
 assert.deepEqual(n.items.map(x=>x.category),['class-appearance','costume','equipment']);assert.equal(n.items[2].id,weapon.id);assert.equal(n.items[2].recipe.entry,weapon.id);
 assert.ok(n.items.every(x=>x.grade.id==='unknown'&&!x.grade.verified));assert.equal(n.items[0].classification.separateClassGrade.rawValues[0],'3');assert.equal(n.items[0].classification.separateClassGrade.rarityMappingVerified,false);assert.equal(n.items[0].recipe.expectedHair,'/Game/Hair/001/hair.uasset');
 assert.equal(n.items[2].classification.classCode,'Bow');assert.equal(n.items[2].availability.attachmentSupported,false);assert.equal(n.items[2].availability.preparationSupported,false);
 assert.deepEqual(n.actors[0].skinChoices,[costume.id]);assert.equal(n.actors[0].baseClassChoice.id,'Bow');assert.equal(n.items[1].recipe.requiresClassChoice,true);
 assert.deepEqual(n.grades.map(g=>g.label),['일반','고급','희귀','영웅','신성','미확인']);assert.equal(n.counts.unverified.grade,3);assert.equal(n.counts.unverified.classification,3);
});
test('Grade3 and numeric model variant never map to heroic/rare folders',()=>{
 const raw=hit();raw.weaponEntries[0].gradeCode=3;const n=normalizeInventory(raw,'hit2');assert.equal(n.items[2].grade.id,'unknown');assert.equal(n.items[2].grade.source.rawValue,3);assert.equal(n.items[0].grade.id,'unknown');
});
test('Only explicit verified source mappings add a game-specific rarity profile',()=>{
 const raw=hit();raw.weaponEntries[0].gradeCode=3;raw.gradeProfile={verified:true,source:{table:'LocalItemGradeTable',row:'3'},grades:[{id:'rank-3',label:'게임 내부 등급 삼'}],mapping:{3:'rank-3'}};const n=normalizeInventory(raw,'hit2');assert.equal(n.items[2].grade.id,'rank-3');assert.equal(n.items[2].grade.verified,true);assert.deepEqual(n.grades.map(g=>g.id),['rank-3','unknown']);
 raw.gradeProfile.verified=false;assert.equal(normalizeInventory(raw,'hit2').items[2].grade.id,'unknown');
});
test('ZZZ uses common skin category but preserves unverified skin selection and 64-bit IDs',()=>{
 const raw=zzz(),n=normalizeInventory(raw,'zzz'),item=n.items[0];assert.equal(item.category,'skin');assert.deepEqual(item.recipe,{game:'zzz',character:'InternalAgent',variant:'Default'});assert.deepEqual(item.sourceId,{character:'InternalAgent',variant:'Default'});assert.equal(item.sourceBindings.actors[0].pathId,'-5190961823965403357');assert.equal(item.sourceBindings.avatarCandidates[0].pathId,'8578534294737160388');assert.equal(item.skinChoice.verified,false);assert.equal(item.availability.preparationSupported,true);assert.deepEqual(n.grades.map(g=>g.id),['unknown']);
 raw.characters[0].variants[0].sourceBindings.actors[0].pathId=8578534294737160388;assert.throws(()=>normalizeInventory(raw,'zzz'),/Unsafe numeric PathID/);
});

test('ZZZ plain Mesh source candidates permit inspection without claiming resolved or viewer compatibility',()=>{
 const raw=zzz(),b=raw.characters[0].variants[0].sourceBindings;
 b.modelExactName='Avatar_Female_Size02_InternalAgent';
 b.meshes={uniqueNames:2,entries:[{name:'InternalAgent_Body',pathId:'9007199254740993',source:'F:/game/body.blk'},{name:'InternalAgent_Face',pathId:'9007199254740995',source:'F:/game/face.blk'}]};
 const before=JSON.stringify(raw),item=normalizeInventory(raw,'zzz').items[0];assert.equal(JSON.stringify(raw),before);
 assert.equal(item.availability.preparationSupported,true);assert.equal(item.availability.inGameCompatibleVerified,false);
 assert.equal(item.availability.readiness.stage,'candidate');assert.equal(item.availability.readiness.label,'검사 후 추출 시도 가능');
 assert.deepEqual([item.availability.readiness.resolved,item.availability.readiness.exported,item.availability.readiness.viewerVerified],[false,false,false]);
 assert.equal(item.availability.readiness.evidence.meshPrefixRequired,false);assert.equal(item.availability.readiness.evidence.meshCandidateCount,2);
 assert.equal(item.sourceBindings.bindingRef.characterId,'InternalAgent');assert.equal(item.sourceBindings.modelExactName,b.modelExactName);
 for(const missing of ['actors','avatarCandidates']){const copy=structuredClone(raw);copy.characters[0].variants[0].sourceBindings[missing]=[];copy.characters[0].variants[0].sourceBindings.verifiedRecipe={character:'HistoricalFixture'};assert.equal(normalizeInventory(copy,'zzz').items[0].availability.preparationSupported,false);}
 b.meshes.entries=[];assert.equal(normalizeInventory(raw,'zzz').items[0].availability.preparationSupported,false);
 b.meshes.entries=[{name:'',pathId:'17'}];assert.equal(normalizeInventory(raw,'zzz').items[0].availability.preparationSupported,false);
});
test('future MMO fixture validates a separate contract without claiming Odin support',()=>{
 const fixture={schemaVersion:1,game:{id:'fixture-mmo',adapterImplemented:false},actors:[],grades:[{id:'unknown',label:'미확인',verified:false,source:null}],items:[{id:'fixture:item:1',gameId:'fixture-mmo',category:'equipment',grade:{id:'unknown',label:'미확인',verified:false,source:null},slots:[{id:'weapon',attachmentVerified:false}],sourceBindings:{fixtureOnly:true,originalId:'1'},recipe:{game:'fixture-mmo',implemented:false}}]};
 assert.equal(validateInventoryContract(fixture),true);assert.throws(()=>normalizeInventory({},'odin'),e=>e.code==='UNSUPPORTED_INVENTORY_ADAPTER');fixture.items[0].grade={id:'made-up',label:'확정 등급',verified:true,source:null};assert.throws(()=>validateInventoryContract(fixture),/mapping evidence/);
});
test('actual current indices preserve all source items and leave unmapped grades unknown',()=>{
 const root=path.resolve(__dirname,'..');for(const id of ['hit2','zzz']){const raw=JSON.parse(fs.readFileSync(path.join(root,'catalog',id+'-discovery.json'),'utf8')),n=normalizeInventory(raw,id);assert.equal(n.items.length,id==='hit2'?raw.appearanceEntries.length+raw.weaponEntries.length:raw.characters.reduce((sum,c)=>sum+c.variants.length,0));assert.equal(n.counts.byGrade.unknown,n.items.length);assert.equal(new Set(n.items.map(i=>i.id)).size,n.items.length);if(id==='hit2')assert.equal(n.counts.byCategory.equipment,407);}
});
