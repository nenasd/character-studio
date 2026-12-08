import { _electron as electron } from 'playwright';
import fs from 'node:fs/promises';
import path from 'node:path';
const root=process.cwd(), pkg=JSON.parse(await fs.readFile('package.json','utf8'));
const temp=await fs.mkdtemp(path.join(root,'.cache/import-validation/no-presets-'));
const workspace=path.join(temp,'workspace'),source=path.join(temp,'game');
let app;const checks=[];
const check=(value,label)=>{if(!value)throw new Error(label);checks.push(label);};
try{
  await fs.mkdir(path.join(workspace,'tools'),{recursive:true});await fs.mkdir(path.join(workspace,'desktop'));await fs.mkdir(source);
  // No preset catalogs or extraction backend: this fixture verifies source probing only.
  for(const file of ['package.json','tools/extract-game.mjs','desktop/extractor-backends.cjs'])await fs.writeFile(path.join(workspace,file),'');
  await fs.writeFile(path.join(source,'source.bundle'),'UnityFS\0fixture-source-header');
  const env={...process.env,CHARACTER_STUDIO_WORKSPACE:workspace,TEMP:path.join(root,'.cache/tmp'),TMP:path.join(root,'.cache/tmp')};delete env.ELECTRON_RUN_AS_NODE;
  app=await electron.launch({executablePath:path.join(root,`release/${pkg.version}/win-unpacked/Character Studio.exe`),args:[],env,timeout:60000});
  const page=await app.firstWindow();const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.click('#game-import');await page.locator('#import-source-options').evaluate(e=>e.open=true);await page.fill('#import-path',source);await page.click('#import-scan');
  await page.waitForFunction(()=>document.querySelector('#import-state').textContent.includes('분석 완료')&&!document.querySelector('#import-scan').disabled);
  check((await page.locator('#import-format-status').textContent()).includes('자동 감지: Unity') && await page.locator('#import-engine').inputValue()==='','Signature probing uses automatic Unity format without preset catalogs');
  check(!await page.locator('#import-format-settings').evaluate(e=>e.open),'Recognized engine hides the manual selection in a collapsed setting');
  check(await page.locator('#import-version-label').isHidden() && await page.locator('#import-index').isEnabled(),'Unity indexing needs no manual format or version choice');
  await page.click('#import-format-settings summary');await page.selectOption('#import-engine','unreal');
  check(await page.locator('#import-version-settings').isVisible() && await page.locator('#import-index').isEnabled(),'Unreal can investigate container directories before choosing an engine version');
  await page.selectOption('#import-engine','');
  check((await page.locator('#import-format-status').textContent()).includes('자동 감지: Unity') && await page.locator('#import-index').isEnabled(),'Returning to automatic restores the detected engine');
  check((await page.locator('#import-evidence').textContent()).includes('Unity 번들 1개'),'Scan shows actual signature evidence');
  check(await fs.readFile(path.join(workspace,'.cache/imports/registered-games.json'),'utf8').then(t=>t.includes('game')),'Game registration is written to the selected catalog-free workspace');
  await page.screenshot({path:'reports/harness/path-scan-no-presets.png'});
  const pak=Buffer.alloc(80);Buffer.from([0xe1,0x12,0x6f,0x5a]).copy(pak,36);pak.writeInt32LE(9,40);await fs.writeFile(path.join(source,'other.pak'),pak);
  await page.locator('#import-source-options').evaluate(e=>e.open=true);await page.click('#import-scan');await page.waitForFunction(()=>document.querySelector('#import-state').textContent.includes('분석 완료')&&!document.querySelector('#import-scan').disabled);
  check((await page.locator('#import-format-status').textContent()).includes('여러 엔진')&&await page.locator('#import-format-settings').evaluate(e=>e.open),'Mixed engine evidence requests an explicit format instead of silently choosing');
  check(await page.locator('#import-index').isDisabled(),'Mixed engine scan cannot launch indexing before selection');
  await page.selectOption('#import-engine','unity');check(await page.locator('#import-index').isEnabled(),'Explicit fallback enables a selected format for mixed content');
  await page.click('#import-forget');await page.waitForFunction(()=>document.querySelector('#import-state').textContent.includes('등록을 해제'));
  check(errors.length===0,'No renderer exceptions');
  const report={status:'passed',version:pkg.version,packaged:true,scope:'Path scanning and registration without preset catalogs; synthetic format fixture, not game extraction',checks};
  await fs.writeFile('reports/harness/path-scan.json',JSON.stringify(report,null,2));console.log(JSON.stringify(report));
}finally{if(app)await app.close();await fs.rm(temp,{recursive:true,force:true});}
