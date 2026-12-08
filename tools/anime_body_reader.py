"""Pinned class-only metadata reader and optional object body selection.

Hierarchy cache identity depends on this reader, not on the CAB-plan loader or
the motion-specific object selection policy. Class-only reads retain the same
header filtering and upstream ReadAssets/ProcessAssets behavior.
"""

def process_asset_bodies(manager,class_ids=None,*,body_object_ids=None):
    from System.Reflection import BindingFlags
    selection=None
    if body_object_ids is not None:
        from System.Collections.Generic import List
        from AnimeStudio import ObjectInfo
        from unity_body_selection import BodySelection
        selector=BodySelection(class_ids,body_object_ids)
        for file in manager.assetsFileList:
            kept=List[ObjectInfo]();physical=(str(file.originalPath),str(file.offset),str(file.fileName))
            for item in file.m_Objects:
                if selector.keep(int(item.classID),physical,str(item.m_PathID),int(item.byteSize)):kept.Add(item)
            file.m_Objects=kept
        selection=selector.finish()
    elif class_ids is not None:
        from System.Collections.Generic import List
        from AnimeStudio import ObjectInfo
        wanted=set(class_ids)
        for file in manager.assetsFileList:
            kept=List[ObjectInfo]()
            for item in file.m_Objects:
                if int(item.classID) in wanted:kept.Add(item)
            file.m_Objects=kept
    flags=BindingFlags.Instance|BindingFlags.NonPublic
    methods=[]
    for name in ['ReadAssets','ProcessAssets']:
        matches=[m for m in manager.GetType().GetMethods(flags) if m.Name==name and len(m.GetParameters())==0 and str(m.ReturnType)=='System.Void']
        if len(matches)!=1:raise ValueError('ANIME_BODY_READER_API_CHANGED: '+name)
        methods.append(matches[0])
    manager.SkipProcess=False
    for method in methods:
        try:method.Invoke(manager,None)
        except Exception as error:
            if getattr(error,'InnerException',None) is not None:raise error.InnerException
            raise
    return selection
