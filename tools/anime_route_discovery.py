"""Discover native route tables by serialized class and namespace, not filenames.

Separate metadata cache leaves existing source/hierarchy inventories intact.
Only a candidate's class body header is read; no mesh/material/clip bodies.
"""
import hashlib,json,os,struct
from pathlib import Path


def discover_route_sources(catalog,resources,inspect,cache,signature,emit=lambda row:None):
    root=Path(catalog['root']).resolve();cache=Path(cache);cache.mkdir(parents=True,exist_ok=True)
    seen=set();matches=[];counts={'inspected':0,'cached':0,'outsideNamespace':0}
    for i,item in enumerate(catalog['inputs']):
        source=Path(item['path']).resolve();key=os.path.normcase(str(source))
        if not source.is_relative_to(root):raise ValueError('ROUTE_DISCOVERY_SOURCE_ESCAPES_ROOT')
        if key in seen:raise ValueError('ROUTE_DISCOVERY_SOURCE_DUPLICATED')
        seen.add(key)
        membership=resources.classify(source)
        if membership['status']!='active':
            if membership['status'] in ['current-file-missing','current-size-mismatch']:raise ValueError('ROUTE_DISCOVERY_CURRENT_SOURCE_UNREADABLE')
            counts['outsideNamespace']+=1;continue
        before=source.stat();stamp=[before.st_size,before.st_mtime_ns]
        token=hashlib.sha256(json.dumps([key,stamp,item['sha256'],signature]).encode()).hexdigest()
        target=cache/(token+'.json');saved=None
        if target.is_file():
            try:
                saved=json.loads(target.read_text(encoding='utf-8'))
                if saved.get('schemaVersion')!=1 or not isinstance(saved.get('tables'),list):saved=None
            except (ValueError,OSError):saved=None
        if saved is None:
            tables=inspect(source)
            after=source.stat()
            if stamp!=[after.st_size,after.st_mtime_ns]:raise ValueError('SOURCE_CHANGED_DURING_ROUTE_DISCOVERY')
            saved={'schemaVersion':1,'tables':tables};temporary=target.with_suffix('.tmp')
            temporary.write_text(json.dumps(saved),encoding='utf-8');os.replace(temporary,target);counts['inspected']+=1
        else:counts['cached']+=1
        for table in saved['tables']:matches.append({**table,'source':str(source),'sourceSha256':item['sha256']})
        emit({'stage':'native-route-discovery','completed':i+1,'total':len(catalog['inputs']),**counts})
    return matches,counts


def inspect_route_headers(source):
    from System import Array,String
    from AnimeStudio import AssetsManager,GameManager,GameType
    manager=AssetsManager();manager.Game=GameManager.GetGame(GameType.ZZZ)
    manager.SkipProcess=True;manager.Silent=True;manager.ResolveDependencies=False
    rows=[]
    try:
        manager.LoadFiles(Array[String]([str(source)]),False)
        if not manager.assetsFileList.Count:raise ValueError('ROUTE_DISCOVERY_METADATA_UNREADABLE')
        for file in manager.assetsFileList:
            if file.Objects.Count:raise ValueError('ROUTE_DISCOVERY_CREATED_ASSET_BODIES')
            for item in file.m_Objects:
                if int(item.classID)!=6776977:continue
                if int(item.byteSize)<4:raise ValueError('ROUTE_NAMESPACE_HEADER_TRUNCATED')
                file.reader.Position=item.byteStart
                size=int(file.reader.ReadInt32())
                if size<0 or size>4096 or size+4>int(item.byteSize):raise ValueError('ROUTE_NAMESPACE_HEADER_INVALID')
                raw=bytes(file.reader.ReadBytes(size))
                if len(raw)!=size:raise ValueError('ROUTE_NAMESPACE_HEADER_TRUNCATED')
                rows.append({'namespace':raw.decode('utf-8',errors='strict'),'cab':str(file.fileName),
                             'offset':str(file.offset),'pathId':str(item.m_PathID)})
        return rows
    finally:manager.Clear()


def discover_native_route_table(catalog,resources,cache,signature,emit=lambda row:None):
    from anime_native_plan import load_native_route_table
    matches,counts=discover_route_sources(catalog,resources,inspect_route_headers,cache,signature,emit)
    candidates=[r for r in matches if r['namespace']=='Res']
    if len(candidates)!=1:raise ValueError('NATIVE_ROUTE_DISCOVERY_NOT_UNIQUE: '+str(len(candidates)))
    candidate=candidates[0];source=Path(candidate['source']);digest=hashlib.sha256()
    with source.open('rb') as stream:
        for chunk in iter(lambda:stream.read(1024*1024),b''):digest.update(chunk)
    if digest.hexdigest()!=candidate['sourceSha256']:raise ValueError('NATIVE_ROUTE_DISCOVERY_CATALOG_CHANGED')
    table,evidence=load_native_route_table(source)
    if evidence['cab']!=candidate['cab'] or evidence['pathId']!=candidate['pathId']:raise ValueError('NATIVE_ROUTE_DISCOVERY_IDENTITY_CHANGED')
    evidence['discovery']={'method':'serialized-class-6776977-and-exact-namespace','counts':counts,'candidates':len(candidates)}
    return table,evidence
