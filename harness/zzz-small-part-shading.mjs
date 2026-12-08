/** Isolated review build. Real textures, fixed pose, one-variable shading probes. */
import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {createServer} from 'node:http';
import {build} from 'vite';
import {_electron as electron} from 'playwright';
import {PNG} from 'pngjs';
import {unpack} from '../src/core/package.js';
const out=path.resolve('reports/zzz/small-part-shading',new Date().toISOString().replace(/[:.]/g,'-'));
await fs.mkdir(out,{recursive:true});
const main=path.resolve('src/main.js'),source=await fs.readFile(main,'utf8');
const hash=b=>createHash('sha256').update(b).digest('hex');
const injection=`
function smallPartShading(name,mode,time){
 if(!['baseline','no-shadow','unlit-map','isolated'].includes(mode))throw Error('Unknown diagnostic');
 controller.seek(time);controller.playing=false;controller.root.updateMatrixWorld(true);
 const meshes=[];controller.root.traverse(n=>{if(n.isMesh)meshes.push(n);});
 const targets=meshes.filter(n=>n.name===name);if(targets.length!==1)throw Error('Ambiguous target');
 const target=targets[0],original=meshes.map(n=>({n,m:n.material,v:n.visible,r:n.receiveShadow}));
 const saved={p:camera.position.clone(),q:camera.quaternion.clone(),t:orbit.target.clone(),near:camera.near,far:camera.far};
 const boneBefore=controller.allBones.map(n=>[...n.position.toArray(),...n.quaternion.toArray(),...n.scale.toArray()]);
 const materials=[].concat(target.material),temporary=[];
 let result;
 try{
  if(target.isSkinnedMesh){target.skeleton.update();target.computeBoundingBox();}else target.geometry.computeBoundingBox();
  const bounds=(target.isSkinnedMesh?target.boundingBox:target.geometry.boundingBox).clone().applyMatrix4(target.matrixWorld),center=bounds.getCenter(new THREE.Vector3()),radius=Math.max(.001,bounds.getSize(new THREE.Vector3()).length()/2);
  const direction=saved.p.clone().sub(saved.t).normalize();camera.position.copy(center).addScaledVector(direction,radius*4);camera.lookAt(center);camera.near=Math.max(.0001,radius*.01);camera.far=Math.max(100,radius*100);camera.updateProjectionMatrix();
  if(mode==='no-shadow')for(const n of meshes)n.receiveShadow=false;
  if(mode==='isolated')for(const n of meshes)if(n!==target)n.visible=false;
  if(mode==='unlit-map'){
   const next=materials.map(m=>{const b=new THREE.MeshBasicMaterial({map:m.map,color:m.color,side:m.side,transparent:m.transparent,opacity:m.opacity,alphaTest:m.alphaTest,depthTest:m.depthTest,depthWrite:m.depthWrite});temporary.push(b);return b;});
   target.material=Array.isArray(target.material)?next:next[0];
  }
  const draws=[];for(let i=0;i<3;i++){studioRendering.render();draws.push(renderer.domElement.toDataURL('image/png').split(',')[1]);}
  result={draws,bounds:{min:bounds.min.toArray(),max:bounds.max.toArray()},materials:materials.map(m=>({name:m.name,type:m.type,transparent:m.transparent,opacity:m.opacity,alphaTest:m.alphaTest,depthWrite:m.depthWrite,side:m.side,normalMap:!!m.normalMap,metalness:m.metalness,roughness:m.roughness})),poseUnchanged:JSON.stringify(boneBefore)===JSON.stringify(controller.allBones.map(n=>[...n.position.toArray(),...n.quaternion.toArray(),...n.scale.toArray()]))};
  if(mode==='baseline'){
   const ray=new THREE.Raycaster(),occluders={},counts={sampled:0,targetRayHits:0,visible:0,blocked:0};
   for(const n of meshes)if(n.isSkinnedMesh){n.skeleton.update();n.computeBoundingSphere();}
   const positions=target.geometry.attributes.position,point=new THREE.Vector3();
   for(let i=0;i<16;i++){
    target.getVertexPosition(Math.floor((i+.5)/16*positions.count),point);point.applyMatrix4(target.matrixWorld);
    ray.set(camera.position,point.clone().sub(camera.position).normalize());counts.sampled++;
    const hits=ray.intersectObjects(meshes.filter(n=>n.visible),false),own=hits.find(h=>h.object===target);if(!own)continue;counts.targetRayHits++;
    const front=hits.find(h=>h.object!==target&&h.distance<own.distance-1e-5);
    if(front){counts.blocked++;occluders[front.object.name]=(occluders[front.object.name]??0)+1;}else counts.visible++;
   }
   result.raySamples={...counts,occluders,scope:'Sampled rays toward target vertices; exact opaque intersections, not whole-surface coverage or source-game collision.'};
  }
 }finally{
  for(const x of original){x.n.material=x.m;x.n.visible=x.v;x.n.receiveShadow=x.r;}
  for(const m of temporary)m.dispose();camera.position.copy(saved.p);camera.quaternion.copy(saved.q);orbit.target.copy(saved.t);camera.near=saved.near;camera.far=saved.far;camera.updateProjectionMatrix();
 }
 result.restored=original.every(x=>x.n.material===x.m&&x.n.visible===x.v&&x.n.receiveShadow===x.r);return result;
}
`;
const anchor="if(new URLSearchParams(location.search).get('harness')==='1') window.__studio={";
if(source.split(anchor).length!==2)throw Error('Missing unique harness boundary');
await build({configFile:false,base:'./',logLevel:'error',plugins:[{name:'small-part-only',transform(code,id){return path.resolve(id)===main?code.replace(anchor,injection+anchor+'\nsmallPartShading,'):null;}}],build:{outDir:path.join(out,'build'),emptyOutDir:false}});
const bytes=await fs.readFile('local-assets/ZZZ-Jufufu-all.charpack');
const {manifest}=unpack(bytes,{lazy:true});
const server=createServer((q,r)=>{r.setHeader('Access-Control-Allow-Origin','*');r.end(bytes);});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const report={scope:'Close-up real-material probes at the same pose/camera across modes. Camera follows target for diagnosis only. No runtime/source fidelity certification.',packageHash:hash(bytes),sourceHash:hash(source),samples:[],errors:[]};
const modes=['baseline','no-shadow','unlit-map','isolated'];
let app;
function imageDifference(a,b){const x=PNG.sync.read(a),y=PNG.sync.read(b);let pixels=0,max=0,total=0;for(let i=0;i<x.data.length;i+=4){let d=0;for(let c=0;c<3;c++)d=Math.max(d,Math.abs(x.data[i+c]-y.data[i+c]));if(d>1)pixels++;max=Math.max(max,d);total+=d;}return{pixelsOverOne:pixels,max,meanMaxChannel:total/(x.width*x.height)};}
function tile(sheet,buf,column,row){const p=PNG.sync.read(buf),side=220;for(let y=0;y<side;y++)for(let x=0;x<side;x++){const sx=Math.floor((p.width-side)/2+x),sy=Math.floor((p.height-side)/2+y),from=(sy*p.width+sx)*4,to=((row*side+y)*sheet.width+column*side+x)*4;p.data.copy(sheet.data,to,from,from+4);}}
try{
 const env={...process.env,TEMP:path.resolve('.cache/tmp'),TMP:path.resolve('.cache/tmp'),STUDIO_HARNESS_HTML:path.join(out,'build/index.html')};delete env.ELECTRON_RUN_AS_NODE;
 app=await electron.launch({executablePath:path.resolve('node_modules/electron/dist/electron.exe'),args:['harness/desktop.cjs'],env});
 const page=await app.firstWindow();page.on('pageerror',e=>report.errors.push(e.message));page.on('console',m=>{if(m.type()==='error')report.errors.push(m.text());});
 await page.waitForFunction(()=>!!window.__studio?.smallPartShading);
 await page.evaluate(async url=>{await window.__studio.load('source.charpack',new Uint8Array(await(await fetch(url)).arrayBuffer()));window.__studio.pause();window.__studio.inPlace(true);window.__studio.physics([],{enabled:false});},'http://127.0.0.1:'+server.address().port);
 const clips=await page.evaluate(()=>window.__studio.snapshot().clips);
 report.clips=clips;
 for(const category of ['idle','attack']){
  const selected=manifest.animations.find(a=>a.category===category);
  const index=clips.findIndex(c=>c.name===selected?.name);if(index<0)throw Error('Missing sample clip '+JSON.stringify(selected));
  await page.evaluate(async i=>{await window.__studio.selectClip(i);window.__studio.pause();window.__studio.seek(0);document.querySelector('#fit-all').click();},index);
  for(const name of ['Jufufu_Weapon_02_L','Jufufu_Weapon_02_R']){
   const sheet=new PNG({width:220*4,height:220*6});
   for(const [row,factor] of [0,.16,.33,.5,.66,.83].entries()){
    let baseline;
    for(const [column,mode] of modes.entries()){
     const data=await page.evaluate(a=>window.__studio.smallPartShading(a.name,a.mode,a.time),{name,mode,time:clips[index].duration*factor});
     const draws=data.draws.map(x=>Buffer.from(x,'base64'));delete data.draws;
     if(mode==='baseline')baseline=draws[0];
     tile(sheet,draws[0],column,row);
     const record={name,clip:clips[index].name,factor,mode,...data,pausedDrawsStable:draws.every(x=>hash(x)===hash(draws[0])),difference:imageDifference(baseline,draws[0])};
     report.samples.push(record);
     if(factor===0)await fs.writeFile(path.join(out,category+'-'+name+'-'+mode+'.png'),draws[0]);
    }
   }
   await fs.writeFile(path.join(out,category+'-'+name+'-sheet.png'),PNG.sync.write(sheet));
   console.log(JSON.stringify({clip:category,name,samples:report.samples.length}));
  }
 }
 report.sourceUnchanged=hash(await fs.readFile(main,'utf8'))===report.sourceHash;
 report.status=report.sourceUnchanged&&!report.errors.length&&report.samples.every(s=>s.restored&&s.poseUnchanged&&s.pausedDrawsStable)?'recorded':'failed';
 await fs.writeFile(path.join(out,'results.json'),JSON.stringify(report,null,2));
 await fs.writeFile('reports/zzz/small-part-shading/latest.json',JSON.stringify({out,status:report.status},null,2));
 console.log(JSON.stringify({out,status:report.status,errors:report.errors}));if(report.status==='failed')process.exitCode=1;
}catch(e){report.error=e.stack;await fs.writeFile(path.join(out,'results.json'),JSON.stringify(report,null,2));throw e;}
finally{await app?.close();await new Promise(r=>server.close(r));}
