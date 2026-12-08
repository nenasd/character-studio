"""Second index phase: original renderer ownership, with no geometry bodies.

Runs inside the same protected host after the lightweight inventory exits. Its
cache is separate so relation improvements do not invalidate raw source decoding.
"""
import hashlib,json,os,sys
from pathlib import Path
import unity_bridge as bridge
from anime_hierarchy import HIERARCHY_CLASSES,animator_hierarchies
from anime_body_reader import process_asset_bodies

def sha(path):
    h=hashlib.sha256()
    with Path(path).open('rb') as stream:
        for chunk in iter(lambda:stream.read(1024*1024),b''):h.update(chunk)
    return h.hexdigest()

def emit(row):print(json.dumps(row,ensure_ascii=True),flush=True)

def main():
    request_file=Path(sys.argv[1]).resolve();request=json.loads(request_file.read_text(encoding='utf-8-sig'))
    if request.get('operation')!='index' or request.get('readerProfile')!='ZZZ':raise ValueError('HIERARCHY_INDEX_PROFILE_OR_OPERATION_INVALID')
    output=Path(request['output']).resolve();root=Path(request['root']).resolve()
    requested={str(Path(p).resolve()) for p in request['sourceInputs']}
    if not output.is_relative_to(request_file.parent):raise ValueError('OUTPUT_ESCAPES_REQUEST_JOB')
    result_file=output/'result.json';result=json.loads(result_file.read_text(encoding='utf-8'))
    if result.get('backend')!='animestudio' or result.get('entries')!=[]:raise ValueError('HIERARCHY_INDEX_RAW_RESULT_INVALID')
    raw_signature=sha(bridge.VENDOR/'AnimeStudio.dll')+sha(bridge.VENDOR/'AnimeStudio.Utility.dll')+sha(bridge.ROOT/'tools/anime-reader.py')
    enrichment_signature='hierarchy-1:'+sha(__file__)+sha(bridge.ROOT/'tools/anime_hierarchy.py')+sha(bridge.ROOT/'tools/anime_body_reader.py')
    cache=bridge.ROOT/'.cache/anime-hierarchy-inventory';cache.mkdir(parents=True,exist_ok=True)
    clr,handle=bridge.load_runtime()
    from System import Array,String,GC
    from AnimeStudio import AssetsManager,GameManager,GameType
    shards=[];actors=0;renderers=0;unresolved=0;types=set();stamps=[]
    for at,shard in enumerate(result.get('entryShards',[])):
        raw=Path(shard['path']).resolve();facts=json.loads(raw.with_suffix('.json').read_text(encoding='utf-8'))
        source=Path(facts['source']).resolve()
        if not source.is_relative_to(root) or str(source) not in requested:raise ValueError('HIERARCHY_SOURCE_NOT_REQUESTED')
        stat=source.stat();stamp=(stat.st_size,stat.st_mtime_ns)
        expected=hashlib.sha256(json.dumps([str(source),stamp,'anime-mhy1-metadata-1',raw_signature]).encode()).hexdigest()
        if raw.stem!=expected:raise ValueError('SOURCE_CHANGED_BEFORE_HIERARCHY_INDEX')
        if sha(raw)!=facts['rowSha256']:raise ValueError('RAW_SOURCE_ROWS_CHANGED')
        token=hashlib.sha256((raw.stem+facts['rowSha256']+enrichment_signature).encode()).hexdigest()
        target=cache/(token+'.jsonl');summary_file=cache/(token+'.json');summary=None
        if target.is_file() and summary_file.is_file():
            saved=json.loads(summary_file.read_text(encoding='utf-8'))
            if saved.get('rowSha256')==sha(target):summary=saved
        if summary is None:
            rows=[json.loads(line) for line in raw.read_text(encoding='utf-8').splitlines() if line.strip()]
            hierarchy={};created_types=set()
            if any(r['type']=='Animator' for r in rows):
                manager=AssetsManager();manager.Game=GameManager.GetGame(GameType.ZZZ);manager.SkipProcess=True;manager.Silent=True;manager.ResolveDependencies=False
                try:
                    manager.LoadFiles(Array[String]([str(source)]),False)
                    process_asset_bodies(manager,HIERARCHY_CLASSES)
                    created_types={str(o.GetType().Name) for f in manager.assetsFileList for o in f.Objects}
                    if not created_types.issubset({'GameObject','Transform','Animator','SkinnedMeshRenderer','MeshRenderer','MeshFilter'}):raise ValueError('HIERARCHY_READER_CREATED_UNREQUESTED_BODY')
                    hierarchy=animator_hierarchies(manager)
                finally:manager.Clear()
            actor_count=0;renderer_count=0;unresolved_count=0
            for row in rows:
                if row['type']!='Animator':continue
                key=(str(source),row['sourceOffset'],row['cab'],row['pathId'])
                if key not in hierarchy:raise ValueError('INDEXED_ANIMATOR_HIERARCHY_IDENTITY_MISSING')
                meta=hierarchy[key];row.update(meta);actor_count+=1;renderer_count+=len(meta['components']);unresolved_count+=len(meta['hierarchyMetadata']['unresolved'])
            after=source.stat()
            if stamp!=(after.st_size,after.st_mtime_ns):raise ValueError('SOURCE_CHANGED_DURING_HIERARCHY_INDEX')
            temporary=target.with_suffix('.jsonl.tmp')
            with temporary.open('w',encoding='utf-8') as writer:
                for row in rows:writer.write(json.dumps(row,ensure_ascii=False)+'\n')
            os.replace(temporary,target)
            summary={'rowSha256':sha(target),'count':len(rows),'animators':actor_count,'rendererLinks':renderer_count,'unresolvedHierarchyReferences':unresolved_count,'createdObjectTypes':sorted(created_types)}
            temp=summary_file.with_suffix('.json.tmp');temp.write_text(json.dumps(summary),encoding='utf-8');os.replace(temp,summary_file)
            if (at+1)%32==0:GC.Collect();GC.WaitForPendingFinalizers()
        if summary['count']!=shard['count']:raise ValueError('HIERARCHY_SOURCE_COUNT_CHANGED')
        shards.append({**shard,'path':str(target)});actors+=summary['animators'];renderers+=summary['rendererLinks'];unresolved+=summary['unresolvedHierarchyReferences'];types.update(summary['createdObjectTypes']);stamps.append((source,stamp))
        emit({'stage':'index-renderer-ownership','completed':at+1,'total':len(result['entryShards']),'animators':actors,'rendererLinks':renderers})
    for source,stamp in stamps:
        after=source.stat()
        if stamp!=(after.st_size,after.st_mtime_ns):raise ValueError('SOURCE_CHANGED_DURING_HIERARCHY_INDEX')
    result['entryShards']=shards;result['hierarchyIndex']={'version':'hierarchy-1','animators':actors,'rendererLinks':renderers,'unresolvedHierarchyReferences':unresolved,'createdObjectTypes':sorted(types),'scope':'source-ownership-and-renderer-links-only','assemblyVerified':False}
    temp=result_file.with_suffix('.json.tmp');temp.write_text(json.dumps(result,ensure_ascii=False),encoding='utf-8');os.replace(temp,result_file)
    emit({'status':'completed','stage':'index-renderer-ownership','animators':actors,'rendererLinks':renderers,'assemblyVerified':False})

if __name__=='__main__':
    try:main()
    except Exception as error:
        memory=isinstance(error,MemoryError) or 'outofmemory' in type(error).__name__.lower() or 'out of memory' in str(error).lower()
        emit({'status':'failed','code':'WORKER_MEMORY_PRESSURE' if memory else 'ANIME_HIERARCHY_INDEX_FAILED','message':str(error)});sys.exit(1)
