"""AnimeStudio adapter protocol. Initially index-only; not yet registered in UI.

Uses explicit source inputs, public metadata-only loading and upstream lightweight
name indexing. Keeps all candidates/64-bit IDs. No pre-generated character map.
"""
import collections
import hashlib
import json
import os
from pathlib import Path
import sys
import unity_bridge as bridge

VERSION='1.7.0-source1-memory6'
FORMAT_VERSION='anime-mhy1-metadata-1'
def emit(row):
    print(json.dumps(row,ensure_ascii=True),flush=True)
def sha_file(path):
    h=hashlib.sha256()
    with Path(path).open('rb') as stream:
        for chunk in iter(lambda:stream.read(1024*1024),b''):h.update(chunk)
    return h.hexdigest()
def write_json(path,value):
    path=Path(path);path.parent.mkdir(parents=True,exist_ok=True)
    temp=path.with_suffix(path.suffix+'.tmp');temp.write_text(json.dumps(value,ensure_ascii=False),encoding='utf-8');os.replace(temp,path)
def main():
    clr,handle=bridge.load_runtime()
    clr.AddReference('System.Text.RegularExpressions')
    from System import Array,String,Byte,Convert,GC
    from System.Security.Cryptography import IncrementalHash,HashAlgorithmName
    from System.Text.RegularExpressions import Regex
    from AnimeStudio import AssetsManager,AssetsHelper,ClassIDType,ExportListType,GameManager,GameType
    if sys.argv[1:] == ['--capabilities']:
        emit({'backend':'animestudio','version':VERSION,'contractVersion':1,'engines':['unity'],'operations':['index'],
              'profiles':['ZZZ'],'sourceFormats':['mhy1'],'maximumWorkerMemoryBytes':6*1024**3,'indexing':'metadata-only-objects-and-paged-disk-inventory'})
        return
    request_file=Path(sys.argv[1]).resolve();req=json.loads(request_file.read_text(encoding='utf-8-sig'))
    if req.get('operation')!='index':raise ValueError('ANIME_OPERATION_NOT_IMPLEMENTED')
    if req.get('readerProfile')!='ZZZ':raise ValueError('ANIME_READER_PROFILE_REQUIRED')
    root=Path(req['root']).resolve();output=Path(req['output']).resolve()
    if not output.is_relative_to(request_file.parent):raise ValueError('OUTPUT_ESCAPES_REQUEST_JOB')
    output.mkdir(parents=True,exist_ok=True)
    sources=[Path(p).resolve() for p in req.get('sourceInputs',[])]
    if not sources or len(sources)!=len(set(sources)):raise ValueError('EXPLICIT_UNIQUE_SOURCE_INPUTS_REQUIRED')
    for source in sources:
        if not source.is_relative_to(root):raise ValueError('SOURCE_INPUT_ESCAPES_ROOT')
        with source.open('rb') as stream:
            if stream.read(4)!=b'mhy1':raise ValueError('SOURCE_FORMAT_NOT_SUPPORTED')
    binary_signature=sha_file(bridge.VENDOR/'AnimeStudio.dll')+sha_file(bridge.VENDOR/'AnimeStudio.Utility.dll')+sha_file(__file__)
    cache=bridge.ROOT/'.cache/anime-source-inventory';cache.mkdir(parents=True,exist_ok=True)
    game=GameManager.GetGame(GameType.ZZZ)
    wanted={'Animator':int(ClassIDType.Animator),'Mesh':int(ClassIDType.Mesh),'Avatar':int(ClassIDType.Avatar),'AnimationClip':int(ClassIDType.AnimationClip)}
    cabs=[];inputs=[];shards=[];failures=[];object_count=0;model_count=0;clip_count=0
    for at,source in enumerate(sources):
        info=source.stat();stamp=(info.st_size,info.st_mtime_ns)
        token=hashlib.sha256(json.dumps([str(source),stamp,FORMAT_VERSION,binary_signature]).encode()).hexdigest()
        snapshot=cache/(token+'.json');rows_file=cache/(token+'.jsonl');facts=None
        if snapshot.is_file() and rows_file.is_file():
            candidate=json.loads(snapshot.read_text(encoding='utf-8'))
            if candidate.get('rowSha256')==sha_file(rows_file):facts=candidate
        if facts is None:
            manager=AssetsManager();manager.Game=game;manager.Silent=True;manager.SkipProcess=True;manager.ResolveDependencies=False
            try:
                manager.LoadFiles(Array[String]([str(source)]),False)
                if not manager.assetsFileList.Count:raise ValueError('SOURCE_METADATA_UNREADABLE')
                headers=collections.defaultdict(list);source_cabs=[];total=0
                for f in manager.assetsFileList:
                    if f.Objects.Count:raise ValueError('METADATA_READER_CREATED_ASSET_BODIES')
                    stream=f.reader.BaseStream
                    length=int(f.header.m_FileSize)
                    if length<=0 or int(stream.Length)<length:raise ValueError('CAB_HASH_SCOPE_UNVERIFIED')
                    position=stream.Position;stream.Position=0
                    digestor=IncrementalHash.CreateHash(HashAlgorithmName.SHA256);buffer=Array.CreateInstance(Byte,65536);remaining=length
                    try:
                        while remaining:
                            read=stream.Read(buffer,0,min(len(buffer),remaining))
                            if read<=0:raise ValueError('CAB_HASH_STREAM_TRUNCATED')
                            digestor.AppendData(buffer,0,read);remaining-=read
                        digest=str(Convert.ToHexString(digestor.GetHashAndReset())).lower()
                    finally:digestor.Dispose();stream.Position=position
                    cab={'name':str(f.fileName),'source':str(source),'offset':str(f.offset),'sha256':digest,
                         'sha256Scope':'serialized-header-file-size','serializedBytes':length,
                         'dependencies':[str(e.fileName) for e in f.m_Externals],
                         'objects':int(f.m_Objects.Count),'hasClips':any(o.classID==wanted['AnimationClip'] for o in f.m_Objects)}
                    source_cabs.append(cab);total+=cab['objects']
                    for o in f.m_Objects:
                        if int(o.classID) in wanted.values():headers[(str(f.offset),str(o.m_PathID),int(o.classID))].append(str(f.fileName))
            finally:manager.Clear()
            names_dir=cache/(token+'-names');names_dir.mkdir(exist_ok=True)
            types=Array[ClassIDType]([getattr(ClassIDType,k) for k in wanted])
            AssetsHelper.BuildAssetMap(Array[String]([str(source)]),'objects',game,str(names_dir),ExportListType.JSON,types,Array[Regex]([]),Array[Regex]([])).GetAwaiter().GetResult()
            map_file=names_dir/'objects.json'
            if not map_file.is_file():raise ValueError('SOURCE_NAME_INDEX_NOT_WRITTEN')
            names=json.loads(map_file.read_text(encoding='utf-8-sig'))['AssetEntries']
            rows=[];clips=[];seen=set()
            for e in names:
                key=(str(e['Offset']),str(e['PathID']),wanted[e['Type']]);candidates=sorted(set(headers.get(key,[])))
                if not candidates:raise ValueError('NAME_INDEX_METADATA_IDENTITY_MISMATCH')
                if key in seen:raise ValueError('NAME_INDEX_IDENTITY_AMBIGUOUS')
                seen.add(key)
                source_key=hashlib.sha256(source.relative_to(root).as_posix().encode()).hexdigest()[:24]
                record={'id':f'anime:{source_key}:{key[0]}:{key[1]}','name':e['Name'],'type':e['Type'],'pathId':key[1],
                        'source':str(source),'sourceFile':str(source),'sourceInput':str(source),'sourceOffset':key[0],
                        'cab':candidates[0] if len(candidates)==1 else None,'cabCandidates':candidates,
                        'hasAnimation':e['Type']=='Animator','hasSkin':None,'stage':'indexed',
                        'readerBinding':{'contractVersion':1,'id':'animestudio','engine':'unity','version':VERSION}}
                if e['Type']=='AnimationClip':clips.append(record)
                if e['Type'] in ['Animator','Mesh']:
                    record['extractable']=e['Type']=='Animator' and len(candidates)==1
                    if not record['extractable']:record['unavailableReason']='메시 소유 계층 또는 원본 CAB 연결을 추가 확인해야 합니다.'
                    rows.append(record)
            expected=sum(1 for key in headers if key[2]==wanted['Animator'])
            if sum(e['Type']=='Animator' for e in names)!=expected:raise ValueError('ANIMATOR_NAME_INDEX_INCOMPLETE')
            after=source.stat()
            if stamp!=(after.st_size,after.st_mtime_ns):raise ValueError('SOURCE_CHANGED_DURING_INDEX')
            partial=rows_file.with_suffix('.jsonl.tmp')
            with partial.open('w',encoding='utf-8') as writer:
                for row in rows:writer.write(json.dumps(row,ensure_ascii=False)+'\n')
            os.replace(partial,rows_file)
            facts={'schemaVersion':1,'source':str(source),'sourceSha256':sha_file(source),'cabs':source_cabs,'objects':total,
                   'rowCount':len(rows),'rowSha256':sha_file(rows_file),'clips':clips}
            write_json(snapshot,facts)
            # Metadata is retained, bodies are not. Avoid a forced collection for
            # every small input; normal GC and a modest batch checkpoint suffice.
            if (at+1)%32==0:
                GC.Collect();GC.WaitForPendingFinalizers()
        cabs.extend(facts['cabs']);inputs.append({'path':str(source),'snapshot':str(snapshot),'sha256':facts['sourceSha256']})
        object_count+=facts['objects'];model_count+=facts['rowCount'];clip_count+=len(facts['clips'])
        if facts['rowCount']:shards.append({'path':str(rows_file),'count':facts['rowCount']})
        emit({'stage':'anime-source-index','completed':at+1,'total':len(sources),'models':model_count})
    catalog=output/'source-catalog.json'
    write_json(catalog,{'schemaVersion':1,'formatVersion':FORMAT_VERSION,'root':str(root),'fingerprint':req.get('fingerprint'),'profile':'ZZZ','inputs':inputs,'cabs':cabs})
    result={'backend':'animestudio','entries':[],'entryShards':shards,'totalEntries':model_count,'totalObjects':object_count,'originalClipCount':clip_count,
            'sourceIndexFile':str(catalog),'unloadedArchives':len(failures),'sourceFailures':failures,'indexComplete':True,
            'inputCoverage':{'scope':'explicit-source-inputs','planned':len(sources),'read':len(inputs),'installationCoverageVerified':False},
            'identitySelection':True,'assemblyVerified':False,'indexing':'metadata-only-and-lightweight-name-index'}
    write_json(output/'result.json',result);emit({'status':'completed','resultFile':str(output/'result.json')})

if __name__=='__main__':
    try:main()
    except Exception as error:
        text=str(error);memory=isinstance(error,MemoryError) or 'outofmemory' in type(error).__name__.lower() or 'out of memory' in text.lower()
        emit({'status':'failed','code':'WORKER_MEMORY_PRESSURE' if memory else 'ANIME_SOURCE_READER_FAILED','message':text});sys.exit(1)
