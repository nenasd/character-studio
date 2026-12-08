import test from 'node:test';import assert from 'node:assert/strict';
import {selectSecondaryPhysics} from '../tools/secondary-physics-selection.mjs';

const chain=(root,damping)=>({ModifyTarget:{RootBone:{BoneName:root},ExcludeBones:[]},General:{Damping:damping,Stiffness:.1},Advanced:{}});
const entry=(bp,chains,extra={})=>({animBlueprint:bp,meshSources:['Body'],chains,settingsSource:'inline-node',...extra});
const prefix=new Map([['Body','']]);

test('identical settings from several blueprints are applied once',()=>{
  const {physics,skipped}=selectSecondaryPhysics({physics:[entry('Game',[chain('Hair',.2)]),entry('Cine',[chain('Hair',.2)])]},prefix);
  assert.equal(skipped.length,0);assert.equal(physics.length,1);assert.equal(physics[0].selection.basis,'identical-settings');
  assert.deepEqual(physics[0].animBlueprints,['Game','Cine']);
});

test('differing settings without usage evidence stay a runtime choice',()=>{
  const sp={physics:[entry('Game',[chain('Breast',.23)]),entry('Menu',[chain('Breast',.15)])]};
  const {physics,skipped}=selectSecondaryPhysics(sp,prefix);
  assert.equal(physics.length,0);assert.equal(skipped[0].reason,'multiple-settings-runtime-choice');
});

test('character CharacterMesh0 AnimClass selects the gameplay blueprint per root',()=>{
  const sp={physics:[entry('Game',[chain('Breast',.23)]),entry('Menu',[chain('Breast',.15)]),entry('Cine',[chain('Breast',.23)]),entry('Game',[chain('Hair',.2)]),entry('Menu',[chain('Hair',.2)])],
    usage:{actors:{state:'inspected',bindings:[{animBlueprint:'Game',actor:'BP_Player',component:'CharacterMesh0',characterMesh:true},{animBlueprint:'Menu',actor:'BP_Viewer',component:'Mesh',characterMesh:false}]}}};
  const {physics,skipped}=selectSecondaryPhysics(sp,prefix);
  assert.equal(skipped.length,0);
  const breast=physics.find(p=>p.chains[0].ModifyTarget.RootBone.BoneName==='Breast');
  assert.equal(breast.selection.basis,'character-mesh-anim-class');assert.equal(breast.chains[0].General.Damping,.23);assert.deepEqual(breast.selection.alternatives,['Menu']);
  assert.equal(physics.find(p=>p.chains[0].ModifyTarget.RootBone.BoneName==='Hair').selection.basis,'identical-settings');
});

test('incomplete usage inspection or two bound blueprints with different settings are not decisive',()=>{
  const base=[entry('Game',[chain('Breast',.23)]),entry('Menu',[chain('Breast',.15)])];
  const bound=[{animBlueprint:'Game',characterMesh:true},{animBlueprint:'Menu',characterMesh:true}];
  assert.equal(selectSecondaryPhysics({physics:base,usage:{actors:{state:'incomplete',bindings:[bound[0]]}}},prefix).physics.length,0);
  assert.equal(selectSecondaryPhysics({physics:base,usage:{actors:{state:'inspected',bindings:bound}}},prefix).physics.length,0);
});

test('mesh post-process blueprint outranks character binding',()=>{
  const sp={physics:[entry('Game',[chain('Breast',.23)]),entry('Post',[chain('Breast',.5)])],
    usage:{postProcessAnimBlueprints:[{meshSource:'Body',animBlueprint:'Post'}],actors:{state:'inspected',bindings:[{animBlueprint:'Game',characterMesh:true}]}}};
  const {physics}=selectSecondaryPhysics(sp,prefix);
  assert.equal(physics[0].selection.basis,'mesh-post-process-anim-blueprint');assert.equal(physics[0].chains[0].General.Damping,.5);
});

test('meshes outside the exported model are ignored',()=>{
  assert.equal(selectSecondaryPhysics({physics:[{...entry('Game',[chain('Hair',.2)]),meshSources:['Other']}]},prefix).physics.length,0);
});

