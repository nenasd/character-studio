"""Plan source-owned render inputs; character names are never join keys."""
import re
from pathlib import Path
from unity_cab_plan import source_key


def selected_owner_inputs(controls, actor_identity, address_hash):
    def key(value):
        if not isinstance(value,(list,tuple)) or len(value)!=4:
            raise ValueError('ORIGINAL_OBJECT_IDENTITY_INVALID')
        return (source_key(value[0]),str(int(value[1])),value[2],str(int(value[3])))
    selected=key(actor_identity)
    actors=[a for a in controls['actors'] if key(a['identity'])==selected]
    if len(actors)!=1:raise ValueError('SELECTED_ORIGINAL_ACTOR_NOT_UNIQUE')
    actor=actors[0]
    if actor['metadata'].get('unresolved') or not actor['metadata'].get('ownerResolved'):
        raise ValueError('SELECTED_ORIGINAL_OWNER_UNRESOLVED')
    if actor.get('ownerAncestryError'):raise ValueError(actor['ownerAncestryError'])
    owner=key(actor['ownerIdentity'])
    owners={owner,*[key(value) for value in actor.get('ownerAncestors',[])]}
    links=[a for a in actor['bundleAddresses'] if
           (source_key(a['source']),str(int(a['offset'])),a['cab'],str(int(a['target']['pathId']))) in owners
           and a['target']['fileId']==0]
    names=set(a['bundleName'] for a in links)
    if len(names)!=1:raise ValueError('SELECTED_ACTOR_ROOT_BUNDLE_NOT_UNIQUE')
    name=next(iter(names))
    if not re.fullmatch(r'\d+\.bundle',name):raise ValueError('SOURCE_BUNDLE_NAME_LAYOUT_UNSUPPORTED')
    ids=set(actor['componentIds'])
    renderers=[r for r in controls['renderers'] if
               r.get('ownerIdentity') and source_key(r['ownerIdentity'][0])==selected[0] and
               r['offset']+':'+r['cab']+':'+r['pathId'] in ids]
    if len(renderers)!=len(ids):raise ValueError('SELECTED_RENDERER_IDENTITY_UNRESOLVED')
    dependencies=[p['cab'] for r in renderers for p in r.get('modelReferences',[])]
    avatar=actor.get('avatarReference')
    if avatar and int(avatar['pathId']):dependencies.append(avatar['cab'])
    owners={key(r['ownerIdentity']) for r in renderers}
    quality=[];hashes=[]
    for control in controls['controlsWithPaths']:
        if not control.get('ownerIdentity') or key(control['ownerIdentity']) not in owners:
            continue
        if control['scriptClass']!='NapLodController':continue
        paths=control.get('orderedMeshPathArray',{}).get('entries',[])
        if control.get('verifiedPayloadOffset') is None or not paths or any(
            p.get('index')!=i or not p.get('value','').lower().endswith('.mesh') for i,p in enumerate(paths)):
            raise ValueError('SOURCE_QUALITY_PATH_ARRAY_UNRESOLVED')
        hashes.append(address_hash(paths[0]['value']))
        quality.append({k:control[k] for k in ['cab','offset','pathId','ownerIdentity']})
        quality[-1].update(sourcePaths=paths,selectedIndex=0,basis='verified-source-controller-array-highest-detail')
    return {'actor':actor,'rootBundleName':name[:-7], 'assetHashes':list(dict.fromkeys(hashes)),
            'sourceQualitySelections':quality,'modelDependencyCabs':list(dict.fromkeys(dependencies)),
            'nestedActor':all(str(a['target']['pathId'])!=owner[3] for a in links)}


def load_owner_inputs(source, actor_identity):
    """Load only original hierarchy/config/address bodies for selected actor."""
    from System import Array,String
    from AnimeStudio import AssetsManager,GameManager,GameType
    from anime_selected_assets import process_asset_bodies
    from anime_owner_controls import collect_owner_controls
    from anime_native_plan import native_asset_address
    source=Path(source).resolve()
    if source_key(source)!=source_key(actor_identity[0]):raise ValueError('ACTOR_SOURCE_MISMATCH')
    manager=AssetsManager();manager.Game=GameManager.GetGame(GameType.ZZZ)
    manager.SkipProcess=True;manager.Silent=True;manager.ResolveDependencies=False
    try:
        manager.LoadFiles(Array[String]([str(source)]),False)
        process_asset_bodies(manager,{1,4,23,33,95,114,115,137,142})
        controls=collect_owner_controls(manager,str(source))
        inputs=selected_owner_inputs(controls,actor_identity,native_asset_address)
        from anime_render_proxies import collect_distance_proxies
        inputs['distanceProxies']=collect_distance_proxies(manager,inputs['actor'],controls)
        return inputs
    finally:manager.Clear()
