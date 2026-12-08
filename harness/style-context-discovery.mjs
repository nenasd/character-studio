import fs from 'node:fs/promises';
import path from 'node:path';
import {spawn} from 'node:child_process';
const out=path.resolve(process.env.STUDIO_DISCOVERY_REPORT??'reports/style-contexts/discovery');await fs.mkdir(out,{recursive:true});
const base=JSON.parse(await fs.readFile('reports/style-contexts/sr01-5-context/request.json','utf8'));
const leaf={...JSON.parse(await fs.readFile('reports/colphne-leg/context-request.json','utf8')),sourceIndexFile:base.sourceIndexFile};
const catalog=JSON.parse(await fs.readFile(base.sourceIndexFile,'utf8'));
const disconnected=path.join(out,'disconnected-catalog.json');await fs.writeFile(disconnected,JSON.stringify({...catalog,cabs:catalog.cabs.map(c=>({...c,dependencies:[]}))}));
const checks=[];const check=(ok,name)=>{if(!ok)throw Error(name);checks.push(name)};
const results=[];
for(const [name,request,expected] of [['original-body',leaf,'resolved'],['body-with-child-weapon',base,'resolved'],['no-source-reference',{...base,sourceIndexFile:disconnected},'unresolved']]){
 const dir=path.join(out,name);await fs.mkdir(dir,{recursive:true});const file=path.join(dir,'request.json');await fs.writeFile(file,JSON.stringify({...request,output:dir}));
 const child=spawn(path.resolve('.cache/dotnet-sdk/dotnet.exe'),[path.resolve('tools/unity-worker/bin/Release/net10.0/CharacterStudio.Unity.dll'),file],{windowsHide:true,env:{...process.env,STUDIO_WORKER_MEMORY_LIMIT_BYTES:'1073741824'},stdio:['ignore','pipe','pipe']});let log='';for(const stream of [child.stdout,child.stderr])stream.on('data',b=>log+=b);
 const code=await new Promise((r,j)=>{child.on('error',j);child.on('close',r)});await fs.writeFile(path.join(dir,'run.log'),log);check(code===0,name+': metadata worker completed');
 const doc=JSON.parse(await fs.readFile(path.join(dir,'source-render-contexts.json'),'utf8'));check(doc.status===expected,name+': '+expected);if(expected==='resolved'){check(JSON.stringify(doc.groups[0].states.map(s=>s.enabledPaths.length))===JSON.stringify([2,1]),name+': all original controlled renderers mapped');check(doc.issues.length===0,name+': no unresolved evidence');check(!doc.groups[0].states.some(s=>s.enabledPaths.some(p=>p.includes('cw_'))),name+': child weapon not falsely included in body style');}else check(doc.groups.length===0,'Missing source witness cannot invent styles');results.push({name,status:doc.status,states:doc.groups.map(g=>g.states),evidence:doc.evidence});
}
await fs.writeFile(path.join(out,'results.json'),JSON.stringify({status:'passed',checks,results},null,2));console.log(JSON.stringify({status:'passed',checks:checks.length}));
