"""Build a selected original actor plan from live source-owned metadata.

The native route input remains explicit until automatic discovery is verified.
No diagnostic controls report or prepared character list is consumed.
"""
import argparse,json,re,hashlib,sys
from pathlib import Path
import unity_bridge as bridge
from anime_native_plan import load_native_route_table,native_source_plan,native_root_location,routed_actor_identity
from anime_owner_plan import load_owner_inputs
from resource_file_manifest import ResourceFileSet,ResourceManifestError
from worker_runtime import failure_event


def main():
    p=argparse.ArgumentParser()
    p.add_argument('--request',type=Path)
    p.add_argument('--index-source',type=Path)
    p.add_argument('--catalog',type=Path)
    p.add_argument('--data-root',type=Path)
    p.add_argument('--actor-source',type=Path)
    p.add_argument('--actor-offset')
    p.add_argument('--actor-cab')
    p.add_argument('--actor-path-id')
    p.add_argument('--out',type=Path)
    a=p.parse_args()
    if a.request:
        request=json.loads(a.request.read_text(encoding='utf-8-sig'))
        if request.get('operation')!='verify-actor-plan':raise ValueError('ACTOR_PLAN_OPERATION_INVALID')
        if any(v is not None for k,v in vars(a).items() if k!='request'):raise ValueError('ACTOR_PLAN_REQUEST_OPTIONS_CONFLICT')
        for key in ['catalog','data_root','actor_source','out']:setattr(a,key,Path(request[key]))
        a.index_source=Path(request['index_source']) if request.get('index_source') else None
        for key in ['actor_offset','actor_cab','actor_path_id']:setattr(a,key,request[key])
        if not a.out.resolve().is_relative_to(a.request.resolve().parent):raise ValueError('ACTOR_PLAN_OUTPUT_ESCAPES_JOB')
    if any(v is None for k,v in vars(a).items() if k not in ['request','index_source']):p.error('explicit original actor, catalog, data root and output are required')
    data_root=a.data_root.resolve();source=a.actor_source.resolve();index=a.index_source.resolve() if a.index_source else None
    if not source.is_relative_to(data_root) or (index is not None and not index.is_relative_to(data_root)):raise ValueError('PLAN_SOURCE_ESCAPES_DATA_ROOT')
    base=data_root/'StreamingAssets';overlay=data_root/'Persistent'
    revision=(base/'res_revision').read_text(encoding='utf-8-sig').strip();anchor=(overlay/'base_revision').read_text(encoding='utf-8-sig').strip()
    match=re.fullmatch(r'(\d+)_[0-9a-fA-F]+',anchor)
    if not revision.isdecimal() or match is None:raise ResourceManifestError('RESOURCE_REVISION_LAYOUT_UNSUPPORTED')
    resources=ResourceFileSet(base/'res_version',overlay/'res_version_persist',base,overlay,base_revision=revision,overlay_base_revision=match[1])
    clr,handle=bridge.load_runtime();clr.AddReference(str(bridge.VENDOR/'K4os.Hash.xxHash.dll'))
    catalog=json.loads(a.catalog.read_text(encoding='utf-8-sig'))
    if catalog.get('schemaVersion')!=1 or catalog.get('profile')!='ZZZ' or catalog.get('formatVersion')!='anime-mhy1-metadata-1':raise ValueError('ANIME_SOURCE_CATALOG_SCHEMA_UNSUPPORTED')
    if a.request and request.get('expected_fingerprint') is not None and catalog.get('fingerprint')!=request['expected_fingerprint']:raise ValueError('SOURCE_CATALOG_STALE')
    if not data_root.is_relative_to(Path(catalog['root']).resolve()):raise ValueError('CATALOG_DATA_ROOT_MISMATCH')
    selected=load_owner_inputs(source,[str(source),a.actor_offset,a.actor_cab,a.actor_path_id])
    if index is not None:table,evidence=load_native_route_table(index)
    else:
        from anime_route_discovery import discover_native_route_table
        signature=hashlib.sha256()
        for path in [bridge.ROOT/'tools/anime_route_discovery.py',bridge.VENDOR/'AnimeStudio.dll',bridge.VENDOR/'AnimeStudio.Utility.dll']:
            with path.open('rb') as stream:
                for chunk in iter(lambda:stream.read(1024*1024),b''):signature.update(chunk)
        progress=lambda row:print(json.dumps(row),flush=True) if row.get('completed')==row.get('total') or row.get('completed',0)%1000==0 else None
        table,evidence=discover_native_route_table(catalog,resources,bridge.ROOT/'.cache/anime-native-route-inventory',signature.hexdigest(),progress)
    requested=[str(source),a.actor_offset,a.actor_cab,a.actor_path_id]
    root=native_root_location(table,resources,selected['rootBundleName'])
    routed=routed_actor_identity(requested,root);resolution=None
    if routed is not None:
        # The selected physical copy is not the one the original route loads.
        # Re-read the same CAB/PathID actor from the routed copy; never mix copies.
        try:rerouted=load_owner_inputs(Path(routed[0]),routed)
        except ValueError as error:raise ValueError('SELECTED_ACTOR_NOT_ON_NATIVE_ROUTE: '+str(error)) from error
        if rerouted['actor']['name']!=selected['actor']['name'] or rerouted['rootBundleName']!=selected['rootBundleName']:
            raise ValueError('SELECTED_ACTOR_NOT_ON_NATIVE_ROUTE: routed copy declares a different actor or root bundle')
        resolution={'requestedIdentity':requested,'resolvedIdentity':routed,'basis':'native-route-table-root-bundle',
                    'rootBundleName':selected['rootBundleName'],'routedBundleHashName':root['bundleHashName']}
        selected=rerouted
    plan=native_source_plan(table,catalog,resources,selected['rootBundleName'],asset_hashes=selected['assetHashes'])
    if a.request and request.get('model_only') is True and selected['nestedActor']:
        from anime_native_plan import selected_model_plan
        plan=selected_model_plan(table,plan,selected['modelDependencyCabs'])
    plan['nativeRouteEvidence']['source']=evidence
    plan['actorCopyResolution']=resolution
    plan['sourceQualitySelections']=selected['sourceQualitySelections']
    plan['distanceProxyRenderers']=selected['distanceProxies']
    plan['selectedActor']={k:selected['actor'][k] for k in ['identity','name','ownerIdentity']}
    a.out.parent.mkdir(parents=True,exist_ok=True);a.out.write_text(json.dumps(plan,ensure_ascii=False,indent=2),encoding='utf-8')
    print(json.dumps({'cabs':len(plan['cabs']),'inputs':len(plan['sources']),'nativeBundles':len(plan['bundleRoutes']),'qualitySelections':len(plan['sourceQualitySelections']),'scope':plan['scope']}))


if __name__=='__main__':
    try:main()
    except Exception as error:
        print(json.dumps(failure_event(error,'ANIME_SOURCE_PLAN_FAILED')),flush=True)
        sys.exit(1)
