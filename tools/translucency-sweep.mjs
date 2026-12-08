// Read-only sweep over prepared import jobs: how each translucent source material is currently drawn.
// Usage: node tools/translucency-sweep.mjs [workspace] [--json out.json]
// Per game and material slot the newest prepared result is used. Categories:
//   blend-opacity   source opacity recovered (graph or compiled shader) and baked
//   depth-fade      compiled-shader opacity with scene-depth distance (viewer evaluated)
//   suppressed      unresolved colourless placeholder not drawn (effect not reproduced)
//   opaque          translucent source drawn opaque (gap: may cover what is behind it)
import fs from 'node:fs';
import path from 'node:path';
import {sourceBlendMode} from './material-settings.mjs';

const args=process.argv.slice(2),jsonAt=args.indexOf('--json'),out=jsonAt>=0?args[jsonAt+1]:null;
const workspace=path.resolve(args.find((a,i)=>!a.startsWith('--')&&i!==jsonAt+1)??'.');
const jobs=path.join(workspace,'.cache/imports/jobs');
let games={};try{games=JSON.parse(fs.readFileSync(path.join(workspace,'.cache/imports/registered-games.json'),'utf8'));}catch{}
const latest=new Map();
for(const job of fs.existsSync(jobs)?fs.readdirSync(jobs):[]){
 const audit=path.join(jobs,job,'prepared','material-settings-audit.json');if(!fs.existsSync(audit))continue;
 let result,doc;try{result=JSON.parse(fs.readFileSync(path.join(jobs,job,'result.json'),'utf8'));doc=JSON.parse(fs.readFileSync(audit,'utf8'));}catch{continue;}
 const rootId=result.sourceContext?.rootId??'unknown',time=fs.statSync(audit).mtimeMs;
 for(const m of doc.materials??[]){
  if(sourceBlendMode(m.renderState).value!=='BLEND_Translucent')continue;
  const category=m.applied?.depthFade?'depth-fade':m.applied?.alphaMode?.value==='BLEND'?'blend-opacity':(m.issues??[]).some(i=>i.code==='unresolved-transparent-placeholder-not-rendered')?'suppressed':'opaque';
  const key=rootId+'|'+m.slot,prev=latest.get(key);
  if(!prev||prev.time<time)latest.set(key,{rootId,game:games[rootId]?.root??rootId.slice(0,8),slot:m.slot,source:m.source??null,category,job,time,reasons:(m.issues??[]).filter(i=>/opacity|translucent|Translucent|Opacity|blend/i.test((i.role??'')+(i.code??''))).map(i=>i.code)});
 }
}
const rows=[...latest.values()].sort((a,b)=>a.game.localeCompare(b.game)||a.category.localeCompare(b.category)||a.slot.localeCompare(b.slot));
const summary={};for(const r of rows){summary[r.game]??={};summary[r.game][r.category]=(summary[r.game][r.category]??0)+1;}
for(const [game,counts] of Object.entries(summary))console.log(game,JSON.stringify(counts));
for(const r of rows.filter(r=>r.category==='opaque'))console.log('  opaque',r.game.split(/[\\/]/).pop(),r.slot,r.reasons.slice(0,3).join(','),new Date(r.time).toISOString().slice(0,16));
if(out)fs.writeFileSync(out,JSON.stringify({schemaVersion:1,generatedAt:new Date().toISOString(),summary,rows:rows.map(({time,...r})=>({...r,preparedAt:new Date(time).toISOString()}))},null,2));
