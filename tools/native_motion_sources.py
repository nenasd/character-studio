"""Exact clip metadata selection within a proven native dependency plan."""
import hashlib,json,zlib
from pathlib import Path
from unity_cab_plan import source_key

def clip_identity(row):return (source_key(row['sourceInput']),str(int(row['sourceOffset'])),row['cab'],str(int(row['pathId'])))

def source_transform_paths(actor):
    ok,root=actor.m_GameObject.TryGet();pending=[(root,'')] if ok else [];seen=set();paths=[];unresolved=[]
    if not ok:unresolved.append('animator-owner')
    while pending:
        go,path=pending.pop();file=go.assetsFile;identity=(str(file.originalPath),str(file.offset),str(file.fileName),str(go.m_PathID))
        if identity in seen:unresolved.append(path+':repeated-transform-owner');continue
        seen.add(identity);paths.append(path);transform=getattr(go,'m_Transform',None)
        if transform is None:unresolved.append(path+':transform');continue
        for pointer in transform.m_Children:
            found,child=pointer.TryGet()
            if not found:
                if int(pointer.m_PathID):unresolved.append(path+':child:'+str(pointer.m_PathID))
                continue
            found,child_go=child.m_GameObject.TryGet()
            if not found:unresolved.append(path+':child-owner');continue
            pending.append((child_go,path+'/'+str(child_go.Name) if path else str(child_go.Name)))
    hashes={}
    for path in paths:hashes.setdefault(str(zlib.crc32(path.encode('utf-8'))),[]).append(path)
    return {'scope':'original-selected-actor-GameObject-Transform-pointers','paths':paths,'pathHashes':hashes,'unresolved':unresolved}

def planned_clips(plan,catalog,read_snapshot):
    wanted={(source_key(r['source']),str(int(r['offset'])),r['name']) for r in plan['cabs']}
    sources={k[0] for k in wanted};clips={}
    for item in catalog['inputs']:
        if source_key(item['path']) not in sources:continue
        facts=read_snapshot(item['snapshot'])
        if source_key(facts['source'])!=source_key(item['path']) or facts['sourceSha256']!=item['sha256']:raise ValueError('MOTION_SOURCE_SNAPSHOT_CHANGED')
        for row in facts['clips']:
            cabs=[row['cab']] if row.get('cab') else row.get('cabCandidates',[])
            candidates=[cab for cab in cabs if (source_key(row['sourceInput']),str(int(row['sourceOffset'])),cab) in wanted]
            if not candidates:continue
            if len(candidates)!=1:raise ValueError('MOTION_SOURCE_CAB_AMBIGUOUS')
            selected={**row,'cab':candidates[0]};identity=clip_identity(selected)
            if identity in clips:raise ValueError('DUPLICATE_ORIGINAL_CLIP_IDENTITY')
            relative=Path(row['sourceInput']).resolve().relative_to(Path(catalog['root']).resolve()).as_posix()
            selected['source']='unity:'+hashlib.sha256(json.dumps([relative,*identity[1:]]).encode()).hexdigest()
            clips[identity]=selected
    return list(clips.values())

def audit_transform_tracks(model):
    paths=set()
    def visit(frame):
        paths.add(str(frame.Path))
        for i in range(frame.Count):visit(frame[i])
    visit(model.RootFrame);missing=[];morphs=[];tracks=0
    for animation in model.AnimationList:
        for track in animation.TrackList:
            has_keys=any(getattr(track,k).Count for k in ['Translations','Rotations','Scalings'])
            if has_keys:
                tracks+=1
                if not track.Path or str(track.Path) not in paths:missing.append(str(track.Path))
            if track.BlendShape and track.BlendShape.Keyframes.Count:morphs.append(str(track.Path))
    return {'transformTracks':tracks,'unboundTransformPaths':missing,'morphTracksWithoutSurface':morphs}

