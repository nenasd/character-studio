const {test}=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs/promises');const os=require('node:os');const path=require('node:path');
const {appearanceEvidence,nameFamily,buildAppearanceInventory,appearanceEntry}=require('../desktop/appearance-inventory.cjs');
const {GameImports}=require('../desktop/game-imports.cjs');
const actor=(id,name='OpaqueSR0101')=>({id,name,type:'Animator',source:'original/CAB-'+id,cab:'CAB-'+id,sourceInput:'original/data.bin',parentId:null,components:[{type:'SkinnedMeshRenderer',name:'unfamiliar_cloth'},{type:'SkinnedMeshRenderer',name:'unfamiliar_face'},{type:'SkinnedMeshRenderer',name:'unfamiliar_hair'}]});
test('character appearance evidence uses original skin components, not Animator presence or a known game name',()=>{
 assert.equal(appearanceEvidence(actor('a')).candidate,true);
 assert.equal(appearanceEvidence({...actor('b'),components:[{type:'MeshRenderer',name:'face'}]}).candidate,false);
 assert.equal(appearanceEvidence({...actor('c','chair'),components:[{type:'SkinnedMeshRenderer',name:'seat'}]}).skinnedAssembly,true);
 assert.equal(appearanceEvidence({...actor('d','chair'),components:[{type:'SkinnedMeshRenderer',name:'seat'}]}).candidate,false);
 assert.equal(appearanceEvidence({...actor('e'),type:'GameObject',hasAnimation:false,hasSkin:true,parentId:'owner'}).candidate,false);
 assert.equal(appearanceEvidence({...actor('f','weapon_model')}).candidate,false);
 assert.equal(appearanceEvidence({id:'g',type:'SkeletalMesh',name:'opaque-body'}).candidate,true);
 assert.equal(nameFamily('OpaqueSR0101').key,nameFamily('OpaqueSSR0201').key);
 assert.equal(nameFamily('OpaqueSR0101').key,nameFamily('c_OpaqueSSR0201_skin_model').key);
 assert.equal(nameFamily('OpaqueSR0101').basis,'internal-name-code-candidate');
});
test('disk appearance groups preserve same-name identities, uncertain rigs, UTF-8/CRLF byte positions and cached cancellation',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'studio-appearances-'));
 try{
  const rows=[{id:'raw',name:'UI',type:'Animator',components:[]},actor('a','캐릭터SR0101'),actor('b','캐릭터SSR0102'),{...actor('c','chair'),components:[{type:'SkinnedMeshRenderer',name:'seat'}]},actor('d','캐릭터SR0101')],file=path.join(dir,'source.jsonl');
  await fs.writeFile(file,rows.map(e=>JSON.stringify(e)).join('\r\n')+'\r\n');const index={entryShards:[{path:file,count:rows.length}],totalEntries:rows.length};
  const result=await buildAppearanceInventory(dir,index);assert.equal(result.summary.appearanceCandidates,3);assert.equal(result.summary.uncertainCandidates,1);assert.equal(result.summary.characterGroups,1);
  const group=result.characters.find(g=>g.label==='캐릭터');assert.equal(group.ownershipVerified,false);assert.equal(group.variants.length,3);assert.equal(new Set(group.variants.map(v=>v.entryId)).size,3);
  assert.deepEqual(await appearanceEntry(result,'b'),rows[2]);assert.deepEqual(await appearanceEntry(result,'d'),rows[4]);assert.equal(await appearanceEntry(result,'raw'),null);assert.equal(await appearanceEntry(result,'constructor'),null);
  assert.equal((await buildAppearanceInventory(dir,index)).signature,result.signature);
  const imports=new GameImports(dir,process.execPath);imports.roots.set('root',{index:{entries:[],...index},appearances:result,queryEntries:new Map()});
  assert.deepEqual(await imports.appearance('root','b'),rows[2]);assert.deepEqual(await imports.entry(imports.root('root'),'d'),rows[4]);await assert.rejects(imports.appearance('root','raw'),/외형 목록/);
  imports.jobs.set('classification',{state:'running',buildingAppearances:true});assert.equal(await imports.cancel('classification'),true);assert.equal(imports.jobs.get('classification').state,'cancelled');
  await fs.appendFile(file,'\n');await assert.rejects(buildAppearanceInventory(dir,index,{cancelled:()=>true}),{code:'APPEARANCE_INDEX_CANCELLED'});
  const old=result.items.b;await fs.writeFile(file,'changed');await assert.rejects(appearanceEntry(result,'b'),/목록/);assert.ok(old.offset>0);
 }finally{await fs.rm(dir,{recursive:true,force:true});}
});
test('route-table copy marks keep every physical copy but list only the routed one as primary',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'studio-route-copies-'));
 try{
  const copy=(id,block,offset,cab='CAB-same',pathId='601726201463455717')=>({...actor(id,'OpaqueSR0101'),cab,pathId,sourceInput:`D/Blocks/${block}.blk`,sourceOffset:offset});
  const rows=[copy('off-a','1851161831','3164138'),copy('routed','1185312585','2106988'),copy('off-b','2211660527','274227'),copy('lonely','3212318446','9','CAB-other','5')],file=path.join(dir,'source.jsonl');
  await fs.writeFile(file,rows.map(e=>JSON.stringify(e)).join('\n')+'\n');
  const marks={version:'native-route-copies-1',copies:{'off-a':'off-route','routed':'routed','off-b':'off-route','lonely':'off-route'}},markFile=path.join(dir,'native-route-copies.json'),bytes=JSON.stringify({schemaVersion:1,...marks});await fs.writeFile(markFile,bytes);
  const sha=require('node:crypto').createHash('sha256').update(bytes).digest('hex');
  const index={entryShards:[{path:file,count:rows.length}],totalEntries:rows.length,readerInventories:[{nativeRouteCopies:{status:'complete',version:marks.version,file:markFile,sha256:sha,routed:1,offRoute:3}}]};
  const result=await buildAppearanceInventory(dir,index),group=result.characters[0];
  assert.equal(group.variants.length,4,'no physical copy is dropped');
  assert.deepEqual(group.variants.filter(v=>v.classificationEvidence.candidate).map(v=>v.entryId).sort(),['lonely','routed']);
  assert.equal(group.variants[0].entryId,'routed');assert.match(group.variants[0].label,/게임 경로표 적재 사본 1185312585\.blk@2106988/);
  const off=group.variants.find(v=>v.entryId==='off-a');assert.equal(off.classificationEvidence.reason,'off-route-duplicate-physical-copy');assert.equal(off.classificationEvidence.routedCopy,'routed');assert.match(off.label,/경로표 미적재 사본/);
  assert.equal(result.summary.nativeRouteCopies.offRouteDuplicatesUncertain,2);assert.equal(result.summary.appearanceCandidates,2);assert.equal(result.summary.uncertainCandidates,2);
  const plain=await buildAppearanceInventory(dir,{entryShards:index.entryShards,totalEntries:rows.length});
  assert.notEqual(plain.signature,result.signature);assert.equal(plain.summary.appearanceCandidates,4,'without marks the previous classification is kept');assert.equal(plain.summary.nativeRouteCopies.status,'not-provided');
  const unavailable=await buildAppearanceInventory(dir,{...index,readerInventories:[{nativeRouteCopies:{status:'unavailable',code:'NATIVE_ROUTE_DISCOVERY_NOT_UNIQUE'}}]});assert.equal(unavailable.summary.appearanceCandidates,4);assert.equal(unavailable.summary.nativeRouteCopies.status,'unavailable');
  await fs.writeFile(markFile,bytes.replace('"off-a":"off-route"','"off-a":"routed"'));
  await fs.rm(path.join(dir,'.cache'),{recursive:true,force:true});await assert.rejects(buildAppearanceInventory(dir,index),/경로표 사본 표시가 변경/);
 }finally{await fs.rm(dir,{recursive:true,force:true});}
});
test('face/hair part prefabs nested in one larger character by original renderer identity are listed as uncertain parts only',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'studio-nested-parts-'));
 try{
  const skin=(id,name)=>({type:'SkinnedMeshRenderer',id,name});
  const rig=(id,name,parts)=>({id,name,type:'Animator',source:'original/CAB-x',cab:'CAB-x',sourceInput:'original/data.bin',parentId:'p',components:parts});
  const rows=[
   rig('body','opaque_cstm_01_aa_00',[skin('r1','Mesh_Skin'),skin('r2','Mesh_Hair'),skin('r3','Mesh_Face'),skin('r4','Mesh_Eyes')]),
   rig('face','opaque_face_01_aa_00',[skin('r3','Mesh_Face'),skin('r4','Mesh_Eyes')]),
   // Same renderer containment, but the nested rig is not named as a part: kept.
   rig('mob','OpaqueMonster',[skin('m1','Mesh_Face')]),rig('mobT','OpaqueMonster_Transform',[skin('m1','Mesh_Face'),skin('m2','Mesh_Hair')]),
   // A container that also holds another full character (scene/cutscene) is not an owner.
   rig('hat','Opaque_Head_Hat',[skin('h1','Mesh_Head')]),rig('hero','OpaqueHero',[skin('h2','Mesh_Body'),skin('h3','Mesh_Hair')]),
   rig('scene','OpaqueScene_Timeline',[skin('h1','Mesh_Head'),skin('h2','Mesh_Body'),skin('h3','Mesh_Hair')])
  ],file=path.join(dir,'source.jsonl');
  await fs.writeFile(file,rows.map(e=>JSON.stringify(e)).join('\n')+'\n');
  const result=await buildAppearanceInventory(dir,{entryShards:[{path:file,count:rows.length}],totalEntries:rows.length});
  const v=Object.fromEntries(result.characters.flatMap(g=>g.variants).map(x=>[x.entryId,x]));
  assert.equal(v.face.classificationEvidence.candidate,false);assert.equal(v.face.classificationEvidence.reason,'part-of-larger-source-assembly');
  assert.deepEqual(v.face.classificationEvidence.containedIn,{entryId:'body',name:'opaque_cstm_01_aa_00'});assert.match(v.face.label,/부품/);
  for(const id of ['body','mob','mobT','hat','hero','scene'])assert.equal(v[id].classificationEvidence.candidate,true,id);
  assert.equal(result.summary.nestedPartsUncertain,1);assert.ok(await appearanceEntry(result,'face'),'part stays selectable');
 }finally{await fs.rm(dir,{recursive:true,force:true});}
});
