import fs from 'node:fs/promises';import path from 'node:path';import {_electron as electron} from 'playwright';
const root=process.cwd(),source=process.env.SOURCE_FORMAT_GAME,model=process.env.SOURCE_FORMAT_MODEL;
if(!source||!model)throw Error('Set SOURCE_FORMAT_GAME and SOURCE_FORMAT_MODEL for an opt-in actual installation check.');
const {version}=JSON.parse(await fs.readFile('package.json','utf8'));let app;const checks=[],errors=[];let result;
const check=(v,text)=>{if(!v)throw Error(text);checks.push(text);};
try{
 const env={...process.env,TEMP:path.join(root,'.cache/tmp'),TMP:path.join(root,'.cache/tmp')};delete env.ELECTRON_RUN_AS_NODE;
 const packaged=process.env.SOURCE_FORMAT_PACKAGED==='1';app=await electron.launch({executablePath:path.join(root,packaged?`release/${version}/win-unpacked/Character Studio.exe`:'node_modules/electron/dist/electron.exe'),args:packaged?[]:['.'],env,timeout:60000});const page=await app.firstWindow();page.on('pageerror',e=>errors.push(e.message));
 await page.click('#game-import');await page.locator('#import-source-options').evaluate(e=>e.open=true);await page.fill('#import-path',source);await page.click('#import-scan');
 await page.waitForFunction(()=>document.querySelector('#import-state').classList.contains('error')||(!document.querySelector('#import-folder').disabled&&(document.querySelector('#import-entry').options.length>1||document.querySelector('#import-character').options.length>1)),null,{timeout:300000});
 check(!await page.locator('#import-state').evaluate(e=>e.classList.contains('error')),'Folder-only automatic detection returns a usable inventory; unread source counts remain separate');
 check((await page.locator('#import-catalog-detail').textContent()).includes('외형 후보'),'Large inventory exposes a separate character appearance summary');
 check(await page.locator('#import-view').inputValue()==='characters','Character appearance selection is the default for the large inventory');
 check(await page.locator('#import-audience').isVisible(),'Category selector remains visible for unclassified games');await page.selectOption('#import-audience','unknown');check(await page.locator('#import-character option').count()>1,'Unclassified characters remain accessible without guessed playable ownership');check(!await page.locator('#import-next').isVisible(),'Character tree has no page navigation');
 const baseCount=await page.locator('#import-character option').count();await page.check('#import-uncertain');check(await page.locator('#import-character option').count()>baseCount,'Uncertain skinned candidates remain accessible separately');await page.uncheck('#import-uncertain');
 await page.fill('#import-character-search',model);const character=await page.locator('#import-character option').nth(1).getAttribute('value');check(!!character,'Requested character remains searchable in grouped appearances');await page.selectOption('#import-character',character);
 if(await page.locator('#import-configuration-group').isVisible())await page.selectOption('#import-configuration-group','all');
 const selected=await page.locator('#import-variant option').evaluateAll((options,name)=>options.find(o=>o.textContent.includes(name))?.value,model);check(!!selected,'Original appearance identities remain individually selectable');await page.selectOption('#import-variant',selected);
 await page.waitForFunction(()=>!document.querySelector('#import-load').disabled,null,{timeout:60000});await page.screenshot({path:'reports/harness/character-appearance-selector.png'});
 await page.waitForFunction(()=>!document.querySelector('#import-load').disabled,null,{timeout:60000});await page.click('#import-load');
 await page.waitForFunction(()=>!document.querySelector('#game-import-dialog').open||document.querySelector('#import-state').classList.contains('error'),null,{timeout:300000});
 if(await page.locator('#game-import-dialog').evaluate(e=>e.open))throw Error(await page.locator('#import-state').textContent());
 check((await page.locator('#character-name').textContent()).includes(model),'Requested original model reaches actual viewer');check(await page.locator('#bone-list option').count()>2,'Original skeleton reaches joint controls');check(await page.locator('#load-model-motions').isEnabled(),'Viewer retains extraction provenance for separate motions');check(errors.length===0,'No renderer JavaScript errors');
 await page.screenshot({path:'reports/harness/source-format-import.png'});result={status:'passed',version,packaged,scope:'Automatic folder index, disk-backed model search, original path binding export and real viewer. Does not certify every game model or independent animations.',model,checks,errors};
}catch(error){result={status:'failed',version,model,checks,errors,error:error.message};throw error;}
finally{if(result){await fs.writeFile('reports/harness/source-format-import.json',JSON.stringify(result,null,2));console.log(JSON.stringify(result));}await app?.close();}
