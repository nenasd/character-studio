"""Build a source index, not a claim that all discovered forms are playable skins."""
import json,re,hashlib,collections
from pathlib import Path
ROOT=Path('F:/HIT2/character-studio'); MAPS=ROOT/'extraction/zzz/maps'
entries=[]; map_info=[]
for stem in ['zzz','zzz_patch']:
 p=MAPS/(stem+'.json'); data=json.loads(p.read_text(encoding='utf-8-sig'))
 map_info.append({'id':stem,'path':str(p),'sha256':hashlib.sha256(p.read_bytes()).hexdigest(),'entries':len(data['AssetEntries'])})
 for e in data['AssetEntries']: entries.append(dict(e,Map=stem))
bytype=collections.defaultdict(list)
for e in entries: bytype[e['Type']].append(e)
names={k:set(e['Name'] for e in v) for k,v in bytype.items()}
basepat=r'Avatar_(Female|Male)_Size\d+_'
models=sorted(n[:-6] for n in names['Animator'] if re.fullmatch(basepat+r'[A-Za-z0-9_]+_Model',n))
helpers={'Weapon','Wood','Pot','FX','Maozi','Cat','Disc','Kuriaki','KuriakiWeapon','Case','YuansyMedium','Anastacia','Drusilla','Hand_L','Hand_R','Leg_L','Leg_R'}
explicit={'EllenOnCampus':('Ellen','OnCampus'),'BelleHomewear':('Belle','Homewear'),'WiseHomewear':('Wise','Homewear')}
variants=collections.defaultdict(list); excluded=[]
for m in models:
 match=re.fullmatch(r'(Avatar_(?:Female|Male)_Size\d+_)(.+)',m)
 if not match: continue
 prefix,rest=match.groups()
 if '_' in rest:
  base,suffix=rest.split('_',1)
  if suffix in helpers or suffix.endswith('_Weapon') or any(suffix.startswith(x+'_') for x in helpers):
   excluded.append({'modelName':m+'_Model','reason':'accessory_or_body_part_naming_not_a_skin'}); continue
 elif rest in explicit: base,suffix=explicit[rest]
 else: base,suffix=rest,'default'
 variants[prefix+base].append((suffix,m))

def refs(es):
 out=[]; seen=set()
 for e in es:
  key=tuple(e.get(k) for k in ['Map','Source','Offset','PathID','Name','Type'])
  if key in seen:continue
  seen.add(key)
  out.append({'name':e['Name'],'type':e['Type'],'source':e['Source'],'pathId':str(e['PathID']),'offset':e['Offset'],'container':str(e['Container']),'hash':e.get('Hash'),'map':e['Map'],'cab':None})
 return sorted(out,key=lambda x:(x['map']!='zzz_patch',x['name'],x['source'],x['pathId']))

def group(es):
 return {'count':len(es),'uniqueNames':len(set(e['Name'] for e in es)),'entries':refs(es)}
