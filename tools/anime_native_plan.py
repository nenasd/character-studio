"""Build explicit CAB inputs from original native routes and current manifest.

The Res table's numeric block filename convention is localized to this adapter.
No game/character names or path priority guesses are used to choose a copy.
"""
from collections import defaultdict
from unity_cab_plan import identity,source_key,cab_key
from pathlib import Path
import hashlib

def load_native_route_table(source,namespace='Res'):
    from unity_native_routes import decode_native_route_table
    from System import Array,String
    from AnimeStudio import AssetsManager,GameManager,GameType
    source=Path(source).resolve()
    if source.stat().st_size>64*1024**2:raise ValueError('NATIVE_ROUTE_SOURCE_BOUND_EXCEEDED')
    manager=AssetsManager();manager.Game=GameManager.GetGame(GameType.ZZZ);manager.SkipProcess=True;manager.Silent=True;manager.ResolveDependencies=False
    tables=[]
    try:
        manager.LoadFiles(Array[String]([str(source)]),False)
        for file in manager.assetsFileList:
            for item in file.m_Objects:
                if int(item.classID)!=6776977:continue
                if int(item.byteSize)>128*1024**2:raise ValueError('NATIVE_ROUTE_OBJECT_BOUND_EXCEEDED')
                file.reader.Position=item.byteStart;data=bytes(file.reader.ReadBytes(int(item.byteSize)))
                if len(data)!=int(item.byteSize):raise ValueError('NATIVE_ROUTE_OBJECT_TRUNCATED')
                table=decode_native_route_table(data)
                if table.name==namespace:tables.append((table,{'source':str(source),'cab':str(file.fileName),'pathId':str(item.m_PathID),'objectSha256':hashlib.sha256(data).hexdigest()}))
        if len(tables)!=1:raise ValueError('NATIVE_ROUTE_NAMESPACE_NOT_UNIQUE')
        return tables[0]
    finally:manager.Clear()

def native_asset_address(path):
    from System import Array,Byte,String
    from K4os.Hash.xxHash import XXH64
    raw=str(String(path).ToLowerInvariant()).encode('utf-8')
    return str(XXH64.DigestOf(Array[Byte](raw),0,len(raw)))

def native_root_location(table,resources,bundle_name):
    """Physical (source, offset) the original route table loads for a root bundle."""
    roots=table.named_bundles([bundle_name])
    if len(roots)!=1:raise ValueError('NATIVE_ROOT_BUNDLE_NOT_UNIQUE')
    root=roots[0]
    return {'source':resources.current_source('Blocks/'+root['blockHashName']+'.blk'),'offset':str(int(root['offset'])),
            'bundleHashName':root['bundleHashName']}

def routed_actor_identity(selected_identity,root):
    """Same-CAB actor identity at the routed root copy, or None if already routed.

    Several active blocks may carry equal-named CAB copies with different bytes.
    The publisher route table, not path order or names, decides the loaded copy.
    """
    source,offset,cab,path_id=selected_identity
    if (source_key(source),str(int(offset)))==(source_key(root['source']),root['offset']):return None
    return [root['source'],root['offset'],cab,str(int(path_id))]

