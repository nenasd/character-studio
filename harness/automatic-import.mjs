import {_electron as electron} from 'playwright';import fs from 'node:fs/promises';import path from 'node:path';import {createRequire} from 'node:module';import {unzipSync,zipSync,strToU8,strFromU8} from 'fflate';
const require=createRequire(import.meta.url),{buildCharacterCatalog,partCandidates}=require('../desktop/character-discovery.cjs'),root=process.cwd(),pkg=JSON.parse(await fs.readFile('package.json','utf8')),checks=[],errors=[];let app;
const e=(name,where)=>({id:where+'/'+name,name,type:'Package',kind:'SkeletalMesh',source:`Fixture/Content/Character/${where}/${name}.uasset`});
const a=e('K_1001_BD','PC/Knight/Body/K_1001/BD/Mesh'),b=e('K_1002_BD','PC/Knight/Body/K_1002/BD/Mesh'),wolf=e('Wolf','Mon/Wolf/Mesh'),hair=e('K_0000_HR','PC/Knight/Hair/Default/Mesh'),face=e('K_0000_FC','PC/Knight/Face/Default/Mesh'),head=e('K_1001_HD','PC/Knight/Body/K_1001/HD/Mesh'),entries=[a,b,wolf,hair,face,head],catalog=buildCharacterCatalog(entries);
const outName=process.env.AUTO_REMOTE_ENTRIES==='1'?'automatic-import-remote':'automatic-import';
const check=(v,m)=>{if(!v)throw Error(m);checks.push(m);};
const files=unzipSync(await fs.readFile('fixtures/Rig.charpack')),manifest=JSON.parse(strFromU8(files['manifest.json'])),glb=Buffer.from(files[manifest.model]),doc=JSON.parse(glb.subarray(20,20+glb.readUInt32LE(12)).toString());delete doc.animations;
const json=Buffer.from(JSON.stringify(doc)),size=Math.ceil(json.length/4)*4,tail=glb.subarray(20+glb.readUInt32LE(12)),out=Buffer.alloc(20+size+tail.length,0x20);glb.copy(out,0,0,20);out.writeUInt32LE(out.length,8);out.writeUInt32LE(size,12);json.copy(out,20);tail.copy(out,20+size);files[manifest.model]=out;manifest.animations=[];manifest.character.name='Automatic preview';manifest.source={engine:'unreal',game:'Synthetic auto flow'};files['manifest.json']=strToU8(JSON.stringify(manifest));const bytes=[...zipSync(files)];
try{
 const packaged=process.env.IMPORT_PACKAGED==='1',env={...process.env,TEMP:path.join(root,'.cache/tmp'),TMP:path.join(root,'.cache/tmp')};delete env.ELECTRON_RUN_AS_NODE;
 app=await electron.launch({executablePath:path.join(root,packaged?`release/${pkg.version}/win-unpacked/Character Studio.exe`:'node_modules/electron/dist/electron.exe'),args:packaged?[]:['.'],env,timeout:60000});
 await app.evaluate(({ipcMain},data)=>{
  const set=(n,f)=>{ipcMain.removeHandler('game-import-'+n);ipcMain.handle('game-import-'+n,f);};globalThis.autoRequests=[];globalThis.autoMode='encrypted';globalThis.autoKeyConnected=false;globalThis.autoCancel=false;
  set('query',(_,id,o={})=>{globalThis.autoQueries=(globalThis.autoQueries??0)+1;const q=String(o.query??'').toLowerCase(),m=data.entries.filter(e=>!q||(e.name+' '+e.source).toLowerCase().includes(q));return {entries:m.slice(0,200),total:m.length,pages:1,page:0,offset:0};});
  set('entry',(_,id,entryId)=>{globalThis.autoLookups=(globalThis.autoLookups??0)+1;return data.entries.find(e=>e.id===entryId)??null;});
  set('versions',()=>['GAME_UE4_26']);set('registered',()=>[]);
  set('folder',()=>({id:'synthetic',root:'Synthetic auto flow',engine:'unreal',complete:true,files:4,evidenceCount:1,versionInfo:globalThis.autoMode==='unknown'?{}:{version:'GAME_UE4_26'}}));
  set('details',(_,id,entryId)=>({faceCandidates:data.candidates[entryId]?.face??[],headCandidates:data.candidates[entryId]?.head??[],hairCandidates:data.candidates[entryId]?.hair??[],faceAudit:{message:'미확인'},hairAudit:{message:'선택형 헤어 후보'}}));
  set('start',(_,id,operation,options)=>{
   globalThis.autoRequests.push({operation,options});const ready=result=>({id:'auto-result',operation,state:'ready',result});
   if(operation==='index'){
    if((globalThis.autoMode==='encrypted'&&!globalThis.autoKeyConnected)||globalThis.autoMode==='nokey')return {id:'auto-result',operation,state:'failed',problem:{code:'ARCHIVE_KEY_REQUIRED',message:'Key required'}};
    // AUTO_REMOTE_ENTRIES=1: the main process keeps the index and the window searches/looks entries up on demand.
    return ready({entries:data.remote?[]:data.entries,remoteEntries:data.remote,characters:data.characters,total:data.entries.length,sharedHairCount:1,catalogOnly:!options.version});
   }
   if(operation==='find-keys'){globalThis.autoKeyConnected=globalThis.autoMode!=='nokey';return ready({keyConnected:globalThis.autoKeyConnected,keyDiscovery:{verifiedCandidates:1,openedArchives:1,scan:{filesScanned:1,candidates:1,complete:true},candidatesTested:1,limitations:'Synthetic fixture'}});}
   if(operation==='inspect'){const e=data.entries.find(e=>e.id===options.entryId);return ready({entries:[{id:e.id+'.mesh',name:e.name,type:'SkeletalMesh'}]});}
   if(operation==='parts')return ready({entries:data.entries.filter(e=>options.candidateEntryIds.includes(e.id)).map(e=>({...e,sameSkeleton:true,sharedBones:2})),bones:['Root','Head'],sockets:[]});
   if(operation==='export'&&globalThis.autoMode==='slow'){globalThis.autoCancel=false;return {id:'slow',state:'running',operation};}
   return ready({});
  });
  set('status',()=>({id:'slow',operation:'export',state:globalThis.autoCancel?'cancelled':'running',log:''}));set('cancel',()=>{globalThis.autoCancel=true;return true;});set('open',()=>[{name:'preview.charpack',data:new Uint8Array(data.bytes)}]);
 },{remote:process.env.AUTO_REMOTE_ENTRIES==='1',entries,characters:catalog.characters,candidates:Object.fromEntries(entries.map(e=>[e.id,{hair:partCandidates(catalog,e.id,['hair']),face:partCandidates(catalog,e.id,['face']),head:partCandidates(catalog,e.id,['head'])}])),bytes});
 const page=await app.firstWindow();page.on('pageerror',e=>errors.push(e.message));await page.click('#game-import');await page.click('#import-folder');await page.waitForFunction(()=>!document.querySelector('#import-folder').disabled&&document.querySelector('#import-character').options.length>1);
 await page.screenshot({path:`reports/harness/${outName}-dialog.png`});
 let requests=await app.evaluate(()=>globalThis.autoRequests);check(requests.map(r=>r.operation).join(',')==='index,find-keys,index','Folder selection automatically indexes, recovers a key and retries without manual stage buttons');
 check(!await page.locator('#import-advanced').evaluate(e=>e.open)&&await page.locator('#import-inspect,#import-export,#import-motion-mode,#import-hair-scan,#import-parts-scan,#import-restore').count()===0,'Obsolete manual controls are absent from the DOM, including advanced settings');
 check(!requests.some(r=>r.operation==='export'),'Populating the list never exports its first item');
 await page.selectOption('#import-audience','creature');const creature=await page.locator('#import-character option').nth(1).getAttribute('value');await page.selectOption('#import-character',creature);await page.click('#import-load');await page.waitForFunction(()=>!document.querySelector('#game-import-dialog').open);
 requests=await app.evaluate(()=>globalThis.autoRequests);check(requests.slice(-2).map(r=>r.operation).join(',')==='inspect,export'&&requests.at(-1).options.motionMode==='preview','The load button inspects and opens the selected creature as a model-only preview');
 await page.click('#game-import');await page.selectOption('#import-audience','player');await page.selectOption('#import-character',catalog.characters.find(c=>c.audience==='player').id);
 const before=(await app.evaluate(()=>globalThis.autoRequests)).length;check(await page.locator('#import-variant').inputValue()===''&&(await app.evaluate(()=>globalThis.autoRequests)).length===before,'A class containing multiple appearances waits for an explicit model choice');
 await page.selectOption('#import-variant',a.id);await page.waitForFunction(()=>!document.querySelector('#import-load').disabled);await page.locator('#import-parts-panel').evaluate(e=>e.open=true);
 const draftCount=(await app.evaluate(()=>globalThis.autoRequests)).length;
 await page.selectOption('#import-hair-candidate',hair.id);await page.selectOption('#import-face-candidate',face.id);await page.selectOption('#import-head-candidate',head.id);
 check((await app.evaluate(()=>globalThis.autoRequests)).length===draftCount,'Model and all three part selections cause no extraction before confirmation');
 await page.click('#import-load');await page.waitForFunction(()=>!document.querySelector('#game-import-dialog').open);
 requests=await app.evaluate(()=>globalThis.autoRequests);check(requests.slice(-3).map(r=>r.operation).join(',')==='inspect,parts,export'&&requests.at(-1).options.parts.length===3,'One load request investigates and assembles all selected face/head/hair parts together');
 await app.evaluate(()=>{globalThis.autoMode='slow';});await page.click('#game-import');await page.selectOption('#import-variant',b.id);await page.click('#import-load');await page.waitForFunction(()=>!document.querySelector('#import-cancel').disabled);await page.click('#import-cancel');await page.waitForFunction(()=>!document.querySelector('#import-folder').disabled&&document.querySelector('#import-state').textContent.includes('취소'));
 check(await page.locator('#character-name').textContent()==='Automatic preview','Cancelling automatic extraction preserves the current model');
 await app.evaluate(()=>{globalThis.autoMode='ready';});await page.selectOption('#import-audience','creature');await page.selectOption('#import-character',creature);await page.click('#import-load');await page.waitForFunction(()=>!document.querySelector('#game-import-dialog').open);check((await app.evaluate(()=>globalThis.autoRequests)).at(-1).operation==='export','After cancellation a different category and model can be opened without a stale operation state');
 await page.click('#game-import');
 await app.evaluate(()=>{globalThis.autoMode='unknown';});await page.click('#import-folder');await page.waitForFunction(()=>!document.querySelector('#import-folder').disabled);check(await page.locator('#import-advanced').evaluate(e=>e.open),'Missing source version reveals a one-time exception instead of silently guessing');
 await page.selectOption('#import-audience','creature');await page.selectOption('#import-character',creature);await page.click('#import-load');await page.selectOption('#import-version','GAME_UE4_26');await page.waitForFunction(()=>!document.querySelector('#game-import-dialog').open);
 check((await app.evaluate(()=>globalThis.autoRequests)).at(-1).operation==='export','Choosing a required fallback version automatically resumes the pending model');
 await app.evaluate(()=>{globalThis.autoMode='nokey';});await page.click('#game-import');const countBefore=(await app.evaluate(()=>globalThis.autoRequests)).length;await page.click('#import-folder');await page.waitForFunction(()=>!document.querySelector('#import-folder').disabled);
 check((await app.evaluate(()=>globalThis.autoRequests)).slice(countBefore).map(r=>r.operation).join(',')==='index,find-keys'&&await page.locator('#import-advanced').evaluate(e=>e.open),'Unavailable static keys stop once and reveal recovery controls instead of retrying forever');
 if(process.env.AUTO_REMOTE_ENTRIES==='1'){const used=await app.evaluate(()=>({lookups:globalThis.autoLookups??0}));check(used.lookups>0,'Remote index: the window looks selected entries up instead of holding the whole list');}
 check(errors.length===0,'No renderer errors');await page.screenshot({path:`reports/harness/${outName}.png`});const report={status:'passed',version:pkg.version,packaged,scope:'Synthetic IPC and procedural model; tests product sequencing, not game format support',checks};await fs.writeFile(`reports/harness/${outName}.json`,JSON.stringify(report,null,2));console.log(JSON.stringify(report));
}finally{if(app)await app.close();}
