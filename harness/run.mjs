import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { randomUUID, createHash } from 'node:crypto';
import { _electron as electron } from 'playwright';
import { unpack } from '../src/core/package.js';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const reportDir=path.resolve(root,process.env.STUDIO_REPORT_DIR??'reports/harness');await fs.mkdir(reportDir,{recursive:true});
const report={timestamp:new Date().toISOString(),syntheticChecks:[],gameChecks:[],requirements:[],errors:[]};
const strict=process.argv.includes('--require-games');let app;
let visualReviews={};try{visualReviews=JSON.parse(await fs.readFile(path.join(root,'reports/visual-qa.json'),'utf8'));}catch(error){if(error.code!=='ENOENT')throw error;}
const assets=new Map();
const server=createServer((req,res)=>{
  const data=assets.get(req.url);
  res.setHeader('Access-Control-Allow-Origin','*');res.setHeader('Cache-Control','no-store');
  if(!data){res.writeHead(404);res.end();return;}
  res.writeHead(200,{'Content-Type':'application/octet-stream','Content-Length':data.length});res.end(data);
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
async function loadPackage(page,name,bytes) {
  const route='/'+randomUUID();assets.set(route,bytes);
  try {
    // Stream binary over a token-scoped loopback endpoint. Numeric JSON arrays
    // for real 20MB+ character packs can exhaust the automation process heap.
    const url=`http://127.0.0.1:${server.address().port}${route}`;
    await page.evaluate(async({name,url})=>{const response=await fetch(url);if(!response.ok)throw new Error('Harness binary transport failed');await window.__studio.load(name,new Uint8Array(await response.arrayBuffer()));window.__studio.pause();},{name,url});
  } finally {assets.delete(route);}
}
function check(name,pass,detail){report.syntheticChecks.push({name,status:pass?'passed':'failed',detail});if(!pass)throw new Error(name+': '+JSON.stringify(detail));}
try {
  app=await electron.launch({executablePath:path.join(root,'node_modules/electron/dist/electron.exe'),args:[path.join(root,'harness','desktop.cjs')],env:{...process.env,TEMP:path.join(root,'.cache/tmp'),TMP:path.join(root,'.cache/tmp')},timeout:60000});
  const page=await app.firstWindow();page.on('pageerror',e=>report.errors.push(e.message));
  await page.waitForFunction(()=>!!window.__studio,{timeout:30000});
  await page.click('#sample');
  let s=await page.evaluate(()=>{window.__studio.pause();return window.__studio.snapshot();});
  check('sample UI creates skinned skeleton and 3 clips',s.bones.length>=15&&s.clips.length===3,{bones:s.bones.length,clips:s.clips.length});
  for(const name of ['Rig','DifferentSkeleton']) {
    const bytes=await fs.readFile(path.join(root,'fixtures',name+'.charpack'));
    await loadPackage(page,name+'.charpack',bytes);
    s=await page.evaluate(()=>window.__studio.snapshot());
    check(`${name}: package loading`,s.loaded&&s.engine==='fixture'&&s.clips.length===3,{engine:s.engine,bones:s.bones.length});
    for(let i=0;i<3;i++) {
      const values=await page.evaluate(i=>{const a=window.__studio;a.selectClip(i);a.pause();a.seek(0);const before=a.snapshot().bones;a.seek(.25);return{before,after:a.snapshot().bones};},i);
      const delta=values.before.reduce((sum,b,j)=>sum+b.q.reduce((s,q,k)=>s+Math.abs(q-values.after[j].q[k]),0),0);
      check(`${name}: ${['walk','attack','emote'][i]} changes bones`,delta>.01,{delta});
    }
    const speeds=await page.evaluate(()=>{const a=window.__studio;a.selectClip(0);a.pause();a.seek(0);a.setSpeed(1);a.play();const t1=a.advance(.1);a.seek(0);a.setSpeed(2);const t2=a.advance(.1);a.pause();return{t1,t2};});
    check(`${name}: 2x speed`,Math.abs(speeds.t2-2*speeds.t1)<1e-5,speeds);
    const pose=await page.evaluate(prefix=>{const a=window.__studio;a.setOffset(prefix+'_Shin_R',[50,0,0]);const saved=a.pose();a.resetPose();a.applyPose(saved);return{saved,actual:a.pose()};},name);
    check(`${name}: pose save/restore`,JSON.stringify(pose.saved)===JSON.stringify(pose.actual),{bone:Object.keys(pose.saved.bones)[0]});
    // Exercise actual DOM controls, not only the automation bridge.
    await page.selectOption('#bone-list',await page.evaluate(prefix=>{window.__studio.selectBone(prefix+'_Shin_R');return document.querySelector('#bone-list').value;},name));
    await page.fill('#rot-x','35');await page.dispatchEvent('#rot-x','input');
    const offset=await page.evaluate(()=>window.__studio.pose());
    check(`${name}: UI joint rotation`,Math.abs(offset.bones[name+'_Shin_R'][0]-Math.sin(35*Math.PI/360))<1e-5);
    const physics=await page.evaluate(prefix=>{const a=window.__studio;a.resetPose();a.selectClip(2);a.pause();a.physics([prefix+'_Hair'],{enabled:true,strength:.8});a.play();let max=0;for(let i=0;i<60;i++){a.advance(1/60);const q=a.snapshot().bones.find(b=>b.name===prefix+'_Hair').q;max=Math.max(max,Math.abs(q[2]));}a.pause();return max;},name);
    check(`${name}: secondary spring response`,physics>.0001,{quaternionDelta:physics});
  }
  await page.screenshot({path:path.join(reportDir,'studio.png')});
  const modelImage=await page.evaluate(()=>window.__studio.screenshot());await fs.writeFile(path.join(reportDir,'viewport.png'),Buffer.from(modelImage.split(',')[1],'base64'));
  const beforeBad=await page.evaluate(()=>window.__studio.snapshot().diagnostic.loads);
  const invalid=await page.evaluate(async()=>{try{await window.__studio.load('broken.charpack',[1,2,3]);return false;}catch{return true;}});
  check('invalid package shows error and preserves current model',invalid&&await page.evaluate(()=>window.__studio.snapshot().diagnostic.loads)===beforeBad);
  // Real-game gates use explicit asset paths. Fixtures never count as HIT2/ZZZ evidence.
  const configs=[{game:'HIT2',engine:'unreal',env:'HIT2_CHARPACK'},{game:'ZZZ',engine:'unity',env:'ZZZ_CHARPACK'}];
  for(const config of configs) {
    const input=process.env[config.env];
    if(!input){report.gameChecks.push({game:config.game,status:'blocked',reason:`${config.env}에 실제 추출 .charpack 경로가 필요합니다.`});continue;}
    try {
      const bytes=await fs.readFile(input),{manifest}=unpack(bytes);
      if(manifest.source.engine!==config.engine||manifest.source.game!==config.game||!manifest.source.provenance||manifest.source.synthetic===true)throw new Error('게임/엔진/추출 출처 메타데이터가 맞지 않습니다.');
      await loadPackage(page,'real.charpack',bytes);
      const s=await page.evaluate(()=>window.__studio.snapshot());
      if(!s.bones.length||!s.geometry.skinnedMeshes||!s.geometry.vertices)throw new Error('뼈대 또는 스킨 메시가 없습니다.');
      await page.evaluate(()=>{window.__studio.selectClip(-1);window.__studio.pause();});await page.waitForTimeout(100);await page.screenshot({path:path.join(reportDir,`${config.game}-rest.png`)});
      const categories={};
      for(const category of ['walk','run','attack','emote']) {
        const entry=manifest.animations?.find(a=>a.category===category);
        if(!entry){categories[category]={status:'blocked',reason:'해당 원본 모션 미제공'};continue;}
        const motionName=entry.name??entry.clip;
        const index=s.clips.findIndex(c=>c.name===motionName);
        if(index<0)throw new Error(`모션 연결 누락: ${category}`);
        const delta=await page.evaluate(i=>{const a=window.__studio;a.selectClip(i);a.pause();a.seek(0);const initial=a.snapshot().bones;a.seek(a.snapshot().clips[i].duration*.35);return a.snapshot().bones.reduce((sum,b,j)=>sum+b.q.reduce((s,q,k)=>s+Math.abs(q-initial[j].q[k]),0)+b.p.reduce((s,p,k)=>s+Math.abs(p-initial[j].p[k]),0),0);},index);
        categories[category]={status:delta>.0001?'passed':'failed',delta};
        await page.waitForTimeout(100);
        await page.screenshot({path:path.join(reportDir,`${config.game}-${category}.png`)});
      }
      const extras=await page.evaluate(()=>{const a=window.__studio;a.selectClip(0);a.pause();a.seek(0);const dt=Math.min(.05,(a.snapshot().clips[0]?.duration??.5)/10);a.setSpeed(1);a.play();const t1=a.advance(dt);a.seek(0);a.setSpeed(2);const t2=a.advance(dt);a.pause();const bone=a.snapshot().bones[0].name;a.setOffset(bone,[20,0,0]);const saved=a.pose();a.resetPose();a.applyPose(saved);const actual=a.pose();return{speedPassed:Math.abs(t2-2*t1)<1e-5,posePassed:Object.entries(saved.bones).every(([name,q])=>q.every((v,i)=>Math.abs(v-actual.bones[name][i])<1e-6))};});
      const clipChecks=await page.evaluate(()=>{const a=window.__studio;a.resetPose();return a.snapshot().clips.map((clip,i)=>{a.selectClip(i);a.pause();a.seek(clip.duration*.35);const s=a.snapshot();return{name:clip.name,finiteTransforms:s.bones.every(b=>[...b.q,...b.p].every(Number.isFinite)),normalizedRotations:s.bones.every(b=>Math.abs(Math.hypot(...b.q)-1)<.001)};});});
      if(clipChecks.some(c=>!c.finiteTransforms||!c.normalizedRotations))throw new Error('실제 클립 변환에 비정상 값이 있습니다.');
      const secondary=manifest.rig?.secondaryBones?.[0],driver=manifest.rig?.secondaryMotionDriver;
      if(secondary&&driver&&s.bones.some(b=>b.name===secondary)&&s.bones.some(b=>b.name===driver))extras.secondarySpringPassed=await page.evaluate(({secondary,driver})=>{
        const a=window.__studio,results=[];
        for(const enabled of [false,true]){a.selectClip(0);a.pause();a.seek(0);a.resetPose();a.setSpeed(1);a.physics([secondary],{enabled,strength:.8});a.play();const values=[];for(let i=0;i<60;i++){a.setOffset(driver,[0,0,Math.sin(i*.2)*10]);a.advance(1/60);values.push(a.snapshot().bones.find(b=>b.name===secondary).q);}a.pause();results.push(values);}
        let delta=0;for(let i=0;i<results[0].length;i++){const q=results[0][i],r=results[1][i],dot=Math.min(1,Math.abs(q.reduce((sum,v,k)=>sum+v*r[k],0)));delta=Math.max(delta,2*Math.acos(dot));}
        a.physics([],{enabled:false});a.resetPose();return delta>.0001;
      },{secondary,driver});
      else extras.secondarySpringStatus='blocked: missing explicit secondary bone / driver metadata';
      const automatedStatus=Object.values(categories).every(c=>c.status==='passed')&&extras.speedPassed&&extras.posePassed&&extras.secondarySpringPassed?'passed':Object.values(categories).some(c=>c.status==='failed')||!extras.speedPassed||!extras.posePassed||extras.secondarySpringPassed===false?'failed':'partial';
      const digest=createHash('sha256').update(bytes).digest('hex'),review=visualReviews[config.game];
      const visualReview=review?.assetSha256===digest?review:{status:'pending',reason:'This exact package needs rendered skin/pose review.'};
      const status=automatedStatus==='failed'||visualReview.status==='failed'?'failed':automatedStatus==='passed'&&visualReview.status==='passed'?'passed':'partial';
      report.gameChecks.push({game:config.game,status,automatedStatus,visualReview,bones:s.bones.length,geometry:s.geometry,clips:s.clips.length,clipChecks,categories,extras,input,provenance:manifest.source.provenance});
      await page.evaluate(idleName=>{const a=window.__studio;a.resetPose();const i=a.snapshot().clips.findIndex(c=>c.name===idleName);a.selectClip(i>=0?i:0);a.pause();a.seek(.25);},manifest.animations?.find(m=>m.category==='idle')?.name);
      await page.waitForTimeout(150);
      await page.screenshot({path:path.join(reportDir,config.game+'.png')});
    }catch(error){report.gameChecks.push({game:config.game,status:'failed',reason:error.message});}
  }
  const hit=report.gameChecks.find(g=>g.game==='HIT2'),zzz=report.gameChecks.find(g=>g.game==='ZZZ');
  report.requirements=[{id:'R1',status:hit?.bones?'passed':hit?.status??'blocked'},{id:'R2',status:hit?.status??'blocked'},{id:'R3',status:'passed',scope:hit?.extras?.secondarySpringPassed?'HIT2 real rig: speed, pose restore, app secondary spring verified; original game physics not implemented':'synthetic rig only; actual game gates separate; original physics not implemented'},{id:'R4',status:zzz?.status??'blocked'}];
}catch(error){report.errors.push(error.stack??error.message);}finally{if(app)await app.close();await new Promise(resolve=>server.close(resolve));}
report.status=report.errors.length||report.syntheticChecks.some(c=>c.status==='failed')||report.gameChecks.some(c=>c.status==='failed')?'failed':report.gameChecks.every(c=>c.status==='passed')?'passed':'partial';
await fs.writeFile(path.join(reportDir,'report.json'),JSON.stringify(report,null,2));
console.log(JSON.stringify({status:report.status,checks:report.syntheticChecks.length,games:report.gameChecks,errors:report.errors},null,2));
if(report.status==='failed'||strict&&report.status!=='passed')process.exitCode=1;
