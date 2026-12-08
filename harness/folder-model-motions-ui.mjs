// Actual desktop IPC, folder dialog, automatic readers, model and optional-motion
// buttons. Only folder picker and registry storage location are isolated; no
// extraction requests, inventory contents or worker results are substituted.
import fs from 'node:fs/promises';import path from 'node:path';import crypto from 'node:crypto';
import {_electron as electron} from 'playwright';
const [source,entryId,query,clipName]=process.argv.slice(2);if(!source||!entryId||!query||!clipName)throw Error('Provide installed folder, original entry ID, UI search text, and original clip name');
const workspace=process.cwd(),stamp=new Date().toISOString().replace(/[:.]/g,'-'),out=path.resolve('reports/unified-import/folder-ui',stamp),isolated=path.resolve('.cache/import-validation/folder-ui',stamp);await fs.mkdir(out,{recursive:true});
const settings=['.cache/imports/registered-games.json','.cache/imports/roots.private.json','library/location.json'];
const signatures=async()=>Object.fromEntries(await Promise.all(settings.map(async file=>[file,await fs.readFile(file).then(b=>crypto.createHash('sha256').update(b).digest('hex'),e=>{if(e.code==='ENOENT')return null;throw e;})])));
const before=await signatures(),checks=[],errors=[];let app,page,timer;
const check=(ok,message)=>{if(!ok)throw Error(message);checks.push(message);};
const report={scope:'Actual source desktop folder picker → automatic index → selected model → optional source motions; not common assembly acceptance or portable validation',source:path.resolve(source),entryId,checks,errors};
try{
 const env={...process.env,CHARACTER_STUDIO_LIBRARY_DIR:path.join(isolated,'library'),TEMP:path.resolve('.cache/tmp'),TMP:path.resolve('.cache/tmp')};delete env.ELECTRON_RUN_AS_NODE;
 app=await electron.launch({executablePath:path.resolve('node_modules/electron/dist/electron.exe'),args:['.'],env,timeout:60000});
 await app.evaluate(({BrowserWindow,dialog},{workspace,isolated,source})=>{
  const load=process.getBuiltinModule('module').createRequire(workspace+'/package.json');
  const {ImportRegistry}=load(workspace+'/desktop/import-registry.cjs');
  for(const name of ['read','write']){const original=ImportRegistry.prototype[name];ImportRegistry.prototype[name]=function(...args){this.folder=isolated+'/registry';return original.apply(this,args);};}
  const {GameImports}=load(workspace+'/desktop/game-imports.cjs'),start=GameImports.prototype.start;
  globalThis.__unifiedUiRequests=[];
  GameImports.prototype.start=async function(rootId,operation,options){globalThis.__unifiedUiImports=this;globalThis.__unifiedUiRequests.push({operation,options});return start.call(this,rootId,operation,options);};
  dialog.showOpenDialog=async()=>({canceled:false,filePaths:[source]});
  for(const window of BrowserWindow.getAllWindows()){window.webContents.setBackgroundThrottling(false);window.showInactive();}
 },{workspace,isolated,source:path.resolve(source)});
 page=await app.firstWindow();page.setDefaultTimeout(180000);page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});await page.waitForSelector('#game-import');
 check(await page.evaluate(()=>!window.__studio),'Normal desktop keeps diagnostic APIs disabled');
 timer=setInterval(async()=>{try{const state=await page.evaluate(()=>({folder:document.querySelector('#import-state')?.textContent,motions:document.querySelector('#model-motion-status')?.textContent}));console.log(JSON.stringify({stage:'ui-wait',...state}));}catch{}},15000);
 await page.click('#game-import');await page.click('#import-folder');
 await page.waitForFunction(()=>!document.querySelector('#import-folder').disabled,null,{timeout:1200000});
 check(!await page.locator('#import-state').evaluate(e=>e.classList.contains('error')),'Automatic folder investigation succeeds: '+await page.locator('#import-state').textContent());
 check(await page.locator('#import-engine').inputValue()==='','Engine format stays automatic');
 check((await page.locator('#import-format-status').textContent()).includes('Unity'),'Original signatures detect Unity');
 check(await page.locator('#import-view').inputValue()==='characters','Character tree is the default');
 await page.fill('#import-character-search',query);
 const groups=await page.locator('#import-character option').evaluateAll(options=>options.map(o=>o.value).filter(Boolean));
 let found=false;
 for(const group of groups){
  await page.selectOption('#import-character',group);
  if(await page.locator('#import-configuration-group').isVisible())await page.selectOption('#import-configuration-group','all');
  const candidates=await page.locator('#import-variant option').evaluateAll(options=>options.map(o=>o.value));
  if(!candidates.includes(entryId))continue;
  await page.selectOption('#import-variant',entryId);await page.waitForFunction(()=>!document.querySelector('#import-load').disabled);found=true;break;
 }
 check(found,'Exact original entry is reachable through the visible character/configuration tree');
 await page.screenshot({path:path.join(out,'selection.png'),timeout:30000});await page.click('#import-load');
 await page.waitForFunction(()=>!document.querySelector('#game-import-dialog').open||(!document.querySelector('#import-folder').disabled&&document.querySelector('#import-state').classList.contains('error')),null,{timeout:600000});
 check(!await page.locator('#game-import-dialog').evaluate(d=>d.open),'Selected source model opens: '+await page.locator('#import-state').textContent());
 const name=await page.locator('#character-name').textContent();check(await page.locator('#motion-count').textContent()==='모션 0개','Model-only load does not eagerly convert animations');
 check(await page.locator('#load-model-motions').isEnabled(),'Optional current-model motion button is available');
 check(!await page.locator('#load-model-motions-full').isVisible(),'Unavailable installation-wide search is not offered');
 await page.click('#load-model-motions');
 await page.waitForFunction(()=>document.querySelector('#cancel-model-motions').hidden,null,{timeout:600000});
 const note=await page.locator('#model-motion-status').textContent();check((await page.locator('.motion').count())>0,'Optional motions are added: '+note);
 check(note.includes('선택 원본 연결 범위')&&note.includes('미재현'),'Motion scope and runtime limits remain visible');
 check(await page.locator('#character-name').textContent()===name,'Adding optional motions preserves the current model');
 const clip=page.locator('.motion').filter({hasText:clipName}).first();check(await clip.count()===1,'Requested original clip is listed');await clip.click();
 await page.waitForFunction(name=>document.querySelector('#clip-name').textContent===name&&document.querySelector('#timeline').disabled===false,clipName,{timeout:120000});
 const first=await page.locator('#time-label').textContent();await page.waitForFunction(first=>document.querySelector('#time-label').textContent!==first,first);await page.click('#play');
 check(await page.locator('#clip-name').textContent()===clipName,'Actual source animation playback advances through normal controls');
 await page.locator('#timeline').evaluate(e=>{e.value=String(Number(e.max)*.5);e.dispatchEvent(new Event('input',{bubbles:true}));});await page.click('#fit');
 await page.screenshot({path:path.join(out,'motion.png'),timeout:30000});
 const operations=await app.evaluate(()=>({requests:globalThis.__unifiedUiRequests,jobs:[...globalThis.__unifiedUiImports.jobs.values()].map(j=>({id:j.id,operation:j.operation,state:j.state,jobDir:j.jobDir,cached:j.cached,sourceContext:j.result?.sourceContext,motionScope:j.result?.manifest?.extraction?.motionSourceScope,motionAssessment:j.result?.manifest?.extraction?.motionAssessment}))}));report.operations=operations;
 check(operations.requests.map(r=>r.operation).join(',')==='index,export,motions','UI uses one shared index → model → optional motions coordinator');
 const modelJob=operations.jobs.find(j=>j.operation==='export'),motionJob=operations.jobs.find(j=>j.operation==='motions');check(modelJob.sourceContext.entryId===entryId&&motionJob.sourceContext.entryId===entryId&&modelJob.sourceContext.readerBinding.id===motionJob.sourceContext.readerBinding.id,'Exact source entry and reader context survive all UI stages');
 check(errors.length===0,'No renderer errors');report.status='passed';
}catch(error){report.status='failed';report.error=error.stack;process.exitCode=1;}
finally{
 clearInterval(timer);
 if(app){try{await app.evaluate(async()=>{const imports=globalThis.__unifiedUiImports;if(imports?.active)await imports.cancel(imports.active.id);});}catch(error){errors.push(error.message);}await app.close();}
 report.settingsUnchanged=JSON.stringify(before)===JSON.stringify(await signatures());if(!report.settingsUnchanged){report.status='failed';process.exitCode=1;}
 await fs.writeFile(path.join(out,'result.json'),JSON.stringify(report,null,2));console.log(JSON.stringify({out,status:report.status,checks:checks.length,error:report.error,settingsUnchanged:report.settingsUnchanged}));
}
