const crypto = require('node:crypto');
const hash = value => crypto.createHash('sha256').update(value).digest('hex').slice(0, 24);
const words = text => String(text ?? '').replace(/([a-z])([A-Z])/g, '$1_$2').replace(/([a-zA-Z])(\d)/g, '$1_$2').normalize('NFKC').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
const hairWords = new Set(['hair', 'hairstyle', 'hairstyles', 'wig', 'bangs', 'ponytail', '헤어', '머리카락', '髪', '頭髮', '头发']);
const generic = new Set(['pc', 'npc', 'ch', 'chr', 'char', 'character', 'characters', 'avatar', 'avatars', 'model', 'models', 'mesh', 'meshes', 'skel', 'skeletalmesh', 'prefab', 'prefabs', 'class', 'body', 'hair', 'head', 'face', 'default', 'base']);
const modelKinds=new Set(['Animator','GameObject','SkeletalMesh','StaticMesh','Mesh','SkinnedMeshRenderer','MeshRenderer','Appearance']);
function sourceKind(entry){const kind=entry.kind&&entry.kind!=='unclassified'?entry.kind:entry.type;return String(kind??'').split(/[./]/).at(-1);}
function isModelEntry(entry){return modelKinds.has(sourceKind(entry))||(entry.modelKinds??[]).some(k=>modelKinds.has(k));}
function referenceIds(entry){return new Set([...(entry.referenceIds??[]),...(entry.components??[]).flatMap(c=>[c.objectId,c.meshIdentity])].filter(v=>typeof v==='string'&&v.length));}
function roleOf(name, source = '') {
  const tokens = words(name), dirs=String(source).replaceAll('\\','/').toLowerCase().split('/').slice(0,-1);
  if (tokens.some(w => ['shadow', 'proxy', 'collision'].includes(w))) return 'auxiliary';
  if (tokens.some(w => hairWords.has(w))||dirs.some(w=>['hair','hairstyles'].includes(w))) return 'hair';
  if (tokens.some(w => ['weapon', 'weapons', 'wpn'].includes(w)) || dirs.some(w=>['weapon','weapons','wpn','wp'].includes(w))) return 'weapon';
  if (tokens.includes('face')||dirs.includes('face')) return 'face';
  if (tokens.includes('head')||dirs.some(w=>['head','hd'].includes(w))) return 'head';
  if (tokens.some(w => ['body', 'torso', 'character', 'avatar', 'player'].includes(w))||dirs.some(w=>['body','bd','base_body'].includes(w))) return 'body';
  return 'model';
}
function sourceFamily(entry){
  const dirs=String(entry.container||entry.source||'').replaceAll('\\','/').split('/').slice(0,-1);
  const markers=new Set(['pc','player','players','playable','npc','npcs','mon','monster','monsters','enemy','enemies','creature','creatures','vehicle','vehicles','mount','mounts','pet','pets','companion','companions']);
  const at=dirs.findIndex(p=>markers.has(p.toLowerCase()));if(at<0)return null;
  const next=dirs[at+1],staging=next&&words(next).some(w=>['lobby','shared','common','preview'].includes(w));
  let code=next,basis='source-category-folder';
  if(!next||staging){const name=String(entry.name??'').split(/[_-]/),prefix=name.findIndex(p=>markers.has(p.toLowerCase()));if(prefix<0||!name[prefix+1])return null;code=name[prefix+1];basis='name-code-after-category-prefix';}
  const characterAt=dirs.findIndex(p=>['character','characters','avatar','avatars'].includes(p.toLowerCase())),contentAt=dirs.findIndex(p=>p.toLowerCase()==='content');
  const scope=(characterAt>=0&&contentAt>=0&&contentAt<characterAt&&characterAt<at?dirs.slice(0,contentAt+1).concat(dirs.slice(characterAt,at+1),[code]).join('/'):(basis==='source-category-folder'?dirs.slice(0,at+2).join('/'):dirs.slice(0,at+1).join('/')+'/'+code)).toLowerCase();
  const relative=dirs.slice(at+2).filter(p=>!['skel','mesh','meshes','model','models','skeletalmesh'].includes(p.toLowerCase()));
  return {scope,label:code.replace(/^\d+[_-]/,''),basis,variantPath:relative.join(' / '),modular:!!dirs[at+2]&&['body','face','hair','head','wp','base_body'].includes(dirs[at+2].toLowerCase())};
}
function audienceOf(entry){
  const dirs=String(entry.container||entry.source||'').replaceAll('\\','/').toLowerCase().split('/').slice(0,-1);
  for(const [role,tokens] of [['player',['pc','player','players','playable']],['npc',['npc','npcs']],['creature',['mon','monster','monsters','enemy','enemies','creature','creatures']],['mount',['vehicle','vehicles','mount','mounts']],['pet',['pet','pets','companion','companions']]])if(dirs.some(d=>tokens.includes(d)))return role;
  return 'unknown';
}
function assemblyStem(entry){let name=String(entry.name??'');for(let i=0;i<3;i++){const n=name.replace(/[_-](?:bd|hd|fc|hr|body|head|face|hair|skel)$/i,'');if(n===name)break;name=n;}return name.toLowerCase();}
function identityHint(entry) {
  const raw = String(entry.name ?? '').replace(/\s*\(\d+\)$/, '');
  const tokens = words(raw); let variant = 'default';
  const marker = tokens.findIndex(w => ['skin', 'costume', 'outfit', 'variant'].includes(w));
  if (marker >= 0 && marker + 1 < tokens.length) variant = tokens.splice(marker, 2)[1];
  let core = tokens.filter(t => !generic.has(t) && !hairWords.has(t) && !/^lod\d+$/.test(t));
  if (core.length > 1 && /^\d{2,}$/.test(core.at(-1))) variant = core.pop();
  if (!core.length) {
    const directories = String(entry.container || entry.source || '').replaceAll('\\', '/').split('/').slice(0, -1);
    core = words(directories.at(-1) ?? raw).filter(t => !generic.has(t));
  }
  return { key: core.join('_') || raw.toLowerCase() || entry.id, tokens: core, variant, raw };
}
function buildCharacterCatalog(entries) {
  const groups = new Map(), hairs = [], heads=[], faces=[], members = new Map(),models=[];let unresolved=0;
  for (const entry of entries) {
    const kind = sourceKind(entry);
    const role = roleOf(entry.name, entry.container || entry.source);
    const hint = identityHint(entry);
    const family=sourceFamily(entry),audience=audienceOf(entry),record = { ...entry, role, hint, family, audience,stem:assemblyStem(entry) };
    members.set(entry.id, record);
    if(!isModelEntry(entry)){if(kind==='unclassified'||kind==='Package')unresolved++;continue;}
    models.push({...entry,role,audience,modelKind:kind,classificationVerified:false,classificationBasis:'source-type-with-path-name-hints'});
    if (role === 'hair') { hairs.push(record); continue; }
    if(role==='head'){heads.push(record);continue;}if(role==='face'){faces.push(record);continue;}
    if(role==='weapon')continue;
    const character = kind === 'Appearance' || kind === 'Animator' || (kind === 'SkeletalMesh'||(entry.modelKinds??[]).includes('SkeletalMesh')) && !['weapon', 'face', 'head', 'auxiliary'].includes(role) || kind === 'GameObject' && entry.hasAnimation;
    if (!character) continue;
    const key = family?family.scope:hint.key, id = hash('character:' + audience+':'+key);
    if (!groups.has(id)) groups.set(id, { id, label: family?family.label:hint.tokens.join(' / ') || entry.name, key, audience, basis: family?.basis??'internal-code-and-path-candidate', ownershipVerified: false, variants: [] });
    groups.get(id).variants.push({ id: entry.id, entryId: entry.id, label: family?.variantPath?family.variantPath+' · '+entry.name:hint.variant === 'default' ? entry.name : hint.variant + ' · ' + entry.name, composition:entry.composition??null,variantCode: hint.variant, name: entry.name, source: entry.source, type: entry.type, componentCount: entry.components?.length ?? null });
  }
  for(const group of groups.values())group.variants.sort((a,b)=>a.label.localeCompare(b.label,undefined,{numeric:true})||a.entryId.localeCompare(b.entryId));
  return { schemaVersion: 3, characters: [...groups.values()].sort((a, b) => a.label.localeCompare(b.label)),models,hairPool: hairs,headPool:heads,facePool:faces,members,coverage:{indexedEntries:entries.length,knownModelEntries:models.length,unclassifiedEntries:unresolved,groupedVariants:[...groups.values()].reduce((n,g)=>n+g.variants.length,0),knownModelsOutsideCharacterGroups:models.length-[...groups.values()].reduce((n,g)=>n+g.variants.length,0),modelListCompleteForIndexedTypes:true,allPackagesClassified:unresolved===0,officialAppearanceMappingVerified:false}, policy: 'lossless-model-inventory-source-references-first-v3' };
}
function partCandidates(catalog, entryId, roles=['hair']) {
  const selected = catalog.members.get(entryId); if (!selected) throw new Error('카탈로그에 없는 모델입니다.');
  const result = [];
  const a = new Set(selected.hint.tokens);
  const folder = p => String(p).replaceAll('\\', '/').split('/').slice(0, -1);
  const pool=[...catalog.hairPool,...catalog.headPool,...catalog.facePool].filter(p=>roles.includes(p.role));
  for (const hair of pool) {
    if (hair.id === entryId) continue;
    const reasons = []; let score = 0;
    const selectedRefs=referenceIds(selected),partRefs=referenceIds(hair),referenced=selectedRefs.has(hair.id)||partRefs.has(selected.id)||[...partRefs].some(id=>selectedRefs.has(id));
    if(referenced){score+=200;reasons.push('원본 계층·부품 참조 확인');}
    if(!referenced&&selected.family&&hair.family&&selected.family.scope!==hair.family.scope)continue;
    if(selected.family&&hair.family&&selected.family.scope===hair.family.scope){score+=40;reasons.push('동일 플레이어·직업 경로');}
    if(selected.stem&&selected.stem===hair.stem){score+=80;reasons.push('부품 접미사를 제외한 외형 코드 일치');}
    if (hair.hint.key === selected.hint.key) { score += 60; reasons.push('캐릭터·체형 코드 일치'); }
    else {
      const shared = hair.hint.tokens.filter(t => a.has(t));
      if (shared.length) { score += Math.min(30, shared.length * 12); reasons.push('공통 내부 코드: ' + shared.join(', ')); }
    }
    if (hair.hint.variant !== 'default' && hair.hint.variant === selected.hint.variant) { score += 15; reasons.push('외형 번호 일치'); }
    const left = folder(selected.source), right = folder(hair.source); let common = 0;
    while (common < left.length && common < right.length && left[common].toLowerCase() === right[common].toLowerCase()) common++;
    if (common && common >= Math.min(left.length, right.length) - 1) { score += 15; reasons.push('인접 외형 폴더'); }
    if (!score || !reasons.some(r => r.includes('코드')||r.includes('동일 플레이어')||r.includes('원본 계층'))) continue;
    result.push({ id: hair.id, name: hair.name, source: hair.source, role:hair.role,score, reasons,referenceVerified:referenced, sharedPool: true, styleVerified: false, geometryCompatibilityVerified: false });
  }
  return result.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}
const hairCandidates=(catalog,entryId)=>partCandidates(catalog,entryId,['hair']);
module.exports = { roleOf, identityHint, buildCharacterCatalog, hairCandidates,partCandidates,audienceOf,isModelEntry,sourceKind };
