import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {assessAssembly,unityExportEvidence} from './lib/assembly-assessment.mjs';
import {runStateContractProbes} from './lib/state-contract-probes.mjs';
import {runCacheContractProbes} from './lib/cache-contract-probes.mjs';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const viewer=()=>({status:'passed',assemblyEvidence:{scope:'selected-original-source-hierarchy-and-visible-bind-pose',visibleGeometry:true,sourceReferencesResolved:true,sourceRenderersMatch:true,bindPoseVerified:true,materialsMatched:true,baseTexturesMatched:true}});
const report=()=>({meshes:1,rendererRefs:[{included:true,active:true,resolved:true,referencePresent:true}]});
function policyProbe(id,input,view,expectedStatus){
 const result=assessAssembly(unityExportEvidence(input,{summary:{materials:1}},view));
 return{id,family:'scoped-evidence-policy',evidenceLevel:'reproduced',status:result.status===expectedStatus?'satisfied':'confirmed-gap',expected:{status:expectedStatus},actual:{status:result.status,scope:result.scope,diagnosticState:result.diagnosticState,checks:result.checks},scope:'Harness source-subset evidence only; no full appearance or production UI certification.',limitation:'Viewer evidence booleans are synthetic. Real discovery coverage and original recipe completeness are not established by this control.',sourceAnchors:[{file:'harness/lib/assembly-assessment.mjs',line:20,reason:'Existing source-evidence adapter and policy are called directly.'}]};
}
try{
 const missingRecipe=report();missingRecipe.runtimePartSelections=[{state:'unresolved'}];
 const excluded=report();excluded.rendererRefs.push({included:false,active:true,qualityExcluded:true,resolved:false,referencePresent:false});
 const included=report();included.rendererRefs.push({included:true,active:false,resolved:false,referencePresent:false});
 const prefab=viewer();prefab.assemblyEvidence.scope='selected-original-source-hierarchy-and-visible-source-prefab-pose';prefab.assemblyEvidence.sourcePrefabPoseVerified=true;delete prefab.assemblyEvidence.bindPoseVerified;
 const policy=[policyProbe('policy-normal-source-subset-control',report(),viewer(),'verified'),policyProbe('policy-unresolved-recipe-not-overridden-by-visible-subset',missingRecipe,viewer(),'failed'),policyProbe('policy-excluded-lod-not-required',excluded,viewer(),'verified'),policyProbe('policy-included-inactive-source-still-required',included,viewer(),'failed'),policyProbe('policy-source-prefab-not-pretended-as-bind-pose',report(),prefab,'failed')];
 // Cache probes temporarily replace fs promise functions; never run other I/O concurrently with them.
 const cache=await runCacheContractProbes();
 const state=await runStateContractProbes();
 for(const row of state)row.family=row.id.includes('same-leaf')?'loader-joint-identity':row.id.includes('camera')?'visibility-proof':'source-identity-control';
 const matrix=JSON.parse(await fs.readFile(path.join(root,'harness/fixtures/import-contract-matrix.json'),'utf8'));
 const reviewed=[];
 for(const row of matrix.cases){
  const sourceEvidence=[];
  for(const source of row.sources){const file=path.join(root,source.file),bytes=await fs.readFile(file),lines=bytes.toString('utf8').split(/\r?\n/),line=lines.findIndex(s=>s.includes(source.anchor));if(line<0)throw Error('Review anchor changed; re-evaluate reasoning: '+row.id+' '+source.file);sourceEvidence.push({file:source.file,line:line+1,sha256:createHash('sha256').update(bytes).digest('hex'),anchor:source.anchor});}
  reviewed.push({...row,status:row.validationStatus??'not-executed',evidenceLevel:'source-review',sourceEvidence,limitation:row.validationStatus?'The linked synthetic tests cover part of this design; this source-anchor review is not an end-to-end game acceptance result.':'This records a source restriction or hypothesis. The native scenario has not been executed by this harness; it is not a passing regression.'});
 }
 const cases=[...policy,...state,...cache],gaps=cases.filter(c=>c.status==='confirmed-gap');
 const result={schemaVersion:1,timestamp:new Date().toISOString(),applicationVersion:JSON.parse(await fs.readFile(path.join(root,'package.json'),'utf8')).version,harnessRevision:1,status:gaps.length?'known-gaps':'no-gap-observed',scope:'Synthetic structural diagnostics and source-reviewed obligations; not game compatibility acceptance.',productAssemblyVerified:false,newGameScans:0,originalGamesExecuted:0,summary:{executedCases:cases.length,satisfied:cases.filter(c=>c.status==='satisfied').length,confirmedGapCases:gaps.length,confirmedGapFamilies:[...new Set(gaps.map(c=>c.family))],limitedEvidence:cases.filter(c=>c.status==='limited-evidence').length,notExecuted:reviewed.filter(c=>c.status==='not-executed').length,partiallyValidated:reviewed.filter(c=>c.status==='partial-synthetic-validation').length},cases,reviewedObligations:reviewed,baselineAudit:{file:'reports/import-architecture-audit-0.1.43.json',meaning:'Historical pre-correction source snapshot; do not treat its old harness hashes as current.'},limitations:['Three wrong-joint variants are one underlying loader-boundary issue, not three newly failing games.','A confirmed metadata identity limitation is not proof an installed game actually reused a stale export.','Source-reviewed scenario anchors are evidence locations, not executable validation of their semantics.','Failing this diagnostic is intentional while production gaps remain; never turn its exit status into an all-clear assertion.']};
 await fs.mkdir(path.join(root,'reports/harness'),{recursive:true});
 const target=path.join(root,'reports/harness/import-contracts.json');await fs.writeFile(target,JSON.stringify(result,null,2)+'\n');
 console.log(JSON.stringify({status:result.status,...result.summary,report:target,exitCode:gaps.length?2:0}));process.exitCode=gaps.length?2:0;
}catch(error){console.error(error.stack??String(error));process.exitCode=1;}
