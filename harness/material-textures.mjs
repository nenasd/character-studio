import fs from 'node:fs/promises';import path from 'node:path';import assert from 'node:assert/strict';import {createServer} from 'node:http';import {_electron as electron} from 'playwright';import {unpack} from '../src/core/package.js';import pngjs from 'pngjs';
const root=process.cwd(),file=process.env.TEXTURE_PACKAGE;if(!file)throw Error('Set TEXTURE_PACKAGE to the package produced by the native import pipeline');
const bytes=await fs.readFile(file),pack=unpack(bytes);if(!pack.files.has('material-textures-audit.json'))throw Error('Source texture audit is missing');
const audit=JSON.parse(new TextDecoder().decode(pack.files.get('material-textures-audit.json'))),checks=[];let app,server;
const check=(pass,message)=>{assert.ok(pass,message);checks.push(message);};
try{
 server=createServer((req,res)=>{res.setHeader('Access-Control-Allow-Origin','*');res.end(bytes);});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const env={...process.env,TEMP:path.join(root,'.cache/tmp'),TMP:path.join(root,'.cache/tmp')};delete env.ELECTRON_RUN_AS_NODE;
 app=await electron.launch({executablePath:path.join(root,'node_modules/electron/dist/electron.exe'),args:[path.join(root,'harness/desktop.cjs')],env,timeout:60000});const page=await app.firstWindow(),errors=[];page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error'&&/shader|VALIDATE_STATUS|WebGLProgram/i.test(m.text()))errors.push(m.text());});await page.waitForFunction(()=>!!window.__studio);
 await page.evaluate(async url=>{const buffer=await(await fetch(url)).arrayBuffer();await window.__studio.load('source-textures.charpack',Array.from(new Uint8Array(buffer)));window.__studio.pause();},`http://127.0.0.1:${server.address().port}/`);
 await page.waitForTimeout(250);
 await page.evaluate(()=>window.__studio.renderOnce());
 const materials=await page.evaluate(()=>window.__studio.materialDiagnostics());
 await fs.writeFile('reports/harness/material-textures-diagnostics.json',JSON.stringify({materials,shaders:await page.evaluate(()=>window.__studio.shaderDiagnostics()),errors},null,2));
 const properties={baseColor:'map',normal:'normalMap',emissive:'emissiveMap'};let channels=0;
 for(const row of audit.materials){
  const material=materials.find(m=>m.name===row.slot);check(!!material,'Source material is rendered: '+row.slot);
  for(const [role,channel] of Object.entries(row.channels)){
   if(channel.status!=='bound')continue;channels++;const property=properties[role],texture=material.textures[property],source=material.sourceBindings[property];
   check(texture?.width>0&&texture?.height>0,'Decoded '+role+' image is loaded: '+row.slot);
   assert.equal(source.source,channel.source);assert.equal(texture.colorSpace,channel.srgb?'srgb':'');
   if(channel.width&&channel.height){assert.equal(texture.width,channel.width);assert.equal(texture.height,channel.height);}
   if(role==='normal'&&channel.normalConvention==='directx')assert.ok(material.normalScale[1]<=0);
  }
 }
 check(channels===audit.summary.boundChannels,'All audited texture connections reach actual viewer materials with source dimensions and color spaces');
 check(audit.materials.some(m=>m.channels.baseColor?.inheritanceDepth>0||m.channels.emissive?.inheritanceDepth>0),'At least one inherited original texture is resolved automatically');
 check(audit.materials.some(m=>m.unresolved.some(x=>x.reason==='channel-layout-not-established')),'Unproven packed-mask layouts are recorded rather than guessed');
 let materialAudit;
 if(pack.files.has('material-settings-audit.json')){
  materialAudit=JSON.parse(new TextDecoder().decode(pack.files.get('material-settings-audit.json')));
  const document=JSON.parse(new TextDecoder().decode(pack.files.get(pack.manifest.model)));
  for(const row of materialAudit.materials){
   const m=materials.find(m=>m.name===row.slot),applied=row.applied??{};
   if(applied.doubleSided)assert.equal(m.side,applied.doubleSided.value?2:0);
   if(applied.alphaMode)assert.equal(m.transparent,applied.alphaMode.value==='BLEND');
   if(applied.alphaCutoff)assert.ok(Math.abs(m.alphaTest-applied.alphaCutoff.value)<1e-6);
   if(applied.normalStrength)assert.ok(Math.abs(m.normalScale[0]-applied.normalStrength.value)<1e-6);
   if(applied.emissive)assert.ok(m.emissive.every((v,i)=>Math.abs(v*m.emissiveIntensity-applied.emissive.rgb[i])<1e-5));
   if(applied.skin)check(m.surface?.skin?.profileSource===applied.skin.profile&&m.skinMap?.width===applied.skin.width&&m.surfaceCompiled,'Original skin profile, region mask and lighting shader are loaded: '+row.slot);
   if(applied.hair)check(!!m.surface?.hair&&m.strandMap?.width>0&&m.surfaceCompiled&&(!applied.hair.anisotropy||m.anisotropy>0),'Compiled strand coverage and directional reflection are loaded: '+row.slot);
   if(applied.metallicRoughness){
    assert.ok(m.textures.metalnessMap&&m.textures.roughnessMap);assert.equal(m.textures.metalnessMap.colorSpace,'');
    if(applied.metallicRoughness.roughness)check(m.roughness===1&&m.textures.roughnessMap.colorSpace===''&&m.textures.roughnessMap.width===applied.metallicRoughness.width&&m.textures.roughnessMap.height===applied.metallicRoughness.height&&m.sourceBindings.roughnessMap.evidence===row.inputs.Roughness.evidence,'Recovered roughness reaches the actual viewer map, dimensions and linear color space: '+row.slot);
    const expression=row.inputs.Metallic.expression;
    if(expression.kind==='swizzle'&&expression.channels.length===1&&expression.a.kind==='texture'&&!expression.a.ref.srgb){
     const input=pngjs.PNG.sync.read(await fs.readFile(expression.a.ref.file));const material=document.materials.find(m=>m.name===row.slot),texture=document.textures[material.pbrMetallicRoughness.metallicRoughnessTexture.index],output=pngjs.PNG.sync.read(Buffer.from(pack.files.get(document.images[texture.source].uri)));
     for(const i of [0,Math.floor(input.width*input.height/2),input.width*input.height-1])assert.equal(output.data[i*4+2],input.data[i*4+'rgba'.indexOf(expression.channels)]);
     check(true,'Baked metallic pixels match the original input channel: '+row.slot);
    }
   }
  }
  check(materialAudit.summary.appliedSettings>0,'Original render state and material parameters reach the actual loaded materials');
 }
 if(pack.manifest.animations.length){await page.evaluate(()=>{window.__studio.selectClip(0);window.__studio.pause();window.__studio.seek(.5);});check((await page.evaluate(()=>window.__studio.snapshot())).clips.length>0,'Source animation still plays with the new materials');}
 await page.waitForTimeout(150);check((await page.evaluate(()=>window.__studio.shaderDiagnostics())).every(p=>p.runnable),'All real WebGL shader programs compile');await page.screenshot({path:'reports/harness/material-textures.png'});check(errors.length===0,'No renderer exceptions');
 if(process.env.TEXTURES_PACKAGED==='1'){
  await app.close();app=null;const {version}=JSON.parse(await fs.readFile('package.json','utf8'));
  app=await electron.launch({executablePath:path.join(root,`release/${version}/win-unpacked/Character Studio.exe`),args:['--character',path.resolve(file)],env,timeout:60000});const page=await app.firstWindow();page.on('pageerror',e=>errors.push(e.message));await page.waitForFunction(name=>document.querySelector('#character-name')?.textContent===name,pack.manifest.character.name,{timeout:60000});
  check(!await page.evaluate(()=>!!window.__studio),'Normal packaged window exposes no harness bridge');check(await page.locator('.motion').count()===pack.manifest.animations.length,'Packaged app loads the unchanged pipeline package and clips');await page.screenshot({path:'reports/harness/material-textures-packaged.png'});check(errors.length===0,'Packaged renderer has no exceptions');
 }
 const result={status:'passed',scope:'Native import-pipeline package through real GLTFLoader and app materials; source graph evidence and parameter aliases remain distinct; full shader and gameplay appearance are not reproduced.',packageFile:file,packaged:process.env.TEXTURES_PACKAGED==='1',summary:audit.summary,materialSummary:materialAudit?.summary,materials,checks,errors};await fs.writeFile('reports/harness/material-textures.json',JSON.stringify(result,null,2));console.log(JSON.stringify({status:result.status,summary:result.summary,materialSummary:result.materialSummary,materials:materials.length,checks:checks.length,packaged:result.packaged,errors}));
}finally{if(app)await app.close();if(server)await new Promise(resolve=>server.close(resolve));}
