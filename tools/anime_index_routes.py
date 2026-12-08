"""Mark which indexed physical actor copies the original Res route table loads.

Several active blocks can hold equal-named CAB copies with different bytes. Only
the publisher route table decides which (block, offset) the game loads; names,
path order and catalog order are never used. Metadata only: no asset bodies.
The mark is a physical-location fact, not appearance or assembly acceptance.
"""
import hashlib,json,os,re
from pathlib import Path
from unity_cab_plan import source_key

VERSION='native-route-copies-1'


def data_root_for(sources,root):
    """The single resource-manifest data root that owns the indexed inputs."""
    root=Path(root).resolve();roots=set();checked={}
    for source in sources:
        for parent in Path(source).resolve().parents:
            if not parent.is_relative_to(root):break
            if parent not in checked:
                checked[parent]=(parent/'StreamingAssets/res_version').is_file() and (parent/'Persistent/res_version_persist').is_file()
            if checked[parent]:roots.add(parent);break
    if len(roots)!=1:raise ValueError('ROUTE_COPY_DATA_ROOT_NOT_UNIQUE: '+str(len(roots)))
    return roots.pop()


def resource_files(data_root):
    # Same manifest layout checks as build-anime-source-plan.py (export planning).
    from resource_file_manifest import ResourceFileSet,ResourceManifestError
    base=data_root/'StreamingAssets';overlay=data_root/'Persistent'
    revision=(base/'res_revision').read_text(encoding='utf-8-sig').strip();anchor=(overlay/'base_revision').read_text(encoding='utf-8-sig').strip()
    match=re.fullmatch(r'(\d+)_[0-9a-fA-F]+',anchor)
    if not revision.isdecimal() or match is None:raise ResourceManifestError('RESOURCE_REVISION_LAYOUT_UNSUPPORTED')
    return ResourceFileSet(base/'res_version',overlay/'res_version_persist',base,overlay,base_revision=revision,overlay_base_revision=match[1])


def routed_locations(table,current_source):
    """Physical (source, offset) pairs the route table loads.

    A bundle whose block is not a current readable resource loads nothing from
    this installation; it is counted, never mapped to another copy.
    """
    from resource_file_manifest import ResourceManifestError
    blocks={};found=set();unavailable=0
    for index in range(table.bundle_count):
        bundle=table.bundle(index);block=bundle['blockHashName']
        if block not in blocks:
            try:blocks[block]=source_key(current_source('Blocks/'+block+'.blk'))
            except ResourceManifestError:blocks[block]=None
        if blocks[block] is None:unavailable+=1;continue
        found.add((blocks[block],str(int(bundle['offset']))))
    return found,{'bundles':table.bundle_count,'locations':len(found),'blocks':len(blocks),
                  'unavailableBlocks':sum(v is None for v in blocks.values()),'bundlesInUnavailableBlocks':unavailable}


def classify_copies(rows,locations):
    """Animator rows -> {entryId: 'routed'|'off-route'}; other rows are not marked."""
    copies={}
    for row in rows:
        if row.get('type')!='Animator':continue
        if row['id'] in copies:raise ValueError('ROUTE_COPY_ENTRY_ID_DUPLICATED')
        location=(source_key(row['sourceInput']),str(int(row['sourceOffset'])))
        copies[row['id']]='routed' if location in locations else 'off-route'
    return copies


def shard_rows(shards):
    for shard in shards:
        with Path(shard['path']).open(encoding='utf-8') as reader:
            for line in reader:
                if line.strip():yield json.loads(line)


def discovery_signature(bridge):
    # Must equal build-anime-source-plan.py so both reuse one discovery cache.
    signature=hashlib.sha256()
    for path in [bridge.ROOT/'tools/anime_route_discovery.py',bridge.VENDOR/'AnimeStudio.dll',bridge.VENDOR/'AnimeStudio.Utility.dll']:
        with path.open('rb') as stream:
            for chunk in iter(lambda:stream.read(1024*1024),b''):signature.update(chunk)
    return signature.hexdigest()


def write_copies(output,copies,evidence,counts):
    target=Path(output)/'native-route-copies.json';temporary=target.with_suffix('.tmp')
    body={'schemaVersion':1,'version':VERSION,'routeTable':evidence,'locations':counts,'copies':copies}
    temporary.write_text(json.dumps(body,ensure_ascii=False),encoding='utf-8');os.replace(temporary,target)
    digest=hashlib.sha256(target.read_bytes()).hexdigest()
    values=list(copies.values())
    return {'version':VERSION,'status':'complete','file':str(target),'sha256':digest,
            'routed':values.count('routed'),'offRoute':values.count('off-route'),
            'basis':'native-route-table-physical-location','scope':'physical-copy-location-only-not-appearance-acceptance'}


def annotate_index(result,output,root,emit=lambda row:None):
    """Return the result summary; route facts that cannot be read stay 'unavailable'."""
    try:
        catalog=json.loads(Path(result['sourceIndexFile']).read_text(encoding='utf-8-sig'))
        data_root=data_root_for([item['path'] for item in catalog['inputs']],root)
        resources=resource_files(data_root)
        import unity_bridge as bridge
        bridge.load_runtime()
        from anime_route_discovery import discover_native_route_table
        progress=lambda row:emit(row) if row.get('completed')==row.get('total') or row.get('completed',0)%1000==0 else None
        table,evidence=discover_native_route_table(catalog,resources,bridge.ROOT/'.cache/anime-native-route-inventory',discovery_signature(bridge),progress)
        del catalog
        locations,counts=routed_locations(table,resources.current_source)
        copies=classify_copies(shard_rows(result['entryShards']),locations)
    except (ValueError,OSError) as error:
        # Not an exemption: copies stay unmarked and the UI keeps them as before.
        code=str(error).split(':')[0] if isinstance(error,ValueError) else 'ROUTE_COPY_SOURCE_UNREADABLE'
        return {'version':VERSION,'status':'unavailable','code':code,'message':str(error)[:500]}
    return write_copies(output,copies,evidence,counts)
