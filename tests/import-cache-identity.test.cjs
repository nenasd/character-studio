const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const vm=require('node:vm');
const path=require('node:path');

async function fixture(changed={}) {
  const module={exports:{}};
  vm.runInNewContext(await fs.readFile(path.join(__dirname,'../desktop/import-cache-identity.cjs'),'utf8'),{
    module,Buffer,require(name) {
      if(name==='node:path')return path.posix;
      if(name==='node:fs/promises')return {
        readFile:async file=>Buffer.from(changed[file]??'contents:'+file),
        readdir:async()=>['z.DLL','noise.txt','a.json'],
      };
      if(name==='./extractor-backends.cjs')return {backendFor:(_engine,binding)=>({id:binding.id,executable:binding.id+'/worker.exe',dependencyFiles:['tools/reader-dependency.py']})};
      return require(name);
    },
  });
  const input={workspace:'/fixture',request:{operation:'export',readerBinding:{id:'assetstudiomod'},animationScope:'',faceChoice:'unknown',hairChoice:'unknown',includeCompatibleMotions:true,includeHiddenParts:false,includeMotions:false},routed:null,backend:{id:'assetstudiomod',engine:'unity',executable:'native/worker.exe',dependencyFiles:['tools/dependency.py']},options:{engine:'unity'},root:{probe:{root:'/game',fingerprint:'original'},credentials:{keyFile:'/private/key.json',mappingFile:'/private/map.usmap'}},operation:'export',settings:{version:null},selection:{id:'source-model'},object:null,selectedParts:[],partSources:[]};
  return {input,identity:module.exports.importCacheIdentity};
}

// Phase-2 baseline hashing order plus the five explicit new implementation dependencies.
// Reuse keys intentionally invalidate once; supersession targets remain unchanged.
const golden={
  "unity": [
    "ede75beded238ec0dc75c5a3138237198a26202570e0f934b6598bc0f8b86f87",
    "846b10422bb87d69df5b87e2d9e84c75e71e80f15315bc2210ad735c5ac51923"
  ],
  "unreal": [
    "bd67e1d73b47b750aa5f8a76eb79a03a4074ef5a77b58153f6201f54286ccefe",
    "05a68502f7823c19b069644d0e673048b393823f799e926d766a7cdf80085c4e"
  ],
  "routed": [
    "8bc3175340b91f1f07ef62928de4a382f30c3f726d6fff1710a190058ab22b5f",
    "846b10422bb87d69df5b87e2d9e84c75e71e80f15315bc2210ad735c5ac51923"
  ]
};
for(const name of Object.keys(golden))test(name+' keeps baseline order plus new dependency bytes and the previous target identity',async()=>{
  const {input,identity}=await fixture();
  if(name==='unreal')Object.assign(input,{backend:{id:'cue4parse',engine:'unreal',executable:'native/worker.exe'},options:{engine:'unreal'},settings:{version:'GAME_UE5_4'}});
  if(name==='routed')input.routed={readerBatches:[{readerBinding:{id:'first'}},{readerBinding:{id:'second'}}]};
  const result=await identity(input);assert.equal(result.cacheKey,golden[name][0]);assert.equal(result.target,golden[name][1]);
  assert.equal(result.cacheFile,'/fixture/.cache/imports/'+result.cacheKey+'.json');
});

test('tool, native dependency, credential bytes and source context invalidate reuse',async()=>{
  const initial=await fixture();const baseline=await initial.identity(initial.input);
  for(const file of ['/fixture/tools/extract-game.mjs','/fixture/tools/dependency.py','/fixture/native/a.json','/private/key.json','/private/map.usmap','/fixture/tools/import-worker-runtime.mjs','/fixture/tools/import-pipeline.mjs','/fixture/tools/import-reader-execution.mjs','/fixture/tools/import-model-preparation.mjs','/fixture/tools/import-package.mjs']) {
    const {input,identity}=await fixture({[file]:'updated'});const result=await identity(input);
    assert.notEqual(result.cacheKey,baseline.cacheKey,file);assert.equal(result.target,baseline.target);
  }
  const {input,identity}=await fixture();input.request.sourceContext={fingerprint:'changed'};
  assert.notEqual((await identity(input)).cacheKey,baseline.cacheKey);
  input.root.probe.fingerprint='changed';assert.notEqual((await identity(input)).target,baseline.target);
});

test('attachments and motion mode remain part of both reuse and supersession identity',async()=>{
  const {input,identity}=await fixture();const before=await identity(input);
  input.selectedParts=[{id:'hair',attachment:{kind:'bone',bone:'head'}}];input.request.parts=input.selectedParts;
  const after=await identity(input);assert.notEqual(after.cacheKey,before.cacheKey);assert.notEqual(after.target,before.target);
  input.request.motionSearchMode='all';assert.notEqual((await identity(input)).target,after.target);
});
