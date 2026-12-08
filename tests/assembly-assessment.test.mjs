import {test} from 'node:test';import assert from 'node:assert/strict';
import {assessAssembly,unityExportEvidence,requiredChecks} from '../harness/lib/assembly-assessment.mjs';
const complete=()=>({checks:requiredChecks.map(id=>({id,state:'verified',evidence:['Fixture source relationship checked: '+id]}))});
test('a geometry-only Unity export with zero material bindings fails assembly acceptance, regardless of legacy success flag',()=>{
 const result=assessAssembly(unityExportEvidence({backend:'assetstudiomod',meshes:1,assemblyVerified:true,rendererRefs:[{resolved:false,referencePresent:false}],motions:[]},{summary:{materials:0}}));
 assert.equal(result.status,'failed');assert.equal(result.diagnosticState,'partial');assert.equal(result.assemblyVerified,false);assert.equal(result.checks.find(c=>c.id==='identity').state,'missing');assert.equal(result.checks.find(c=>c.id==='materials').state,'missing');
});
test('missing evidence and name-only candidates never certify source assembly',()=>{
 assert.equal(assessAssembly({checks:[{id:'geometry',state:'verified',evidence:['output file']},{id:'identity',state:'ambiguous',evidence:['two same-name meshes']}]}).status,'failed');
 const input=complete();input.checks.find(c=>c.id==='materials').evidence=[];assert.equal(assessAssembly(input).status,'failed');
});
test('valid untextured and static models may explicitly prove exemptions without requiring weapons or motions',()=>{
 const input=complete();for(const id of ['textures','skeleton'])Object.assign(input.checks.find(c=>c.id===id),{state:'not-required',evidence:[id==='textures'?'Source is a constant-color material; no texture inputs':'Source is a static mesh']});
 input.motions='deferred';const r=assessAssembly(input);assert.equal(r.status,'verified');assert.equal(r.motions,'deferred');assert.equal(r.viewerVerified,false);assert.equal(r.originalGameAppearanceVerified,false);
});
test('unknown requirements cannot be silently exempted, and missing geometry fails',()=>{
 const input=complete();Object.assign(input.checks.find(c=>c.id==='parts'),{state:'not-required',evidence:[]});assert.equal(assessAssembly(input).status,'failed');
 input.checks.find(c=>c.id==='geometry').state='missing';assert.equal(assessAssembly(input).status,'failed');
});
test('nonzero material counts alone do not certify slots, skin, parts or textures',()=>{
 const r=assessAssembly(unityExportEvidence({meshes:1,rendererRefs:[{resolved:true,referencePresent:true}]},{summary:{materials:4}}));assert.equal(r.status,'failed');assert.equal(r.assemblyVerified,false);
});

test('partial and unverified diagnostics are failed acceptance outcomes',()=>{
 for(const state of ['missing','ambiguous','unknown']){const input=complete();input.checks.find(c=>c.id==='materials').state=state;const r=assessAssembly(input);assert.equal(r.status,'failed');assert.equal(r.assemblyVerified,false);assert.equal(r.diagnosticState,state==='unknown'?'unverified':'partial');}
});

test('a recorded viewer pass cannot certify invisible geometry or unresolved original references',()=>{const viewer={status:'passed',assemblyEvidence:{scope:'selected-original-source-hierarchy-and-visible-bind-pose',sourceRenderersMatch:true,sourceReferencesResolved:true,bindPoseVerified:true,materialsMatched:true,baseTexturesMatched:true,visibleGeometry:true}},report={meshes:1,rendererRefs:[{resolved:true,referencePresent:true}]};assert.equal(assessAssembly(unityExportEvidence(report,{summary:{materials:1}},viewer)).status,'verified');viewer.assemblyEvidence.visibleGeometry=false;assert.equal(assessAssembly(unityExportEvidence(report,{summary:{materials:1}},viewer)).status,'failed');viewer.assemblyEvidence.visibleGeometry=true;report.rendererRefs[0].resolved=false;assert.equal(assessAssembly(unityExportEvidence(report,{summary:{materials:1}},viewer)).status,'failed');});
test('restored null renderer bindings require independent path-table and catalog evidence',()=>{const report={meshes:1,rendererRefs:[{resolved:true,referencePresent:true}],sourcePathBindings:[{originalRendererMeshWasNull:true}]},viewer={status:'passed',assemblyEvidence:{scope:'selected-original-source-hierarchy-and-visible-bind-pose',sourceRenderersMatch:true,sourceReferencesResolved:true,bindPoseVerified:true,materialsMatched:true,baseTexturesMatched:true,visibleGeometry:true}};assert.equal(assessAssembly(unityExportEvidence(report,{summary:{materials:1}},viewer)).status,'failed');viewer.assemblyEvidence.sourcePathBindingsVerified=true;const result=assessAssembly(unityExportEvidence(report,{summary:{materials:1}},viewer));assert.equal(result.status,'verified');assert.match(result.checks.find(c=>c.id==='identity').evidence[0],/null in the original renderer/);});

