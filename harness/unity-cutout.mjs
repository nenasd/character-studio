// Entirely synthetic source evidence: exercises the common converter and GPU viewer.
// No game files, character identities, shader hashes, or register exceptions are used.
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {deflateSync} from 'node:zlib';
import {createServer} from 'node:http';
import * as THREE from 'three';
import {GLTFExporter} from 'three/addons/exporters/GLTFExporter.js';
import {zipSync,strToU8} from 'fflate';
import pngjs from 'pngjs';
import {_electron as electron} from 'playwright';
import {applyUnityMaterials} from '../tools/unity-materials.mjs';

const root=process.cwd(),folder=path.join(root,'.cache/unity-cutout-fixture'),reports=path.join(root,'reports/harness');
await fs.mkdir(folder,{recursive:true});await fs.mkdir(reports,{recursive:true});
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const png=(rgba)=>{const image=new pngjs.PNG({width:2,height:1});image.data.set(rgba);return pngjs.PNG.sync.write(image);};
const originalBase=png([210,60,35,255,30,175,225,255]);
// All alpha bytes are opaque; only red stores coverage. Other channels disagree.
const originalMask=png([0,255,255,255,255,0,0,255]);
await fs.writeFile(path.join(folder,'original-base.png'),originalBase);
await fs.writeFile(path.join(folder,'original-mask.png'),originalMask);
globalThis.FileReader=class {
 readAsArrayBuffer(blob){blob.arrayBuffer().then(b=>{this.result=b;this.onloadend?.();});}
 readAsDataURL(blob){blob.arrayBuffer().then(b=>{this.result=`data:${blob.type};base64,${Buffer.from(b).toString('base64')}`;this.onloadend?.();});}
};
const scene=new THREE.Scene(),material=new THREE.MeshStandardMaterial({name:'SyntheticCutout',metalness:0,roughness:.8,side:THREE.DoubleSide});
const mesh=new THREE.Mesh(new THREE.PlaneGeometry(2,2),material);mesh.name='OriginalSyntheticPlane';scene.add(mesh);
const doc=await new GLTFExporter().parseAsync(scene,{binary:false});
const shaderId=hash('Explicitly synthetic Unity cutout shader'),binding='synthetic-texture-binding';
const assembly=`// TEXCOORD 0 xyzw 0 NONE float xyzw
// SV_Target 0 xyzw 0 TARGET float xyzw
ps_5_0
dcl_resource_texture2d (float,float,float,float) t7
dcl_sampler s0, mode_default
dcl_input_ps linear v0.xyzw
dcl_output o0.xyzw
dcl_temps 2
sample_indexable(texture2d)(float,float,float,float) r0.xyzw, v0.xyxx, t7.xyzw, s0
lt r1.x, r0.x, l(0.500000)
discard_nz r1.x
mov o0.xyzw, l(1.000000, 1.000000, 1.000000, 1.000000)
ret
`;
const programs=[0,1].map(i=>{const text=assembly.replace('ret',`mov r1.y, l(${i+1}.000000)\nret`);return {sha256:hash(text),assembly:text,binding,variants:[{pass:'SyntheticColor',passId:'0/0',keywords:[`SYNTHETIC_VARIANT_${i}`],localKeywords:[]}]};});
const evidence={schemaVersion:2,sha256:shaderId,shaderSource:{fixture:'original-procedural-synthetic'},allCandidatesVisited:true,failures:[],properties:{},bindings:{[binding]:{names:['CoverageTex'],parameters:{m_ConstantBuffers:[],m_ConstantBufferBindings:[],m_TextureParams:[{m_NameIndex:0,m_Index:7,m_Dim:2}]}}},programs};
const decoded=Buffer.from(JSON.stringify(evidence)),envelope={encoding:'zlib-base64',decodedBytes:decoded.length,sha256:hash(decoded),payload:deflateSync(decoded).toString('base64')};
await fs.writeFile(path.join(folder,'synthetic-shader.json'),JSON.stringify(envelope));
const field=val=>({val,name:'<noninit>'});
const state={id:'0/0',name:'SyntheticColor',tags:{LightMode:'ForwardBase'},culling:field(0),zWrite:field(1),alphaToMask:field(0),blend:[{srcBlend:field(1),destBlend:field(0),blendOp:field(0),srcBlendAlpha:field(1),destBlendAlpha:field(0),blendOpAlpha:field(0),colMask:field(15)}]};
const reference=(parameter,file,id)=>({parameter,file,source:{fixture:'original-synthetic',pathId:id},referencePresent:true,width:2,height:1,scale:[1,1],offset:[0,0]});
const snapshot={schemaVersion:1,engine:'unity',materials:[{slot:material.name,source:{fixture:'original-synthetic-material'},floats:{},ints:{},colors:{},keywords:{status:'verified',values:[]},textures:[reference('_MainTex','original-base.png','base'),reference('CoverageTex','original-mask.png','mask')],shader:{name:'Synthetic/ArbitraryChannelCutout',compiled:{status:'available',file:'synthetic-shader.json',sha256:shaderId,passStates:[state]}}}]};
const audit=await applyUnityMaterials(doc,snapshot,folder),converted=doc.materials.find(m=>m.name===material.name);
assert.equal(converted.alphaMode,'MASK',JSON.stringify(audit));assert.equal(converted.alphaCutoff,.5);
assert.equal(audit.materials[0].applied.compiledOpacity.evidence,'source-discard-predicate-consensus');
const image=doc.images[doc.textures[converted.pbrMetallicRoughness.baseColorTexture.index].source];
const baked=pngjs.PNG.sync.read(await fs.readFile(path.join(folder,image.uri)));
assert.equal(baked.width,2);assert.equal(baked.height,1);assert.deepEqual([baked.data[3],baked.data[7]],[0,255]);
const basePixels=pngjs.PNG.sync.read(originalBase).data;
for(let i=0;i<2;i++)for(let c=0;c<3;c++)assert.equal(baked.data[i*4+c],basePixels[i*4+c],'Opacity baking must preserve unrelated original base RGB');
await fs.writeFile(path.join(folder,'unity-material-source.json'),JSON.stringify(snapshot,null,2));
await fs.writeFile(path.join(folder,'unity-material-audit.json'),JSON.stringify(audit,null,2));
await fs.writeFile(path.join(folder,'converted.gltf'),JSON.stringify(doc));
const opaque=structuredClone(doc),opaqueMat=opaque.materials.find(m=>m.name===material.name);
opaqueMat.alphaMode='OPAQUE';delete opaqueMat.alphaCutoff;
opaqueMat.pbrMetallicRoughness.baseColorTexture={index:opaque.textures.findIndex(t=>opaque.images[t.source].uri==='original-base.png')};
const packages={};
for(const [label,model] of [['converted',doc],['opaque',opaque]]){
 const manifest={version:1,character:{id:`synthetic-unity-cutout-${label}`,name:'Synthetic Unity cutout diagnostics'},source:{engine:'fixture',game:'Synthetic diagnostics',provenance:'Original procedural plane and two-pixel textures; fabricated shader evidence, not extracted game assets'},model:'model.gltf',animations:[]};
 const files={'manifest.json':strToU8(JSON.stringify(manifest)),'model.gltf':strToU8(JSON.stringify(model))};
 for(const entry of model.images??[])if(entry.uri&&!entry.uri.startsWith('data:'))files[entry.uri]=new Uint8Array(await fs.readFile(path.join(folder,entry.uri)));
 packages[label]=zipSync(files);await fs.writeFile(path.join(folder,`${label}.charpack`),packages[label]);
}
const pixels=data=>pngjs.PNG.sync.read(Buffer.from(data.split(',')[1],'base64')).data;
function difference(a,b){let count=0,sum=0;assert.equal(a.length,b.length);for(let i=0;i<a.length;i+=4){let d=0;for(let c=0;c<3;c++)d+=Math.abs(a[i+c]-b[i+c]);if(d){count++;sum+=d;}}return {pixels:count,totalRgbDifference:sum};}
let app,server;
try{
 server=createServer((req,res)=>{const label=req.url?.includes('opaque')?'opaque':'converted';res.setHeader('Access-Control-Allow-Origin','*');res.end(packages[label]);});await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const env={...process.env};delete env.ELECTRON_RUN_AS_NODE;
 app=await electron.launch({executablePath:path.join(root,'node_modules/electron/dist/electron.exe'),args:[path.join(root,'harness/desktop.cjs')],env});
 const page=await app.firstWindow(),errors=[];page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error'&&/shader|WebGLProgram/i.test(m.text()))errors.push(m.text());});await page.waitForFunction(()=>!!window.__studio);
 async function load(label){await page.evaluate(async({url,label})=>{await window.__studio.load(`synthetic-${label}.charpack`,Array.from(new Uint8Array(await(await fetch(url)).arrayBuffer())));window.__studio.pause();document.querySelector('#fit').click();window.__studio.renderOnce();},{url:`http://127.0.0.1:${server.address().port}/${label}`,label});return page.evaluate(()=>{window.__studio.renderOnce();return {image:window.__studio.screenshot(),materials:window.__studio.materialDiagnostics(),shaders:window.__studio.shaderDiagnostics()};});}
 const masked=await load('converted'),unchanged=await page.evaluate(()=>{window.__studio.renderOnce();return window.__studio.screenshot();});
 await page.screenshot({path:path.join(reports,'unity-cutout.png')});
 const baselineDifference=difference(pixels(masked.image),pixels(unchanged));assert.equal(baselineDifference.pixels,0,'Unchanged rendered frames must be stable');
 const solid=await load('opaque'),changed=difference(pixels(masked.image),pixels(solid.image));
 const actual=masked.materials.find(m=>m.name==='SyntheticCutout');assert.ok(actual);assert.equal(actual.alphaTest,.5);assert.equal(actual.transparent,false);
 assert.equal(solid.materials.find(m=>m.name==='SyntheticCutout').alphaTest,0);assert.ok(changed.pixels>100,'Recovered cutout must change actual rendered coverage');
 const shaders=[...masked.shaders,...solid.shaders];assert.ok(shaders.length>0);assert.ok(shaders.every(p=>p.runnable));assert.deepEqual(errors,[]);
 const result={status:'passed',scope:'Entirely synthetic evidence tests common source shader discard recovery, original red-channel mask baking, package loading and actual GPU cutout; no game shader reproduction claim.',fixtureFolder:folder,programHashes:programs.map(p=>p.sha256),bakedAlpha:[baked.data[3],baked.data[7]],originalRgbPreserved:true,baselineDifference,cutoutDifference:changed,materials:masked.materials,shaders,errors,audit};
 await fs.writeFile(path.join(reports,'unity-cutout.json'),JSON.stringify(result,null,2));console.log(JSON.stringify({status:result.status,baselineDifference,cutoutDifference:changed,alphaTest:actual.alphaTest,transparent:actual.transparent,errors:errors.length}));
}finally{if(app)await app.close();if(server)await new Promise(r=>server.close(r));}
