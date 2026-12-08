import fs from 'node:fs/promises';import path from 'node:path';import {_electron as electron} from 'playwright';
const source=process.env.CONFIGURATION_RESULTS,indices=process.env.CONFIGURATION_PACKAGED_INDICES?.split(',').map(Number);
if(!source||!indices?.length)throw Error('Set CONFIGURATION_RESULTS and CONFIGURATION_PACKAGED_INDICES for explicit saved-source packages.');
const data=JSON.parse(await fs.readFile(source,'utf8')),{version}=JSON.parse(await fs.readFile('package.json','utf8')),results=[];
for(const index of indices){
 const row=data.results.find(r=>r.index===index);if(!row?.structuralChecksPassed)throw Error('Selected source package did not pass source checks: '+index);
 const errors=[],env={...process.env,TEMP:path.resolve('.cache/tmp'),TMP:path.resolve('.cache/tmp')};delete env.ELECTRON_RUN_AS_NODE;
 const app=await electron.launch({executablePath:path.resolve(`release/${version}/win-unpacked/Character Studio.exe`),args:['--character',path.join(row.dir,'character.charpack')],env,timeout:60000});
 try{
  const page=await app.firstWindow();page.on('pageerror',e=>errors.push(e.message));await page.waitForFunction(name=>document.querySelector('#character-name')?.textContent===name,row.name,{timeout:60000});
  const joints=await page.locator('#bone-list option').count();if(joints<3||await page.evaluate(()=>!!window.__studio)||errors.length)throw Error('Packaged source viewer check failed: '+row.name);
  await page.locator('#viewport').screenshot({path:path.join(row.dir,'packaged.png')});results.push({index,name:row.name,file:path.join(row.dir,'character.charpack'),joints,errors,status:'passed'});
 }finally{await app.close();}
}
const report={status:'passed',version,scope:'Actual production EXE opens explicitly selected fresh source packages, exposes joint controls and no harness API; no new extraction or motion validation',results};
await fs.writeFile('reports/harness/packaged-configurations.json',JSON.stringify(report,null,2));console.log(JSON.stringify(report));
