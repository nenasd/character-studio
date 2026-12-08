import {_electron as electron} from 'playwright';
import fs from 'node:fs/promises';
import path from 'node:path';
const root=process.cwd(),checks=[];let app;
const check=(value,name)=>{if(!value)throw Error(name);checks.push(name);};
const {version}=JSON.parse(await fs.readFile(path.join(root,'package.json'),'utf8'));
try{
 app=await electron.launch({executablePath:path.join(root,process.env.LAYOUT_PACKAGED?`release/${version}/win-unpacked/Character Studio.exe`:'node_modules/electron/dist/electron.exe'),args:process.env.LAYOUT_PACKAGED?[]:[path.join(root,'harness/desktop.cjs')],env:{...process.env,TEMP:path.join(root,'.cache/tmp'),TMP:path.join(root,'.cache/tmp')},timeout:60000});
 const page=await app.firstWindow();await page.waitForSelector('#sidebar-resize');
 await page.evaluate(()=>localStorage.removeItem('character-studio.left-panel-width'));await page.reload();await page.click('#sample');
 await page.evaluate(()=>{const m=document.querySelector('.motion');m.firstChild.textContent='Avatar_Female_Size01_LongCharacter_Ani_SuperLongMotionNameWithoutAnySpaces_'.repeat(5);document.querySelector('#source').textContent='VeryLongSourceIdentifierWithoutSpaces_'.repeat(20);});
 const sizes=()=>page.evaluate(()=>{const p=document.querySelector('#character-sidebar'),m=document.querySelector('.motions'),b=document.querySelector('.motion');return{panel:p.getBoundingClientRect().width,panelInner:p.clientWidth,panelScroll:p.scrollWidth,list:m.clientWidth,listScroll:m.scrollWidth,button:b.clientWidth,buttonScroll:b.scrollWidth,canvas:document.querySelector('canvas').getBoundingClientRect().width};});
 const before=await sizes();check(before.panelScroll<=before.panelInner+1&&before.listScroll<=before.list+1&&before.buttonScroll<=before.button+1,'Long identifiers wrap without horizontal overflow');
 await page.evaluate(()=>{document.querySelector('#source').textContent='Model_Source_With_A_Long_Name_'.repeat(3);});
 const separator=page.locator('#sidebar-resize'),rect=await separator.boundingBox();await page.mouse.move(rect.x+rect.width/2,rect.y+60);await page.mouse.down();await page.mouse.move(rect.x+rect.width/2+170,rect.y+60,{steps:12});await page.mouse.up();
 await page.waitForFunction(before=>document.querySelector('#character-sidebar').getBoundingClientRect().width>=before.panel+150&&document.querySelector('canvas').getBoundingClientRect().width<before.canvas,before,{timeout:5000});
 const after=await sizes();check(after.panel>=before.panel+150&&after.canvas<before.canvas,'Dragging divider resizes sidebar and viewport');
 await page.screenshot({path:path.join(root,'reports/harness/resizable-sidebar.png')});
 await page.reload();await page.click('#sample');check(Math.abs((await sizes()).panel-after.panel)<=1,'Sidebar width persists after reload');
 await separator.focus();await page.keyboard.press('ArrowLeft');check((await sizes()).panel<after.panel,'Divider supports keyboard resizing');await page.keyboard.press('Home');check((await sizes()).panel===260,'Home resets default sidebar width');
 if(process.env.LAYOUT_PACKAGED){await page.click('#library');await page.waitForSelector('#library-dialog[aria-busy="false"]');await page.selectOption('#library-game','zzz');await page.fill('#library-search','NangongYu');await page.selectOption('#library-character','NangongYu');check(await page.locator('#library-prepare').isEnabled(),'Actual NangongYu UI allows source-reference preparation');await page.screenshot({path:path.join(root,'reports/harness/nangongyu-readiness.png')});await page.click('#library-close');await page.click('#guide');check((await page.locator('#guide-dialog pre').textContent()).includes('왼쪽 패널 경계를'),'Packaged guide includes generic panel instructions');await page.locator('#guide-dialog button').click();}
 await fs.writeFile('reports/harness/layout.json',JSON.stringify({status:'passed',checks,before,after},null,2));console.log(JSON.stringify({status:'passed',checks}));
}finally{if(app)await app.close();}