def native_source_plan(table,catalog,resources,bundle_name,*,asset_hashes=()):
    roots=table.named_bundles([bundle_name])
    if len(roots)!=1:raise ValueError('NATIVE_ROOT_BUNDLE_NOT_UNIQUE')
    hashes=list(dict.fromkeys(str(v) for v in asset_hashes));extra=table.routes(hashes) if hashes else []
    by_hash=defaultdict(list)
    for route in extra:by_hash[route['pathHash']].append(route)
    if any(len(by_hash[h])!=1 for h in hashes):raise ValueError('NATIVE_REQUIRED_ASSET_ROUTE_NOT_UNIQUE')
    nodes={}
    for index in [roots[0]['index']]+[by_hash[h][0]['bundle']['index'] for h in hashes]:
        for node in table.closure(index):nodes.setdefault(node['index'],node)
    wanted={};bundle_routes=[]
    for node in nodes.values():
        source=resources.current_source('Blocks/'+node['blockHashName']+'.blk')
        key=(source_key(source),node['offset'])
        if key in wanted and wanted[key]['bundleHashName']!=node['bundleHashName']:raise ValueError('CONFLICTING_NATIVE_BUNDLE_AT_SOURCE_OFFSET')
        wanted[key]=node
        bundle_routes.append({**node,'source':source,'bundleName':node['bundleHashName']+'.bundle'})
    indexed=defaultdict(list)
    for row in catalog['cabs']:
        key=(source_key(row['source']),str(int(row['offset'])))
        if key in wanted:indexed[key].append(row)
    missing=set(wanted)-set(indexed)
    if missing:raise ValueError('NATIVE_REQUIRED_CAB_NOT_INDEXED: '+str(sorted(missing)))
    cabs=[];sources={};seen={}
    for key in wanted:
        for row in indexed[key]:
            physical=identity(row)
            if physical in seen:
                if seen[physical]!=row:raise ValueError('CONFLICTING_NATIVE_CAB_METADATA')
                continue
            seen[physical]=row;cabs.append(row)
            source=sources.setdefault(key[0],{'path':row['source'],'offsets':[],'cabs':[]})
            if row['offset'] not in source['offsets']:source['offsets'].append(row['offset'])
            source['cabs'].append(row['name'])
    return {'cabs':cabs,'sources':list(sources.values()),'bundleRoutes':bundle_routes,'exemptions':[],
        'nativeRouteEvidence':{'schema':table.evidence(),'rootBundleName':bundle_name,'additionalAssetHashes':hashes,'resourceManifest':resources.evidence},
        'scope':'native-required-bundles-and-physical-CABs-not-appearance-acceptance'}


def selected_model_plan(table,plan,dependency_cabs):
    """Keep the actor's original object references and their native closures.

    A scene prefab's dependency closure also contains unrelated actors, scenery,
    and effects. Only the selected actor's renderer/avatar pointers and verified
    quality paths seed model decoding. Physical copies still come from Res.
    """
    routes={(source_key(r['source']),str(int(r['offset']))):r for r in plan['bundleRoutes']}
    by_cab=defaultdict(set)
    for cab in plan['cabs']:
        location=(source_key(cab['source']),str(int(cab['offset'])))
        by_cab[cab_key(cab['name'])].add(routes[location]['index'])
    roots=table.named_bundles([plan['nativeRouteEvidence']['rootBundleName']])
    if len(roots)!=1:raise ValueError('NATIVE_ROOT_BUNDLE_NOT_UNIQUE')
    kept={roots[0]['index']};seeds=set()
    for name in dependency_cabs:
        candidates=by_cab[cab_key(name)]
        if len(candidates)!=1:raise ValueError('SELECTED_MODEL_REFERENCE_NOT_UNIQUE: '+name)
        seeds.update(candidates)
    hashes=plan['nativeRouteEvidence']['additionalAssetHashes']
    for route in table.routes(hashes) if hashes else []:seeds.add(route['bundle']['index'])
    # The scene root is retained as an object source, not as an all-scene seed.
    for index in seeds-{roots[0]['index']}:
        kept.update(row['index'] for row in table.closure(index))
    if not kept.issubset({r['index'] for r in routes.values()}):raise ValueError('SELECTED_MODEL_REFERENCE_ESCAPES_NATIVE_PLAN')
    bundle_routes=[r for r in plan['bundleRoutes'] if r['index'] in kept]
    locations={(source_key(r['source']),str(int(r['offset']))) for r in bundle_routes}
    cabs=[r for r in plan['cabs'] if (source_key(r['source']),str(int(r['offset']))) in locations]
    sources={}
    for row in cabs:
        source=sources.setdefault(source_key(row['source']),{'path':row['source'],'offsets':[],'cabs':[]})
        if row['offset'] not in source['offsets']:source['offsets'].append(row['offset'])
        source['cabs'].append(row['name'])
    return {**plan,'cabs':cabs,'sources':list(sources.values()),'bundleRoutes':bundle_routes,
            'selectedModelScope':{'basis':'selected-renderer-avatar-pointers-and-quality-path-routes',
                'originalSceneBundles':len(routes),'selectedBundles':len(bundle_routes),'dependencyCabs':dependency_cabs}}
