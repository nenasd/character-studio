const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {buildCharacterCatalog,partCandidates}=require('../desktop/character-discovery.cjs');
const {cachedCharacterCatalog}=require('../desktop/catalog-cache.cjs');
const entry=(name,source,type='SkeletalMesh')=>({id:source+'.'+name,name,source:source+'/'+name+'.uasset',type,kind:type});
const entries=[entry('K_1001_BD','PC/Knight/Body/K_1001/BD'),entry('K_1002_BD','PC/Knight/Body/K_1002/BD'),entry('K_1001_FC','PC/Knight/Face/K_1001/FC'),entry('K_1001_HR','PC/Knight/Hair/K_1001/HR'),entry('Wolf','Mon/Wolf/Mesh'),entry('Table','Prop/Table','StaticMesh'),{id:'pkg',name:'Data',source:'Data.uasset',type:'Package',kind:'unclassified'}];

test('reloaded catalog matches a fresh build, including on-demand member records',async()=>{
 const workspace=await fs.mkdtemp(path.join(os.tmpdir(),'catalog-cache-'));
 try{
  const fresh=buildCharacterCatalog(entries);
  const first=await cachedCharacterCatalog(workspace,'key-1',entries);
  const second=await cachedCharacterCatalog(workspace,'key-1',entries);
  const {members:fm,...freshLists}=fresh,{members:sm,...savedLists}=second;
  assert.deepEqual(savedLists,JSON.parse(JSON.stringify(freshLists)));
  assert.equal(sm.size,fm.size);
  for(const e of entries){assert.equal(sm.has(e.id),true);assert.deepEqual(sm.get(e.id),fm.get(e.id));}
  assert.equal(sm.get('missing'),undefined);
  const body=entries[0].id;assert.deepEqual(partCandidates(second,body,['face','hair']),partCandidates(fresh,body,['face','hair']));
  assert.equal(first.members.size,entries.length);
  assert.equal((await fs.readdir(path.join(workspace,'.cache/imports/catalogs'))).filter(f=>f.endsWith('.json')).length,1);
 }finally{await fs.rm(workspace,{recursive:true,force:true});}
});

test('a different index key or entry count does not reuse a saved catalog',async()=>{
 const workspace=await fs.mkdtemp(path.join(os.tmpdir(),'catalog-cache-'));
 try{
  await cachedCharacterCatalog(workspace,'key-1',entries);
  const other=await cachedCharacterCatalog(workspace,'key-2',entries.slice(0,2));
  assert.equal(other.members instanceof Map,true);assert.equal(other.coverage.indexedEntries,2);
  const files=(await fs.readdir(path.join(workspace,'.cache/imports/catalogs'))).filter(f=>f.endsWith('.json'));assert.equal(files.length,2);
 }finally{await fs.rm(workspace,{recursive:true,force:true});}
});

test('without an index key the catalog is built directly and nothing is saved',async()=>{
 const workspace=await fs.mkdtemp(path.join(os.tmpdir(),'catalog-cache-'));
 try{const c=await cachedCharacterCatalog(workspace,'',entries);assert.equal(c.members.size,entries.length);await assert.rejects(fs.readdir(path.join(workspace,'.cache/imports/catalogs')));}
 finally{await fs.rm(workspace,{recursive:true,force:true});}
});
