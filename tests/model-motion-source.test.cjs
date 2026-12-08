const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {GameImports}=require('../desktop/game-imports.cjs');
const {backendFor,backends}=require('../desktop/extractor-backends.cjs');
const {readerBinding,modelContext}=require('../desktop/import-contract.cjs');

test('motion resume reports the actual selected reader search scope instead of assuming engine-wide support',async()=>{
 const temp=await fs.mkdtemp(path.join(os.tmpdir(),'studio-reader-scope-')),job='33333333-3333-4333-8333-333333333333',dir=path.join(temp,'.cache/imports/jobs',job),reader=backendFor('unity',{contractVersion:1,id:'animestudio',engine:'unity',version:backends.animestudio.version});
 const context=modelContext({rootId:'root',engine:'unity',version:null,entryId:'actor',fingerprint:'generation',reader});
 try{
  await fs.mkdir(path.join(dir,'prepared'),{recursive:true});await fs.writeFile(path.join(dir,'prepared','character.gltf'),'{}');await fs.writeFile(path.join(dir,'result.json'),JSON.stringify({sourceContext:context,manifest:{model:'character.gltf'}}));
  const imports=new GameImports(temp,process.execPath),binding=readerBinding(reader);imports.roots.set('root',{probe:{fingerprint:'generation'},settings:{engine:'unity',version:null},index:{entries:[{id:'actor',readerBinding:binding}],readerBinding:binding}});
  const source=await imports.resumeModelMotions(job);assert.deepEqual(source.motionSearchModes,['indexed']);assert.equal(source.needsIndex,false);
 }finally{await fs.rm(temp,{recursive:true,force:true});}
});

test('new motion contexts keep their selected reader, detect a stale index and reject an upgraded reader silently replacing the original',async()=>{
 const temp=await fs.mkdtemp(path.join(os.tmpdir(),'studio-reader-motions-')),job='22222222-2222-4222-8222-222222222222',dir=path.join(temp,'.cache/imports/jobs',job),reader=backendFor('unity');
 const context=modelContext({rootId:'root',engine:'unity',version:null,entryId:'actor',fingerprint:'generation',reader});
 try{
  await fs.mkdir(path.join(dir,'prepared'),{recursive:true});await fs.writeFile(path.join(dir,'prepared','character.fbx'),'fixture');
  const write=()=>fs.writeFile(path.join(dir,'result.json'),JSON.stringify({sourceContext:context,manifest:{model:'character.fbx'}}));await write();
  const imports=new GameImports(temp,process.execPath),binding=readerBinding(reader),entry={id:'actor',readerBinding:binding};
  const root={probe:{fingerprint:'generation'},settings:{engine:'unity',version:null},index:{entries:[entry],readerBinding:binding,sourceContext:{fingerprint:'generation'}}};imports.roots.set('root',root);
  assert.equal((await imports.resumeModelMotions(job)).needsIndex,false);
  root.index.sourceContext.fingerprint='previous';assert.equal((await imports.resumeModelMotions(job)).needsIndex,true);
  root.index.sourceContext.fingerprint='generation';context.readerBinding.version='obsolete';await write();
  await assert.rejects(imports.resumeModelMotions(job),{code:'READER_VERSION_CHANGED'});
 }finally{await fs.rm(temp,{recursive:true,force:true});}
});
test('motion resume binds to recorded model context and refuses modified source or escaped model references',async()=>{
 const temp=await fs.mkdtemp(path.join(os.tmpdir(),'studio-model-motions-')),job='11111111-1111-4111-8111-111111111111',dir=path.join(temp,'.cache/imports/jobs',job),context={rootId:'root',engine:'unreal',version:'GAME_UE4_26',entryId:'body',objectId:'body.mesh',fingerprint:'original'};
 try{
  await fs.mkdir(path.join(dir,'prepared'),{recursive:true});await fs.writeFile(path.join(dir,'prepared','character.gltf'),'{}');
  const write=manifest=>fs.writeFile(path.join(dir,'result.json'),JSON.stringify({sourceContext:context,manifest}));await write({model:'character.gltf'});
  const imports=new GameImports(temp,process.execPath);imports.roots.set('root',{probe:{fingerprint:'original'},settings:{engine:'unreal',version:'GAME_UE4_26'},index:{entries:[]},inspections:new Map([['body',[{id:'body.mesh'}]]])});
  const resume=await imports.resumeModelMotions(job);assert.equal(resume.needsIndex,false);assert.equal(resume.needsInspect,false);assert.equal(resume.options.sourceJob,job);assert.equal(resume.options.objectId,'body.mesh');
  imports.roots.get('root').probe.fingerprint='changed';await assert.rejects(imports.resumeModelMotions(job),/게임 파일이 바뀌/);
  context.engine='unity';context.version=null;delete context.objectId;
  imports.roots.get('root').probe.fingerprint='original';imports.roots.get('root').settings={engine:'unity',version:null};
  await fs.writeFile(path.join(dir,'prepared','character.fbx'),'synthetic');await write({model:'character.fbx'});
  const unity=await imports.resumeModelMotions(job);assert.equal(unity.options.engine,'unity');assert.equal(unity.needsInspect,false);assert.equal(unity.needsIndex,false);
  await write({model:'../../outside.gltf'});await assert.rejects(imports.modelSource(job),/잘못된 모델 참조/);await assert.rejects(imports.modelSource('../escape'),/추출 기록/);
 }finally{await fs.rm(temp,{recursive:true,force:true});}
});
