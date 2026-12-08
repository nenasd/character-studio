const fs=require('node:fs');
const fsp=require('node:fs/promises');
const path=require('node:path');
const crypto=require('node:crypto');
const {bindEntry}=require('./reader-inventory.cjs');

const hash=value=>crypto.createHash('sha256').update(value).digest('hex');
const tokens=value=>String(value??'').replace(/([a-z])([A-Z])/g,'$1_$2').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
const bodyWords=new Set(['body','torso','cloth','clothing','outfit','costume','몸체','의상']);
const faceWords=new Set(['face','head','eye','eyes','얼굴']);
const hairWords=new Set(['hair','wig','bangs','hairstyle','헤어','머리카락']);
const weaponWords=new Set(['weapon','weapons','wp','wpn']);
function appearanceEvidence(entry){
 const type=String(entry.type??entry.kind??'').split('.').at(-1),nameTokens=tokens(entry.name),parts=entry.components??[];
 const skins=parts.filter(p=>p.type==='SkinnedMeshRenderer');
 const partTokens=skins.flatMap(p=>tokens(p.name));
 const features={body:partTokens.some(t=>bodyWords.has(t)),face:partTokens.some(t=>faceWords.has(t)),hair:partTokens.some(t=>hairWords.has(t))};
 const rigRoot=type==='Animator'||type==='GameObject'&&entry.hasAnimation;
 const skinnedAssembly=rigRoot&&skins.length>0;
 if([...weaponWords].some(t=>nameTokens.includes(t)))return{candidate:false,skinnedAssembly,reason:'weapon-name-hint'};
 const skeletal=type==='SkeletalMesh'||(entry.modelKinds??[]).includes('SkeletalMesh');
 if(rigRoot&&skins.length>0&&(features.body||features.face||features.hair))return{candidate:true,basis:['source-skinned-renderer-hierarchy','part-role-name-hints'],features,skinnedParts:skins.length};
 if(skeletal&&!nameTokens.some(t=>hairWords.has(t)||faceWords.has(t)))return{candidate:true,basis:['source-skeletal-mesh-type','non-part-name-candidate'],features,skinnedParts:1};
 if(type==='GameObject'&&entry.hasSkin&&!entry.parentId&&nameTokens.some(t=>bodyWords.has(t)))return{candidate:true,basis:['source-top-level-skinned-object','body-name-hint'],features,skinnedParts:1};
 return{candidate:false,skinnedAssembly,reason:skins.length?'skinned-object-without-character-part-evidence':'no-character-assembly-evidence'};
}
function nameFamily(name){
 const original=String(name??'').trim(),clean=original.replace(/\s*\(clone\)\s*$/i,'').replace(/\s*\(\d+\)\s*$/,'').replace(/^(?:c|ch|chr|char|character|avatar|model)[_-]/i,'');
 // Presentation only. This does not prove ownership or merge source identities.
 const coded=clean.match(/^(.+?)[_-]?([A-Z]{1,5}\d{2,}(?:[_-].*)?)$/);
 if(coded&&/[a-z\p{Script=Hangul}]/u.test(coded[1]))return{key:coded[1].toLowerCase(),label:coded[1],variant:coded[2],basis:'internal-name-code-candidate'};
 const numbered=clean.match(/^(.+?)[_-](\d{2,})$/);
 if(numbered)return{key:numbered[1].toLowerCase(),label:numbered[1],variant:numbered[2],basis:'internal-name-number-candidate'};
 return{key:clean.toLowerCase()||original,label:clean||original,variant:original,basis:'same-internal-name-only'};
}
async function* byteLines(file){
 const stream=fs.createReadStream(file);let pending=Buffer.alloc(0),base=0;
 try{for await(const chunk of stream){const bytes=pending.length?Buffer.concat([pending,chunk]):chunk;let start=0,end;
   while((end=bytes.indexOf(10,start))!==-1){yield{bytes:bytes.subarray(start,end),offset:base+start,length:end-start};start=end+1;}
   base+=start;pending=bytes.subarray(start);
 }if(pending.length)yield{bytes:pending,offset:base,length:pending.length};}
 finally{stream.destroy();}
}
const routeLabels={routed:'게임 경로표 적재 사본','off-route':'경로표 미적재 사본'};
function addAppearance(groups,items,entry,locator,routes=null,skins=null){
 const evidence=appearanceEvidence(entry);if(!evidence.candidate&&!evidence.skinnedAssembly)return;
 if(skins){const ids=(entry.components??[]).filter(p=>p.type==='SkinnedMeshRenderer'&&typeof p.id==='string').map(p=>p.id);if(ids.length)skins.set(entry.id,[...new Set(ids)]);}
 if(items[entry.id])throw new Error('중복 원본 식별자가 있는 목록입니다. 원본 목록을 다시 조사하세요.');
 const family=nameFamily(entry.name),id=hash('appearance-family:'+family.key).slice(0,24);
 let group=groups.get(id);if(!group){group={id,label:family.label,key:family.key,basis:family.basis,ownershipVerified:false,variants:[]};groups.set(id,group);}
 const source=entry.cab??String(entry.source??'').replaceAll('\\','/').split('/').at(-1)??entry.id;
 const nativeRoute=routes&&entry.id in routes?routes[entry.id]:null,place=String(entry.sourceInput??entry.source??'').replaceAll('\\','/').split('/').at(-1);
 const copy=nativeRoute?` · ${routeLabels[nativeRoute]} ${place}@${entry.sourceOffset}`:'';
 group.variants.push({id:entry.id,entryId:entry.id,name:entry.name,label:`${family.variant===entry.name?entry.name:family.variant+' · '+entry.name} · ${entry.parentId?'배치된 원본':'독립 원본'} · ${source.slice(-10)}${copy}`,source:entry.source,type:entry.type,parentId:entry.parentId??null,cab:entry.cab??null,pathId:entry.pathId??null,nativeRoute,classificationEvidence:evidence});
 items[entry.id]=locator;
}
// Equal CAB/PathID actors in several physical blocks are distinct copies. When the
// original route table loads one of them, the others stay listed but uncertain.
// Names are not used; copies without a routed sibling keep their classification.
function demoteOffRouteCopies(groups){
 const key=v=>v.cab&&v.pathId!=null?v.cab+'\0'+v.pathId:null,routed=new Map();let demoted=0;
 for(const g of groups)for(const v of g.variants)if(v.nativeRoute==='routed'&&key(v))routed.set(key(v),v.entryId);
 for(const g of groups)for(const v of g.variants){
  if(v.nativeRoute!=='off-route'||!v.classificationEvidence.candidate||!routed.has(key(v)))continue;
  v.classificationEvidence={...v.classificationEvidence,candidate:false,reason:'off-route-duplicate-physical-copy',routedCopy:routed.get(key(v)),basis:[...(v.classificationEvidence.basis??[]),'native-route-table-physical-location']};demoted++;
 }
 return demoted;
}
// A face-only or hair-only candidate whose every skinned renderer (by original
// renderer identity) also belongs to a larger single-character candidate is a
// nested part of that assembly, e.g. a face prefab under a body's head bone.
// Containers that also hold another full candidate (cutscene, timeline, scene,
// effect) are not used. The part stays listed as uncertain with its container
// recorded; names are not used and nothing is merged or removed.
function demoteContainedParts(groups,skins){
 const all=groups.flatMap(g=>g.variants).filter(v=>v.classificationEvidence.candidate&&skins.has(v.entryId)),owners=new Map();
 for(const v of all)for(const id of skins.get(v.entryId)){if(!owners.has(id))owners.set(id,new Set());owners.get(id).add(v);}
 // Part role needs both renderer hints and the candidate's own part-role name hint.
 const partOnly=v=>{const f=v.classificationEvidence.features,own=tokens(v.name);return !!f&&!f.body&&f.face!==f.hair&&own.some(t=>(f.face?faceWords:hairWords).has(t));};
 const containers=new Map(),holdsFull=new Set();
 for(const v of all){
  const ids=skins.get(v.entryId),found=[];
  for(const w of owners.get(ids[0]))if(w!==v&&skins.get(w.entryId).length>ids.length&&ids.every(id=>owners.get(id).has(w)))found.push(w);
  containers.set(v,found);if(!partOnly(v))for(const w of found)holdsFull.add(w);
 }
 const contained=[];
 for(const v of all){
  if(!partOnly(v))continue;let container=null;
  for(const w of containers.get(v))if(!holdsFull.has(w)&&(!container||skins.get(w.entryId).length<skins.get(container.entryId).length))container=w;
  if(container)contained.push([v,container]);
 }
 for(const [v,w] of contained){
  v.classificationEvidence={...v.classificationEvidence,candidate:false,reason:'part-of-larger-source-assembly',containedIn:{entryId:w.entryId,name:w.name},basis:[...(v.classificationEvidence.basis??[]),'source-renderer-identity-containment']};
  v.label+=` · 부품 (상위: ${w.name})`;
 }
 return contained.length;
}
// Reader results keep their own marks; entry IDs are already unique across readers.
const routeMarks=index=>[index.nativeRouteCopies,...(index.readerInventories??[]).map(r=>r.nativeRouteCopies)].filter(Boolean);
async function routeCopies(marks){
 const copies=Object.create(null);let any=false;
 for(const mark of marks){
  if(mark.status!=='complete')continue;
  const bytes=await fsp.readFile(mark.file);if(hash(bytes)!==mark.sha256)throw new Error('원본 경로표 사본 표시가 변경됐습니다. 목록을 다시 조사하세요.');
  const saved=JSON.parse(bytes.toString('utf8'));if(saved.schemaVersion!==1||saved.version!==mark.version||!saved.copies||typeof saved.copies!=='object')throw new Error('원본 경로표 사본 표시 형식을 확인할 수 없습니다.');
  for(const [id,value] of Object.entries(saved.copies)){if(!['routed','off-route'].includes(value))throw new Error('원본 경로표 사본 표시 형식을 확인할 수 없습니다.');copies[id]=value;}any=true;
 }
 return any?copies:null;
}
async function buildAppearanceInventory(workspace,index,{progress=()=>{},cancelled=()=>false}={}){
 const stamp=[];for(const shard of index.entryShards){const stat=await fsp.stat(shard.path);stamp.push([shard.path,stat.size,stat.mtimeMs,shard.count,shard.readerBinding??null,shard.readerOperations??null]);}
 const signature=hash(JSON.stringify(stamp)+JSON.stringify(index.entries??[])+JSON.stringify(routeMarks(index))+await fsp.readFile(__filename,'utf8'));
 const dir=path.join(workspace,'.cache/imports/appearance-inventories');await fsp.mkdir(dir,{recursive:true});const file=path.join(dir,signature+'.json');
 try{const saved=JSON.parse(await fsp.readFile(file,'utf8'));if(saved.signature===signature)return saved;}catch(e){if(!['ENOENT'].includes(e.code)&&!(e instanceof SyntaxError))throw e;}
 const marks=routeMarks(index),routes=await routeCopies(marks),groups=new Map(),items=Object.create(null),skins=new Map();let inspected=0,completed=0;
 for(const entry of index.entries??[]){if(cancelled())throw Object.assign(new Error('외형 분류를 취소했습니다.'),{code:'APPEARANCE_INDEX_CANCELLED'});inspected++;addAppearance(groups,items,entry,{entry},routes,skins);}
 for(const shard of index.entryShards){
  for await(const line of byteLines(shard.path)){
   if(cancelled())throw Object.assign(new Error('외형 분류를 취소했습니다.'),{code:'APPEARANCE_INDEX_CANCELLED'});
   // A prefilter only: exact type and original structure are checked after parsing.
   const text=line.bytes.toString('utf8');if(!/"type"\s*:\s*"(?:Animator|SkeletalMesh)"|"hasAnimation"\s*:\s*true|"hasSkin"\s*:\s*true/.test(text))continue;
   const parsed=JSON.parse(text),entry=shard.readerBinding?bindEntry(parsed,shard.readerBinding,shard.readerOperations):parsed;inspected++;addAppearance(groups,items,entry,{file:shard.path,offset:line.offset,length:line.length,...(shard.readerBinding?{readerBinding:shard.readerBinding,readerOperations:shard.readerOperations}:{})},routes,skins);
  }
  completed++;if(completed%100===0||completed===index.entryShards.length)progress({completed,total:index.entryShards.length,appearances:Object.keys(items).length,groups:groups.size});
 }
 const characters=[...groups.values()].sort((a,b)=>a.label.localeCompare(b.label)),demoted=demoteOffRouteCopies(characters),nestedParts=demoteContainedParts(characters,skins);
 for(const group of characters)group.variants.sort((a,b)=>a.name.localeCompare(b.name,undefined,{numeric:true})||Number(a.nativeRoute!=='routed')-Number(b.nativeRoute!=='routed')||Number(!!a.parentId)-Number(!!b.parentId)||a.entryId.localeCompare(b.entryId));
 const primary=characters.flatMap(c=>c.variants).filter(v=>v.classificationEvidence.candidate).length;
 const result={schemaVersion:1,signature,characters,items,summary:{sourceEntries:index.totalEntries??(index.entries??[]).length+index.entryShards.reduce((n,s)=>n+s.count,0),inspectedCandidates:inspected,appearanceCandidates:primary,uncertainCandidates:Object.keys(items).length-primary,characterGroups:characters.filter(c=>c.variants.some(v=>v.classificationEvidence.candidate)).length,allGroups:characters.length,officialOwnershipVerified:false,nativeRouteCopies:{status:marks.length?[...new Set(marks.map(m=>m.status))].join(','):'not-provided',routed:marks.reduce((n,m)=>n+(m.routed??0),0),offRoute:marks.reduce((n,m)=>n+(m.offRoute??0),0),offRouteDuplicatesUncertain:demoted},nestedPartsUncertain:nestedParts,policy:'source-skinned-hierarchy-with-part-role-hints-and-lossless-name-grouping'}};
 if(cancelled())throw Object.assign(new Error('외형 분류를 취소했습니다.'),{code:'APPEARANCE_INDEX_CANCELLED'});
 await fsp.writeFile(file+'.tmp',JSON.stringify(result));await fsp.rename(file+'.tmp',file);return result;
}
async function appearanceEntry(catalog,id){
 if(typeof id!=='string'||!catalog?.items||!Object.hasOwn(catalog.items,id))return null;
 const locator=catalog.items[id];if(!locator)return null;
 if(locator.entry){if(locator.entry.id!==id)throw new Error('원본 목록 식별자가 변경됐습니다. 목록을 다시 조사하세요.');return locator.entry;}
 const handle=await fsp.open(locator.file,'r');
 try{const bytes=Buffer.alloc(locator.length);let offset=0;while(offset<bytes.length){const read=await handle.read(bytes,offset,bytes.length-offset,locator.offset+offset);if(!read.bytesRead)throw new Error('원본 목록 조각이 변경됐습니다. 목록을 다시 조사하세요.');offset+=read.bytesRead;}
 const entry=JSON.parse(bytes.toString('utf8'));if(entry.id!==id)throw new Error('원본 목록 위치가 변경됐습니다. 목록을 다시 조사하세요.');return locator.readerBinding?bindEntry(entry,locator.readerBinding,locator.readerOperations):entry;
 }finally{await handle.close();}
}
module.exports={appearanceEvidence,nameFamily,buildAppearanceInventory,appearanceEntry,byteLines};
