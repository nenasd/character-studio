"""Pinned AnimeStudio adapter: select verified serialized files before bodies.

The source plan is produced from references, not a character's prepared file list.
Private body-reading entry points are checked explicitly; API drift is an error.
This module does not classify appearances or declare an assembly complete.
"""
from unity_cab_plan import identity,equivalent_span
from anime_body_reader import process_asset_bodies


def load_selected_assets(plan,game,*,body_classes=None,body_object_ids=None):
    from System import Array,Byte,Convert,String
    from System.Reflection import BindingFlags
    from System.Security.Cryptography import IncrementalHash,HashAlgorithmName
    from AnimeStudio import AssetsManager
    expected={identity(r):r for r in plan['cabs']}
    if not expected or len(expected)!=len(plan['cabs']):
        raise ValueError('SELECTED_CAB_PLAN_INVALID')
    if any(equivalent_span(r) is None for r in expected.values()):
        raise ValueError('SELECTED_CAB_CONTENT_PROOF_REQUIRED')
    manager=AssetsManager();manager.Game=game;manager.Silent=True
    manager.ResolveDependencies=False;manager.SkipProcess=True
    dropped=[]
    try:
        manager.LoadFiles(Array[String]([r['path'] for r in plan['sources']]),False)
        selected={};loaded_count=int(manager.assetsFileList.Count)
        for file in list(manager.assetsFileList):
            if file.Objects.Count:raise ValueError('SELECTED_CAB_CREATED_BODIES_BEFORE_SELECTION')
            physical=identity({'source':str(file.originalPath),'offset':str(file.offset),'name':str(file.fileName)})
            if physical not in expected:
                manager.assetsFileList.Remove(file);dropped.append(file);continue
            if physical in selected:raise ValueError('SELECTED_CAB_LOADED_TWICE')
            length=int(file.header.m_FileSize);stream=file.reader.BaseStream
            if length<=0 or int(stream.Length)<length:raise ValueError('SELECTED_CAB_STREAM_TRUNCATED')
            position=stream.Position;stream.Position=0
            digestor=IncrementalHash.CreateHash(HashAlgorithmName.SHA256)
            buffer=Array.CreateInstance(Byte,65536);remaining=length
            try:
                while remaining:
                    read=stream.Read(buffer,0,min(len(buffer),remaining))
                    if read<=0:raise ValueError('SELECTED_CAB_STREAM_TRUNCATED')
                    digestor.AppendData(buffer,0,read);remaining-=read
                digest=str(Convert.ToHexString(digestor.GetHashAndReset())).lower()
            finally:
                digestor.Dispose();stream.Position=position
            if equivalent_span(expected[physical])!=(digest,length):
                raise ValueError('SELECTED_CAB_CONTENT_CHANGED: '+str(file.fileName))
            selected[physical]=file
        if set(selected)!=set(expected):
            raise ValueError('SELECTED_CAB_NOT_LOADED: '+str(sorted(set(expected)-set(selected))))
        body_selection=process_asset_bodies(manager,body_classes,body_object_ids=body_object_ids)
        if int(manager.assetsFileList.Count)!=len(expected):
            raise ValueError('SELECTED_CAB_READER_EXPANDED_PLAN')
        return manager,{'loadedMetadataCabs':loaded_count,'selectedCabs':len(expected),'discardedMetadataCabs':len(dropped),
                        'createdObjects':sum(int(f.Objects.Count) for f in manager.assetsFileList),
                        **({'bodySelection':body_selection} if body_selection is not None else {}),
                        'scope':'reference-selected-CAB-bodies-not-appearance-acceptance'}
    except BaseException:
        manager.Clear();raise
    finally:
        # Removed files are no longer owned by manager.Clear(). They have no
        # body objects and cannot be referenced by the selected dependency plan.
        for file in dropped:file.reader.Close()