def classify_transform_bindings(bindings,hierarchy,selected_avatar,other_avatars,*,source_linked,authoring_rig=None):
    """Require original hierarchy and Avatar evidence before excluding a variant channel.

    A bone omitted by an optimized hierarchy is still required when the selected
    Avatar contains it. Names, file order and another character's rig never fill
    that gap. Keep the original channel identities in the result.
    """
    result={'selected':[],'outsideSelectedVariant':[],'originalUnbound':[],'unresolved':[],'runtimeBindings':[]}
    for binding in bindings:
        if binding['typeID']!='Transform':
            result['runtimeBindings'].append(binding);continue
        if str(binding['attribute']) not in ['1','2','3']:
            result['unresolved'].append({**binding,'reason':'transform-property-not-supported'});continue
        key=str(int(binding['path']));paths=hierarchy['pathHashes'].get(key,[])
        if len(paths)==1:
            result['selected'].append({**binding,'sourcePath':paths[0]});continue
        avatar_path=(selected_avatar or {}).get(key)
        alternatives={a['paths'][key] for a in other_avatars if key in a['paths']}
        valid=[p for p in alternatives if str(zlib.crc32(p.encode('utf-8')))==key]
        if (source_linked and selected_avatar is not None and not hierarchy['unresolved'] and not paths and avatar_path is None
                and len(alternatives)==1 and len(valid)==1 and valid[0] not in hierarchy['paths']):
            result['outsideSelectedVariant'].append({**binding,'sourcePath':valid[0],
                'evidence':[a['identity'] for a in other_avatars if a['paths'].get(key)==valid[0]]})
        elif (authoring_rig is not None and source_linked and selected_avatar is not None and not hierarchy['unresolved']
              and not paths and avatar_path is None and key in authoring_rig['own'] and key not in authoring_rig['attachable']):
            # Unity binds clip curves by path; a path the actor neither owns nor can
            # receive from a non-clip prefab binds to nothing in the original runtime.
            result['originalUnbound'].append({**binding,'reason':'path-only-in-clip-authoring-rig'})
        else:
            result['unresolved'].append({**binding,'selectedAvatarPath':avatar_path,
                'reason':'original-transform-scope-not-proven'})
    return result

def audit_selected_transform_channels(model,scope):
    root=str(model.RootFrame.Path);present={}
    for animation in model.AnimationList:
        for track in animation.TrackList:
            if track.Path:
                present.setdefault(str(track.Path),set()).update(str(i) for i,field in [(1,'Translations'),(2,'Rotations'),(3,'Scalings')]
                                                               if getattr(track,field).Count)
    missing=[]
    for binding in scope['selected']:
        path=root+('/'+binding['sourcePath'] if binding['sourcePath'] else '')
        if str(binding['attribute']) not in present.get(path,set()):missing.append({**binding,'exportFramePath':path})
    return missing

def authoring_rig_evidence(transforms_by_cab,clip_cab,clip_cabs,actor_cab,actor_paths):
    """Path hashes in this clip's own rig, and those a non-clip prefab could provide.

    transforms_by_cab: {cab: [(internal_path_with_root, inner_path_without_root)]}.
    A non-clip prefab may be attached at runtime under any actor transform, so its
    paths are composed under every actor path; any match keeps the channel required.
    """
    crc=lambda text:str(zlib.crc32(text.encode('utf-8')))
    own={crc(inner) for _,inner in transforms_by_cab.get(clip_cab,[]) if inner}
    attachable=set()
    for cab,rows in transforms_by_cab.items():
        if cab in clip_cabs or cab==actor_cab:continue
        for internal,inner in rows:
            candidates=[internal]+([inner] if inner else [])
            for text in candidates:
                attachable.add(crc(text))
                for prefix in actor_paths:
                    if prefix:attachable.add(crc(prefix+'/'+text))
    return {'own':own,'attachable':attachable}

def rig_transform_paths(objects):
    """{cab: [(internal_path_with_root, inner_path_without_root)]} for loaded Transforms."""
    rows={}
    for obj in objects:
        if str(obj.GetType().Name)!='Transform':continue
        found,go=obj.m_GameObject.TryGet()
        if not found:continue
        names=[str(go.Name)];current=obj
        for _ in range(256):
            found,parent=current.m_Father.TryGet()
            if not found:break
            found,owner=parent.m_GameObject.TryGet()
            if not found:break
            names.append(str(owner.Name));current=parent
        names.reverse()
        rows.setdefault(str(obj.assetsFile.fileName),[]).append(('/'.join(names),'/'.join(names[1:])))
    return rows
