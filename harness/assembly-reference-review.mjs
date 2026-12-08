import fs from 'node:fs/promises';
import path from 'node:path';
import * as THREE from 'three';
import {unpack} from '../src/core/package.js';
const {out}=JSON.parse(await fs.readFile('reports/assembly-review/latest.json','utf8'));
const run=JSON.parse(await fs.readFile(path.join(out,'results.json'),'utf8'));
const rows=[];
for(const c of run.cases){
 const pack=unpack(await fs.readFile(c.file),{lazy:true});
 const report=pack.files.has('extraction-report.json')?JSON.parse(new TextDecoder().decode(pack.files.get('extraction-report.json'))):{};
 const refs=report.rendererRefs??[], included=refs.filter(r=>r.included);
 const expected=included.map(r=>THREE.PropertyBinding.sanitizeNodeName((report.framePaths?.[r.path]??r.path).split('/').at(-1))).sort();
 const actual=c.view.mesh.map(m=>m.name).sort();
 const slots=included.flatMap(r=>r.materialSlots??[]).filter(s=>s.referencePresent);
 rows.push({label:c.label,source:pack.manifest.source,extraction:pack.manifest.extraction,rendererReferenceCount:refs.length,includedCount:included.length,
 sourceRendererSetMatches:refs.length?JSON.stringify(expected)===JSON.stringify(actual):null,
 unresolvedIncludedReferences:included.filter(r=>!r.resolved||!r.referencePresent),
 assignedMaterialSlots:slots.length,unresolvedAssignedSlots:slots.filter(s=>!s.resolved),
 missingDisplayedMaterials:slots.filter(s=>!c.view.materials.some(m=>m.name===s.name)),
 partSelections:(report.runtimePartSelections??[]).map(s=>({state:s.state,basis:s.basis,model:s.recipe?.model})),
 auditScope:'Included serialized renderer/material references only; excluded alternatives and whole-game completeness require independent source evidence'});
}
await fs.writeFile(path.join(out,'source-reference-review.json'),JSON.stringify(rows,null,2));
console.log(JSON.stringify(rows.map(r=>({label:r.label,rendererSet:r.sourceRendererSetMatches,included:r.includedCount,unresolved:r.unresolvedIncludedReferences.length,missingMaterials:r.missingDisplayedMaterials.length,selection:r.partSelections}))));
