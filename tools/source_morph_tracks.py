"""Surface-free morph metadata and samples, keyed by original frame and channel.

No name fallback, fabricated geometry, or assumed 0..100 normalization. A compact
motion reference may carry the same metadata after the full model cache is gone.
"""
import math,zlib

def source_morph_bindings(document):
    compact=document.get('extras',{}).get('studioSourceMorphBindings')
    if compact is not None:
        if compact.get('version')!=1:raise ValueError('SOURCE_MORPH_REFERENCE_VERSION')
        groups=compact['surfaces']
    else:
        groups=[]
        for node in document.get('nodes',[]):
            if 'mesh' not in node:continue
            metadata=document['meshes'][node['mesh']].get('extras',{}).get('studioSourceMorphs')
            if metadata is None:continue
            if metadata.get('sourceFramePath')!=node.get('extras',{}).get('studioSourceFramePath'):
                raise ValueError('SOURCE_MORPH_FRAME_MISMATCH')
            groups.append(metadata)
    result={}
    for surface in groups:
        if surface.get('version')!=1:raise ValueError('SOURCE_MORPH_REFERENCE_VERSION')
        path=surface.get('sourceFramePath')
        if not isinstance(path,str) or not path or path in result:raise ValueError('SOURCE_MORPH_FRAME_AMBIGUOUS')
        channels={};hashes={}
        for channel in surface['channels']:
            name=channel['name'];weight=channel['sourceWeight']
            if not isinstance(name,str) or not name or name in channels:raise ValueError('SOURCE_MORPH_CHANNEL_AMBIGUOUS')
            if not isinstance(weight,(float,int)) or not math.isfinite(weight) or weight==0 or channel.get('normalizationVerified') is not True:
                raise ValueError('SOURCE_MORPH_NORMALIZATION_UNVERIFIED')
            key=zlib.crc32(name.encode('utf-8'))
            if key in hashes:raise ValueError('SOURCE_MORPH_HASH_COLLISION')
            hashes[key]=name;channels[name]=float(weight)
        result[path]={'channels':channels,'hashes':hashes}
    return result

def converted_morph_tracks(model,bindings):
    rows=[];seen=set()
    for animation_index,animation in enumerate(model.AnimationList):
        for track in animation.TrackList:
            shape=track.BlendShape
            if shape is None or not shape.Keyframes.Count:continue
            path=str(track.Path);name=str(shape.ChannelName);key=(animation_index,path,name)
            if key in seen:raise ValueError('DUPLICATE_SOURCE_MORPH_TRACK')
            seen.add(key)
            weight=bindings.get(path,{}).get('channels',{}).get(name)
            if weight is None:raise ValueError('SOURCE_MORPH_TRACK_NOT_IN_SELECTED_SURFACE')
            samples={float(k.time):float(k.value)/weight for k in shape.Keyframes}
            if not samples or any(not math.isfinite(t) or t<0 or not math.isfinite(v) for t,v in samples.items()):
                raise ValueError('SOURCE_MORPH_SAMPLES_INVALID')
            times=sorted(samples)
            rows.append({'animation':animation_index,'sourceFramePath':path,'channelName':name,
                         'sourceWeight':weight,'times':times,'values':[samples[t] for t in times]})
    return rows

def audit_morph_bindings(bindings,surfaces,root_path,converted):
    expected={};present={(r['sourceFramePath'],r['channelName']) for r in converted}
    for path,surface in surfaces.items():
        if not path.startswith(root_path+'/'):raise ValueError('SOURCE_MORPH_FRAME_NOT_IN_SELECTED_MODEL')
        relative=path[len(root_path)+1:];key=str(zlib.crc32(relative.encode('utf-8')))
        if key in expected:raise ValueError('SOURCE_MORPH_FRAME_HASH_COLLISION')
        expected[key]=(path,surface)
    missing=[]
    for binding in bindings:
        if binding['typeID']!='SkinnedMeshRenderer':continue
        target=expected.get(str(binding['path']))
        name=target[1]['hashes'].get(int(binding['attribute'])) if target else None
        if target is None or name is None or (target[0],name) not in present:
            missing.append({**binding,'reason':'original-morph-channel-not-recovered'})
    return missing

def split_original_absent_targets(missing,hierarchy):
    """Separate morph channels whose target path is absent from the original actor.

    A clip may be shared from another actor (e.g. a controller reusing another
    character's clip). Its face-curve bindings to a path the selected actor's
    complete original hierarchy does not contain bind to nothing in the original
    runtime either. Those are recorded, not converted and not counted as
    recovery failures. A target path that exists (including a renderer excluded
    from export) stays a failure. An incomplete hierarchy proves nothing.
    """
    if hierarchy.get('unresolved'):return list(missing),[]
    known=hierarchy['pathHashes'];kept=[];absent=[]
    for binding in missing:
        if str(int(binding['path'])) in known:kept.append(binding)
        else:absent.append({**binding,'reason':'original-target-path-absent-from-actor-hierarchy'})
    return kept,absent
