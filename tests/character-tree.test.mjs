import {test} from 'node:test';import assert from 'node:assert/strict';
import {treeCategories,treeGroups,treeVariants,configurationGroups,configurationLabels} from '../src/core/character-tree.js';
const variants=Array.from({length:425},(_,n)=>({entryId:'source-'+n,name:'KK_'+n,label:String(n)}));
test('tree keeps all appearances beyond old page boundaries and only populated categories',()=>{
 const groups=[{id:'kk',label:'KK',audience:'player',variants},{id:'wolf',label:'Wolf',audience:'creature',variants:[variants[0]]},{id:'unknown',label:'Mystery',variants:[variants[0]]}];
 assert.deepEqual(treeCategories(groups).map(c=>c.id),['player','creature','unknown']);
 assert.equal(treeGroups(groups,{category:'player'})[0].variants.length,425);
 assert.equal(treeVariants(groups[0])[424].entryId,'source-424');assert.equal(treeGroups(groups,{category:'npc'}).length,0);
 assert.equal(treeGroups(groups,{category:'unknown'})[0].id,'unknown');assert.equal(treeGroups(groups,{category:'creature',query:'kk_200'}).length,0);
});
test('uncertain appearance visibility never changes category or source identity',()=>{
 const groups=[{label:'A',variants:[{entryId:'a',name:'a',classificationEvidence:{candidate:false}}]}];
 assert.equal(treeCategories(groups).length,0);assert.equal(treeCategories(groups,{includeUncertain:true})[0].id,'unknown');
 assert.equal(treeVariants(groups[0],{includeUncertain:true})[0].entryId,'a');
});

test('resolved configurations are the default leaves while original mesh inventory remains intact',()=>{
 const group={label:'Hero',variants:[{entryId:'mesh',name:'Mesh'},{entryId:'a',name:'A',composition:{row:'a'}},{entryId:'b',name:'B',composition:{row:'b'}}]};assert.deepEqual(treeVariants(group).map(v=>v.entryId),['a','b']);assert.equal(group.variants.length,3);
});

test('name-code navigation preserves distinct source, scene, FX and same-name configurations',()=>{
 const rows=[{entryId:'raw',name:'c_VisitorSR0101_skin_model'},
  {entryId:'scene-a',name:'VisitorSR0101',parentId:'lobby',source:'CAB-a'},
  {entryId:'scene-b',name:'VisitorSR0101',parentId:'fight',source:'CAB-b'},
  {entryId:'fx',name:'VisitorSR0101_fx'},
  {entryId:'second',name:'VisitorSR0102'},
  {entryId:'opaque',name:'Unfamiliar'}];
 const character={label:'Visitor',variants:rows},groups=configurationGroups(character);
 assert.deepEqual(groups.map(g=>g.label),['SR0101','SR0102','Unfamiliar']);
 assert.deepEqual(groups.flatMap(g=>g.variants).map(v=>v.entryId),rows.map(v=>v.entryId));
 assert.deepEqual(groups[0].variants,rows.slice(0,4));
 const labels=configurationLabels(groups[0].variants);
 assert.equal(new Set(labels.map(v=>v.configurationLabel)).size,4);
 assert.equal(labels[0].configurationLabel,'c_VisitorSR0101_skin_model');
 assert.deepEqual(labels.map(v=>v.entryId),rows.slice(0,4).map(v=>v.entryId));
 assert.equal(rows[1].parentId,'lobby');assert.equal(rows[2].parentId,'fight');
});

test('configuration labels distinguish copies in the same container without guessing purpose',()=>{
 const rows=[{entryId:'first00000000',name:'Same',source:'CAB-copy'},{entryId:'other00000000',name:'Same',source:'CAB-copy'}];
 const labels=configurationLabels(rows);
 assert.notEqual(labels[0].configurationLabel,labels[1].configurationLabel);
 assert.ok(labels.every(v=>!v.configurationLabel.includes('독립 원본')&&!v.configurationLabel.includes('배치된 원본')));
 assert.deepEqual(configurationGroups({label:'Unknown',variants:rows}),[]);
 assert.deepEqual(configurationGroups(undefined),[]);
});
test('configuration labels show index route-copy marks without changing option identity',()=>{
 const rows=[{entryId:'anime:a:2106988:1',name:'Same',source:'B/1185312585.blk',nativeRoute:'routed'},{entryId:'anime:b:3164138:1',name:'Same',source:'B/1851161831.blk',nativeRoute:'off-route'},{entryId:'c',name:'Plain',source:'x'}];
 const labels=configurationLabels(rows);
 assert.match(labels[0].configurationLabel,/게임 경로표 적재 사본$/);assert.match(labels[1].configurationLabel,/경로표 미적재 사본$/);assert.equal(labels[2].configurationLabel,'Plain');
 assert.deepEqual(labels.map(l=>l.entryId),rows.map(r=>r.entryId));
});
