import {assessAssembly,requiredChecks} from '../src/core/assembly-assessment.js';

const rowArray=(value,field)=>{
  if(value===undefined)return null;
  if(!Array.isArray(value)||value.some(row=>!row||typeof row!=='object'||Array.isArray(row)))throw Error('Invalid source assembly rows: '+field);
  return value;
};
/** The Unreal reader serializes `composition?.Evidence` as JSON null when the
 * request named no source composition (raw model selection). Only that exact
 * case means "no composition evidence exists"; a requested composition with a
 * null table stays malformed and is rejected by sourceAssemblyContract.
 */
export function omitUnrequestedCompositionNulls(result,{compositionRequested}){
  if(compositionRequested||!result||typeof result!=='object'||result.composition!=null)return result;
  const copy={...result};
  for(const field of ['componentEvidence','nativeBindings','primaryInstance'])if(copy[field]===null)delete copy[field];
  return copy;
}
const included=row=>typeof row.included==='boolean'?row.included:row.active!==false;

/** Normalize existing readers without inventing missing source or conversion proof.
 * References point into the retained extraction report, rather than duplicating
 * source tables in manifest.json. No discovery completeness follows from counts.
 */
export function sourceAssemblyContract(report,{operation='export',selectionId=null}={}){
  if(!report||typeof report!=='object')throw Error('Missing source assembly report');
  if(operation==='motions')return {version:1,scope:'selected-source-assembly',operation,
    assembly:null,modelRequested:false,motionAssessment:report.motionAssessment??null};
  const refs=rowArray(report.rendererRefs,'rendererRefs'),components=rowArray(report.componentEvidence,'componentEvidence');
  const parts=rowArray(report.runtimePartSelections,'runtimePartSelections');
  const checks=new Map(requiredChecks.map(id=>[id,{id,state:'unknown',evidence:[]}])) ;
  const facts=[];
  const add=(id,state,code,reference)=>{
    const row=checks.get(id),rank={unknown:0,verified:1,'not-required':1,ambiguous:2,missing:3,failed:4};
    if(rank[state]>rank[row.state])row.state=state;
    row.evidence.push(`${code}: extraction-report.json${reference}`);
    facts.push({check:id,state,code,reference:'extraction-report.json'+reference});
  };
  const relations=[];
  if(refs)for(const [i,r] of refs.entries()){
    const required=included(r),ref=`#/rendererRefs/${i}`,original=r.sourceEvidence;
    // Original path/CAB/object identity is retained; names are display hints only.
    const sourceIdentity=original?.renderer??(r.id?{id:r.id,source:r.source,pathId:r.pathId}:null);
    relations.push({id:`renderer:${i}`,kind:'renderer-mesh',instance:sourceIdentity,
      target:r.meshIdentity?{id:r.meshIdentity}:original?.mesh??null,
      included:required,reference:'extraction-report.json'+ref,
      sourceReferenceState:r.resolved===true&&r.referencePresent===true?'resolved':r.resolved===false||r.referencePresent===false?'unresolved':'unknown',
      outputBinding:'unverified'});
    if(!required)continue;
    if(r.referencePresent===true&&r.resolved===false)add('identity','missing','REQUIRED_RENDERER_REFERENCE_UNRESOLVED',ref);
    else if(r.referencePresent===false||r.resolved===false)add('identity','unknown','SOURCE_RENDERER_NULL_OR_UNQUALIFIED_REFERENCE',ref);
    const materialSlots=rowArray(r.materialSlots,'rendererRefs.materialSlots');
    for(const [j,m] of (materialSlots??[]).entries()){
      if(m.referencePresent===true&&m.resolved===false)
        add('materials','missing','REQUIRED_MATERIAL_REFERENCE_UNRESOLVED',`${ref}/materialSlots/${j}`);
      else if(m.referencePresent===false||m.resolved===false)
        add('materials','unknown','SOURCE_MATERIAL_NULL_OR_UNQUALIFIED_REFERENCE',`${ref}/materialSlots/${j}`);
    }
    if(original?.unresolvedMaterialSlots?.length)add('materials','missing','REQUIRED_MATERIAL_REFERENCE_UNRESOLVED',`${ref}/sourceEvidence/unresolvedMaterialSlots`);
    if(original?.unresolvedBoneSlots?.length)add('skeleton','missing','REQUIRED_BONE_REFERENCE_UNRESOLVED',`${ref}/sourceEvidence/unresolvedBoneSlots`);
  }
  if(components)for(const [i,r] of components.entries()){
    relations.push({id:r.instanceId??`component:${i}`,kind:'component-mesh',instance:r.instanceId??null,
      target:r.mesh??null,included:true,reference:`extraction-report.json#/componentEvidence/${i}`,
      sourceReferenceState:r.mesh?'reported':'unresolved',outputBinding:'unverified'});
    if(!r.mesh)add('identity','missing','REQUIRED_COMPONENT_MESH_UNRESOLVED',`#/componentEvidence/${i}`);
  }
  if(report.geometryExported===false||report.meshes===0)add('geometry','missing','MODEL_GEOMETRY_ABSENT','#/meshes');
  // Reader pass/count flags record an execution, not independently checked skin,
  // topology, slot mapping, texture interpretation, or complete source discovery.
  if(report.meshes>0)facts.push({check:'geometry',state:'unknown',code:'NATIVE_GEOMETRY_REPORTED_NOT_INDEPENDENTLY_VALIDATED',reference:'extraction-report.json#/meshes'});
  for(const [i,r] of (parts??[]).entries())if(r.state==='unresolved')
    add('parts','unknown','SOURCE_PART_SELECTION_UNRESOLVED',`#/runtimePartSelections/${i}`);
    // Name-prefix inference after an exact miss is a display choice, not original proof.
    else if(r.selectionBasis==='original-table-with-name-prefix-inference'||r.originalDefaultSelectionVerified===false)
      add('parts','unknown','SOURCE_PART_SELECTION_NAME_INFERRED',`#/runtimePartSelections/${i}`);
  const materialAudit=report.validation?.unityMaterials?.audit;
  const auditRows=rowArray(materialAudit?.materials,'validation.unityMaterials.audit.materials');
  for(const [i,m] of (auditRows??[]).entries())for(const [j,t] of (rowArray(m.unresolvedTextures,'unresolvedTextures')??[]).entries())
    if(t.available===false)add('textures','missing','REQUIRED_TEXTURE_UNAVAILABLE',`#/validation/unityMaterials/audit/materials/${i}/unresolvedTextures/${j}`);
  const assembly=assessAssembly({checks:[...checks.values()],motions:report.motions?.length?'exported-not-validated':'not-assessed',viewerVerified:false});
  return {version:1,scope:'selected-source-assembly',operation,modelRequested:true,
    selectionId,assembly,discovery:{state:'unverified',completeAppearanceVerified:false},
    relations,facts,sourceEvidence:'extraction-report.json',
    limitations:['Legacy reader output does not yet establish every required source relationship; unknown checks are failed acceptance, not successful assembly',
      'Original game shaders, runtime controls and final appearance are separate from source assembly']};
}
