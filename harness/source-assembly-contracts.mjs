// Stored metadata regression, deliberately not a fresh source or viewer certificate.
import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {unzipSync} from 'fflate';
import {sourceAssemblyContract} from '../tools/source-assembly-contract.mjs';

const root=process.cwd(),base=path.join(root,'reports/unified-import');
const cases=JSON.parse(await fs.readFile(path.join(root,'reports/assembly-review/cases.json'),'utf8'));
const rows=[],errors=[];
for(const c of cases){
  const row={label:c.label,file:c.file};
  try{
    const bytes=await fs.readFile(c.file);
    const saved=unzipSync(bytes,{filter:e=>['manifest.json','extraction-report.json'].includes(e.name)});
    const manifest=JSON.parse(Buffer.from(saved['manifest.json']).toString());
    row.originalSha256=createHash('sha256').update(bytes).digest('hex');
    row.hasSourceReport=!!saved['extraction-report.json'];
    const report=row.hasSourceReport?JSON.parse(Buffer.from(saved['extraction-report.json']).toString()):{};
    const contract=sourceAssemblyContract(report,{selectionId:manifest.character?.id??null});
    row.contract=contract;
    if(contract.assembly.assemblyVerified)throw Error('Legacy metadata unexpectedly certified complete assembly');
    if(contract.relations.length!==(report.rendererRefs?.length??0)+(report.componentEvidence?.length??0))throw Error('Source relationship was lost');
    // Every original inclusion flag and independent instance remains represented.
    for(const [i,ref] of (report.rendererRefs??[]).entries()){
      const expected=typeof ref.included==='boolean'?ref.included:ref.active!==false;
      if(contract.relations[i].included!==expected)throw Error('Source inclusion changed');
    }
    row.originalUnchanged=createHash('sha256').update(await fs.readFile(c.file)).digest('hex')===row.originalSha256;
    if(!row.originalUnchanged)throw Error('Stored package changed during read-only audit');
    row.status='passed';
  }catch(error){row.status='failed';row.error=error.stack;errors.push(c.label+': '+error.message);}
  rows.push(row);
}
const result={recordedAt:new Date().toISOString(),status:errors.length?'failed':'passed',
  scope:'Common source-evidence normalization over stored Unity/Unreal reports; no new scan, geometry conversion, actual viewer, complete assembly acceptance or portable certificate',
  cases:rows,errors};
await fs.mkdir(base,{recursive:true});
await fs.writeFile(path.join(base,'phase15-stored-source-contracts.json'),JSON.stringify(result,null,2));
console.log(JSON.stringify({status:result.status,cases:rows.map(r=>({label:r.label,status:r.status,report:r.hasSourceReport,relations:r.contract?.relations.length,diagnostic:r.contract?.assembly.diagnosticState})),errors}));
if(errors.length)process.exitCode=1;
