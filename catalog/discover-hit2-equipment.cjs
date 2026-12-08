// Read-only evidence inventory. Does not equate class GradeN with item rarity.
const fs=require('fs'),path=require('path'),crypto=require('crypto');const root=path.resolve(__dirname,'..');
const mounts=JSON.parse(fs.readFileSync(path.join(root,'reports/extraction/mounts.json'),'utf8'));
const catalog=JSON.parse(fs.readFileSync(path.join(__dirname,'hit2-discovery.json'),'utf8'));
const bindings=JSON.parse(fs.readFileSync(path.join(root,'reports/extraction/hair-blueprint-bindings.json'),'utf8')).bindings;
const key=Buffer.from(JSON.parse(fs.readFileSync(path.join(root,'extraction/local/keys.json'),'utf8'))[0].key,'hex');
const wanted=m=>/\/(DataAsset|DataAsset_Unique|Program|NonAsset)\//.test(m)||/\/XHUI\/Tex\/(Item\/Equip|Equipment)\//.test(m)||/\/Art\/ETC\/Dropitem\//.test(m);
const records=[],errors=[];
for(const m of mounts.filter(x=>wanted(x.mount))){
 const fd=fs.openSync(path.join('F:/HIT2/X/Content/Paks',m.file),'r');
 try{
  const size=fs.fstatSync(fd).size,t=Buffer.alloc(Math.min(512,size));fs.readSync(fd,t,0,t.length,size-t.length);const i=t.lastIndexOf(Buffer.from('e1126f5a','hex'));
  const n=Number(t.readBigInt64LE(i+16)),at=Number(t.readBigInt64LE(i+8)),encrypted=Buffer.alloc(n);fs.readSync(fd,encrypted,0,n,at);
  const d=crypto.createDecipheriv('aes-256-ecb',key,null);d.setAutoPadding(false);const b=Buffer.concat([d.update(encrypted),d.final()]);let p=0;
  const string=()=>{const n=b.readInt32LE(p);p+=4;if(n<1||n>8192)throw Error('Invalid FString');const s=b.subarray(p,p+n-1).toString();p+=n;return s;};
  const mount=string(),count=b.readInt32LE(p);p+=4;if(count!==m.count)throw Error('Count mismatch');
  for(let j=0;j<count;j++){
   const name=string();const bytes=Number(b.readBigInt64LE(p+16)),method=b.readUInt32LE(p+24);p+=48;if(method){const blocks=b.readInt32LE(p);p+=4+16*blocks;}p+=5;
   if(!/\/(NonAsset|Program)\//.test(mount)&&!/\.(uasset|json|csv|dat|bin|txt|db|sqlite)$/i.test(name))continue;
   records.push({path:(mount+name).replace(/^\.\.\/\.\.\/\.\.\/X\/Content\//,'/Game/'),pak:m.file,bytes});
  }
 }catch(e){errors.push({pak:m.file,message:e.message});}finally{fs.closeSync(fd);}
}
const category=p=>p.includes('/XHUI/Tex/')?'equipment-icon':p.includes('/Art/ETC/Dropitem/')?'world-drop-model':p.includes('/DataAsset')?'data-asset-candidate':p.includes('/Program/')?'program-asset-candidate':'non-asset-candidate';
for(const r of records)r.sourceCategory=category(r.path);
const classifications=catalog.appearanceEntries.map(e=>{
 const refs=bindings.filter(x=>x.bodyAsset===e.defaultBody);const grades=refs.flatMap(x=>[...x.blueprint.matchAll(/(?:_|\/)Grade(\d+)(?:_|\/)/g)].map(m=>Number(m[1])));
 return {id:e.id,sourceCategory:e.kind==='skin-appearance'?'costume-model':'class-appearance',family:e.family,classCode:e.classCode,variant:e.variant,sourceGradeOrdinals:[...new Set(grades)].sort((a,b)=>a-b),gradeScope:'blueprint-character-class',gradeBlueprintEvidence:refs.filter(x=>/Grade\d+/.test(x.blueprint)).map(x=>x.blueprint),officialItemId:null,itemRarity:null,localizedRarityName:null,equipmentArmorMappingVerified:false};
});
const weapons=catalog.weaponEntries.map(e=>({id:e.id,sourceCategory:e.variant.startsWith('Skin/')?'weapon-skin-model':'weapon-model',weaponCode:e.weaponCode,variant:e.variant,meshCandidates:e.meshCandidates,officialItemId:null,itemRarity:null,localizedRarityName:null,equipmentArmorMappingVerified:false,equipSocketVerified:false}));
const result={schemaVersion:1,game:'HIT2',evidenceScope:'PAK indexes plus statically verified PC Blueprint body references; no source item table join established',rarityMappingVerified:false,classGradeIsItemRarity:false,records,classifications,weaponClassifications:weapons,counts:{mounts:mounts.filter(x=>wanted(x.mount)).length,records:records.length,byCategory:Object.fromEntries([...new Set(records.map(x=>x.sourceCategory))].map(c=>[c,records.filter(x=>x.sourceCategory===c).length])),classifications:classifications.length,weapons:weapons.length,indexErrors:errors.length},tableNameCandidates:records.filter(x=>/\/(DataAsset|DataAsset_Unique|Program|NonAsset)\//.test(x.path)&&/(Item|Equip|Armor|Rarity|Grade|Costume|Weapon|Table)/i.test(path.posix.basename(x.path))),indexErrors:errors};
fs.writeFileSync(path.join(__dirname,'hit2-equipment-evidence.json'),JSON.stringify(result,null,2));console.log(JSON.stringify({counts:result.counts,tableNameCandidates:result.tableNameCandidates.slice(0,35),sourceGradeEntries:classifications.filter(x=>x.sourceGradeOrdinals.length).length},null,2));
