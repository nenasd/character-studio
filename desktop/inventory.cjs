'use strict';
// Pure adapters: no filesystem, extraction, engine execution or inferred rarity.
const UNKNOWN_GRADE = Object.freeze({ id:'unknown', label:'미확인', verified:false, source:null });
const HIT2_FOLDERS = Object.freeze([
  {id:'normal',label:'일반'}, {id:'advanced',label:'고급'}, {id:'rare',label:'희귀'},
  {id:'heroic',label:'영웅'}, {id:'divine',label:'신성'}
]);
const CATEGORIES = Object.freeze(['equipment','costume','class-appearance','skin']);
const unique = values => [...new Set(values.filter(v=>v!==null&&v!==undefined))];
function copy(value) { return value === undefined ? null : JSON.parse(JSON.stringify(value)); }
function profile(catalog) {
  const p=catalog.gradeProfile;
  return p?.verified===true && p.source && Array.isArray(p.grades) ? p : null;
}
function gradeFor(entry,catalog) {
  const direct=entry.grade;
  if(direct&&typeof direct==='object'&&direct.verified===true&&direct.source&&typeof direct.id==='string'&&typeof direct.label==='string')return copy(direct);
  const p=profile(catalog),raw=entry.gradeCode??entry.rarityCode??entry.rarity;
  const mapped=raw!==undefined&&p?.mapping?.[String(raw)];
  const known=mapped&&p.grades.find(g=>g.id===(typeof mapped==='string'?mapped:mapped.id));
  if(known)return{id:known.id,label:known.label,verified:true,source:copy(known.source??p.source)};
  return {...UNKNOWN_GRADE,source:raw!==undefined?{kind:'unmapped-source-value',rawValue:copy(raw)}:null};
}
function gradesFor(gameId,catalog,items) {
  const p=profile(catalog);
  const grades=p?p.grades.map(g=>({id:g.id,label:g.label,verified:true,source:copy(g.source??p.source)}))
    :gameId==='hit2'?HIT2_FOLDERS.map(g=>({...g,verified:false,source:{kind:'user-requested-display-folder',gameId:'hit2',officialRankMapping:false}})):[];
  for(const item of items)if(item.grade.verified){const index=grades.findIndex(g=>g.id===item.grade.id);if(index<0)grades.push(copy(item.grade));else if(!grades[index].verified)grades[index]=copy(item.grade);}
  return [...grades.filter(g=>g.id!=='unknown'),{...UNKNOWN_GRADE}];
}
function classOrdinal(entry) {
  const existing=entry.classification?.separateClassGrade??entry.classification?.separateclassGrade;
  if(existing!==undefined)return copy(existing);
  const hair=entry.componentPlan?.hair;
  const paths=unique([hair?.blueprint,...(hair?.sourceBlueprints??[]),...(hair?.sourceBindings??[]).map(b=>b.blueprint)]);
  const matched=paths.flatMap(source=>{const m=String(source).match(/(?:^|_)Grade(\d+)(?:_|\.|$)/i);return m?[{rawValue:m[1],source}]:[];});
  if(!matched.length)return entry.classGrade===undefined?null:{rawValues:[String(entry.classGrade)],sourceVerified:false,rarityMappingVerified:false,meaning:'class-ordinal-only',source:null};
  return {rawValues:unique(matched.map(m=>m.rawValue)),sourceVerified:true,rarityMappingVerified:false,meaning:'class-blueprint-ordinal-only',source:{kind:'blueprint-internal-code',paths:matched.map(m=>m.source)}};
}
function actorChoice(id,label,source) {return{id,label,verified:false,source};}
function candidateReadiness(preparationSupported,evidence={}) {
  return {stage:'candidate',label:preparationSupported?'검사 후 추출 시도 가능':'추출 후보 정보 또는 지원 부족',
    resolved:false,exported:false,viewerVerified:false,evidence};
}
function normalizeHit2(catalog) {
  const actors=new Map(),items=[];
  for(const e of catalog.appearanceEntries??[])if(e.classCode){const id=`${e.family}:${e.classCode}`;if(!actors.has(id))actors.set(id,{id,label:`${e.family} / ${e.classCode}`,family:e.family,classCode:e.classCode,baseClassChoice:actorChoice(e.classCode,e.classCode,{kind:'asset-class-code',family:e.family}),itemIds:[],skinChoices:[]});}
  for(const e of catalog.appearanceEntries??[]){
    const category=e.kind==='skin-appearance'?'costume':'class-appearance';
    const actorIds=e.classCode?[`${e.family}:${e.classCode}`]:[...actors.values()].filter(a=>a.family===e.family).map(a=>a.id);
    const classChoices=e.classCode?[e.classCode]:unique(e.animationSelection?.classGroupOptions??[...actors.values()].filter(a=>a.family===e.family).map(a=>a.classCode));
    const sourceBindings={catalog:'hit2-discovery',entryId:e.id,assetRoot:e.assetRoot,bodyCandidates:[...(e.bodyCandidates??[])],hairCandidates:[...(e.hairCandidates??[])],defaultBody:e.defaultBody??null,pakFiles:[...(e.pakFiles??[])],componentPlan:e.componentPlan?.hair?{hair:{status:e.componentPlan.hair.status,selectedAsset:e.componentPlan.hair.selectedAsset??null,sourceCompositionVerified:e.componentPlan.hair.sourceCompositionVerified===true,evidenceFile:e.componentPlan.hair.evidenceFile??null,sourceBlueprints:[...(e.componentPlan.hair.sourceBlueprints??[])]}}:null,animationSelection:e.animationSelection?{sharedGroup:e.animationSelection.sharedGroup,classGroup:e.animationSelection.classGroup,requiresClassSelection:e.animationSelection.requiresClassSelection,classGroupOptions:[...(e.animationSelection.classGroupOptions??[])]}:null};
    const item={id:e.id,sourceId:e.id,gameId:'hit2',actorId:e.classCode?actorIds[0]:null,actorIds,label:e.label??e.variant??e.id,variant:e.variant,category,originalKind:e.kind,grade:gradeFor(e,catalog),slots:[{id:category==='costume'?'costume':'class-appearance',label:category==='costume'?'코스튬':'직업 외형',verified:false,attachmentVerified:false,source:{kind:'source-directory',assetRoot:e.assetRoot}}],classification:{...copy(e.classification),classCode:e.classCode??null,family:e.family,categoryVerified:false,inGameClassificationVerified:e.itemMappingVerified===true,separateClassGrade:classOrdinal(e),rawGrade:copy(e.grade??e.gradeCode??e.rarityCode??e.rarity)},baseClassChoices:classChoices.map(code=>actorChoice(code,code,{kind:'animation-class-group-candidate',verified:false})),skinChoice:{id:e.id,label:e.variant??e.label??e.id,verified:false,sourceKind:e.kind},sourceBindings,recipe:{game:'hit2',entry:e.id,...(e.classCode?{classCode:e.classCode}:{}),expectedHair:e.componentPlan?.hair?.selectedAsset??e.hairCandidates?.[0]??null,requiresClassChoice:!e.classCode},availability:{sourceIndexed:true,preparationSupported:!!e.bodyCandidates?.length,attachmentSupported:false,inGameSelectableVerified:false}};
    items.push(item);for(const id of actorIds){const actor=actors.get(id);if(actor){actor.itemIds.push(item.id);if(category==='costume')actor.skinChoices.push(item.id);}}
  }
  for(const e of catalog.weaponEntries??[]){
    const classCode=e.canonicalClassCode??e.classCode??e.weaponCode??null;
    const actorIds=[...actors.values()].filter(a=>classCode&&a.classCode.toLowerCase()===classCode.toLowerCase()).map(a=>a.id);
    const item={id:e.id,sourceId:e.id,gameId:'hit2',actorId:null,actorIds,label:e.label??e.id,variant:e.variant,category:'equipment',originalKind:e.kind,grade:gradeFor(e,catalog),slots:[{id:'weapon',label:'무기',verified:false,attachmentVerified:e.equipSocketVerified===true,socket:e.equipSocket??null,source:{kind:'weapon-model-path',assetRoot:e.assetRoot}}],classification:{...copy(e.classification),classCode,weaponCode:e.weaponCode??null,family:null,categoryVerified:false,inGameClassificationVerified:e.itemMappingVerified===true,separateClassGrade:classOrdinal(e),rawGrade:copy(e.grade??e.gradeCode??e.rarityCode??e.rarity)},baseClassChoices:classCode?[actorChoice(classCode,classCode,{kind:'weapon-class-code-candidate'})]:[],skinChoice:null,sourceBindings:{catalog:'hit2-discovery',entryId:e.id,assetRoot:e.assetRoot,meshCandidates:[...(e.meshCandidates??[])],defaultMesh:e.defaultMesh??null,pakFiles:[...(e.pakFiles??[])],equipSocketVerified:e.equipSocketVerified===true},recipe:{game:'hit2',entry:e.id,kind:'equipment',operation:'weapon-model',preparationSupported:false},availability:{sourceIndexed:true,preparationSupported:false,attachmentSupported:e.equipSocketVerified===true,inGameSelectableVerified:false}};
    items.push(item);for(const id of actorIds)actors.get(id)?.itemIds.push(item.id);
  }
  return {actors:[...actors.values()],items};
}
function normalizeZZZ(catalog) {
  const actors=[],items=[];
  for(const c of catalog.characters??[]){const actor={id:c.id,label:c.label??c.id,internalRoot:c.internalRoot,baseClassChoice:actorChoice(c.id,c.label??c.id,{kind:'internal-avatar-identity'}),itemIds:[],skinChoices:[]};actors.push(actor);
    for(const v of c.variants??[]){const b=v.sourceBindings??{},id=`zzz:${c.id}:${v.id}`;
      const actorCount=b.actors?.length??0,avatarCount=b.avatarCandidates?.length??0;
      const meshCandidateCount=(b.meshes?.entries??[]).filter(m=>typeof m?.name==='string'&&m.name.trim()).length;
      // Naming conventions are hints, not an engine-format compatibility gate.
      // Actor + Avatar + any named Mesh permit a bounded resolver attempt only.
      const candidatePreparationSupported=actorCount>0&&avatarCount>0&&meshCandidateCount>0;
      const refs=entries=>(entries??[]).map(r=>{if(typeof r.pathId==='number'&&!Number.isSafeInteger(r.pathId))throw new TypeError('Unsafe numeric PathID: source adapter must preserve decimal strings');return({name:r.name,pathId:typeof r.pathId==='string'?r.pathId:String(r.pathId),source:r.source,offset:r.offset,cab:r.cab??null,map:r.map});});
      const item={id,sourceId:{character:c.id,variant:v.id},gameId:'zzz',actorId:c.id,actorIds:[c.id],label:v.label??v.id,variant:v.id,category:'skin',originalKind:v.kind,grade:gradeFor(v,catalog),slots:[{id:'avatar-appearance',label:'캐릭터 외형',verified:false,attachmentVerified:false,source:{kind:'distinct-serialized-model'}}],classification:{categoryVerified:false,inGameClassificationVerified:v.skinSelectableInGame===true,classCode:null,internalForm:v.kind==='story_or_internal_form',defaultAppearance:v.id==='default',rawGrade:copy(v.grade??v.gradeCode??v.rarity)},baseClassChoices:[copy(actor.baseClassChoice)],skinChoice:{id:v.id,label:v.label??v.id,verified:v.skinSelectableInGame===true,sourceKind:v.kind},sourceBindings:{catalog:'zzz-discovery',characterId:c.id,variantId:v.id,internalRoot:c.internalRoot,modelExactName:b.modelExactName,actorExactNames:[...(b.actorExactNames??[])],actors:refs(b.actors),avatarCandidates:refs(b.avatarCandidates),separateMeshPrefix:b.separateMeshPrefix,verifiedRecipe:b.verifiedRecipe??null,meshCount:b.meshes?.uniqueNames??0,animationCount:b.animations?.uniqueNames??0,bindingRef:{characterId:c.id,variantId:v.id}},recipe:{game:'zzz',character:c.id,variant:v.id},availability:{sourceIndexed:true,preparationSupported:candidatePreparationSupported,attachmentSupported:false,inGameSelectableVerified:v.skinSelectableInGame===true}};
      item.availability.readiness=candidateReadiness(candidatePreparationSupported,{actorCount,avatarCount,meshCandidateCount,source:'indexed-serialized-object-candidates',meshPrefixRequired:false});
      items.push(item);actor.itemIds.push(id);actor.skinChoices.push(id);
    }
  }
  return{actors,items};
}
function countsFor(items) {
  const result={total:items.length,byCategory:{},byGrade:{},byOriginalKind:{},unverified:{grade:0,classification:0,slot:0,inGameSelectable:0},preparationSupported:0};
  for(const item of items){for(const [field,key] of [['byCategory',item.category],['byGrade',item.grade.id],['byOriginalKind',item.originalKind??'unknown']])result[field][key]=(result[field][key]??0)+1;
    if(!item.grade.verified)result.unverified.grade++;if(!item.classification.inGameClassificationVerified)result.unverified.classification++;if(item.slots.some(s=>!s.verified))result.unverified.slot++;if(!item.availability.inGameSelectableVerified)result.unverified.inGameSelectable++;if(item.availability.preparationSupported)result.preparationSupported++;
  }return result;
}
function validateInventoryContract(inventory) {
  if(inventory?.schemaVersion!==1||typeof inventory.game?.id!=='string'||!Array.isArray(inventory.items)||!Array.isArray(inventory.actors)||!Array.isArray(inventory.grades))throw new TypeError('Invalid inventory contract envelope');
  const ids=new Set();for(const item of inventory.items){if(typeof item.id!=='string'||ids.has(item.id)||item.gameId!==inventory.game.id||!CATEGORIES.includes(item.category))throw new TypeError('Invalid or duplicate inventory item identity/category');ids.add(item.id);
    if(!item.grade||typeof item.grade.id!=='string'||typeof item.grade.label!=='string'||typeof item.grade.verified!=='boolean'||(item.grade.verified&&!item.grade.source))throw new TypeError('Verified grades need original mapping evidence');
    if(!Array.isArray(item.slots)||!item.sourceBindings||!item.recipe)throw new TypeError('Inventory item requires slots, source bindings and preparation recipe');
  }return true;
}
function normalizeInventory(catalog,gameId) {
  if(!catalog||typeof catalog!=='object')throw new TypeError('Catalog object is required');
  const id=String(gameId??'').toLowerCase();let normalized;
  if(id==='hit2')normalized=normalizeHit2(catalog);else if(id==='zzz')normalized=normalizeZZZ(catalog);else{const e=new Error(`Inventory adapter is not implemented: ${id}`);e.code='UNSUPPORTED_INVENTORY_ADAPTER';throw e;}
  for(const item of normalized.items){
    item.availability.readiness??=candidateReadiness(item.availability.preparationSupported,{source:'indexed-source-candidates'});
    // Pure source normalization cannot certify an extraction or viewer result.
    item.availability.inGameCompatibleVerified=false;
  }
  const result={schemaVersion:1,game:{id,label:id==='hit2'?'HIT2':'ZZZ',adapterImplemented:true,sourceClassificationVerified:false},...normalized,grades:gradesFor(id,catalog,normalized.items),counts:countsFor(normalized.items)};
  validateInventoryContract(result);return result;
}
module.exports={normalizeInventory,validateInventoryContract,CATEGORIES,HIT2_FOLDERS};
