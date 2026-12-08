import {_electron as electron} from 'playwright';import fs from 'node:fs/promises';import path from 'node:path';
import {writePakFixture} from './pak-fixture.mjs';import {minimalCookedPackage} from './uasset-fixture.mjs';import {writeKeyPe} from './key-fixture.mjs';
const root=process.cwd(),pkg=JSON.parse(await fs.readFile('package.json','utf8')),temp=await fs.mkdtemp(path.join(root,'.cache/import-validation/automatic-folder-')),checks=[],errors=[];let app;
const check=(v,m)=>{if(!v)throw Error(m);checks.push(m);};
try{
 const source=path.join(temp,'binary'),config=path.join(temp,'config'),absent=path.join(temp,'no-key'),unknown=path.join(temp,'unversioned');
 const payload=minimalCookedPackage(),credentials=await writePakFixture(source,{encrypted:true,payload});await writeKeyPe(path.join(source,'FixtureClient.exe'),credentials.key,{stack:true});await fs.writeFile(path.join(source,'Build.version'),JSON.stringify({MajorVersion:4,MinorVersion:26,PatchVersion:2}));
 const packaged=process.env.IMPORT_PACKAGED==='1',env={...process.env,TEMP:path.join(root,'.cache/tmp'),TMP:path.join(root,'.cache/tmp')};delete env.ELECTRON_RUN_AS_NODE;
 app=await electron.launch({executablePath:path.join(root,packaged?`release/${pkg.version}/win-unpacked/Character Studio.exe`:'node_modules/electron/dist/electron.exe'),args:packaged?[]:['.'],env,timeout:60000});
 await app.evaluate(({dialog},source)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[source]});},source);
 const page=await app.firstWindow();page.on('pageerror',e=>errors.push(e.message));await page.click('#game-import');await page.click('#import-folder');
 await page.waitForFunction(()=>!document.querySelector('#import-folder').disabled&&document.querySelector('#import-entry').textContent.includes('Hero'),null,{timeout:120000});
 check((await page.locator('#import-format-status').textContent()).includes('Unreal'),'Folder selection detects the native Unreal container automatically');
 check((await page.locator('#import-credentials').textContent()).includes('자동 연결'),'Local PE key is discovered, cryptographically validated and connected without a key dialog');
 check(await page.locator('#import-version').inputValue()==='GAME_UE4_26','Version metadata is applied without a manual choice');
 check(!await page.locator('#import-advanced').evaluate(e=>e.open)&&!await page.locator('#import-index').isVisible(),'Native directory listing completes without opening advanced stage controls');
 check(await page.locator('#import-entry').inputValue()==='','Listing a package does not automatically extract the first item');
 await page.screenshot({path:'reports/harness/automatic-folder.png'});
 const wrong=path.join(temp,'wrong.private.json');await fs.writeFile(wrong,JSON.stringify([{guid:credentials.guid,key:'33'.repeat(32)}]));
 await app.evaluate(({dialog},file)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[file]});},wrong);
 await page.locator('#import-advanced').evaluate(e=>e.open=true);await page.locator('#import-settings').evaluate(e=>e.open=true);await page.click('#import-key');
 await page.waitForFunction(()=>!document.querySelector('#import-folder').disabled&&document.querySelector('#import-entry').textContent.includes('Hero'),null,{timeout:120000});
 check((await page.locator('#import-credentials').textContent()).includes('자동 연결'),'Incorrect submitted key is automatically recovered through a fresh native PE-key validation');
 async function chooseFolder(folder){await app.evaluate(({dialog},folder)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[folder]});},folder);await page.click('#import-folder');await page.waitForFunction(()=>!document.querySelector('#import-folder').disabled,null,{timeout:120000});}
 await writePakFixture(config,{encrypted:true,payload});await fs.writeFile(path.join(config,'Build.version'),JSON.stringify({MajorVersion:4,MinorVersion:26,PatchVersion:2}));await fs.writeFile(path.join(config,'Crypto.json'),JSON.stringify({EncryptionKey:{Key:Buffer.from(credentials.key,'hex').toString('base64')}}));await chooseFolder(config);
 check((await page.locator('#import-entry').textContent()).includes('Hero')&&(await page.locator('#import-credentials').textContent()).includes('자동 연결'),'A named base64 configuration key is discovered and validated by the same automatic workflow');
 await writePakFixture(absent,{encrypted:true,payload});await fs.writeFile(path.join(absent,'Build.version'),JSON.stringify({MajorVersion:4,MinorVersion:26,PatchVersion:2}));await chooseFolder(absent);
 check(await page.locator('#import-advanced').evaluate(e=>e.open)&&await page.locator('[data-archive-state="key-required"]').count()===1,'Missing static keys preserve encrypted diagnostics and return to recovery controls');
 await writePakFixture(unknown);await chooseFolder(unknown);
 check(await page.locator('#import-version').inputValue()===''&&await page.locator('#import-version-settings').evaluate(e=>e.open)&&(await page.locator('#import-entry').textContent()).includes('Hero'),'An unversioned container lists its directory and exposes the genuine version exception');
 check(!(await page.locator('#import-log').textContent()).includes(credentials.key),'Key values are absent from the public log');check(errors.length===0,'No renderer errors');await page.screenshot({path:'reports/harness/automatic-folder.png'});
 const report={status:'passed',version:pkg.version,packaged,scope:'Native synthetic PAKs, PE and configuration keys, no-key and unversioned fixtures only; no game source scan',checks};await fs.writeFile('reports/harness/automatic-folder.json',JSON.stringify(report,null,2));console.log(JSON.stringify(report));
}finally{
 if(app){try{const page=await app.firstWindow();await page.evaluate(async source=>{for(const r of await window.desktop.importRegistered())if(r.root.startsWith(source+String.fromCharCode(92)))await window.desktop.importForget(r.id);},temp);}finally{await app.close();}}
 await fs.rm(temp,{recursive:true,force:true});
}
