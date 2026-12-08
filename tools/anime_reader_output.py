"""Version the public adapter contract without re-decoding source inventories.

Only this explicitly compatible metadata schema may be rebound. Other versions
remain errors. Original IDs and source/hierarchy data are preserved verbatim.
"""
import hashlib,json,os,sys
from pathlib import Path

VERSION='1.7.0-source1-model1-memory6'
RAW_VERSION='1.7.0-source1-memory6'


def normalize_shard(source,target,binding,expected_count):
    count=0;temporary=target.with_suffix('.tmp')
    try:
        with source.open(encoding='utf-8') as reader,temporary.open('w',encoding='utf-8') as writer:
            for line in reader:
                if not line.strip():continue
                row=json.loads(line);old=row.get('readerBinding')
                if not old or old.get('id')!='animestudio' or old.get('engine')!='unity' or old.get('contractVersion')!=1 or old.get('version') not in [RAW_VERSION,VERSION]:raise ValueError('INCOMPATIBLE_ANIME_METADATA_BINDING')
                row['readerBinding']=binding;writer.write(json.dumps(row,ensure_ascii=False)+'\n');count+=1
        if count!=expected_count:raise ValueError('ANIME_PROTOCOL_SHARD_COUNT_CHANGED')
        os.replace(temporary,target)
    finally:temporary.unlink(missing_ok=True)


def digest(path):
    result=hashlib.sha256()
    with path.open('rb') as stream:
        for block in iter(lambda:stream.read(1024*1024),b''):result.update(block)
    return result.hexdigest()


def main():
    request_file=Path(sys.argv[1]).resolve();request=json.loads(request_file.read_text(encoding='utf-8-sig'))
    if request.get('operation')!='index':raise ValueError('ANIME_OUTPUT_OPERATION_INVALID')
    output=Path(request['output']).resolve()
    if not output.is_relative_to(request_file.parent):raise ValueError('ANIME_OUTPUT_ESCAPES_JOB')
    file=output/'result.json';result=json.loads(file.read_text(encoding='utf-8'))
    if result.get('backend')!='animestudio' or result.get('entries')!=[]:raise ValueError('ANIME_OUTPUT_INVENTORY_INVALID')
    binding={'contractVersion':1,'id':'animestudio','engine':'unity','version':VERSION}
    cache=Path(__file__).resolve().parents[1]/'.cache/anime-protocol-inventory';cache.mkdir(parents=True,exist_ok=True)
    shards=[]
    implementation=digest(Path(__file__))
    for shard in result['entryShards']:
        source=Path(shard['path']);source_hash=digest(source)
        token=hashlib.sha256(json.dumps([source_hash,shard['count'],binding,implementation]).encode()).hexdigest()
        target=cache/(token+'.jsonl');proof=cache/(token+'.json');valid=False
        if target.is_file() and proof.is_file():
            saved=json.loads(proof.read_text(encoding='utf-8'));valid=saved.get('sha256')==digest(target)
        if not valid:
            normalize_shard(source,target,binding,shard['count'])
            temp=proof.with_suffix('.tmp');temp.write_text(json.dumps({'sha256':digest(target),'sourceSha256':source_hash}),encoding='utf-8');os.replace(temp,proof)
        if digest(source)!=source_hash:raise ValueError('ANIME_METADATA_CHANGED_DURING_NORMALIZATION')
        shards.append({**shard,'path':str(target)})
    result['entryShards']=shards;result['readerBinding']=binding
    result['protocolNormalization']={'version':VERSION,'sourceMetadataVersion':RAW_VERSION,'sourceDecodedAgain':False}
    # Physical copy marks are a side file; normalized shards and their caches stay unchanged.
    from anime_index_routes import annotate_index
    result['nativeRouteCopies']=annotate_index(result,output,request['root'],lambda row:print(json.dumps(row),flush=True))
    marks=result['nativeRouteCopies']
    print(json.dumps({'stage':'native-route-copies','routeStatus':marks['status'],**{k:marks[k] for k in ['routed','offRoute','code'] if k in marks}}),flush=True)
    temporary=file.with_suffix('.tmp');temporary.write_text(json.dumps(result,ensure_ascii=False),encoding='utf-8');os.replace(temporary,file)
    print(json.dumps({'stage':'reader-protocol-normalization','version':VERSION,'shards':len(shards)}),flush=True)


if __name__=='__main__':main()
