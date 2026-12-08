import test from 'node:test';
import assert from 'node:assert/strict';
import {sourceAssemblyContract,omitUnrequestedCompositionNulls} from '../tools/source-assembly-contract.mjs';
import {assessAssembly,requiredChecks,validateSourceAssemblySummary} from '../src/core/assembly-assessment.js';
import {validateManifest} from '../src/core/package.js';
import {assessAssembly as harnessPolicy} from '../harness/lib/assembly-assessment.mjs';
import {createRequire} from 'node:module';
const {GameImports}=createRequire(import.meta.url)('../desktop/game-imports.cjs');
const check=(contract,id)=>contract.assembly.checks.find(row=>row.id===id);

test('production and historical harness use the same strict evidence policy',()=>{
  assert.equal(assessAssembly,harnessPolicy);
  const complete=requiredChecks.map(id=>({id,state:'verified',evidence:['independent fixture relation: '+id]}));
  assert.equal(assessAssembly({checks:complete}).status,'verified');
  assert.throws(()=>assessAssembly({checks:[...complete,{id:'parts',state:'missing'}]}),/duplicate/);
  assert.throws(()=>assessAssembly({checks:[{id:'parts',state:'verified',evidence:'unsupported string'}]}),/array/);
  assert.throws(()=>assessAssembly({checks:[{id:'invented',state:'verified',evidence:['unrelated']}]}),/Unknown/);
});
test('worker geometry/count/legacy pass flags cannot certify the complete selected source',()=>{
  for(const backend of ['assetstudiomod','animestudio','cue4parse']){
    const c=sourceAssemblyContract({backend,meshes:4,materials:8,assemblyVerified:true,hierarchyRenderersConverted:true,componentAudit:{status:'pass'},motions:[]});
    assert.equal(c.assembly.status,'failed');assert.equal(c.assembly.diagnosticState,'unverified');
    assert.equal(c.discovery.completeAppearanceVerified,false);assert.equal(c.assembly.viewerVerified,false);
  }
});
test('final inclusion controls missing Unity references and preserves excluded diagnostics',()=>{
  const report={meshes:1,rendererRefs:[{id:'low',included:false,active:true,resolved:false,referencePresent:false},
    {id:'required',included:true,active:false,source:'physical',pathId:'9223372036854775807',meshIdentity:'mesh',resolved:true,referencePresent:true}]};
  let c=sourceAssemblyContract(report);assert.equal(check(c,'identity').state,'unknown');assert.equal(c.relations.length,2);
  assert.equal(c.relations[1].instance.pathId,'9223372036854775807');assert.equal(c.relations[1].target.id,'mesh');
  report.rendererRefs[1].resolved=false;c=sourceAssemblyContract(report);
  assert.equal(check(c,'identity').state,'missing');assert.equal(c.assembly.diagnosticState,'partial');
  assert.ok(c.facts.some(f=>f.reference.endsWith('#/rendererRefs/1')));
});
test('original material and bone reference failures remain separate from mesh identity',()=>{
  const report={meshes:1,rendererRefs:[{included:true,referencePresent:true,resolved:true,
    materialSlots:[{resolved:false,referencePresent:true}],sourceEvidence:{unresolvedBoneSlots:[3],renderer:{source:'one',cab:'CAB',pathId:'19'},mesh:{source:'two',cab:'CAB2',pathId:'-20'}}}]};
  const c=sourceAssemblyContract(report);assert.equal(check(c,'materials').state,'missing');assert.equal(check(c,'skeleton').state,'missing');assert.equal(check(c,'identity').state,'unknown');
  assert.equal(c.relations[0].instance.pathId,'19');assert.equal(c.relations[0].target.pathId,'-20');
});
test('source null slots do not invent a missing material or a proven exemption',()=>{
  const report={meshes:1,rendererRefs:[{included:true,referencePresent:true,resolved:true,
    materialSlots:[{referencePresent:false,resolved:false,name:null}]}]};
  const c=sourceAssemblyContract(report);assert.equal(check(c,'materials').state,'unknown');
  assert.equal(c.assembly.diagnosticState,'unverified');
  assert.ok(c.facts.some(f=>f.code==='SOURCE_MATERIAL_NULL_OR_UNQUALIFIED_REFERENCE'));
  report.rendererRefs[0].referencePresent=false;report.rendererRefs[0].resolved=false;
  assert.equal(check(sourceAssemblyContract(report),'identity').state,'unknown');
  report.rendererRefs[0].referencePresent=true;
  assert.equal(check(sourceAssemblyContract(report),'identity').state,'missing');
});
test('original part uncertainty is not missing geometry or a successful default',()=>{
  const c=sourceAssemblyContract({meshes:1,runtimePartSelections:[{state:'unresolved'}]});
  assert.equal(check(c,'parts').state,'unknown');assert.equal(check(c,'geometry').state,'unknown');
  assert.ok(c.facts.some(f=>f.code==='SOURCE_PART_SELECTION_UNRESOLVED'));
});
test('name-prefix inferred part selection is recorded and never treated as original proof',()=>{
  const c=sourceAssemblyContract({meshes:1,runtimePartSelections:[{state:'resolved-defaults',selectionBasis:'original-table-with-name-prefix-inference',originalDefaultSelectionVerified:false}]});
  assert.equal(check(c,'parts').state,'unknown');assert.ok(c.facts.some(f=>f.code==='SOURCE_PART_SELECTION_NAME_INFERRED'));
  const exact=sourceAssemblyContract({meshes:1,runtimePartSelections:[{state:'resolved-defaults',selectionBasis:'original-table-exact',originalDefaultSelectionVerified:true}]});
  assert.ok(!exact.facts.some(f=>f.code==='SOURCE_PART_SELECTION_NAME_INFERRED'));
});
test('Unreal same mesh in two source components remains two instances without name merging',()=>{
  const c=sourceAssemblyContract({meshes:2,componentEvidence:[{instanceId:'left',mesh:'same'},{instanceId:'right',mesh:'same'}]});
  assert.deepEqual(c.relations.map(r=>r.instance),['left','right']);assert.equal(c.relations.length,2);
  assert.equal(c.assembly.status,'failed');assert.equal(check(c,'identity').state,'unknown');
});
test('unavailable source textures and unsupported shader mapping have different outcomes',()=>{
  const report={meshes:1,validation:{unityMaterials:{audit:{materials:[{unresolvedTextures:[{available:true,reason:'shader-input-not-mapped'}]}]}}}};
  assert.equal(check(sourceAssemblyContract(report),'textures').state,'unknown');
  report.validation.unityMaterials.audit.materials[0].unresolvedTextures.push({available:false});
  assert.equal(check(sourceAssemblyContract(report),'textures').state,'missing');
});
test('motion-only work has no requested model rather than inventing geometry failure',()=>{
  const c=sourceAssemblyContract({geometryExported:false,meshes:0,motionAssessment:{requiredChannels:'verified'}},{operation:'motions'});
  assert.equal(c.modelRequested,false);assert.equal(c.assembly,null);assert.equal(c.motionAssessment.requiredChannels,'verified');
  assert.equal(check(sourceAssemblyContract({meshes:0}),'geometry').state,'missing');
});
test('malformed reader tables are rejected rather than flattened into absent parts',()=>{
  for(const field of ['rendererRefs','componentEvidence','runtimePartSelections'])for(const bad of [{},null,[null]])assert.throws(()=>sourceAssemblyContract({[field]:bad}),/Invalid source assembly rows/);
});
test('raw Unreal model without requested composition is absent evidence, requested composition null stays malformed',()=>{
  // Shape written by cue-worker Program.cs for a raw model selection (no req.Composition).
  const raw={backend:'cue4parse',composition:null,primaryInstance:null,componentEvidence:null,nativeBindings:null,meshes:1};
  assert.throws(()=>sourceAssemblyContract(raw),/Invalid source assembly rows: componentEvidence/);
  const normalized=omitUnrequestedCompositionNulls(raw,{compositionRequested:false});
  assert.equal('componentEvidence' in normalized,false);assert.equal(raw.componentEvidence,null);
  const c=sourceAssemblyContract(normalized);
  assert.equal(c.relations.some(r=>r.kind==='component-mesh'),false);
  assert.notEqual(c.assembly.status,'verified');
  assert.throws(()=>sourceAssemblyContract(omitUnrequestedCompositionNulls(raw,{compositionRequested:true})),/componentEvidence/);
  assert.throws(()=>sourceAssemblyContract(omitUnrequestedCompositionNulls({...raw,composition:{table:'t'}},{compositionRequested:false})),/componentEvidence/);
});
test('public export and motion status preserve the same assembly scope without claiming acceptance',()=>{
  const service=new GameImports(process.cwd(),process.execPath);
  for(const operation of ['export','motions']){
    const contract=sourceAssemblyContract({meshes:0,geometryExported:false},{operation});
    const sourceAssembly={version:1,modelRequested:contract.modelRequested,assembly:contract.assembly};
    service.jobs.set(operation,{id:operation,operation,state:'ready',log:'',result:{manifest:{character:{name:'source'},animations:[],extraction:{sourceAssembly}}}});
    const status=service.status(operation);
    assert.deepEqual(status.result.sourceAssembly,sourceAssembly);
    assert.equal(status.result.assemblyVerified,false);assert.equal(status.result.viewerVerified,false);
  }
});
test('persisted source verdict is checked before installing a candidate and cannot contradict its evidence',()=>{
  const assembly=sourceAssemblyContract({meshes:1}).assembly;
  const summary={version:1,source:'source-assembly-assessment.json',modelRequested:true,assembly};
  assert.equal(validateSourceAssemblySummary(summary),summary);
  const manifest={version:1,character:{id:'id',name:'source'},source:{engine:'unity'},model:'model.gltf',extraction:{sourceAssembly:summary}};
  assert.throws(()=>validateManifest(manifest,['model.gltf']),/파일 누락/);
  assert.doesNotThrow(()=>validateManifest(manifest,['model.gltf',summary.source]));
  for(const field of ['status','diagnosticState','assemblyVerified']){
    const changed=structuredClone(summary);changed.assembly[field]=field==='assemblyVerified'?true:'verified';
    assert.throws(()=>validateSourceAssemblySummary(changed),/disagrees/);
  }
  const bad=structuredClone(summary);bad.assembly.checks[0].state='verified';
  assert.throws(()=>validateSourceAssemblySummary(bad),/lacks/);
  assert.equal(validateSourceAssemblySummary(undefined),null);
  assert.throws(()=>validateSourceAssemblySummary({version:99}),/Unsupported/);
  assert.throws(()=>validateSourceAssemblySummary({version:1,modelRequested:false,assembly}),/Motion-only/);
});
