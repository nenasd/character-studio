import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {createRequire} from 'node:module';
import {_electron as electron} from 'playwright';
const require=createRequire(import.meta.url),{backends}=require('../desktop/extractor-backends.cjs'),{buildCharacterCatalog}=require('../desktop/character-discovery.cjs');
const root=process.cwd(),temp=await fs.mkdtemp(path.join(root,'.cache/import-validation/registry-copies-'));
const int=n=>{const b=Buffer.alloc(4);b.writeInt32LE(n);return b;},str=s=>{const b=Buffer.from(s+'\0');return Buffer.concat([int(b.length),b]);};
function registry(assets){
 const guid=Buffer.alloc(16);[0x717f9ee7,0xe9b0493a,0x88b39132,0x1b388107].forEach((n,i)=>guid.writeUInt32LE(n,i*4));
 // HardSoftDependencies registry version uses direct FString names.
 return Buffer.concat([guid,int(1),int(assets.length),...assets.flatMap(([name,kind])=>[str('/Game/'+name+'.'+name.split('/').at(-1)),str('/Game/'+name.split('/').slice(0,-1).join('/')),str(kind),str('None'),str('/Game/'+name),str(name.split('/').at(-1)),int(0),int(0),int(0)]),int(0),int(0)]);
}
async function pak(file,assets){
 const sha=b=>createHash('sha1').update(b).digest(),payloads=[['AssetRegistry.bin',registry(assets)],...assets.map(([p])=>['Content/'+p+'.uasset',Buffer.from([0xc1,0x83,0x2a,0x9e])])],chunks=[],index=[];let offset=0;
 for(const [name,data] of payloads){const entry=Buffer.alloc(53);entry.writeBigInt64LE(BigInt(offset));entry.writeBigInt64LE(BigInt(data.length),8);entry.writeBigInt64LE(BigInt(data.length),16);sha(data).copy(entry,28);chunks.push(entry,data);index.push(str(name),entry);offset+=entry.length+data.length;}
 const directory=Buffer.concat([str('../../../Fixture/'),int(payloads.length),...index]),footer=Buffer.alloc(61);footer.writeUInt32LE(0x5a6f12e1,17);footer.writeInt32LE(3,21);footer.writeBigInt64LE(BigInt(offset),25);footer.writeBigInt64LE(BigInt(directory.length),33);sha(directory).copy(footer,41);
 await fs.writeFile(file,Buffer.concat([...chunks,directory,footer]));
}
let app;
try{
 const source=path.join(temp,'game');await fs.mkdir(source);
 const base=[['Character/PC/Knight/Body/K_1001/BD/Mesh/K_1001_BD','SkeletalMesh'],['Character/PC/Knight/Face/Default/Mesh/Face','SkeletalMesh'],['Character/PC/Knight/Hair/Default/Mesh/Hair','SkeletalMesh'],['Character/Mon/Wolf/Mesh/Wolf','SkeletalMesh'],['Character/PC/Knight/Animations/Walk','AnimSequence']];
 base.push(...Array.from({length:225},(_,i)=>['Character/PC/KK/Class/Staff/'+String(i+1).padStart(4,'0')+'/SKEL/PC_KK_Class_Staff_'+String(i+1).padStart(4,'0')+'_SKEL','SkeletalMesh']));
 await pak(path.join(source,'base.pak'),base);await pak(path.join(source,'delta_P.pak'),[['UI/SmallDelta','Texture2D']]);
 const output=path.join(temp,'out'),request=path.join(temp,'request.json');await fs.writeFile(request,JSON.stringify({operation:'index',root:source,output,version:'GAME_UE4_26',archivePaths:['base.pak','delta_P.pak']}));
 const run=spawnSync(path.join(root,backends.cue4parse.executable),[request],{encoding:'utf8',windowsHide:true,timeout:60000});
 if(run.status!==0)throw Error(run.stdout+'\n'+run.stderr);
 const result=JSON.parse(await fs.readFile(path.join(output,'result.json'),'utf8')),catalog=buildCharacterCatalog(result.entries),copies=result.registryDiagnostics;
 const check=(v,m)=>{if(!v)throw Error(m);};
 check(copies.length===2&&new Set(copies.map(c=>c.container)).size===2,'Registry copies were not read individually');
 check(copies.map(c=>c.assets).sort((a,b)=>a-b).join(',')===`1,${base.length}`,'Repeated the selected registry instead of reading the small delta and complete registry');
 check(catalog.characters.some(c=>c.audience==='player')&&catalog.characters.some(c=>c.audience==='creature'),'Player or creature classification lost');
 check(catalog.facePool.length===1&&catalog.hairPool.length===1,'Modular face/hair classification lost');
 check(result.entries.some(e=>e.kind==='AnimSequence'),'Animation classification lost');
 let uiVerified=false;
 const packaged=process.env.IMPORT_PACKAGED==='1';
 if(process.env.REGISTRY_UI==='1'){
  await fs.writeFile(path.join(source,'Build.version'),JSON.stringify({MajorVersion:4,MinorVersion:26,PatchVersion:2}));
  const pkg=JSON.parse(await fs.readFile('package.json','utf8')),env={...process.env,TEMP:path.join(root,'.cache/tmp'),TMP:path.join(root,'.cache/tmp')};delete env.ELECTRON_RUN_AS_NODE;
  app=await electron.launch({executablePath:path.join(root,packaged?`release/${pkg.version}/win-unpacked/Character Studio.exe`:'node_modules/electron/dist/electron.exe'),args:packaged?[]:['.'],env,timeout:60000});
  const page=await app.firstWindow();await page.click('#game-import');await page.waitForSelector('#import-version option[value="GAME_UE4_26"]',{state:'attached'});await page.locator('#import-source-options').evaluate(e=>e.open=true);await page.fill('#import-path',source);await page.click('#import-scan');await page.waitForFunction(()=>!document.querySelector('#import-folder').disabled&&document.querySelector('#import-character').options.length>1,null,{timeout:60000});
  check(await page.locator('#import-view').inputValue()==='characters'&&await page.locator('#import-audience').inputValue()==='all','Character tree is not the default');await page.selectOption('#import-view','models');await page.fill('#import-search','Hair');check((await page.locator('#import-entry').textContent()).includes('Hair'),'Hair remains searchable in complete inventory');await page.fill('#import-search','Face');check((await page.locator('#import-entry').textContent()).includes('Face'),'Face remains searchable in complete inventory');await page.selectOption('#import-view','characters');await page.selectOption('#import-audience','player');check(await page.locator('#import-audience').inputValue()==='player'&&(await page.locator('#import-character').textContent()).includes('Knight'),'Native index did not reach player UI');
  const kk=await page.locator('#import-character option').evaluateAll(options=>options.find(o=>o.textContent.startsWith('KK ·'))?.value);check(!!kk,'KK folder is a character group');await page.selectOption('#import-character',kk);
  check(await page.locator('#import-variant option').count()===226,'All 225 appearances accessible without paging');check(!await page.locator('#import-next').isVisible(),'Pagination hidden for character tree');
  const last=await page.locator('#import-variant option').last().getAttribute('value');await page.selectOption('#import-variant',last);check((await page.locator('#import-tree-path').textContent()).includes('0225'),'Selected source code appears in tree breadcrumb');
  await page.selectOption('#import-audience','creature');check(await page.locator('#import-character').inputValue()===''&&await page.locator('#import-variant').inputValue()===''&&await page.locator('#import-load').isDisabled(),'Category change clears stale model and load action');check((await page.locator('#import-character').textContent()).toLowerCase().includes('wolf'),'Native index did not reach creature UI');
  await page.screenshot({path:'reports/harness/registry-copies-ui.png'});uiVerified=true;
 }
 const report={status:'passed',scope:'Actual native CUE index of synthetic PAKs and serialized registries; no game installation accessed',uiVerified,packaged,copies,playerGroups:catalog.characters.filter(c=>c.audience==='player').length,creatureGroups:catalog.characters.filter(c=>c.audience==='creature').length};await fs.writeFile('reports/harness/registry-copies.json',JSON.stringify(report,null,2));console.log(JSON.stringify(report));
}finally{
 if(app){try{const page=await app.firstWindow();await page.evaluate(async prefix=>{for(const r of await window.desktop.importRegistered())if(r.root.startsWith(prefix))await window.desktop.importForget(r.id);},temp);}finally{await app.close();}}
 await fs.rm(temp,{recursive:true,force:true});
}
