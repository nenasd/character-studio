import fs from 'node:fs/promises';import path from 'node:path';import {_electron as electron} from 'playwright';
const root=process.cwd(),{version}=JSON.parse(await fs.readFile('package.json','utf8')),cfg=JSON.parse(await fs.readFile('.cache/model-discovery/hit2-index/request.private.json','utf8')),checks=[],errors=[];let app;
const check=(v,m)=>{if(!v)throw Error(m);checks.push(m);};
try{
 const env={...process.env,TEMP:path.join(root,'.cache/tmp'),TMP:path.join(root,'.cache/tmp')};delete env.ELECTRON_RUN_AS_NODE;
 app=await electron.launch({executablePath:path.join(root,`release/${version}/win-unpacked/Character Studio.exe`),args:[],env,timeout:60000});const page=await app.firstWindow();page.on('pageerror',e=>errors.push(e.message));
 // Only the existing credential chooser is automated; no index/export service is replaced.
 await app.evaluate(({dialog},file)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[file]});},cfg.keyFile);
 const connected=await page.evaluate(async source=>window.desktop.importPath(source),cfg.root);await page.evaluate(async id=>window.desktop.importCredential(id,'keyFile'),connected.id);
 await page.click('#game-import');await page.locator('#import-source-options').evaluate(e=>e.open=true);await page.fill('#import-path',cfg.root);await page.click('#import-scan');
 await page.waitForFunction(()=>!document.querySelector('#import-folder').disabled,null,{timeout:180000});
 if(await page.locator('#import-version').inputValue()!==cfg.version){await page.selectOption('#import-version',cfg.version);await page.waitForFunction(()=>!document.querySelector('#import-folder').disabled,null,{timeout:180000});}
 check(!await page.locator('#import-state').evaluate(e=>e.classList.contains('error')),'Folder scan completes through actual application backend');
 await page.selectOption('#import-audience','player');const kk=await page.locator('#import-character option').evaluateAll(options=>options.find(o=>o.textContent.startsWith('KK ·'))?.value);check(!!kk,'KK discovered without library preset selection');
 const selected=[];
 for(const label of ['KK_003_A_Staff','KK_003_B_Staff','KK_Staff_Grade6_1']){
  if(selected.length)await page.click('#game-import');await page.selectOption('#import-character',kk);
  const value=await page.locator('#import-variant option').evaluateAll((options,label)=>options.find(o=>o.textContent.includes(label)&&!o.textContent.includes('Classic'))?.value,label);check(!!value,label+' is listed');selected.push(value);await page.selectOption('#import-variant',value);await page.waitForFunction(()=>!document.querySelector('#import-load').disabled,null,{timeout:60000});await page.click('#import-load');
  await page.waitForFunction(()=>!document.querySelector('#game-import-dialog').open||document.querySelector('#import-state').classList.contains('error'),null,{timeout:180000});
  if(await page.locator('#game-import-dialog').evaluate(e=>e.open))throw Error(await page.locator('#import-state').textContent());
  check((await page.locator('#character-name').textContent()).includes(label),label+' loads automatically with no attachment choices');check(await page.locator('#bone-list option').count()>140,'Original independent part skeletons are retained');await page.screenshot({path:`reports/harness/native-connection-${label}.png`});
 }
 check(new Set(selected).size===3,'Source configuration identities preserved');check(await page.locator('#load-model-motions').isEnabled(),'Current source model supports separate motion loading');await page.click('#load-model-motions');
 await page.waitForFunction(()=>document.querySelector('#motion-count').textContent!=='모션 0개'||document.querySelector('#model-motion-status').textContent.includes('실패'),null,{timeout:900000});
 const clips=await page.locator('.motion').count();check(clips>0,'Actual source motions appended');const walk=page.locator('.motion').filter({hasText:/Staff.*(walk|move|run)/i}).first();if(await walk.count())await walk.click();else await page.locator('.motion').first().click();if(!(await page.locator('#play').textContent()).includes('일시정지'))await page.click('#play');const before=await page.locator('#time-label').textContent();await page.waitForTimeout(700);check((await page.locator('#time-label').textContent())!==before,'Original motion playback advances');await page.screenshot({path:'reports/harness/native-connection-motion.png'});check(!errors.length,'No renderer errors');
 await fs.writeFile('reports/source-appearances/native-ui.json',JSON.stringify({status:'passed',version,clips,checks,errors,scope:'Actual packaged HIT2 folder import, three original configurations including reported Grade6 model, automatic constructor-default resolution and source motion playback; no manual attachments'},null,2));console.log(JSON.stringify({status:'passed',clips,checks}));
}catch(e){await fs.writeFile('reports/source-appearances/native-ui.json',JSON.stringify({status:'failed',version,checks,errors,error:e.message},null,2));throw e;}finally{await app?.close();}
