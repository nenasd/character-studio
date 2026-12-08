// Read-only PAK v9 index inventory. Key material remains in ignored local extraction state.
const fs=require('fs'),path=require('path'),crypto=require('crypto');
const root=path.resolve(__dirname,'..');
const mounts=JSON.parse(fs.readFileSync(path.join(root,'reports/extraction/mounts.json'),'utf8'));
const key=Buffer.from(JSON.parse(fs.readFileSync(path.join(root,'extraction/local/keys.json'),'utf8'))[0].key,'hex');
const pakRoot='F:/HIT2/X/Content/Paks';const errors=[];const packages=[];
for(const mount of mounts.filter(x=>x.mount.includes('/Art/Character/PC/'))){
 const fd=fs.openSync(path.join(pakRoot,mount.file),'r');
 try{
  const n=fs.fstatSync(fd).size;const tail=Buffer.alloc(Math.min(n,512));fs.readSync(fd,tail,0,tail.length,n-tail.length);
  const magic=tail.lastIndexOf(Buffer.from('e1126f5a','hex'));if(magic<17)throw Error('No footer');
  const offset=Number(tail.readBigInt64LE(magic+8)),size=Number(tail.readBigInt64LE(magic+16));const encrypted=Buffer.alloc(size);fs.readSync(fd,encrypted,0,size,offset);
  const dec=crypto.createDecipheriv('aes-256-ecb',key,null);dec.setAutoPadding(false);const b=Buffer.concat([dec.update(encrypted),dec.final()]);let pos=0;
  const string=()=>{let len=b.readInt32LE(pos);pos+=4;if(len<=0||len>8192)throw Error('Invalid ASCII FString');const s=b.subarray(pos,pos+len-1).toString();pos+=len;return s;};
  const mnt=string();const count=b.readInt32LE(pos);pos+=4;if(count!==mount.count)throw Error('Count differs');
  for(let i=0;i<count;i++){
   const name=string();if(pos+53>b.length)throw Error('Entry outside index');
   const fileOffset=Number(b.readBigInt64LE(pos)),compressedSize=Number(b.readBigInt64LE(pos+8)),uncompressedSize=Number(b.readBigInt64LE(pos+16));const compression=b.readUInt32LE(pos+24);pos+=48;
   if(compression){const blocks=b.readInt32LE(pos);pos+=4;if(blocks<0||blocks>100000)throw Error('Bad compression blocks');pos+=blocks*16;}
   const flags=b[pos];pos+=5;
   if(pos>b.length)throw Error('Bad entry boundary');
   if(name.endsWith('.uasset'))packages.push({path:(mnt+name).replace(/^\.\.\/\.\.\/\.\.\/X\/Content\//,'/Game/'),pak:mount.file,indexEntry:i,bytes:uncompressedSize,compressedBytes:compressedSize,encrypted:!!(flags&1)});
  }
 }catch(e){errors.push({pak:mount.file,error:e.message});}finally{fs.closeSync(fd);}
}
const families=['BF','EF','HF','HM','KK','SM'];const entries=new Map(),weapons=new Map();const animationFamilies={};const sharedHairEntries=[];
for(const p of packages){
 const shared=p.path.match(/^\/Game\/Art\/Character\/PC\/(BF|EF|HF|HM|KK|SM)\/Hair\/(.+)$/);
 if(shared&&/\/(SKEL|SKELMESH)\/[^/]+\.uasset$/i.test(p.path)&&!/Skeleton|PhysicsAsset/i.test(p.path))sharedHairEntries.push({id:`hit2:${shared[1]}:shared-hair:${path.posix.basename(p.path,'.uasset')}`,family:shared[1],label:path.posix.basename(p.path,'.uasset'),asset:p.path,pak:p.pak,uobjectTypeVerified:false,appearanceLinkVerified:false,autoAttach:false});
 const m=p.path.match(/^\/Game\/Art\/Character\/PC\/(BF|EF|HF|HM|KK|SM)\/(Class|Skin)\/(.+)$/);
 if(m){
  const [_,family,kind,rest]=m;const parts=rest.split('/');let classCode=null,variant,rootParts;
  if(kind==='Class'){
   if(parts.length<3)continue;classCode=parts[0];variant=parts[1];rootParts=parts.slice(0,2);
  }else{
   const numeric=/^\d+$/.test(parts[0]);variant=numeric?parts.slice(0,2).join('/'):parts[0];rootParts=numeric?parts.slice(0,2):parts.slice(0,1);
  }
  const id=`hit2:${family}:${kind.toLowerCase()}:${classCode?classCode+':':''}${variant}`;
  if(!entries.has(id))entries.set(id,{id,kind:kind==='Class'?(classCode==='Grade8'?'special-class-appearance':'class-appearance'):'skin-appearance',family,classCode,variant,label:classCode?`${family} / ${classCode} / ${variant}`:`${family} / Skin / ${variant}`,assetRoot:`/Game/Art/Character/PC/${family}/${kind}/${rootParts.join('/')}/`,itemMappingVerified:false,bodyCandidates:[],hairCandidates:[],otherPackages:[],pakFiles:[],animationFamilyRoot:`/Game/Art/Character/PC/${family}/AnimSequence/`});
  const e=entries.get(id);if(!e.pakFiles.includes(p.pak))e.pakFiles.push(p.pak);
  if(/\/(SKEL|SKELMESH)\/[^/]+\.uasset$/i.test(p.path)&&!/Skeleton|PhysicsAsset/i.test(p.path)){
   (p.path.includes('/Hair/')?e.hairCandidates:e.bodyCandidates).push(p.path);
  }else e.otherPackages.push(p.path);
 }
 const w=p.path.match(/^\/Game\/Art\/Character\/PC\/Weapon\/([^/]+)\/(.+)$/);
 if(w){
  const seg=w[2].split('/');let end=seg.findIndex(x=>['SKEL','SKELMESH','TEX','MI','Face','Hair'].includes(x));if(end<0)end=seg.length-1;
  const variant=seg.slice(0,end).join('/');if(!variant)continue;
  const id=`hit2:weapon:${w[1].toLowerCase()}:${variant}`;
  if(!weapons.has(id))weapons.set(id,{id,kind:'weapon-model',weaponCode:w[1],canonicalClassCode:w[1].toLowerCase()==='dgun'?'DGun':w[1],variant,label:`${w[1]} / ${variant}`,assetRoot:`/Game/Art/Character/PC/Weapon/${w[1]}/${variant}/`,itemMappingVerified:false,meshCandidates:[],otherPackages:[],pakFiles:[]});
  const e=weapons.get(id);if(!e.pakFiles.includes(p.pak))e.pakFiles.push(p.pak);if(/_SKEL\.uasset$/i.test(p.path)&&!/Skeleton/i.test(p.path))e.meshCandidates.push(p.path);else e.otherPackages.push(p.path);
 }
 const a=p.path.match(/^\/Game\/Art\/Character\/PC\/(BF|EF|HF|HM|KK|SM)\/AnimSequence\/(.+)$/);
 if(a){const group=a[2].split('/')[0];animationFamilies[a[1]]??={};animationFamilies[a[1]][group]??=[];animationFamilies[a[1]][group].push(p.path);}
}
const appearanceEntries=[...entries.values()].sort((a,b)=>a.id.localeCompare(b.id));const weaponEntries=[...weapons.values()].sort((a,b)=>a.id.localeCompare(b.id));
const commonHairProbe=path.join(root,'reports/extraction/hair-kk-common-probe.json');
if(fs.existsSync(commonHairProbe)){
 const probe=JSON.parse(fs.readFileSync(commonHairProbe,'utf8').replace(/^\uFEFF/,''));
 if(probe.status===0&&probe.output.includes('SkeletalMesh PC_KK_Hair_001_SKEL'))for(const h of sharedHairEntries)if(h.label==='PC_KK_Hair_001_SKEL'){h.uobjectTypeVerified=true;h.typeEvidence='reports/extraction/hair-kk-common-probe.json';}
}
const referenceFile=path.join(root,'reports/extraction/hair-mist-reference.json');
const reference=fs.existsSync(referenceFile)?JSON.parse(fs.readFileSync(referenceFile,'utf8')):null;
const exactHairProperty=reference?.targetExport?.name==='HairMeshComponent0'?reference.taggedProperties?.find(x=>x.name==='SkeletalMesh'&&x.type==='ObjectProperty'):null;
const exactMaterialProperty=reference?.taggedProperties?.find(x=>x.name==='OverrideMaterials');
const bindingsFile=path.join(root,'reports/extraction/hair-blueprint-bindings.json');
const bindingReport=fs.existsSync(bindingsFile)?JSON.parse(fs.readFileSync(bindingsFile,'utf8')):null;
const blueprintBindings=bindingReport?.bindings||[];
for(const e of appearanceEntries){
 const kind=e.kind==='skin-appearance'?'Skin':'Class';const expected=`PC_${e.family}_${kind}_${e.classCode?e.classCode+'_':''}${e.variant.replaceAll('/','_')}_SKEL.uasset`;
 e.bodyCandidates.sort((a,b)=>Number(path.posix.basename(b)===expected)-Number(path.posix.basename(a)===expected)||a.localeCompare(b));
 e.defaultBody=e.bodyCandidates[0]||null;e.selectable=!!e.defaultBody;e.requiresBodyVariantChoice=e.bodyCandidates.length>1;
 const groups=Object.keys(animationFamilies[e.family]||{});const group=e.classCode?groups.find(x=>x.toLowerCase()===e.classCode.toLowerCase()):null;
 e.animationSelection={sharedGroup:groups.includes('NonBattle')?'NonBattle':null,classGroup:group||null,requiresClassSelection:!group,classGroupOptions:groups.filter(x=>!['NonBattle','Skin','Mount'].includes(x)&&!/_Test$/i.test(x)),skinSpecificPackages:(animationFamilies[e.family]?.Skin||[]).filter(x=>x.includes(`/Skin/${e.variant}/`)),rigCompatibilityMustBeValidatedAtExport:true};
 e.packagesAreFilenameCandidates=true;
 e.hairDiscovery={dedicatedHairCandidates:e.hairCandidates,sharedHairOptions:sharedHairEntries.filter(x=>x.family===e.family).map(x=>x.id),appearanceHairCompositionVerified:false,absenceOfDedicatedFolderDoesNotProveMissingHair:true,autoAttachSharedHair:false};
 const dedicated=e.hairCandidates.map(asset=>({asset,label:path.posix.basename(asset,'.uasset'),evidence:'dedicated-appearance-asset-folder',appearanceLinkVerified:false}));
 const shared=sharedHairEntries.filter(x=>x.family===e.family).map(x=>({asset:x.asset,label:x.label,evidence:'same-family-shared-hair-package',uobjectTypeVerified:x.uobjectTypeVerified,appearanceLinkVerified:false}));
 e.componentPlan={hair:{status:dedicated.length===1?'exact':dedicated.length||shared.length?'candidates':'unknown',candidates:dedicated.length?dedicated:shared,selectedAsset:dedicated.length===1?dedicated[0].asset:null,sourceCompositionVerified:false,missingHairNotInferredFromFolderAbsence:true}};
 if(e.id==='hit2:KK:class:Scythe:MistMessis'&&exactHairProperty?.resolvedObject==='/Game/Art/Character/PC/KK/Hair/001/SKEL/PC_KK_Hair_001_SKEL.PC_KK_Hair_001_SKEL'){
  const asset=exactHairProperty.resolvedObject.split('.')[0]+'.uasset';
  e.componentPlan.hair={status:'exact',candidates:[{asset,label:'PC_KK_Hair_001_SKEL',evidence:'named-blueprint-HairMeshComponent0.SkeletalMesh-property',appearanceLinkVerified:true,uobjectTypeVerified:true}],selectedAsset:asset,sourceCompositionVerified:true,evidenceFile:'reports/extraction/hair-mist-reference.json',blueprint:'/Game/Bluprints/Character/PC/KK/Scythe/KK_Scythe_Grade3_MistMessis.uasset',component:'HairMeshComponent0',property:'SkeletalMesh',packageIndex:exactHairProperty.packageIndex,propertyValueOffset:exactHairProperty.valueOffset,materialOverrides:(exactMaterialProperty?.resolvedObjects||[]).map(x=>x.split('.')[0]+'.uasset'),attachParent:'CharacterMesh0',attachSocketNameVerified:false,runtimeOverridesObserved:false,sourceUassetSha256:reference.uassetSha256};
  e.hairDiscovery.appearanceHairCompositionVerified=true;e.hairDiscovery.autoAttachSharedHair=true;
 }
 const bindings=blueprintBindings.filter(x=>x.bodyAsset===e.defaultBody&&x.sourceCompositionVerified===true);
 if(bindings.length){
  const assets=[...new Set(bindings.map(x=>x.hairAsset))];
  const candidates=assets.map(asset=>({asset,label:path.posix.basename(asset,'.uasset'),evidence:'named-blueprint-body-and-hair-SkeletalMesh-properties',appearanceLinkVerified:true,sourceBlueprints:bindings.filter(x=>x.hairAsset===asset).map(x=>x.blueprint)}));
  if(assets.length===1){
   const proof=bindings[0];const materialSets=[...new Set(bindings.map(x=>JSON.stringify(x.materialOverrides.filter(Boolean))))];
   e.componentPlan.hair={status:'exact',candidates,selectedAsset:assets[0],sourceCompositionVerified:true,evidenceFile:'reports/extraction/hair-blueprint-bindings.json',blueprint:proof.blueprint,sourceBlueprints:bindings.map(x=>x.blueprint),component:proof.component,property:proof.property,packageIndex:proof.packageIndex,propertyValueOffset:proof.propertyValueOffset,materialOverrides:materialSets.length===1?proof.materialOverrides.filter(Boolean):[],materialOverrideAgreement:materialSets.length===1,attachParent:proof.attachParent,attachSocketName:proof.attachSocketName,attachSocketNameVerified:proof.attachSocketName!==null,runtimeOverridesObserved:false,sourceUassetSha256:proof.sourceUassetSha256};
   e.hairDiscovery.appearanceHairCompositionVerified=true;e.hairDiscovery.autoAttachSharedHair=true;
  }else{
   e.componentPlan.hair={status:'candidates',candidates,selectedAsset:null,sourceCompositionVerified:false,evidenceFile:'reports/extraction/hair-blueprint-bindings.json',reason:'Multiple original blueprints link this body to different hair assets; user/context selection required'};
   e.hairDiscovery.appearanceHairCompositionVerified=false;e.hairDiscovery.autoAttachSharedHair=false;
  }
  e.componentPlan.hair.sourceBindings=bindings.map(b=>({blueprint:b.blueprint,hairAsset:b.hairAsset,materialOverrides:b.materialOverrides.filter(Boolean),attachSocketName:b.attachSocketName}));
 }
}
for(const e of weaponEntries){e.selectable=e.meshCandidates.length>0;e.defaultMesh=e.meshCandidates[0]||null;e.equipSocketVerified=false;}
const result={schemaVersion:1,game:'HIT2',source:'read-only decrypted PAK v9 index inventory; .uasset names do not certify UObject class',itemMappingVerified:false,familyLabelsVerified:false,selectionRules:{appearance:'Choose family + class appearance or skin appearance; retain internal identifiers until actual table labels verified',animation:'Choose within same family; class-specific folder only when present; shared NonBattle clips separate',weapon:'Canonicalize Dgun to DGun only for code comparison; mount path casing retained. No weapon equip socket mapping verified.',hair:'Dedicated folder candidates and same-family shared-hair options are separate. Do not auto-attach shared hair without a verified composition reference or explicit user selection.'},counts:{pcMounts:mounts.filter(x=>x.mount.includes('/Art/Character/PC/')).length,uassetPackages:packages.length,appearanceEntries:appearanceEntries.length,selectableAppearances:appearanceEntries.filter(x=>x.selectable).length,classAppearances:appearanceEntries.filter(x=>x.kind==='class-appearance').length,specialClassAppearances:appearanceEntries.filter(x=>x.kind==='special-class-appearance').length,skinAppearances:appearanceEntries.filter(x=>x.kind==='skin-appearance').length,weaponEntries:weaponEntries.length,selectableWeapons:weaponEntries.filter(x=>x.selectable).length,sharedHairOptions:sharedHairEntries.length,indexParseErrors:errors.length},familyCodes:families,classCodes:[...new Set(appearanceEntries.map(x=>x.classCode).filter(x=>x&&x!=='Grade8'))].sort(),appearanceEntries,weaponEntries,sharedHairEntries,animationFamilies,indexParseErrors:errors};
fs.writeFileSync(path.join(__dirname,'hit2-discovery.json'),JSON.stringify(result,null,2));
console.log(JSON.stringify({counts:result.counts,classCodes:result.classCodes,errors:errors.slice(0,4),appearanceExamples:appearanceEntries.filter(x=>x.family==='HF'&&(/Maid|Bow.*002/.test(x.id))).slice(0,3)},null,2));
