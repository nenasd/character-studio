import fs from 'node:fs/promises';
import path from 'node:path';
import {createReadStream} from 'node:fs';
import {createServer} from 'node:http';
import {_electron as electron} from 'playwright';
const root=process.cwd(),out=path.join(root,'reports/ui-redesign'),checks=[],errors=[];
await fs.mkdir(out,{recursive:true});
const check=(value,name)=>{if(!value)throw Error(name);checks.push(name);};
const model=path.join(root,'reports/florence-ssr0102/final/character.charpack');
const server=createServer((q,r)=>{r.setHeader('Access-Control-Allow-Origin','*');createReadStream(model).pipe(r);});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));let app;
try {
 const env={...process.env,TEMP:path.join(root,'.cache/tmp'),TMP:path.join(root,'.cache/tmp')};delete env.ELECTRON_RUN_AS_NODE;
 app=await electron.launch({executablePath:path.join(root,'node_modules/electron/dist/electron.exe'),args:[path.join(root,'harness/desktop.cjs')],env,timeout:60000});
 const page=await app.firstWindow();page.on('pageerror',e=>errors.push(e.message));await page.waitForFunction(()=>!!window.__studio);
 check(await page.locator('.workspace-welcome').isVisible(),'Empty workspace offers the real import and file commands');
 await page.screenshot({path:path.join(out,'empty.png')});
 await page.click('#sample');await page.waitForTimeout(150);
 check(!await page.locator('.workspace-welcome').isVisible(),'Loading a model dismisses the welcome surface');
 check(await page.locator('.motion').count()===3,'Existing fixture motions remain available');
 await page.click('#inspector-tab-pose');check(await page.locator('#bone-list').isVisible(),'Pose controls are reachable through their tab');
 const bone=await page.locator('#bone-list option').nth(1).getAttribute('value');await page.selectOption('#bone-list',bone);await page.fill('#rot-x','10');await page.dispatchEvent('#rot-x','input');await page.screenshot({path:path.join(out,'pose.png')});
 await page.click('#inspector-tab-motion');check(await page.locator('#speed').isVisible()&&await page.locator('#physics').isVisible(),'Playback and secondary motion share the motion inspector');for(const name of ['물리 흔들림 강도','키프레임 흔들림 배율'])check(await page.getByRole('slider',{name,exact:true}).count()===1,'Accessible slider name: '+name);await page.screenshot({path:path.join(out,'motion.png')});
 await page.locator('#inspector-tab-motion').focus();await page.keyboard.press('ArrowRight');check(await page.locator('#inspector-tab-display').getAttribute('aria-selected')==='true','Inspector tabs support roving keyboard focus');
 await page.fill('#motion-filter','Attack');check(await page.locator('.motion').count()===1,'Motion search still filters original clips');await page.fill('#motion-filter','');
 await page.click('#toggle-inspector');check(await page.locator('#toggle-inspector').getAttribute('aria-expanded')==='false','Inspector can be hidden');await page.click('#toggle-inspector');
 const width=await page.locator('canvas').evaluate(n=>n.getBoundingClientRect().width);await page.click('#focus-view');
 await page.waitForFunction(w=>document.querySelector('canvas').getBoundingClientRect().width>w+400,width);check(true,'Focus view gives the model both panel widths');await page.screenshot({path:path.join(out,'focus.png')});await page.click('#focus-view');
 check(await page.locator('#inspector-tab-display').isVisible(),'Focus view restores controls');
 await page.evaluate(()=>{document.querySelector('.motion').firstChild.textContent='AnExtremelyLongOriginalSourceAnimationIdentifier_'.repeat(10);});
 check(await page.locator('#character-sidebar').evaluate(n=>n.scrollWidth<=n.clientWidth+1),'Long source names do not overflow the sidebar');
 const result=await page.evaluate(async url=>window.__studio.load('source.charpack',new Uint8Array(await(await fetch(url)).arrayBuffer())),'http://127.0.0.1:'+server.address().port);
 check(result.assemblyStatus!=='failed','Previously verified real model still loads through the unchanged loader');
 check(await page.locator('#component-audit details').evaluate(n=>!n.open),'Long inspection records start collapsed');await page.locator('#component-audit summary').click();
 check(await page.locator('.audit-content').isVisible(),'Full inspection evidence can be opened');await page.locator('#component-audit summary').click();
 check(await page.locator('[data-context-group]').count()>0,'Original appearance styles remain accessible');
 const states=await page.locator('[data-context-group] option').count();check(states>=2,'Independent original styles remain selectable');
 await page.screenshot({path:path.join(out,'desktop.png')});
 await page.click('#game-import');await page.waitForSelector('#game-import-dialog[open]');
 check(await page.locator('#import-folder').isVisible()&&!await page.locator('.import-picker').isVisible(),'Import starts with source selection rather than empty model dropdowns');
 check(!await page.locator('#import-advanced').evaluate(n=>n.open),'Advanced import settings start collapsed');
 await page.screenshot({path:path.join(out,'import-empty.png')});
 await page.locator('#import-advanced summary').first().click();check(await page.locator('#import-index').isVisible(),'Source diagnostics and rescan remain accessible');await page.locator('#import-advanced summary').first().click();
 await page.evaluate(()=>{const state=document.getElementById('import-state');state.classList.add('error');state.textContent='검증용 오류 상태: 원본 파일을 읽지 못했습니다. 폴더 경로를 확인하고 다시 조사하세요.';});
 await page.screenshot({path:path.join(out,'import-error.png')});await page.click('#import-close');
 await page.click('#library');await page.waitForSelector('#library-dialog[open]');check(await page.locator('#library-save-current').isVisible()&&await page.locator('#library-saved').isVisible(),'Saved-model browsing and saving are both available');await page.screenshot({path:path.join(out,'library.png')});await page.click('#library-close');
 for(const [width,height] of [[1280,800],[1024,768],[720,800]]){
   await app.evaluate(({BrowserWindow},{width,height})=>BrowserWindow.getAllWindows()[0].setContentSize(width,height),{width,height});
   await page.waitForFunction(w=>innerWidth===w,width);
   check(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'No document overflow at '+width);
   if(width<=1000){if(await page.locator('#toggle-inspector').getAttribute('aria-expanded')==='true')await page.click('#toggle-inspector');await page.click('#toggle-inspector');check(await page.locator('#inspector-tab-display').isVisible(),'Compact settings panel opens at '+width);await page.click('#toggle-inspector');}
   await page.screenshot({path:path.join(out,'workspace-'+width+'.png')});
 }
 check(errors.length===0,'No renderer JavaScript errors');
 await fs.writeFile(path.join(out,'results.json'),JSON.stringify({status:'passed',checks,errors,scope:'Existing loaded fixture motions and one previously extracted Unity character; UI and layout only, no game scan or new export'},null,2));
 console.log(JSON.stringify({status:'passed',checks:checks.length,errors}));
}finally{await app?.close();await new Promise(resolve=>server.close(resolve));}
