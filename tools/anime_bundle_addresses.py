"""AnimeStudio bundle address metadata; never reads geometry or chooses copies."""
from anime_selected_assets import process_asset_bodies

def pointer_target(file,pointer):
    file_id=int(pointer.m_FileID)
    if file_id<0 or file_id>int(file.m_Externals.Count):raise ValueError('BUNDLE_POINTER_FILE_ID_INVALID')
    return {'cab':str(file.fileName) if file_id==0 else str(file.m_Externals[file_id-1].fileName),
            'pathId':str(pointer.m_PathID),'fileId':file_id}

def collect_bundle_addresses(manager):
    rows=[]
    for file in manager.assetsFileList:
        for obj in file.Objects:
            if str(obj.GetType().Name)!='AssetBundle':continue
            for pair in obj.m_Container:
                entry=pair.Value;start=int(entry.preloadIndex);size=int(entry.preloadSize)
                if start<0 or size<0 or start+size>int(obj.m_PreloadTable.Count):raise ValueError('BUNDLE_PRELOAD_RANGE_INVALID')
                rows.append({'source':str(file.originalPath),'offset':str(file.offset),'cab':str(file.fileName),
                    'bundlePathId':str(obj.m_PathID),'bundleName':str(obj.Name),'address':str(pair.Key),
                    'target':pointer_target(file,entry.asset),'preload':[pointer_target(file,obj.m_PreloadTable[i]) for i in range(start,start+size)]})
    return rows

def bundle_addresses(source,game):
    """Return every physical bundle/address/preload relation in one source.

    The manager and its streams are released before returning metadata. A CAB
    name or address alone does not resolve a different-content physical copy.
    """
    from System import Array,String
    from AnimeStudio import AssetsManager
    manager=AssetsManager();manager.Game=game;manager.SkipProcess=True
    manager.Silent=True;manager.ResolveDependencies=False
    rows=[]
    try:
        manager.LoadFiles(Array[String]([str(source)]),False)
        process_asset_bodies(manager,{142})
        if any(str(o.GetType().Name)!='AssetBundle' for file in manager.assetsFileList for o in file.Objects):raise ValueError('BUNDLE_METADATA_CREATED_UNREQUESTED_BODY')
        return collect_bundle_addresses(manager)
    finally:manager.Clear()
