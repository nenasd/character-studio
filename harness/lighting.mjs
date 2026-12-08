import {_electron as electron} from 'playwright';
import fs from 'node:fs/promises';
import path from 'node:path';
const root=process.cwd(), checks=[];let app;
const check=(value,name)=>{if(!value)throw Error(name);checks.push(name);};
try{
 app=await electron.launch({executablePath:path.join(root,'node_modules/electron/dist/electron.exe'),args:[path.join(root,'harness/desktop.cjs')],env:{...process.env,TEMP:path.join(root,'.cache/tmp'),TMP:path.join(root,'.cache/tmp')},timeout:60000});
 const page=await app.firstWindow();await page.waitForFunction(()=>!!window.__studio);await page.click('#sample');await page.evaluate(()=>window.__studio.pause());
 await page.fill('#light-x','1.5');await page.fill('#light-intensity','120');await page.dispatchEvent('#light-intensity','input');
 const pixels=()=>page.evaluate(()=>{const c=document.querySelector('canvas'),g=c.getContext('webgl2');const a=new Uint8Array(c.width*c.height*4);g.readPixels(0,0,c.width,c.height,g.RGBA,g.UNSIGNED_BYTE,a);let n=0;for(let i=0;i<a.length;i+=4)n+=a[i]+a[i+1]+a[i+2];return n;});
 await page.waitForTimeout(150);const enabled=await pixels();await page.uncheck('#light-enabled');await page.waitForTimeout(150);const disabled=await pixels();check(Math.abs(enabled-disabled)>10000,'Point light changes actual rendered pixels');
 await page.check('#light-enabled');await page.click('#light-move');check((await page.evaluate(()=>window.__studio.lighting())).editing,'Move button attaches translation gizmo');
 const before=await page.evaluate(()=>window.__studio.lighting().position),bounds=await page.locator('canvas').boundingBox();
 const projection=await page.evaluate(()=>window.__studio.lightScreen());const point=v=>({x:bounds.x+(v[0]+1)*bounds.width/2,y:bounds.y+(1-v[1])*bounds.height/2});
 const origin=point(projection.origin),axis=point(projection.x),dx=axis.x-origin.x,dy=axis.y-origin.y,length=Math.hypot(dx,dy),unit={x:dx/length,y:dy/length};
 let changed=false;
 for(const offset of [45,65,85]){await page.mouse.move(origin.x+unit.x*offset,origin.y+unit.y*offset);await page.mouse.down();await page.mouse.move(origin.x+unit.x*(offset+40),origin.y+unit.y*(offset+40),{steps:12});await page.mouse.up();const after=await page.evaluate(()=>window.__studio.lighting().position);if(Math.hypot(...after.map((v,i)=>v-before[i]))>.01){changed=true;break;}}
 check(changed,'Dragging the viewport light handle moves the actual light');
 await page.click('#light-reset');const reset=await page.evaluate(()=>window.__studio.lighting());check(reset.intensity===25&&reset.position.join(',')==='1.5,2.2,2'&&!reset.editing,'Reset restores light state');
 await page.click('#guide');const guideText=await page.locator('#guide-dialog pre').textContent();check(guideText.includes('## 4. 추출 절차')&&!/[A-Z]:[\\/]/.test(guideText),'Bundled AI guide is readable and has no machine-specific drive paths');await page.locator('#guide-dialog button').click();
 await page.click('#light-move');await page.screenshot({path:path.join(root,'reports/harness/movable-light.png')});
 await fs.writeFile('reports/harness/lighting.json',JSON.stringify({status:'passed',checks,pixelDelta:Math.abs(enabled-disabled)},null,2));console.log(JSON.stringify({status:'passed',checks}));
}finally{if(app)await app.close();}
