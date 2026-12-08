import { _electron as electron } from 'playwright';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
let app;
const {version}=JSON.parse(await fs.readFile(path.join(root,'package.json'),'utf8'));
try {
  app=await electron.launch({executablePath:path.join(root,`release/${version}/win-unpacked/Character Studio.exe`),args:process.env.HIT2_CHARPACK?['--character',process.env.HIT2_CHARPACK]:[],env:{...process.env,TEMP:path.join(root,'.cache/tmp'),TMP:path.join(root,'.cache/tmp')},timeout:60000});
  const page=await app.firstWindow();const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.waitForSelector('#sample');
  let actualHit2Startup=false;
  if(process.env.HIT2_CHARPACK){await page.waitForFunction(()=>document.querySelector('#character-name').textContent==='HIT2 · 여성 인간 궁수 002',null,{timeout:60000});actualHit2Startup=true;await page.waitForTimeout(300);await page.screenshot({path:path.join(root,'reports/harness/packaged-HIT2.png')});}
  await page.click('#sample');await page.waitForFunction(()=>document.querySelector('#motion-count').textContent==='모션 3개');
  await page.click('.motion');await page.click('#play');
  const bytes=[...await fs.readFile(path.join(root,'fixtures/Rig.charpack'))];
  await app.evaluate(({ipcMain},bytes)=>{ipcMain.removeHandler('choose-files');ipcMain.handle('choose-files',()=>[{name:'Rig.charpack',data:new Uint8Array(bytes)}]);},bytes);
  await page.click('#open');await page.waitForFunction(()=>document.querySelector('#character-name').textContent==='진단용 Rig');
  await page.waitForTimeout(500);
  const result=await page.evaluate(()=>({title:document.title,name:document.querySelector('#character-name').textContent,clips:document.querySelectorAll('.motion').length,canvas:!!document.querySelector('canvas'),harnessExposed:!!window.__studio}));
  if(result.harnessExposed||result.clips!==3||errors.length)throw new Error(JSON.stringify({result,errors}));
  await page.screenshot({path:path.join(root,'reports/harness/packaged.png')});
  let actualZzzStartup=false;
  if(process.env.ZZZ_CHARPACK){
    await app.close();app=null;
    app=await electron.launch({executablePath:path.join(root,`release/${version}/win-unpacked/Character Studio.exe`),args:['--character',process.env.ZZZ_CHARPACK],env:{...process.env,TEMP:path.join(root,'.cache/tmp'),TMP:path.join(root,'.cache/tmp')},timeout:60000});
    const zzz=await app.firstWindow();zzz.on('pageerror',e=>errors.push(e.message));
    await zzz.waitForFunction(()=>document.querySelector('#character-name')?.textContent==='ZZZ · 앤비',null,{timeout:60000});
    const motionCount=await zzz.locator('.motion').count();if(motionCount<=7)throw new Error('Packaged ZZZ motion inventory is still sample-limited');
    if(!await zzz.locator('#in-place').isChecked())throw new Error('ZZZ in-place profile not applied');
    await zzz.waitForTimeout(300);await zzz.screenshot({path:path.join(root,'reports/harness/packaged-ZZZ.png')});
    if(await zzz.evaluate(()=>!!window.__studio)||errors.length)throw new Error(JSON.stringify(errors));actualZzzStartup=true;
  }
  await fs.writeFile(path.join(root,'reports/harness/packaged-smoke.json'),JSON.stringify({status:'passed',...result,actualHit2Startup,actualZzzStartup,errors},null,2));
  console.log('Packaged EXE: file dialog IPC, package import, clips, render and harness isolation passed.');
}finally{if(app)await app.close();}
