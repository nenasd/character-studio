import fs from 'node:fs/promises';
import path from 'node:path';
import {createRequire} from 'node:module';
import {_electron as electron} from 'playwright';
import {configurationGroups,treeVariants} from '../src/core/character-tree.js';
const require=createRequire(import.meta.url);
const {buildAppearanceInventory}=require('../desktop/appearance-inventory.cjs');
const root=process.cwd(),pkg=JSON.parse(await fs.readFile('package.json','utf8'));
const temp=await fs.mkdtemp(path.join(root,'.cache/import-validation/configuration-tree-'));
const actual=process.env.CONFIGURATION_ENTRIES;
const entries=actual?JSON.parse(await fs.readFile(actual,'utf8')):[
 ['raw','c_VisitorSR0101_skin_model'],['placed-a','VisitorSR0101'],['placed-b','VisitorSR0101'],['fx','VisitorSR0101_fx'],['other','VisitorSR0102']
].map(([id,name])=>({id,name,type:'Animator',source:'CAB-'+id,cab:'CAB-'+id,parentId:id.startsWith('placed')?'scene':null,components:[{type:'SkinnedMeshRenderer',name:'body'}]}));
const checks=[],errors=[];let app;
const check=(value,name)=>{if(!value)throw Error(name);checks.push(name);};
try{
 const shard=path.join(temp,'originals.jsonl');await fs.writeFile(shard,entries.map(e=>JSON.stringify(e)).join('\n'));
 const inventory=await buildAppearanceInventory(temp,{entryShards:[{path:shard,count:entries.length}],totalEntries:entries.length});
 const character=inventory.characters.find(g=>configurationGroups(g).length>1);check(!!character,'Source character has multiple navigation branches');
 const rows=treeVariants(character),groups=configurationGroups(character,rows);
 const env={...process.env,TEMP:path.join(root,'.cache/tmp'),TMP:path.join(root,'.cache/tmp')};delete env.ELECTRON_RUN_AS_NODE;
 const packaged=process.env.IMPORT_PACKAGED==='1';
 app=await electron.launch({executablePath:path.join(root,packaged?`release/${pkg.version}/win-unpacked/Character Studio.exe`:'node_modules/electron/dist/electron.exe'),args:packaged?[]:['.'],env,timeout:60000});
 await app.evaluate(({ipcMain},data)=>{
  const set=(name,handler)=>{ipcMain.removeHandler('game-import-'+name);ipcMain.handle('game-import-'+name,handler);};
  globalThis.configurationRequests=[];
  set('versions',()=>[]);set('registered',()=>[]);
  set('folder',()=>({id:'navigation-check',root:'Saved source inventory navigation',engine:'unity'}));
  set('start',(_,id,operation,options)=>{
   globalThis.configurationRequests.push({operation,options});
   if(operation==='index')return {id:'index',operation,state:'ready',result:{pagedInventory:true,characters:data.inventory.characters,totalEntries:data.entries.length,appearanceSummary:data.inventory.summary}};
   return {id:'export',operation,state:'cancelled'};
  });
  set('appearance',async(_,id,entryId)=>{globalThis.configurationRequests.push({operation:'appearance',entryId});return data.entries.find(e=>e.id===entryId);});
  set('details',()=>({faceCandidates:[],headCandidates:[],hairCandidates:[],faceAudit:{message:'navigation-only'},hairAudit:{message:'navigation-only'}}));
 },{entries,inventory});
 const page=await app.firstWindow();page.on('pageerror',e=>errors.push(e.message));
 await page.click('#game-import');await page.click('#import-folder');await page.waitForFunction(()=>!document.querySelector('#import-folder').disabled);
 await page.selectOption('#import-character',character.id);
 check(await page.locator('#import-configuration-group').isVisible(),'Name-code branches appear after character selection');
 check(await page.locator('#import-variant').inputValue()===''&&await page.locator('#import-load').isDisabled(),'Multiple branches require an explicit original choice');
 const visited=[];
 for(const group of groups){
  await page.selectOption('#import-configuration-group',group.id);
  const options=await page.locator('#import-variant option').evaluateAll(rows=>rows.slice(1).map(o=>({id:o.value,label:o.textContent})));
  check(JSON.stringify(options.map(o=>o.id))===JSON.stringify(group.variants.map(v=>v.entryId)),`${group.label}: every original remains a distinct leaf`);
  check(new Set(options.map(o=>o.label)).size===options.length,`${group.label}: same-name source copies have distinguishable labels`);
  for(const variant of group.variants){
   await page.selectOption('#import-variant',variant.entryId);await page.waitForFunction(()=>!document.querySelector('#import-load').disabled);
   check(await page.locator('#import-entry').inputValue()===variant.entryId,`${variant.name}: exact source ID is selected`);visited.push(variant.entryId);
  }
 }
 check(new Set(visited).size===rows.length,'No original configuration is lost across tree branches');
 check(!(await app.evaluate(()=>globalThis.configurationRequests)).some(r=>r.operation==='export'),'Browsing all originals performs no extraction');
 await page.selectOption('#import-configuration-group',groups[0].id);
 check(await page.locator('#import-entry').inputValue()===''&&await page.locator('#import-load').isDisabled(),'Changing a branch clears the previous source and load action');
 const chosen=groups[0].variants[0];await page.selectOption('#import-variant',chosen.entryId);await page.waitForFunction(()=>!document.querySelector('#import-load').disabled);
 await page.click('#import-load');await page.waitForFunction(()=>!document.querySelector('#import-folder').disabled);
 const exports=(await app.evaluate(()=>globalThis.configurationRequests)).filter(r=>r.operation==='export');
 check(exports.length===1&&exports[0].options.entryId===chosen.entryId&&exports[0].options.candidateEntryIds.length===0,'Load requests one selected configuration, never sibling configurations');
 await page.selectOption('#import-configuration-group','all');
 check(await page.locator('#import-variant option').count()===rows.length+1,'All configurations remain accessible together on request');
 await page.selectOption('#import-variant',chosen.entryId);await page.waitForFunction(()=>!document.querySelector('#import-load').disabled);
 await page.screenshot({path:'reports/harness/configuration-tree.png'});
 await page.selectOption('#import-configuration-group',groups[0].id);
 await page.screenshot({path:'reports/harness/configuration-tree-branches.png'});
 await page.fill('#import-character-search',groups.at(-1).variants[0].name);await page.selectOption('#import-character',character.id);
 check(await page.locator('#import-load').isDisabled(),'Search changes clear stale original selection');
 // Searching a lower-level name keeps the chosen character and the still-matching model visible.
 await page.fill('#import-character-search','');await page.selectOption('#import-configuration-group','all');const target=groups.at(-1).variants[0];await page.selectOption('#import-variant',target.entryId);await page.waitForFunction(()=>!document.querySelector('#import-load').disabled);
 await page.fill('#import-character-search',target.name);
 check(await page.locator('#import-character').inputValue()===character.id&&await page.locator('#import-variant').inputValue()===target.entryId&&!(await page.locator('#import-load').isDisabled()),'Typing a lower-level name keeps the character and the matching model selected');
 const listed=await page.locator('#import-variant option').evaluateAll(o=>o.map(x=>x.value).filter(Boolean));check(listed.includes(target.entryId)&&listed.length<=rows.length,'The lower list is narrowed by the search instead of being emptied');
 await page.fill('#import-character-search','');
 await page.selectOption('#import-audience','unknown');
 check(await page.locator('#import-character').inputValue()===''&&await page.locator('#import-variant').inputValue()===''&&await page.locator('#import-load').isDisabled(),'Category changes clear the whole configuration path');
 check(errors.length===0,'No renderer errors');
 const report={status:'passed',version:pkg.version,packaged,scope:actual?'Saved actual source inventory through production UI with mocked IPC; no game scan or mesh export; export request deliberately cancelled':'Synthetic source inventory navigation only; export request deliberately cancelled',source:actual??'synthetic',originalConfigurations:rows.length,branches:groups.map(g=>({label:g.label,count:g.variants.length})),checks};
 await fs.writeFile('reports/harness/configuration-tree.json',JSON.stringify(report,null,2));console.log(JSON.stringify(report));
}finally{
 await app?.close();await fs.rm(temp,{recursive:true,force:true});
}
