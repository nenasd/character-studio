// Real coordinator + native CUE4Parse, tiny synthetic container directory only.
// No UI, game installation, user presets or running desktop instance is changed.
import fs from 'node:fs/promises';import path from 'node:path';import {createHash} from 'node:crypto';import {createRequire} from 'node:module';
import {writePakFixture} from './pak-fixture.mjs';
const require=createRequire(import.meta.url),{GameImports}=require('../desktop/game-imports.cjs'),{ImportRegistry}=require('../desktop/import-registry.cjs');
const root=process.cwd(),stamp=new Date().toISOString().replace(/[:.]/g,'-'),out=path.resolve('reports/unified-import',stamp),temp=path.resolve('.cache/import-validation','unified-core-'+stamp);await fs.mkdir(out,{recursive:true});await fs.mkdir(temp,{recursive:true});
const checksum=b=>createHash('sha256').update(b).digest('hex'),settings=['.cache/imports/registered-games.json','.cache/imports/roots.private.json','library/location.json'];
async function signatures(){return Object.fromEntries(await Promise.all(settings.map(async name=>[name,await fs.readFile(name).then(checksum,e=>{if(e.code==='ENOENT')return null;throw e;})])));}
const unityAt=process.argv.indexOf('--unity-source'),unitySource=unityAt<0?null:path.resolve(process.argv[unityAt+1]);
const before=await signatures(),report={scope:'Source GameImports and actual native reader index/cache/reader-context only. Unreal is a synthetic container directory; optional Unity is an existing sample installation. Not model assembly, ZZZ integration, UI or portable verification.',checks:[],cases:[],errors:[]};
const check=(value,label)=>{if(!value)throw Error(label);report.checks.push(label);};
async function settle(imports,job){const deadline=Date.now()+120000;while(imports.active){if(Date.now()>deadline)throw Error('Native fixture worker timeout');await new Promise(r=>setTimeout(r,100));}return imports.status(job.id);}
let imports;
try{
 const game=path.join(temp,'source');await writePakFixture(game);
 imports=new GameImports(root,process.execPath);imports.registry=new ImportRegistry(path.join(temp,'isolated-settings'));
 for(const sample of [{engine:'unreal',root:game,version:'GAME_UE4_26',reader:'cue4parse'},...(unitySource?[{engine:'unity',root:unitySource,reader:'assetstudiomod'}]:[])]){
 const source=await imports.addRoot(sample.root),job=await imports.start(source.id,'index',{engine:sample.engine,version:sample.version}),status=await settle(imports,job);
 check(status.state==='ready','Actual native worker index completes through shared coordinator');
 const index=imports.roots.get(source.id).index;
 check(index.readerBinding.id===sample.reader&&index.readerBinding.engine===sample.engine,'Native index keeps reader identity');
 check(index.sourceContext.fingerprint===imports.roots.get(source.id).probe.fingerprint,'Index retains exact source generation');
 check(sample.engine==='unreal'?index.entries.some(e=>e.source?.includes('Hero.uasset')):index.totalEntries>0||index.entries.length>0,'Original entry identities survive index normalization');
 check(index.readerPlan.inputCoverageVerified===false,'Compatibility binding does not claim complete input coverage');
 const again=await imports.start(source.id,'index',{engine:sample.engine,version:sample.version}),cached=await settle(imports,again);
 check(cached.state==='ready'&&cached.cached,'Same native result reopens through validated cache');
 check(JSON.stringify(imports.roots.get(source.id).index.readerBinding)===JSON.stringify(index.readerBinding),'Cached result preserves the same reader');
 check(JSON.stringify(await signatures())===JSON.stringify(before),'User registry and library settings remain byte-identical');
 report.cases.push({engine:sample.engine,reader:index.readerBinding,entries:index.totalEntries??index.entries.length,jobs:[{id:job.id,state:status.state,cached:status.cached},{id:again.id,state:cached.state,cached:cached.cached}]});console.log(JSON.stringify({engine:sample.engine,entries:index.totalEntries??index.entries.length,checks:report.checks.length}));
 }
 report.status='passed';
}catch(error){report.status='failed';report.errors.push(error.stack);process.exitCode=1;}
finally{
 if(imports?.active)try{await imports.cancel(imports.active.id);}catch(error){report.errors.push(error.message);report.status='failed';}
 report.settingsUnchanged=JSON.stringify(await signatures())===JSON.stringify(before);if(!report.settingsUnchanged){report.status='failed';process.exitCode=1;}
 await fs.writeFile(path.join(out,'report.json'),JSON.stringify(report,null,2));await fs.writeFile('reports/unified-import/latest.json',JSON.stringify({out,status:report.status},null,2));console.log(JSON.stringify({out,status:report.status,checks:report.checks.length,errors:report.errors}));
}
