export const categoryLabels={all:'전체',player:'플레이어블',npc:'NPC',creature:'몬스터·적',mount:'탈것',pet:'펫·동료',unknown:'기타·미분류'};
export const categoryOf=g=>Object.hasOwn(categoryLabels,g.audience)&&g.audience!=='all'?g.audience:'unknown';
export function treeVariants(g,{includeUncertain=false}={}){const variants=(g?.variants??[]).filter(v=>includeUncertain||v.classificationEvidence?.candidate!==false);return variants.some(v=>v.composition)?variants.filter(v=>v.composition):variants;}
export function treeCategories(groups,options={}){
 const counts=new Map();for(const g of groups){if(!treeVariants(g,options).length)continue;const k=categoryOf(g);counts.set(k,(counts.get(k)??0)+1);}
 return Object.keys(categoryLabels).filter(k=>k!=='all'&&counts.has(k)).map(id=>({id,label:categoryLabels[id],count:counts.get(id)}));
}
export function treeGroups(groups,{category='all',query='',includeUncertain=false}={}){
 const needle=query.trim().toLowerCase();return groups.filter(g=>{const variants=treeVariants(g,{includeUncertain});return variants.length&&(category==='all'||categoryOf(g)===category)&&(g.label+' '+variants.map(v=>v.name+' '+(v.label??'')).join(' ')).toLowerCase().includes(needle);});
}

// Navigation only: never merge source IDs or infer runtime purpose from a name.
export function configurationGroups(character,variants=treeVariants(character)){
 const label=String(character?.label??'').toLowerCase();
 const codes=variants.map(v=>{
  let name=String(v.name??'').replace(/^(?:c|ch|chr|char|character|avatar|model)[_-]/i,'');
  if(label&&name.toLowerCase().startsWith(label))name=name.slice(label.length).replace(/^[_-]+/,'');
  return name.match(/^([A-Z]{1,5}\d{2,})(?=$|[_\s-])/)?.[1]??null;
 });
 if(!codes.some(Boolean))return [];
 const groups=new Map();
 variants.forEach((variant,i)=>{
  const id=codes[i]?'code:'+codes[i]:'name:'+variant.name;
  if(!groups.has(id))groups.set(id,{id,label:codes[i]??variant.name,variants:[]});
  groups.get(id).variants.push(variant);
 });
 return [...groups.values()].sort((a,b)=>a.label.localeCompare(b.label,undefined,{numeric:true}));
}

export function configurationLabels(variants){
 const counts=new Map();for(const v of variants)counts.set(v.name,(counts.get(v.name)??0)+1);
 return variants.map(v=>{
  const source=String(v.source??'').replaceAll('\\','/').split('/').at(-1);
  const identity=String(v.entryId??v.id);
  let length=8;
  while(length<identity.length&&variants.some(other=>other!==v&&other.name===v.name&&String(other.entryId??other.id).slice(-length)===identity.slice(-length)))length+=4;
  // The option value remains the full ID, including same-name objects in one CAB.
  // Route marks are physical-copy facts from the index, shown verbatim; not acceptance.
  const route=v.nativeRoute==='routed'?' · 게임 경로표 적재 사본':v.nativeRoute==='off-route'?' · 경로표 미적재 사본':'';
  return {...v,configurationLabel:(counts.get(v.name)>1?`${v.name} · ${source?source.slice(-10)+' · ':''}${identity.slice(-length)}`:v.name)+route};
 });
}
