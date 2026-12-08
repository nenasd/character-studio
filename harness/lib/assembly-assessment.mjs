/** Compatibility entry for historical harnesses; policy is shared with production. */
export {assessAssembly,requiredChecks} from "../../src/core/assembly-assessment.js";
export function unityExportEvidence(report, materialAudit, viewer) {
  const refs=report.rendererRefs??[],materials=materialAudit?.summary?.materials;
  // Explicit final inclusion takes precedence over the source's active bit.
  const requiredRefs=refs.filter(r=>typeof r.included==='boolean'?r.included:r.active!==false);
  const unresolvedPartSelection=report.runtimePartSelections?.some(s=>s.state==='unresolved')===true;
  // Name-prefix inference after an exact miss is shown, but never certified as the original selection.
  const inferredPartSelection=!unresolvedPartSelection&&report.runtimePartSelections?.some(s=>s.selectionBasis==='original-table-with-name-prefix-inference'||s.originalDefaultSelectionVerified===false)===true;
  const unresolved=requiredRefs.some(r=>r.resolved===false||r.referencePresent===false);
  const checks=[
    {id:'geometry',state:report.meshes>0?'verified':'missing',evidence:report.meshes>0?[`Native export reports ${report.meshes} mesh(es); does not prove skin or visual integrity`]:[]},
    {id:'identity',state:unresolved?'missing':'unknown',evidence:unresolved?['At least one renderer has an absent or unresolved serialized mesh reference; output geometry is not proof of original binding']:[]},
    {id:'materials',state:materials===0?'missing':'unknown',evidence:materials===0?['Material audit contains zero bound materials; no evidence that an unmaterialed model is intended']:[]}
  ];
  if(inferredPartSelection)checks.push({id:'parts',state:'unknown',evidence:['Original replaceable-part selection used name-prefix inference after an exact miss; the original matching rule is unverified']});
  if(unresolvedPartSelection)checks.push({id:'parts',state:'unknown',evidence:['Original replaceable-part selection is unresolved; matching the exported renderer subset does not establish the required source composition']});
  if(viewer?.status==='passed'&&viewer.assemblyEvidence?.scope==='selected-original-source-hierarchy-and-visible-bind-pose'){
    const v=viewer.assemblyEvidence;
    if(v.visibleGeometry)checks.find(c=>c.id==='geometry').evidence.push('Actual viewer pixels and finite deformed bounds verified');else Object.assign(checks.find(c=>c.id==='geometry'),{state:'failed',evidence:['Viewer did not verify visible finite geometry']});
    if(!unresolved&&v.sourceReferencesResolved&&v.sourceRenderersMatch&&(!(report.sourcePathBindings?.length)||v.sourcePathBindingsVerified===true))checks.find(c=>c.id==='identity').state='verified',checks.find(c=>c.id==='identity').evidence=[report.sourcePathBindings?.length?'Serialized component path table and catalog address restore typed mesh identities; these were null in the original renderer. Displayed source inventory agrees.':'Typed original renderer references and displayed source inventory agree'];
    if(v.bindPoseVerified)checks.push({id:'skeleton',state:'verified',evidence:['Original mesh-local inverse binds, renderer world transforms, joint order and displayed rest-pose bounds verified']});
    if(v.sourceRenderersMatch&&!unresolvedPartSelection&&!inferredPartSelection)checks.push({id:'parts',state:'verified',evidence:['All included renderers of the selected original source hierarchy are displayed; not a certificate of runtime-only parts']});
    if(v.materialsMatched&&materials>0)Object.assign(checks.find(c=>c.id==='materials'),{state:'verified',evidence:['Every exported original material matches an actual viewer material']});
    if(v.baseTexturesMatched&&v.materialsMatched&&materials>0)checks.push({id:'textures',state:'verified',evidence:['Declared original base textures reach viewer with source identities; custom shader interpretation is outside this source-assembly scope']});
  }
  return {checks,motions:report.motions?.length?'exported-not-validated':'not-assessed',viewerVerified:viewer?.status==='passed'||report.viewerVerified===true};
}
