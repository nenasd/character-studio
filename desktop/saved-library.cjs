const fs=require('node:fs/promises'),path=require('node:path'),crypto=require('node:crypto');
const {unzipSync}=require('fflate');
const {readModelFiles}=require('./model-files.cjs');
const hash=b=>crypto.createHash('sha256').update(b).digest('hex'),uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i,limit=1024**3;
function safe(name){if(typeof name!=='string'||!name||name.startsWith('/')||name.includes('\\')||name.includes(':')||name.includes('\0')||name.split('/').some(p=>!p||p==='.'||p==='..'))throw Error('저장 파일 경로가 올바르지 않습니다.');return name;}
function dependencies(files){
 const names=new Set(files.map(f=>f.name));let model=false;
 for(const f of files){
  if(/\.charpack$/i.test(f.name)){
   const b=f.data;let total=0;for(let i=0;i+46<=b.length;i++){if(b.readUInt32LE(i)!==0x02014b50)continue;total+=b.readUInt32LE(i+24);if(total>limit)throw Error('저장 패키지 크기가 너무 큽니다.');i+=45+b.readUInt16LE(i+28)+b.readUInt16LE(i+30)+b.readUInt16LE(i+32);}
   const nested=[],inventory=new Set();const decoded=unzipSync(b,{filter:e=>{const n=e.name.replace(/\/$/,'');if(n)safe(n);inventory.add(e.name);return /(^manifest\.json$|\.(gltf|glb)$)/i.test(e.name);}});
   if(!decoded['manifest.json'])throw Error('캐릭터 패키지의 manifest.json이 없습니다.');const manifest=JSON.parse(Buffer.from(decoded['manifest.json']).toString());if(manifest.extraction?.assemblyStatus==='failed')throw Error('전체 외형 조립에 실패한 모델은 저장할 수 없습니다.');if(manifest.version!==1||!manifest.character?.id||!manifest.character?.name)throw Error('캐릭터 패키지 정보가 올바르지 않습니다.');if(!inventory.has(manifest.model))throw Error('저장할 모델 파일이 없습니다.');
   for(const m of manifest.animations??[])if(!inventory.has(m.file))throw Error('저장할 모션 파일이 없습니다.');
   for(const [name,data] of Object.entries(decoded))if(name!=='manifest.json')nested.push({name,data:Buffer.from(data)});
   checkGltf(nested,inventory);model=true;
  }else if(/\.(gltf|glb|fbx)$/i.test(f.name))model=true;
 }
 if(!model)throw Error('저장할 모델 또는 모션 파일이 없습니다.');checkGltf(files,names);
}
function checkGltf(files,names){for(const f of files){let doc;if(/\.gltf$/i.test(f.name))doc=JSON.parse(f.data.toString());else if(/\.glb$/i.test(f.name)){if(f.data.readUInt32LE(0)!==0x46546c67)throw Error('잘못된 GLB입니다.');doc=JSON.parse(f.data.subarray(20,20+f.data.readUInt32LE(12)).toString());}else continue;
 for(const ref of [...(doc.buffers??[]),...(doc.images??[])])if(ref.uri&&!ref.uri.startsWith('data:')){if(/^[a-z]+:|^[/\\]/i.test(ref.uri))throw Error('외부 파일 주소를 사용하는 모델은 저장할 수 없습니다.');const target=path.posix.normalize(path.posix.join(path.posix.dirname(f.name),decodeURIComponent(ref.uri)));safe(target);if(!names.has(target))throw Error('오프라인 저장에 필요한 파일이 없습니다: '+target);}
}}
function bundle(input){if(!Array.isArray(input)||!input.length)throw Error('저장할 파일이 없습니다.');let bytes=0;const seen=new Set();const files=input.map(f=>{const name=safe(f.name);if(seen.has(name))throw Error('중복 파일 이름입니다.');seen.add(name);if(!(f.data instanceof Uint8Array))throw Error('파일 데이터가 올바르지 않습니다.');const data=Buffer.from(f.data);bytes+=data.length;if(bytes>limit)throw Error('저장 파일 크기가 너무 큽니다.');return {name,data,sha256:hash(data),bytes:data.length};}).sort((a,b)=>a.name.localeCompare(b.name));dependencies(files);return{files,bytes,hash:hash(JSON.stringify(files.map(f=>[f.name,f.sha256])))};}
class SavedLibrary{
 constructor(root){this.root=path.resolve(root);this.saving=false;}
 directory(id){if(!uuid.test(id))throw Error('라이브러리 항목 ID가 올바르지 않습니다.');return path.join(this.root,id);}
 async list(){await fs.mkdir(this.root,{recursive:true});const entries=[],problems=[];for(const d of await fs.readdir(this.root,{withFileTypes:true})){if(!d.isDirectory()||!uuid.test(d.name))continue;try{const e=JSON.parse(await fs.readFile(path.join(this.directory(d.name),'entry.json'),'utf8'));if(e.id!==d.name||e.version!==1)throw Error();entries.push(this.summary(e));}catch{problems.push(d.name);}}return{root:this.root,entries:entries.sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt)),unreadable:problems.length};}
 summary(e){return{id:e.id,name:e.name,game:e.game,engine:e.engine,motions:e.motions,bytes:e.bytes,createdAt:e.createdAt,updatedAt:e.updatedAt};}
 async save(input){if(this.saving)throw Error('라이브러리에 저장 중입니다.');this.saving=true;try{
  const name=String(input.name??'').trim(),game=String(input.game??'').trim();if(!name||name.length>300||game.length>200)throw Error('저장 이름과 게임 분류를 확인하세요.');if(!Number.isSafeInteger(input.clipCount)||input.clipCount<0)throw Error('모션 개수가 올바르지 않습니다.');
  const model=bundle(input.model),motionBundles=(input.motionBundles??[]).map(bundle);const unique=motionBundles;const id=input.id??crypto.randomUUID(),dir=this.directory(id);let old=null;if(input.id){old=JSON.parse(await fs.readFile(path.join(dir,'entry.json'),'utf8'));if(old.id!==id)throw Error('저장 항목이 올바르지 않습니다.');}
  await fs.mkdir(path.join(dir,'content'),{recursive:true});for(const b of [model,...unique]){const folder=path.join(dir,'content',b.hash);for(const f of b.files){const target=path.join(folder,...f.name.split('/'));await fs.mkdir(path.dirname(target),{recursive:true});let exists=false;try{exists=hash(await fs.readFile(target))===f.sha256;}catch{}if(!exists){const temp=target+'.'+crypto.randomUUID()+'.tmp';await fs.writeFile(temp,f.data,{flag:'wx'});await fs.rename(temp,target);}}}
  const manifest=b=>({hash:b.hash,bytes:b.bytes,files:b.files.map(({name,sha256,bytes})=>({name,sha256,bytes}))});const now=new Date().toISOString(),entry={version:1,id,name,game,engine:['unity','unreal','other','fixture'].includes(input.engine)?input.engine:'other',createdAt:old?.createdAt??now,updatedAt:now,model:manifest(model),motionBundles:unique.map(manifest),motions:input.clipCount,bytes:[...new Map([model,...unique].map(b=>[b.hash,b.bytes])).values()].reduce((a,b)=>a+b,0)};
  const temp=path.join(dir,'entry.'+crypto.randomUUID()+'.tmp');await fs.writeFile(temp,JSON.stringify(entry,null,2),{flag:'wx'});await fs.rename(temp,path.join(dir,'entry.json'));return this.summary(entry);
 }finally{this.saving=false;}}
 // Removes every saved item folder (UUID-named, with entry.json) directly under the library root. The root folder and its location setting are kept.
 async clearAll(){if(this.saving)throw Error('저장 완료 후 삭제하세요.');this.saving=true;try{await fs.mkdir(this.root,{recursive:true});let entries=0;for(const d of await fs.readdir(this.root,{withFileTypes:true})){if(!d.isDirectory()||!uuid.test(d.name))continue;const dir=this.directory(d.name);try{await fs.access(path.join(dir,'entry.json'));}catch{continue;}await fs.rm(dir,{recursive:true,force:true});entries++;}return{entries};}finally{this.saving=false;}}
 async open(id){
  const dir=this.directory(id),entry=JSON.parse(await fs.readFile(path.join(dir,'entry.json'),'utf8'));if(entry.id!==id||entry.version!==1)throw Error('저장 항목이 올바르지 않습니다.');
  const bundles=[entry.model,...entry.motionBundles],specs=[];
  for(const b of bundles){if(!/^[a-f0-9]{64}$/.test(b.hash))throw Error('저장 파일 정보가 손상됐습니다.');for(const f of b.files){safe(f.name);specs.push({name:f.name,path:path.join(dir,'content',b.hash,...f.name.split('/'))});}}
  const loaded=await readModelFiles(specs),groups=[];let index=0;
  for(const b of bundles){const files=[];for(const f of b.files){const item=loaded[index++];if(item.data.length!==f.bytes||hash(item.data)!==f.sha256)throw Error('저장 파일이 손상되거나 변경됐습니다: '+f.name);files.push(item);}groups.push(files);}
  return{entry:this.summary(entry),model:groups[0],motionBundles:groups.slice(1)};
 }
}
module.exports={SavedLibrary,bundle};
