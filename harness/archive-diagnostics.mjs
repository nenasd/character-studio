import {_electron as electron} from 'playwright';
import fs from 'node:fs/promises';import path from 'node:path';
import {writePakFixture} from './pak-fixture.mjs';
const root=process.cwd(),pkg=JSON.parse(await fs.readFile('package.json','utf8')),temp=await fs.mkdtemp(path.join(root,'.cache/import-validation/diagnostic-flow-'));
const checks=[],errors=[];let app;const check=(v,t)=>{if(!v)throw new Error(t);checks.push(t);};
try{
 const env={...process.env,TEMP:path.join(root,'.cache/tmp'),TMP:path.join(root,'.cache/tmp')};delete env.ELECTRON_RUN_AS_NODE;const packaged=process.env.IMPORT_PACKAGED==='1';
 app=await electron.launch({executablePath:path.join(root,packaged?`release/${pkg.version}/win-unpacked/Character Studio.exe`:'node_modules/electron/dist/electron.exe'),args:packaged?[]:['.'],env,timeout:60000});
 const page=await app.firstWindow();page.on('pageerror',e=>errors.push(e.message));await page.click('#game-import');await page.waitForSelector('#import-version option[value="GAME_UE4_26"]',{state:'attached'});
 async function scan(p){await page.locator('#import-source-options').evaluate(e=>e.open=true);await page.fill('#import-path',p);await page.click('#import-scan');await page.waitForFunction(p=>document.querySelector('#import-current-game').textContent===p&&!document.querySelector('#import-scan').disabled,p,{timeout:120000});}
 async function index(){await page.click('#import-index');await page.waitForFunction(()=>!document.querySelector('#import-index').disabled,null,{timeout:60000});}
 async function forget(){await page.click('#import-forget');await page.waitForFunction(()=>document.querySelector('#import-state').textContent.includes('등록을 해제'));}
 async function keyFile(file,records){await fs.writeFile(file,JSON.stringify(records));await app.evaluate(({dialog},file)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[file]});},file);await page.locator('#import-settings').evaluate(e=>e.open=true);await page.click('#import-key');await page.waitForFunction(()=>document.querySelector('#import-credentials').textContent.includes('키 파일 연결됨'));}
 const encrypted=path.join(temp,'encrypted'),credentials=await writePakFixture(encrypted,{encrypted:true});await scan(encrypted);await page.uncheck('#import-auto-key');await index();
 check(await page.locator('[data-archive-state="key-required"]').count()===1&&(await page.locator('#import-state').textContent()).includes('암호화된 디렉터리'),'Encrypted header and absent matching key receive a confirmed key-required diagnosis');
 const wrong='12'.repeat(32);await keyFile(path.join(temp,'wrong.private.json'),[{guid:credentials.guid,key:wrong}]);await index();
 check(await page.locator('[data-archive-state="key-not-accepted"]').count()===1,'A submitted but unusable key is distinguished from an absent key');
 check(!(await page.locator('#import-log').textContent()).includes(wrong),'Rejected key values are excluded from public logs');
 await keyFile(path.join(temp,'correct.private.json'),[credentials]);await index();
 check(await page.locator('[data-archive-state="mounted"]').count()===1&&(await page.locator('#import-entry').textContent()).includes('Hero'),'Correct fixture key decrypts the real native directory and exposes the package');
 check(!(await page.locator('#import-log').textContent()).includes(credentials.key)&&!(await page.locator('#import-archive-diagnostics').textContent()).includes(credentials.key),'Diagnostics expose GUID identifiers without AES key values');await forget();
 const malformed=path.join(temp,'header-failed');await fs.mkdir(malformed);const bad=Buffer.alloc(80);bad.writeUInt32LE(0x5a6f12e1,36);bad.writeInt32LE(9,40);await fs.writeFile(path.join(malformed,'invalid.pak'),bad);await scan(malformed);await index();
 check(await page.locator('[data-archive-state="header-failed"]').count()===1&&(await page.locator('#import-state').textContent()).includes('키 누락으로 확정할 수 없습니다'),'Malformed headers are not mislabeled as missing AES keys');await forget();
 const mount=path.join(temp,'mount-failed');await writePakFixture(mount,{corruptIndex:true});await scan(mount);await index();check(await page.locator('[data-archive-state="mount-failed"]').count()===1,'Unencrypted directory parsing failure is a mount failure, not a key request');await forget();
 const noAssets=path.join(temp,'no-assets');await writePakFixture(noAssets,{asset:'Notes.txt'});await scan(noAssets);await index();check(await page.locator('[data-archive-state="mounted"]').count()===1&&(await page.locator('#import-state').textContent()).includes('.uasset'),'Opened containers with no asset packages are diagnosed separately');
 await page.screenshot({path:'reports/harness/archive-diagnostics.png'});await forget();check(errors.length===0,'No renderer exceptions');const report={status:'passed',version:pkg.version,packaged,scope:'Synthetic PAK and synthetic AES credentials only; Odin was not accessed or scanned',checks,errors};await fs.writeFile('reports/harness/archive-diagnostics.json',JSON.stringify(report,null,2));console.log(JSON.stringify(report));
}finally{if(app){try{const page=await app.firstWindow();await page.evaluate(async prefix=>{for(const r of await window.desktop.importRegistered())if(r.root.startsWith(prefix))await window.desktop.importForget(r.id);},temp);}catch{}await app.close();}await fs.rm(temp,{recursive:true,force:true});}
