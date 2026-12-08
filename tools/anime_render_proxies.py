"""Distance proxy renderers declared by an actor's original MonoRenderEntity.

The actor root's MonoRenderEntity serializes renderer PPtr arrays. Observed
shape (ZZZ avatars): a primary array whose renderers each own a NapLodController
(LOD0..LOD2 mesh paths) and a secondary array whose renderers own none (merged
whole-body proxy). Only that exact shape marks the secondary renderers as
distance proxies; any other shape leaves every renderer included.

Field names are not available (encrypted metadata); the decision uses source
structure and LOD-controller ownership, never renderer or mesh names.
"""
import struct

SCRIPT_CLASS='MonoRenderEntity'
BASIS='root-MonoRenderEntity-secondary-renderer-array-without-NapLodController'


def renderer_arrays(raw,renderer_ids):
    """(int32 count, count x PPtr(fileId 0, pathId)) runs whose targets are all known renderers."""
    found=[];i=0;renderer_ids=set(renderer_ids)
    while i+4<=len(raw):
        count=struct.unpack_from('<i',raw,i)[0]
        if 1<=count<=256 and i+4+12*count<=len(raw):
            items=[struct.unpack_from('<iq',raw,i+4+12*k) for k in range(count)]
            if all(file_id==0 and path_id in renderer_ids for file_id,path_id in items):
                found.append({'offset':i,'pathIds':[path_id for _,path_id in items]});i+=4+12*count;continue
        i+=4
    return found


def distance_proxies(entities,actor_renderers,lod_controlled):
    """Return (proxy pathIds, evidence). Empty unless the exact two-array shape holds."""
    def skip(reason,**extra):return [],{'status':'not-applicable','reason':reason,**extra}
    if len(entities)!=1:return skip('root-render-entity-count-'+str(len(entities)))
    arrays=renderer_arrays(entities[0],actor_renderers)
    if len(arrays)!=2:return skip('renderer-array-count-'+str(len(arrays)))
    primary,secondary=[a['pathIds'] for a in arrays]
    if set(primary)&set(secondary) or len(set(secondary))!=len(secondary):return skip('renderer-arrays-overlap')
    if not all(p in lod_controlled for p in primary):return skip('primary-renderers-not-all-lod-controlled')
    if any(p in lod_controlled for p in secondary):return skip('secondary-renderer-has-lod-controller')
    return list(secondary),{'status':'proxies-identified','basis':BASIS,'fieldNamesVerified':False,
        'primaryArray':{'offset':arrays[0]['offset'],'count':len(primary)},'secondaryArray':{'offset':arrays[1]['offset'],'count':len(secondary)}}


def collect_distance_proxies(manager,actor,controls):
    """Apply distance_proxies to one loaded actor; returns renderer identities and evidence."""
    import unity_bridge as bridge
    from unity_cab_plan import source_key
    owner=actor.get('ownerIdentity')
    if not owner:return {'renderers':[],'evidence':{'status':'not-applicable','reason':'actor-owner-unresolved'}}
    def key(identity):return (source_key(identity[0]),str(int(identity[1])),identity[2],str(int(identity[3])))
    owner_key=key(owner);components=set(actor['componentIds'])
    renderers={int(r['pathId']):r for r in controls['renderers'] if r.get('ownerIdentity') and source_key(r['ownerIdentity'][0])==owner_key[0]
               and r['offset']+':'+r['cab']+':'+r['pathId'] in components}
    lod_owners={key(c['ownerIdentity']) for c in controls['controlsWithPaths'] if c.get('scriptClass')=='NapLodController' and c.get('ownerIdentity')}
    lod_controlled={p for p,r in renderers.items() if key(r['ownerIdentity']) in lod_owners}
    entities=[]
    for obj in bridge.all_objects(manager):
        if str(obj.GetType().Name)!='MonoBehaviour':continue
        found,go=obj.m_GameObject.TryGet()
        if not found or (source_key(str(go.assetsFile.originalPath)),str(go.assetsFile.offset),str(go.assetsFile.fileName),str(go.m_PathID))!=owner_key:continue
        ok,script=obj.m_Script.TryGet()
        if ok and str(script.m_ClassName)==SCRIPT_CLASS:entities.append(bytes(obj.GetRawData()))
    proxies,evidence=distance_proxies(entities,renderers,lod_controlled)
    rows=[{'cab':renderers[p]['cab'],'offset':renderers[p]['offset'],'pathId':renderers[p]['pathId'],'owner':renderers[p].get('owner')} for p in proxies]
    return {'renderers':rows,'evidence':evidence}
