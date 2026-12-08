import {createHash} from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {assessAssembly,unityExportEvidence} from './lib/assembly-assessment.mjs';
const input=process.env.ASSEMBLY_JOB;
if(!input)throw Error('Set ASSEMBLY_JOB to a saved import job directory. This harness never scans a game installation.');
const dir=path.resolve(input),saved=JSON.parse(await fs.readFile(path.join(dir,'result.json'),'utf8'));
const report=saved.report??saved;
if(report.backend!=='assetstudiomod')throw Error('The saved-export adapter currently supports Unity reports only. Shared policy tests are engine independent.');
const materialAudit=report.validation?.unityMaterials?.audit??null;
let viewer;
if(process.env.ASSEMBLY_VIEWER_REPORT){viewer=JSON.parse(await fs.readFile(path.resolve(process.env.ASSEMBLY_VIEWER_REPORT),'utf8'));const digest=createHash('sha256').update(await fs.readFile(saved.packageFile)).digest('hex');if(viewer.packageSha256!==digest)throw Error('Viewer report package hash does not match this saved extraction');}
const result={...assessAssembly(unityExportEvidence(report,materialAudit,viewer)),input:{kind:'saved-export-report',model:report.source?.name??saved.manifest?.character?.name},limitations:[viewer?'Saved export plus independently recorded viewer checks of this exact package; no new game scan or runtime observation':'Metadata audit only; no new scan, reconstruction, geometry integrity test, pixel comparison or runtime observation','Existing report gaps remain unknown; material conversion count is not a complete assembly certificate'],assessmentCompleted:true};
const output=path.resolve(process.env.ASSEMBLY_REPORT??'reports/harness/assembly-evidence.json');await fs.mkdir(path.dirname(output),{recursive:true});await fs.writeFile(output,JSON.stringify(result,null,2));console.log(JSON.stringify(result));
// Audit completion and model quality are distinct. Fail automation if required assembly evidence is absent.
if(!result.assemblyVerified)process.exitCode=2;
