// Persists the character catalog of an index so reopening a registered folder does not reclassify every entry.
// Only the derived lists are stored; per-entry member records are rebuilt on demand from the index entries with the
// same classifier, so the result is identical to a fresh buildCharacterCatalog.
const fs=require('node:fs/promises'),path=require('node:path'),crypto=require('node:crypto');
const {buildCharacterCatalog}=require('./character-discovery.cjs');
const KEEP=16;
class LazyMembers{
  constructor(entries){this.entries=entries;this.byId=null;this.memo=new Map();}
  index(){if(!this.byId){this.byId=new Map();for(const e of this.entries)this.byId.set(e.id,e);}return this.byId;}
  get size(){return this.index().size;}
  has(id){return this.index().has(id);}
  get(id){if(this.memo.has(id))return this.memo.get(id);const entry=this.index().get(id);if(!entry)return undefined;const record=buildCharacterCatalog([entry]).members.get(id);this.memo.set(id,record);return record;}
}
async function sources(){return Promise.all(['character-discovery.cjs','catalog-cache.cjs'].map(f=>fs.readFile(path.join(__dirname,f),'utf8')));}
async function cachedCharacterCatalog(workspace,key,entries){
  if(typeof key!=='string'||!key)return buildCharacterCatalog(entries);
  const signature=crypto.createHash('sha256').update(key).update(String(entries.length));for(const text of await sources())signature.update(text);
  const id=signature.digest('hex'),dir=path.join(workspace,'.cache/imports/catalogs'),file=path.join(dir,id+'.json');
  try{const saved=JSON.parse(await fs.readFile(file,'utf8'));if(saved.signature===id){try{const now=new Date();await fs.utimes(file,now,now);}catch{}return {...saved.catalog,members:new LazyMembers(entries)};}}catch(e){if(e.code!=='ENOENT'&&!(e instanceof SyntaxError))throw e;}
  const catalog=buildCharacterCatalog(entries),{members,...lists}=catalog;
  // A failed write only loses the speed-up; the freshly built catalog is still returned.
  try{await fs.mkdir(dir,{recursive:true});await fs.writeFile(file+'.tmp',JSON.stringify({signature:id,catalog:lists}));await fs.rename(file+'.tmp',file);
    const old=(await Promise.all((await fs.readdir(dir)).filter(f=>f.endsWith('.json')).map(async f=>({f,t:(await fs.stat(path.join(dir,f))).mtimeMs})))).sort((a,b)=>b.t-a.t).slice(KEEP);
    for(const {f} of old)await fs.rm(path.join(dir,f),{force:true});}catch{}
  return catalog;
}
module.exports={cachedCharacterCatalog,LazyMembers};
