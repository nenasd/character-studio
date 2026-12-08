import fs from 'node:fs/promises';import path from 'node:path';import {createServer} from 'node:http';
import {_electron as electron} from 'playwright';import {Group,Mesh,SphereGeometry,MeshStandardMaterial} from 'three';
import {GLTFExporter} from 'three/addons/exporters/GLTFExporter.js';import pngjs from 'pngjs';
globalThis.FileReader=class{readAsArrayBuffer(b){b.arrayBuffer().then(v=>{this.result=v;this.onloadend?.();});}readAsDataURL(b){b.arrayBuffer().then(v=>{this.result=`data:${b.type};base64,${Buffer.from(v).toString('base64')}`;this.onloadend?.();});}};
const out='reports/surface-sampling',checks=[],errors=[];await fs.mkdir(out,{recursive:true});
const root=new Group(),g=new SphereGeometry(1,40,24);g.setAttribute('uv1',g.attributes.uv.clone());for(let i=0;i<g.attributes.uv1.count;i++)g.attributes.uv1.setXY(i,.75,.5);
const material=new MeshStandardMaterial({color:0x808080,roughness:.7});root.add(new Mesh(g,material));
const base=await new GLTFExporter().parseAsync(root,{binary:false});
const image=new pngjs.PNG({width:2,height:1});image.data.set([0,0,0,255,0,255,0,255]);
base.images=[{uri:'data:image/png;base64,'+pngjs.PNG.sync.write(image).toString('base64')}];base.textures=[{source:0,sampler:0}];base.samplers=[{magFilter:9728,minFilter:9728,wrapS:33071,wrapT:33071}];base.extensionsUsed=['KHR_texture_transform'];
let bytes,app;const server=createServer((q,r)=>{r.setHeader('Access-Control-Allow-Origin','*');r.end(bytes);});await new Promise(r=>server.listen(0,'127.0.0.1',r));
const check=(v,name)=>{if(!v)throw Error(name);checks.push(name);};
try{
 const env={...process.env};delete env.ELECTRON_RUN_AS_NODE;app=await electron.launch({executablePath:path.resolve('node_modules/electron/dist/electron.exe'),args:['harness/desktop.cjs'],env});
 const page=await app.firstWindow();page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error'&&/shader|WebGL/i.test(m.text()))errors.push(m.text());});await page.waitForFunction(()=>!!window.__studio);
 const results=[];
 for(const [label,texCoord,offset] of [['uv1',1,0],['uv0',0,0],['uv1-shift',1,-.5]]){
  const doc=structuredClone(base);doc.materials[0].extras={studioSurface:{version:1,skin:{mask:{index:0,texCoord,extensions:{KHR_texture_transform:{offset:[offset,0]}}},scatterColor:[1,.15,.1],distanceCm:.2},toon:{shadow:[.15,.2,.25],light:[1,1,1]}}};bytes=Buffer.from(JSON.stringify(doc));
  await page.evaluate(async url=>{await window.__studio.load('probe.gltf',new Uint8Array(await(await fetch(url)).arrayBuffer()));window.__studio.pause();},`http://127.0.0.1:${server.address().port}`);
  await page.click('#fit');
  const result=await page.evaluate(()=>{
   const sum=()=>{window.__studio.renderOnce();const c=document.querySelector('canvas'),gl=c.getContext('webgl2'),b=new Uint8Array(c.width*c.height*4);gl.readPixels(0,0,c.width,c.height,gl.RGBA,gl.UNSIGNED_BYTE,b);let value=0;for(let i=0;i<b.length;i+=4)value+=b[i]+b[i+1]+b[i+2];return value;};
   const on=sum(),png=window.__studio.screenshot().split(',')[1];window.__studio.surfaceInfluence('skin',false);const off=sum();window.__studio.surfaceInfluence('skin',true);
   return {on,off,png,materials:window.__studio.materialDiagnostics(),shadows:window.__studio.shadows()};
  });
  await fs.writeFile(`${out}/${label}.png`,Buffer.from(result.png,'base64'));delete result.png;results.push({label,...result});
 }
 check(Math.abs(results[0].on-results[0].off)>1000,'Skin scattering and toon shader coexist on the actual GPU');
 check(Math.abs(results[0].on-results[1].on)>1000,'UV1 differs from UV0 in actual rendered mask');
 check(Math.abs(results[0].on-results[2].on)>1000,'Texture-info transform affects actual rendered mask');
 check(Math.abs(results[2].on-results[2].off)<10,'Zero mask suppresses scattering after source transform');
 await page.uncheck('#model-shadows');const noShadow=await page.evaluate(()=>{window.__studio.renderOnce();return window.__studio.screenshot();});
 await page.check('#model-shadows');const shadow=await page.evaluate(()=>{window.__studio.renderOnce();return window.__studio.screenshot();});
 check(noShadow!==shadow,'Model and floor shadows change actual rendered pixels');
 await page.uncheck('#floor-shadow');check(!(await page.evaluate(()=>window.__studio.shadows())).floor,'Floor shadow toggle applies');
 check(errors.length===0,'No shader or page errors');await fs.writeFile(`${out}/results.json`,JSON.stringify({status:'passed',scope:'Synthetic GPU counterexamples, not original game shader certification',checks,results,errors},null,2));console.log(JSON.stringify({status:'passed',checks}));
}finally{await app?.close();await new Promise(r=>server.close(r));}
