import {_electron as electron} from 'playwright';
import fs from 'node:fs/promises';
import path from 'node:path';
const root=process.cwd(),pkg=JSON.parse(await fs.readFile('package.json','utf8'));
const input=path.resolve(process.env.PARTS_CHARPACK??'.cache/extraction-jobs/zzz-Summer-default-9715c1e2-83da-47a8-b6d8-b53d9976c36a/result.charpack');
const label=process.env.PARTS_LABEL??'Summer',checks=[],errors=[];let app;
const check=(v,t)=>{if(!v)throw new Error(t);checks.push(t);};
try{
 const env={...process.env,TEMP:path.join(root,'.cache/tmp'),TMP:path.join(root,'.cache/tmp')};delete env.ELECTRON_RUN_AS_NODE;
 app=await electron.launch({executablePath:path.join(root,`release/${pkg.version}/win-unpacked/Character Studio.exe`),args:['--character',input],env,timeout:60000});
 const page=await app.firstWindow();page.on('pageerror',e=>errors.push(e.message));
 await page.waitForFunction(()=>document.querySelector('#parts-list').children.length>0,null,{timeout:120000});
 const count=await page.locator('#parts-list label').count(),motions=await page.locator('.motion').count();
 check(count>1&&motions>0,'Actual game package loads its meshes and complete motion list');
 await page.click('#parts-hide-optional');
 const state=await page.locator('#parts-list label').evaluateAll(rows=>rows.map(r=>({name:r.textContent,visible:r.querySelector('input').checked})));
 check(state.some(r=>/Weapon|Phone|FX/.test(r.name)&&!r.visible),'Floating optional weapon/phone/effect candidates can be explicitly hidden');
 check(state.filter(r=>/Body|Hair|Face/.test(r.name)&&!/Screen/.test(r.name)).every(r=>r.visible),'Body, hair and face remain selected');
 await page.locator('.motion').nth(Math.min(1,motions-1)).click();
 check(await page.locator('.motion').count()===motions&&await page.locator('#parts-list input:not(:checked)').count()>0,'Motion changes preserve display overrides and every clip');
 await page.click('#parts-reset');
 check(await page.locator('#parts-list input:checked').count()===count,'Restore returns the original package display state');
 await page.locator('#mesh-parts details summary').click();const first=page.locator('#parts-list input').first();await first.uncheck();
 check((await page.locator('#parts-count').textContent()).includes('직접 숨김 1개'),'Every individual mesh supports an explicit display override');
 await first.check();await page.click('#fit');await page.screenshot({path:`reports/harness/mesh-parts-${label}.png`});
 check(errors.length===0,'No renderer exceptions');const report={status:'passed',version:pkg.version,packaged:true,character:label,meshes:count,motions,scope:'Explicit mesh visibility mitigation; source runtime attachment behavior remains unimplemented',checks,errors};
 await fs.writeFile(`reports/harness/mesh-parts-${label}.json`,JSON.stringify(report,null,2));console.log(JSON.stringify(report));
}finally{if(app)await app.close();}