test('a source-assigned anim class (costume table AnimClass) picks its blueprint among differing settings',()=>{
  const sp={physics:[entry('/Game/C/ABP_Cape_3Line',[chain('L_Cape_02',.2)]),entry('/Game/C/ABP_Cape_4Line',[chain('L_Cape_02',.4)])]};
  const {physics,skipped}=selectSecondaryPhysics(sp,prefix,{animClasses:{Body:'/Game/C/ABP_Cape_3Line.ABP_Cape_3Line_C'}});
  assert.deepEqual(skipped.map(x=>x.reason),['not-the-assigned-anim-class']);assert.equal(physics[0].selection.basis,'source-assigned-anim-class');
  assert.deepEqual(physics[0].animBlueprints,['/Game/C/ABP_Cape_3Line']);assert.equal(physics[0].chains[0].General.Damping,.2);
  // Without the assignment, or with an assignment no candidate matches, the choice stays open as before.
  assert.equal(selectSecondaryPhysics(sp,prefix).skipped[0].reason,'multiple-settings-runtime-choice');
  assert.equal(selectSecondaryPhysics(sp,prefix,{animClasses:{Body:'/Game/C/ABP_Other.ABP_Other_C'}}).skipped.length,1);
});

test('a chain read from an assigned class of another skeleton is used only through that assignment and is labelled',()=>{
  const assigned=entry('/Game/G/ABP_Skirt',[chain('S_002_L',.3)],{assignedOtherSkeleton:true});
  const sp={physics:[assigned,entry('/Game/C/ABP_Skirt',[chain('S_002_L',.5)]),entry('/Game/C/ABP_Short',[chain('S_002_L',.7)])]};
  const r=selectSecondaryPhysics(sp,prefix,{animClasses:{Body:'/Game/G/ABP_Skirt.ABP_Skirt_C'}});
  assert.equal(r.physics[0].selection.basis,'source-assigned-anim-class-other-skeleton');assert.equal(r.physics[0].chains[0].General.Damping,.3);
  // Alone (identical settings) but without an assignment, an other-skeleton chain is not applied.
  const alone=selectSecondaryPhysics({physics:[assigned]},prefix);
  assert.equal(alone.physics.length,0);assert.equal(alone.skipped[0].reason,'other-skeleton-without-assignment');
});

test('a root only the assigned other-skeleton class defines is kept through the assignment',()=>{
  const only=entry('/Game/G/ABP_Skirt',[chain('S_002_FR',.3)],{assignedOtherSkeleton:true});
  const r=selectSecondaryPhysics({physics:[only]},prefix,{animClasses:{Body:'/Game/G/ABP_Skirt.ABP_Skirt_C'}});
  assert.equal(r.physics.length,1);assert.equal(r.physics[0].selection.basis,'source-assigned-anim-class-other-skeleton');
  const same=selectSecondaryPhysics({physics:[entry('/Game/C/A',[chain('Hair',.2)])]},prefix,{animClasses:{Body:'/Game/C/A.A_C'}});
  assert.equal(same.physics[0].selection.basis,'source-assigned-anim-class');
});

test('when the assigned class has its own settings, other blueprints chains on that mesh are left out',()=>{
  const sp={physics:[entry('/Game/C/ABP_P_Type_000',[chain('P_000_R_003',.2)]),entry('/Game/C/ABP_P_Short_000',[chain('P_000_R_002',.4)]),entry('/Game/C/ABP_Other',[chain('Hair',.1)],{meshSources:['Head']})]};
  const pre=new Map([['Body',''],['Head','h__']]);
  const r=selectSecondaryPhysics(sp,pre,{animClasses:{Body:'/Game/C/ABP_P_Type_000.ABP_P_Type_000_C'}});
  assert.deepEqual(r.physics.map(e=>e.chains[0].ModifyTarget.RootBone.BoneName).sort(),['Hair','P_000_R_003']);
  assert.deepEqual(r.skipped,[{meshSource:'Body',root:'P_000_R_002',reason:'not-the-assigned-anim-class',animBlueprints:['/Game/C/ABP_P_Short_000']}]);
  // A layer-host assignment with no settings of its own keeps the candidates.
  const host=selectSecondaryPhysics(sp,pre,{animClasses:{Body:'/Game/C/ABP_Host.ABP_Host_C'}});
  assert.equal(host.physics.filter(e=>e.meshSource==='Body').length,2);
});

test('layer implementations stay candidates beside an assigned class with its own settings',()=>{
  const sp={physics:[entry('/Game/C/ABP_Body_0103',[chain('S_000_L',.2)]),entry('/Game/C/ABP_BreastLayer',[chain('b_L_Breast_Base',.3)],{layerImplementation:true}),entry('/Game/C/ABP_Skirt_Short',[chain('S_000_R',.4)])]};
  const r=selectSecondaryPhysics(sp,prefix,{animClasses:{Body:'/Game/C/ABP_Body_0103.ABP_Body_0103_C'}});
  assert.deepEqual(r.physics.map(e=>e.chains[0].ModifyTarget.RootBone.BoneName).sort(),['S_000_L','b_L_Breast_Base']);
  assert.deepEqual(r.skipped.map(s=>[s.root,s.reason]),[['S_000_R','not-the-assigned-anim-class']]);
});
