"""Native-route offset scope around the shared selected-CAB body loader.

The pinned upstream loader already supports per-input offsets. Scope that API to
the proven plan so unused bundles/resources never enter the process. Restore the
previous reader state even when parsing fails. The shared body filter is explicit;
ordinary model exports retain their default complete body policy.
"""
from anime_selected_assets import load_selected_assets
from unity_cab_plan import source_key
from contextlib import contextmanager

@contextmanager
def _motion_parse_scope(include_motions):
    if include_motions:
        yield;return
    from System import Activator,Boolean,Enum,ValueTuple
    from System.Reflection import BindingFlags
    import clr
    from AnimeStudio import ClassIDType,TypeFlags
    field=clr.GetClrType(TypeFlags).GetField('Types',BindingFlags.Static|BindingFlags.NonPublic)
    if field is None:raise ValueError('PINNED_TYPE_FILTER_API_UNAVAILABLE')
    previous=field.GetValue(None);mapped=Activator.CreateInstance(field.FieldType)
    if previous is not None:
        for pair in previous:mapped.Add(pair.Key,pair.Value)
    else:
        for kind in Enum.GetValues(clr.GetClrType(ClassIDType)):
            # Unity declares aliases with equal numeric class IDs.
            mapped[kind]=ValueTuple[Boolean,Boolean](True,True)
    mapped[ClassIDType.AnimationClip]=ValueTuple[Boolean,Boolean](False,False)
    try:
        TypeFlags.SetTypes(mapped);yield
    finally:field.SetValue(None,previous)

def load_native_source_plan(plan,game,*,include_motions=True,body_classes=None,body_object_ids=None):
    from System import Activator,Int64
    from System.Collections.Generic import HashSet
    from System.Reflection import BindingFlags
    import clr
    from AnimeStudio import AssetsHelper
    field=clr.GetClrType(AssetsHelper).GetField('Offsets',BindingFlags.Static|BindingFlags.NonPublic)
    if field is None:raise ValueError('PINNED_OFFSET_API_UNAVAILABLE')
    previous=field.GetValue(None);mapped=Activator.CreateInstance(field.FieldType)
    for source in plan['sources']:
        offsets=HashSet[Int64]()
        for offset in source['offsets']:offsets.Add(Int64(int(offset)))
        if not offsets.Count:raise ValueError('NATIVE_SOURCE_OFFSETS_EMPTY')
        mapped.Add(source['path'],offsets)
    manager=None
    try:
        field.SetValue(None,mapped)
        for source in plan['sources']:
            found,offsets=AssetsHelper.TryGet(source['path'])
            if not found or {str(x) for x in offsets}!={str(x) for x in source['offsets']}:raise ValueError('PINNED_OFFSET_SCOPE_NOT_APPLIED')
        with _motion_parse_scope(include_motions):
            manager,audit=load_selected_assets(plan,game,body_classes=body_classes,body_object_ids=body_object_ids)
        clips=sum(str(o.GetType().Name)=='AnimationClip' for f in manager.assetsFileList for o in f.Objects)
        deferred=sum(str(o.type)=='AnimationClip' and str(o.GetType().Name)!='AnimationClip' for f in manager.assetsFileList for o in f.Objects)
        if not include_motions and clips:raise ValueError('MODEL_ONLY_READER_PARSED_CLIP_BODY')
        if audit['discardedMetadataCabs']!=0:raise ValueError('NATIVE_OFFSET_READER_EXPANDED_PLAN')
        expected={(source_key(r['source']),r['offset']):r['bundleName'] for r in plan['bundleRoutes']}
        verified=set()
        for file in manager.assetsFileList:
            key=(source_key(str(file.originalPath)),str(file.offset))
            bundles=[o for o in file.Objects if str(o.GetType().Name)=='AssetBundle']
            if key not in expected or len(bundles)!=1 or str(bundles[0].Name)!=expected[key]:raise ValueError('NATIVE_ORIGINAL_BUNDLE_NAME_MISMATCH')
            verified.add(key)
        if verified!=set(expected):raise ValueError('NATIVE_ORIGINAL_BUNDLE_NOT_READ')
        deferred_headers=audit.get('bodySelection',{}).get('deferredByClass',{}).get('74',0)
        audit.update(nativeBundleNamesVerified=len(verified),physicalOffsetScope='original-native-route-offsets-only',clipBodiesRead=clips,deferredClipMetadata=deferred+deferred_headers)
        return manager,audit
    except BaseException:
        if manager is not None:manager.Clear()
        raise
    finally:field.SetValue(None,previous)
