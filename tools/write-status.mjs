import fs from 'node:fs/promises';
import { createHash } from 'node:crypto';
const harness=JSON.parse(await fs.readFile('reports/harness/report.json','utf8'));
const packaged=JSON.parse(await fs.readFile('reports/harness/packaged-smoke.json','utf8'));
let coreTests={status:'unavailable'};try{coreTests=JSON.parse(await fs.readFile('reports/core-tests.json','utf8'));}catch(error){if(error.code!=='ENOENT')throw error;}
let library={status:'unavailable'};try{library=JSON.parse(await fs.readFile('reports/library-status.json','utf8'));}catch(error){if(error.code!=='ENOENT')throw error;}
const files={};
const packageInfo=JSON.parse(await fs.readFile('package.json','utf8'));
for(const file of [`${packageInfo.build.directories.output}/Character Studio ${packageInfo.version}.exe`,'local-assets/HIT2-HF-Bow-002.charpack','local-assets/ZZZ-Character.charpack']){
  try{const bytes=await fs.readFile(file);files[file]={bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')};}catch(error){if(error.code!=='ENOENT')throw error;}
}
const hit2=harness.gameChecks.find(g=>g.game==='HIT2'),zzz=harness.gameChecks.find(g=>g.game==='ZZZ');
const remaining=[];
remaining.push('Individual weapon/equipment attachment sockets, class compatibility and localized item table mapping remain unverified');
if(hit2?.categories?.walk?.status!=='passed')remaining.push('Separate original Walk clip not found in bounded HF search');
if(zzz?.status!=='passed')remaining.push('ZZZ installation supplied at F:/ZenlessZoneZero Game; extraction/playback verification not yet fully passed');
const status={version:'0.1.0',timestamp:new Date().toISOString(),overall:harness.status,requirements:harness.requirements,coreTests,electronChecks:{passed:harness.syntheticChecks.filter(c=>c.status==='passed').length},actualHit2:hit2,actualZZZ:zzz,packagedStartup:packaged.actualHit2Startup,packagedZZZStartup:packaged.actualZzzStartup??false,files,launchers:['Open HIT2 Character.cmd','Open ZZZ Character.cmd'],remaining,limits:['Materials and attachments approximate source appearance','Secondary motion is app spring physics, not original game simulation','Weapon/effect meshes, VFX and sound are not reconstructed in the delivered character packs','One actual character per game verified; not all characters']};
status.version=packageInfo.version;status.library = library;
for(const [key,file] of [['lighting','reports/harness/lighting.json'],['components','reports/component-tests.json'],['animatedProps','reports/harness/props.json'],['layout','reports/harness/layout.json']])try{status[key]=JSON.parse(await fs.readFile(file,'utf8'));}catch{}
status.remaining.push('Jufufu custom runtime attachment/bone adjustment rules are not reproduced; do not certify floating props as fixed');
status.requirements = [...status.requirements.filter(r=>!['R5','R6'].includes(r.id)), {id:'R5',status:library.status==='passed'?'passed':'partial',scope:'Indexed selection and tested extraction examples; not every listed variant verified'}, {id:'R6',status:'partial',scope:'Weapon models inventoried; equipment sockets/item tables not mapped'}];
status.limits = status.limits.filter(l=>!l.startsWith('One actual character'));
status.limits.push('Catalog entries are internal asset candidates; all characters/skins have not been tested');
await fs.writeFile('reports/project-status.json',JSON.stringify(status,null,2));
console.log(JSON.stringify({overall:status.overall,requirements:status.requirements,packagedStartup:status.packagedStartup,files},null,2));
