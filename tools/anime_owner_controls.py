"""Source-owned configuration evidence reusable by planning and diagnostics.

Reads hierarchy/configuration/address classes only. No geometry, texture,
material or clip bodies. The caller owns and clears the manager.
"""
import collections
import unity_bridge as bridge
from anime_selected_assets import process_asset_bodies
from unity_asset_paths import length_prefixed_asset_paths
from unity_config_fields import mono_payload_offset,aligned_string_array
from anime_hierarchy import animator_hierarchies,object_identity
from anime_bundle_addresses import collect_bundle_addresses,pointer_target


def owner_ancestors(owner):
    """Follow original Transform parents, preserving physical object identities."""
    ancestors=[];seen={object_identity(owner)}
    while True:
        transform=getattr(owner,'m_Transform',None)
        if transform is None:break
        pointer=transform.m_Father
        if int(pointer.m_PathID)==0:break
        found,parent=pointer.TryGet()
        if not found:raise ValueError('SELECTED_OWNER_PARENT_UNRESOLVED')
        found,owner=parent.m_GameObject.TryGet()
        if not found:raise ValueError('SELECTED_OWNER_PARENT_UNRESOLVED')
        identity=object_identity(owner)
        if identity in seen:raise ValueError('SELECTED_OWNER_PARENT_CYCLE')
        seen.add(identity);ancestors.append(list(identity))
    return ancestors


def collect_owner_controls(manager,source):
    hierarchy=animator_hierarchies(manager);addresses=collect_bundle_addresses(manager);actors=[]
    for actor in bridge.all_objects(manager):
        if str(actor.GetType().Name)!='Animator':continue
        identity=object_identity(actor);row=hierarchy[identity];found,owner=actor.m_GameObject.TryGet()
        owner_id=object_identity(owner) if found else None
        ancestry_error=None
        try:ancestors=owner_ancestors(owner) if found else []
        except ValueError as error:ancestors=[];ancestry_error=str(error)
        owners={owner_id,*map(tuple,ancestors)} if found else set()
        bundle_links=[a for a in addresses if (a['source'],a['offset'],a['cab'],a['target']['pathId']) in owners and a['target']['fileId']==0]
        actors.append({'identity':list(identity),'name':str(actor.Name),'ownerIdentity':list(owner_id) if owner_id else None,'ownerAncestors':ancestors,'ownerAncestryError':ancestry_error,'bundleAddresses':bundle_links,
            'avatarReference':pointer_target(actor.assetsFile,actor.m_Avatar),
            'componentIds':[c['id'] for c in row['components']],'metadata':row['hierarchyMetadata']})
    types=collections.Counter();controls=[];renderers=[]
    for obj in bridge.all_objects(manager):
        kind=str(obj.GetType().Name);types[kind]+=1
        if kind not in ['MonoBehaviour','SkinnedMeshRenderer','MeshRenderer']:continue
        file=obj.assetsFile
        entry={'cab':str(file.fileName),'offset':str(file.offset),'pathId':str(obj.m_PathID)}
        found,go=obj.m_GameObject.TryGet();entry['owner']=str(go.Name) if found else None
        entry['ownerPointer']={'fileId':int(obj.m_GameObject.m_FileID),'pathId':str(obj.m_GameObject.m_PathID)}
        entry['ownerIdentity']=list(object_identity(go)) if found else None
        if kind=='MonoBehaviour':
            raw=bytes(obj.GetRawData())
            if len(raw)>4*1024**2:raise ValueError('DIAGNOSTIC_CONTROL_PAYLOAD_BOUND_EXCEEDED')
            paths=length_prefixed_asset_paths(raw)
            script=obj.m_Script;found,target=script.TryGet()
            entry.update(scriptClass=str(target.m_ClassName) if found else None,
                scriptReference={'fileId':int(script.m_FileID),'pathId':str(script.m_PathID)},bytes=len(raw),assetPaths=paths)
            if str(file.unityVersion).startswith('2019.'):
                start=mono_payload_offset(raw,entry['ownerPointer'],entry['scriptReference'],str(obj.m_Name))
                entry['verifiedPayloadOffset']=start
                if start is not None and entry['scriptClass']=='NapLodController':
                    try:entry['orderedMeshPathArray']=aligned_string_array(raw,start)
                    except ValueError as error:entry['arrayError']=str(error)
            if paths:controls.append(entry)
        else:
            pointer=getattr(obj,'m_Mesh',None)
            if pointer is None and found:pointer=getattr(getattr(go,'m_MeshFilter',None),'m_Mesh',None)
            entry.update(type=kind,meshPointer={'fileId':int(pointer.m_FileID),'pathId':str(pointer.m_PathID)} if pointer is not None else None)
            entry['modelReferences']=[pointer_target(file,p) for p in obj.m_Materials if int(p.m_PathID)]
            if pointer is not None and int(pointer.m_PathID):entry['modelReferences'].append(pointer_target(file,pointer))
            renderers.append(entry)
    result={'scope':'single-source hierarchy/config path leads only; no meshes, materials, textures, clips or assembly acceptance',
        'source':str(source),'bodyTypes':dict(types),'actors':actors,'controlsWithPaths':controls,'renderers':renderers,'assemblyVerified':False}
    return result
