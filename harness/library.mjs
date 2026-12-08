import { _electron as electron } from 'playwright';
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
const root=process.cwd(),{version}=JSON.parse(await fs.readFile('package.json','utf8'));
const run=path.join(root,'.cache/library-validation',crypto.randomUUID()),store=path.join(run,'store'),checks=[],errors=[];
await fs.mkdir(run,{recursive:true});await fs.mkdir('reports/harness',{recursive:true});
const modelInput=process.env.LIBRARY_MODEL||'fixtures/Rig.charpack',motionInput=process.env.LIBRARY_MOTIONS;
const source=path.join(run,'inputs');await fs.mkdir(source);const modelFile=path.join(source,'model.charpack');await fs.copyFile(modelInput,modelFile);let motionFile;if(motionInput){motionFile=path.join(source,'motions.charpack');await fs.copyFile(motionInput,motionFile);}
let app,page;
const check=(value,name)=>{if(!value)throw Error(name);checks.push(name);};
async function launch(){const env={...process.env,CHARACTER_STUDIO_LIBRARY_DIR:store,TEMP:path.join(root,'.cache/tmp'),TMP:path.join(root,'.cache/tmp')};delete env.ELECTRON_RUN_AS_NODE;app=await electron.launch({executablePath:path.join(root,process.env.LIBRARY_PACKAGED?`release/${version}/win-unpacked/Character Studio.exe`:'node_modules/electron/dist/electron.exe'),args:process.env.LIBRARY_PACKAGED?[]:['.'],env,timeout:60000});page=await app.firstWindow();page.on('pageerror',e=>errors.push(e.message));await page.waitForSelector('#library');}
async function choose(file,button){const bytes=(await fs.readFile(file)).toString('base64');await app.evaluate(({ipcMain},bytes)=>{ipcMain.removeHandler('choose-files');ipcMain.handle('choose-files',()=>[{name:'input.charpack',data:new Uint8Array(Buffer.from(bytes,'base64'))}]);},bytes);await page.click(button);await page.waitForFunction(()=>document.querySelector('#loading').classList.contains('hidden'));}
async function library(){await page.click('#library');await page.waitForFunction(()=>!document.querySelector('#library-refresh').disabled);}
async function save(){await page.click('#library-save-current');await page.waitForFunction(()=>document.querySelector('#library-state').textContent.startsWith('저장 완료')||document.querySelector('#library-state').classList.contains('error'),null,{timeout:120000});check((await page.locator('#library-state').textContent()).startsWith('저장 완료'),'Save completes');}
const clips=async()=>parseInt((await page.locator('#motion-count').textContent()).match(/\d+/)[0]);
try{
 await launch();await library();check(await page.locator('#library-saved option').count()===0,'Empty store contains no game presets');await page.click('#library-close');await choose(modelFile,'#open');check(await page.locator('#bone-list option').count()>0,'Original extracted skeleton loaded');const baseClips=await clips();
 await library();await page.fill('#library-save-name','Offline model');await page.fill('#library-save-game','Validation');await save();const id=await page.locator('#library-saved').inputValue(),first=JSON.parse(await fs.readFile(path.join(store,id,'entry.json'),'utf8'));
 await page.click('#library-close');if(motionFile)await choose(motionFile,'#add-motion');const expected=await clips();if(motionFile)check(expected>baseClips,'Separate original motions appended');await library();await page.fill('#library-save-name','Offline model');await save();check(await page.locator('#library-saved option').count()===1,'Updating current model keeps one saved entry');
 const updated=JSON.parse(await fs.readFile(path.join(store,id,'entry.json'),'utf8'));check(first.model.hash===updated.model.hash,'Unchanged model bundle retained');check((await fs.readdir(path.join(store,id,'content'))).length===(motionFile?2:1),'Model geometry not duplicated when saving added motions');
 await page.screenshot({path:'reports/harness/saved-library-dialog.png'});await app.close();app=null;
 // Delete only the harness-owned input copies; the installed game and extraction jobs are untouched.
 const resolved=path.resolve(source);if(!resolved.startsWith(path.resolve(run)+path.sep))throw Error('Unsafe test cleanup');await fs.rm(resolved,{recursive:true});
 await launch();await app.evaluate(({ipcMain})=>{globalThis.librarySourceCalls=0;for(const name of ['choose-files','game-import-start','game-import-catalog','game-import-roots','game-import-motion-source','game-import-folder','game-import-path','game-import-status']){ipcMain.removeHandler(name);ipcMain.handle(name,()=>{globalThis.librarySourceCalls++;throw Error('Original source is unavailable in offline test');});}});
 await library();check(await page.locator('#library-saved option').count()===1,'Restart lists only saved model');await page.click('#library-open-saved');await page.waitForFunction(()=>!document.querySelector('#library-dialog').open||document.querySelector('#library-state').classList.contains('error'),null,{timeout:180000});check(!await page.locator('#library-dialog').evaluate(e=>e.open),'Offline model and motions reopen');check(await page.locator('#character-name').textContent()==='Offline model','Saved display name restored');check(await clips()===expected,'All saved motions restored');check(await page.locator('#load-model-motions').isDisabled(),'Offline entry does not depend on old extraction job');
 if(expected){
  const preferred=page.locator('.motion').filter({hasText:process.env.LIBRARY_CLIP??/Staff.*(walk|move|run)/i}).first(),chosen=await preferred.count()?preferred:page.locator('.motion').first();
  const requested=await chosen.evaluate(e=>({index:e.dataset.index,name:e.firstChild.textContent}));await chosen.click();
  await page.waitForFunction(({index,name})=>!document.querySelector('#timeline').disabled&&!document.querySelector('#play').disabled&&document.querySelector('#clip-name').textContent===name&&document.querySelector('.motion.active')?.dataset.index===index,requested,{timeout:120000});
  if(!(await page.locator('#play').textContent()).includes('일시정지'))await page.click('#play');
  const before=await page.locator('#time-label').textContent();await page.waitForFunction(before=>document.querySelector('#time-label').textContent!==before,before,{timeout:10000});check(before!==await page.locator('#time-label').textContent(),'Saved original animation playback advances');
 }
 await page.click('#fit');
 await page.screenshot({path:'reports/harness/saved-library-offline.png'});
 if(motionFile){
 // Reload only the base from its saved payload through normal file input, then add library motions.
 const payload=await fs.readFile(path.join(store,id,'content',first.model.hash,first.model.files[0].name));await app.evaluate(({ipcMain},bytes)=>{ipcMain.removeHandler('choose-files');ipcMain.handle('choose-files',()=>[{name:'base.charpack',data:new Uint8Array(Buffer.from(bytes,'base64'))}]);},payload.toString('base64'));await page.click('#open');await page.waitForFunction(()=>document.querySelector('#loading').classList.contains('hidden'));const title=await page.locator('#character-name').textContent();await library();await page.click('#library-add-motions');await page.waitForFunction(()=>!document.querySelector('#library-refresh').disabled,null,{timeout:180000});check(await clips()===expected,'Saved motions can be added without replacing current model');check(await page.locator('#character-name').textContent()===title,'Motion-only addition preserves current character');}
 check(await app.evaluate(()=>globalThis.librarySourceCalls)===0,'No source scan or extraction invoked');check(errors.length===0,'No renderer errors');await fs.writeFile('reports/harness/saved-library.json',JSON.stringify({status:'passed',version,modelInput,motionInput,store,baseClips,motions:expected,bytes:updated.bytes,checks,errors},null,2));console.log(JSON.stringify({status:'passed',checks:checks.length,motions:expected,bytes:updated.bytes}));
}finally{if(app)await app.close();}