const visibleSourceViewer=()=>({status:'passed',assemblyEvidence:{scope:'selected-original-source-hierarchy-and-visible-bind-pose',sourceRenderersMatch:true,sourceReferencesResolved:true,bindPoseVerified:true,materialsMatched:true,baseTexturesMatched:true,visibleGeometry:true}});
const visibleSourceReport=()=>({meshes:1,rendererRefs:[{included:true,active:true,resolved:true,referencePresent:true}]});
const sourceMaterialAudit={summary:{materials:1}};

test('explicit final exclusion removes an active lower-detail renderer from required source references',()=>{
 const report=visibleSourceReport();report.rendererRefs.push({included:false,active:true,qualityExcluded:true,resolved:false,referencePresent:false});
 const result=assessAssembly(unityExportEvidence(report,sourceMaterialAudit,visibleSourceViewer()));
 assert.equal(result.status,'verified');assert.equal(result.scope,'source-assembly-evidence-only');assert.equal(result.originalGameAppearanceVerified,false);
});

test('explicit final inclusion still requires an originally inactive renderer reference',()=>{
 const report=visibleSourceReport();report.rendererRefs.push({included:true,active:false,resolved:false,referencePresent:false});
 const result=assessAssembly(unityExportEvidence(report,sourceMaterialAudit,visibleSourceViewer()));
 assert.equal(result.status,'failed');assert.equal(result.checks.find(c=>c.id==='identity').state,'missing');
});

test('legacy references without final inclusion retain conservative active-state handling',()=>{
 const report=visibleSourceReport();const legacy={active:false,resolved:false,referencePresent:false};report.rendererRefs.push(legacy);
 assert.equal(assessAssembly(unityExportEvidence(report,sourceMaterialAudit,visibleSourceViewer())).status,'verified');
 delete legacy.active;
 assert.equal(assessAssembly(unityExportEvidence(report,sourceMaterialAudit,visibleSourceViewer())).status,'failed');
 legacy.active=true;
 assert.equal(assessAssembly(unityExportEvidence(report,sourceMaterialAudit,visibleSourceViewer())).status,'failed');
});

test('unresolved source part selection cannot be certified by matching the exported renderer subset',()=>{
 const report=visibleSourceReport();report.runtimePartSelections=[{state:'unresolved',reason:'DEFAULT_PART_SELECTION_AMBIGUOUS'}];
 const result=assessAssembly(unityExportEvidence(report,sourceMaterialAudit,visibleSourceViewer()));
 assert.equal(result.status,'failed');assert.equal(result.diagnosticState,'unverified');const parts=result.checks.find(c=>c.id==='parts');assert.equal(parts.state,'unknown');assert.match(parts.evidence.join(' '),/selection is unresolved/);
 // Unknown selection is not invented missing geometry; independent actual missing references remain missing.
 assert.equal(result.checks.find(c=>c.id==='geometry').state,'verified');assert.equal(result.checks.find(c=>c.id==='identity').state,'verified');
 report.rendererRefs[0].resolved=false;
 const missing=assessAssembly(unityExportEvidence(report,sourceMaterialAudit,visibleSourceViewer()));assert.equal(missing.diagnosticState,'partial');assert.equal(missing.checks.find(c=>c.id==='identity').state,'missing');assert.equal(missing.checks.find(c=>c.id==='parts').state,'unknown');
});

test('a resolved default record alone is not new evidence of source or full appearance acceptance',()=>{
 const report=visibleSourceReport();report.runtimePartSelections=[{state:'resolved-defaults',originalDefaultSelectionVerified:true}];
 assert.equal(assessAssembly(unityExportEvidence(report,sourceMaterialAudit)).status,'failed');
 const result=assessAssembly(unityExportEvidence(report,sourceMaterialAudit,visibleSourceViewer()));assert.equal(result.status,'verified');assert.equal(result.originalGameAppearanceVerified,false);assert.equal(result.scope,'source-assembly-evidence-only');
});

test('name-prefix inferred default parts cannot certify the parts check',()=>{
 const report=visibleSourceReport();report.runtimePartSelections=[{state:'resolved-defaults',selectionBasis:'original-table-with-name-prefix-inference',originalDefaultSelectionVerified:false}];
 const result=assessAssembly(unityExportEvidence(report,sourceMaterialAudit,visibleSourceViewer()));
 assert.equal(result.status,'failed');const parts=result.checks.find(c=>c.id==='parts');assert.equal(parts.state,'unknown');assert.match(parts.evidence.join(' '),/name-prefix inference/);
});

test('source-prefab pose evidence is not reinterpreted as the older bind-pose evidence contract',()=>{
 const viewer=visibleSourceViewer();viewer.assemblyEvidence.scope='selected-original-source-hierarchy-and-visible-source-prefab-pose';viewer.assemblyEvidence.sourcePrefabPoseVerified=true;delete viewer.assemblyEvidence.bindPoseVerified;
 const result=assessAssembly(unityExportEvidence(visibleSourceReport(),sourceMaterialAudit,viewer));assert.equal(result.status,'failed');assert.equal(result.checks.find(c=>c.id==='skeleton').state,'unknown');assert.equal(result.originalGameAppearanceVerified,false);
});
