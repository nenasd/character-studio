import fs from 'node:fs/promises';
import path from 'node:path';
import {createServer} from 'node:http';
import {_electron as electron} from 'playwright';
const root=process.cwd(),out='reports/render-quality',checks=[],results=[],errors=[];
await fs.mkdir(out,{recursive:true});
const helen=JSON.parse(await fs.readFile('reports/helen19-final-0.1.48-fast/results.json','utf8')).results[0];
const cases=process.env.QUALITY_CASES?JSON.parse(process.env.QUALITY_CASES):[
 ['gf2',path.join(helen.dir,'character.charpack')],
 ['odin','local-assets/Odin-Rogue-skin-hair.charpack'],
 ['hit2','local-assets/HIT2-KK-Staff-001-complete.charpack'],
 ['zzz','local-assets/ZZZ-Summer-materials.charpack']
];
let bytes,app;
const server=createServer((q,r)=>{r.setHeader('Access-Control-Allow-Origin','*');r.end(bytes);});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
function check(v,name){if(!v)throw Error(name);checks.push(name);}
try{
 const env={...process.env};delete env.ELECTRON_RUN_AS_NODE;
 app=await electron.launch({executablePath:path.join(root,'node_modules/electron/dist/electron.exe'),args:['harness/desktop.cjs'],env});
 const page=await app.firstWindow();page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error'&&/shader|WebGL/i.test(m.text()))errors.push(m.text());});
 await page.waitForFunction(()=>!!window.__studio);
 for(const [label,file] of cases){
  await page.evaluate(()=>window.__studio.closeModel());
  bytes=await fs.readFile(file);
  await page.evaluate(async url=>{await window.__studio.load('source.charpack',new Uint8Array(await(await fetch(url)).arrayBuffer()));window.__studio.pause();},`http://127.0.0.1:${server.address().port}`);
  await page.click('#fit');
  const baseline=await page.evaluate(()=>({state:window.__studio.rendering(),textures:window.__studio.textureQuality(),materials:window.__studio.materialDiagnostics(),snapshot:window.__studio.snapshot()}));
  check(baseline.snapshot.loaded,`${label}: actual viewer load`);
  check(baseline.textures.length>0&&baseline.textures.every(t=>t.anisotropy===baseline.state.maximumAnisotropy&&t.width>0&&t.height>0),`${label}: hardware sampling for all loaded textures`);
  async function capture(intensity,name){return page.evaluate(({intensity,name})=>{
   window.__studio.setRendering(intensity,1.25);window.__studio.renderOnce();
   const c=document.querySelector('canvas'),gl=c.getContext('webgl2'),pixels=new Uint8Array(c.width*c.height*4);gl.readPixels(0,0,c.width,c.height,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
   let sum=0;for(let i=0;i<pixels.length;i+=4)sum+=pixels[i]+pixels[i+1]+pixels[i+2];
   return {sum,png:window.__studio.screenshot().split(',')[1]};
  },{intensity,name});}
  const off=await capture(0,'off'),on=await capture(.45,'on');
  check(Math.abs(on.sum-off.sum)>1000,`${label}: environment affects actual rendered pixels`);
  for(const [suffix,data] of [['off',off],['on',on]])await fs.writeFile(`${out}/${label}-${suffix}.png`,Buffer.from(data.png,'base64'));
  const after=await page.evaluate(()=>({textures:window.__studio.textureQuality(),materials:window.__studio.materialDiagnostics()}));
  check(JSON.stringify(after.textures)===JSON.stringify(baseline.textures),`${label}: source texture dimensions and semantics unchanged by environment`);
  check(JSON.stringify(after.materials)===JSON.stringify(baseline.materials),`${label}: source material values unchanged by environment`);
  results.push({label,file,state:baseline.state,textures:baseline.textures,pixelDelta:on.sum-off.sum,geometry:baseline.snapshot.geometry});
  console.log(JSON.stringify({label,status:'passed',pixelDelta:on.sum-off.sum}));
 }
 await page.locator('#environment-intensity').fill('1.1');await page.dispatchEvent('#environment-intensity','input');
 await page.locator('#render-exposure').fill('0.8');await page.dispatchEvent('#render-exposure','input');
 const changed=await page.evaluate(()=>window.__studio.rendering());check(changed.intensity===1.1&&changed.exposure===.8,'UI controls affect renderer');
 await page.click('#render-reset');const reset=await page.evaluate(()=>window.__studio.rendering());check(reset.intensity===.45&&reset.exposure===1.25,'UI reset restores studio defaults');
 check(errors.length===0,'No page or WebGL shader errors');
 await fs.writeFile(`${out}/results.json`,JSON.stringify({status:'passed',scope:'Stored extraction viewer regression; no fresh extraction or game-fidelity certification',checks,results,errors},null,2));
}finally{await app?.close();await new Promise(r=>server.close(r));}