chars=[]
for identity,vs in sorted(variants.items()):
 prefix=re.match(r'Avatar_(?:Female|Male)_Size\d+_',identity).group(); code=identity[len(prefix):]
 char={'id':code,'internalRoot':identity,'label':code,'labelSource':'internal_asset_identifier','localizedName':None,'playableStatus':'not_verified_from_game_tables','variants':[]}
 for suffix,model in sorted(vs,key=lambda x:(x[0]!='default',x[0])):
  actoroptions=[model,model.replace('_','')] # second unused; correct candidates below
  actoroptions=[model,identity+suffix] if suffix!='default' else [identity]
  actoroptions=[x for x in actoroptions if x in names['Animator']]
  actor=[e for e in bytype['Animator'] if e['Name'] in actoroptions]
  modelanim=[e for e in bytype['Animator'] if e['Name']==model+'_Model']
  avatar_names={model+'_ModelAvatar',model+'_Avatar'}|{n+'_Avatar' for n in actoroptions}
  avatar=[e for e in bytype['Avatar'] if e['Name'] in avatar_names]
  meshprefix='SeparateMesh_'+model+'_Model_'; plain=model[len(prefix):]+'_'
  # Exact model prefix for split geometry; plain mesh names are evidence only until SMR pointer resolution.
  nested=[other[len(prefix):]+'_' for s,other in vs if other!=model and other.startswith(model+'_')]
  meshes=[e for e in bytype['Mesh'] if e['Name'].startswith(meshprefix) or (e['Name'].startswith(plain) and not any(e['Name'].startswith(n) for n in nested))]
  lodrx=re.compile(r'(?:_LOD\d+|_LOD00\d|HairShadow|_Shadow)',re.I)
  high=[e for e in meshes if not lodrx.search(e['Name'])]
  proxies=[e for e in meshes if lodrx.search(e['Name'])]
  clip_prefixes=sorted({n+'_Ani_' for n in actoroptions+[model]})
  clips=[e for e in bytype['AnimationClip'] if any(e['Name'].startswith(p) for p in clip_prefixes)]
  class_counts={k:len(set(e['Name'] for e in clips if re.search(p,e['Name'],re.I))) for k,p in {'locomotion':r'_Ani_(?:Walk|Run|Dash|Idle)','normalAttack':r'_Ani_Attack_Normal','emoteCandidate':r'_Ani_(?:Taunt|Idle_AFK|Galgame|UI)','otherCombat':r'_Ani_(?:Attack|Dodge|Evade|Hit|Die)'}.items()}
  presentations=sorted(n for n in names['Animator'] if any(n.startswith(a+'_') for a in actoroptions) and n!=model+'_Model')
  story=suffix in {'Youth','Illness','Origin','Ramiel'} or code in {'CampusLead','Lindverne','Sunbringer','SeedSr'}
  form=suffix in {'Cockpit','Note','Cuteness','Ghost'} or code=='AriaRobot'
  kind='default' if suffix=='default' else ('story_or_internal_form' if story or form else 'outfit_candidate')
  ready=identity.endswith('_Anbi') and suffix=='default'
  complete=bool(actor and avatar and high and clips)
  char['variants'].append({'id':suffix,'label':suffix,'kind':kind,'skinSelectableInGame':'not_verified','readiness':'ready' if ready else 'source-indexed','preflightRequired':not ready,'confidence':'verified_export' if ready else ('strong_asset_chain' if complete else 'partial_asset_chain'),'sourceBindings':{'verifiedRecipe':str(ROOT/'extraction/zzz/local/anbi-gltf.json') if ready else None,'baseVariantCandidate':({'characterId':code,'variantId':'default','status':'inspect_reference_graph_before_inheriting_meshes_or_clips'} if suffix!='default' and any(x[0]=='default' for x in vs) else None),'actorExactNames':actoroptions,'actors':refs(actor),'modelExactName':model+'_Model','modelAnimators':refs(modelanim),'avatarCandidates':refs(avatar),'separateMeshPrefix':meshprefix,'plainMeshPrefix':plain,'meshMatchPolicy':'resolve_actor_SMR_and_CAB_references_before_loading_plain_mesh_candidates','meshes':group(high),'excludedLodOrShadowMeshes':group(proxies),'animationPrefixes':clip_prefixes,'animations':group(clips),'animationCategoryCounts':class_counts,'presentationNamesNotSkins':presentations},'notes':(['Existing local/anbi-gltf.json pins tested actor, Avatar and SeparateMesh blocks.'] if ready else ['Map-level candidates only; validate hierarchy, actual SMR mesh bindings and controller clips before export.'])})
 if any(v['sourceBindings']['animationCategoryCounts']['normalAttack'] for v in char['variants']): char['entityKind']='combat_avatar_candidate'
 elif code in {'Belle','Wise'}:char['entityKind']='protagonist_avatar_candidate'
 else:char['entityKind']='story_or_unclassified_avatar'
 chars.append(char)
covered={a for c in chars for v in c['variants'] for a in v['sourceBindings']['actorExactNames']}
rootnames=sorted(n for n in names['Animator'] if re.fullmatch(basepat+r'[A-Za-z0-9]+',n))
unresolved=[{'internalName':n,'reason':'no_matching_full_model_chain_in_catalog; may be alias, prop, transformation or unreconciled identity','actors':refs([e for e in bytype['Animator'] if e['Name']==n])} for n in rootnames if n not in covered]
result={'schemaVersion':1,'kind':'source-discovery-catalog','game':{'id':'zzz','name':'Zenless Zone Zero','installation':'F:/ZenlessZoneZero Game','version':'3.3.0','engine':'Unity','readOnlySource':True},'evidence':{'maps':map_info,'rawEntries':len(entries),'typeCounts':{k:len(v) for k,v in bytype.items()},'allAvatarAnimatorNames':len([n for n in names['Animator'] if n.startswith('Avatar_')]),'exactUnsuffixedActorNames':len(rootnames),'method':'offline_asset_map_names_and_reference_candidates; no_game_table_or_runtime_pointer_validation'},'characters':chars,'unresolvedActorRoots':unresolved,'excludedModelParts':excluded,'limitations':['Internal labels preserve source names and are not verified localized names or live playable roster.','Outfit candidates are asset-distinct models, not proof of a user selectable store skin.','MainCity, NPC, UI, Transform, LoD and model helper Animators are presentation variants, not separate skins.','PathID is local to serialized CAB; source file + offset and CAB resolution are required. Container and Hash are opaque map metadata, not CAB names.','Base and patch maps are kept separate. Prefer patch only after dependency/CAB validation; duplicate names must not be overwritten.','Only Anbi default has completed actual extraction and viewer validation. Anbi map has 134 family clip names but tested controller has 67: family name matching is not controller membership.','An outfit may share base face, hair, bones or clips. Plain mesh candidates must not be loaded solely by name.']}
result['summary']={'characters':len(chars),'variants':sum(len(c['variants']) for c in chars),'outfitCandidates':sum(v['kind']=='outfit_candidate' for c in chars for v in c['variants']),'internalForms':sum(v['kind']=='story_or_internal_form' for c in chars for v in c['variants']),'readyVariants':1,'strongAssetChains':sum(v['confidence']=='strong_asset_chain' for c in chars for v in c['variants']),'unresolvedActorRoots':len(unresolved),'excludedModelParts':len(excluded)}
out=ROOT/'catalog/zzz-discovery.json';out.parent.mkdir(exist_ok=True);out.write_text(json.dumps(result,ensure_ascii=False,indent=2),encoding='utf-8')
print(json.dumps(result['summary']));print('bytes',out.stat().st_size)
for c in chars:
 if len(c['variants'])>1:print(c['id'],[(v['id'],v['confidence']) for v in c['variants']])
