"""Verify configuration path -> hashed bundle address -> indexed object leads.

Names narrow this bounded diagnostic only. A name is never a binding proof and
no hit is not proof of absence elsewhere in the installation.
"""
import argparse,collections,json
from pathlib import Path
import unity_bridge as bridge
from anime_bundle_addresses import bundle_addresses
from unity_address_plan import AddressInventory

def main():
    p=argparse.ArgumentParser();p.add_argument('--controls',type=Path,required=True);p.add_argument('--result',type=Path,required=True);p.add_argument('--out',type=Path,required=True);a=p.parse_args()
    controls=json.loads(a.controls.read_text(encoding='utf-8-sig'))
    paths={p['path'] for c in controls['controlsWithPaths'] for p in c['assetPaths'] if p['path'].lower().endswith('.mesh')}
    stems={Path(path).stem.casefold().removeprefix('separatemesh_') for path in paths}
    result=json.loads(a.result.read_text(encoding='utf-8-sig'));candidates=[]
    for shard in result['entryShards']:
        with Path(shard['path']).open(encoding='utf-8') as stream:
            for line in stream:
                row=json.loads(line)
                if row['type']=='Mesh' and row['name'].casefold().removeprefix('separatemesh_') in stems:candidates.append(row)
    sources=sorted({row['source'] for row in candidates})
    if len(sources)>64 or sum(Path(s).stat().st_size for s in sources)>512*1024**2 or any(Path(s).stat().st_size>32*1024**2 for s in sources):raise ValueError('DIAGNOSTIC_ADDRESS_INPUT_BOUND_EXCEEDED')
    clr,handle=bridge.load_runtime();clr.AddReference(str(bridge.VENDOR/'K4os.Hash.xxHash.dll'))
    from System import Array,Byte,GC,String
    from AnimeStudio import GameManager,GameType
    from K4os.Hash.xxHash import XXH64
    hashes={}
    for path in paths:
        raw=str(String(path).ToLowerInvariant()).encode('utf-8')
        address=str(XXH64.DigestOf(Array[Byte](raw),0,len(raw)))
        if address in hashes and hashes[address]!=path:raise ValueError('ADDRESS_HASH_COLLISION_IN_PATH_SCOPE')
        hashes[address]=path
    entries=[];counts=[]
    for source in sources:
        rows=bundle_addresses(source,GameManager.GetGame(GameType.ZZZ))
        entries.extend(row for row in rows if row['address'] in hashes)
        counts.append({'source':source,'bundleAddresses':len(rows),'matchingAddresses':sum(row['address'] in hashes for row in rows)})
        GC.Collect();GC.WaitForPendingFinalizers()
        print(json.dumps({'stage':'address-probe','completed':len(counts),'total':len(sources)}),flush=True)
    by_path=collections.defaultdict(list)
    inventory=AddressInventory(entries,candidates)
    for entry in entries:
        target=entry['target']
        found=[r for r in candidates if r['source']==entry['source'] and r['sourceOffset']==entry['offset'] and r.get('cab','').casefold()==target['cab'].casefold() and r['pathId']==target['pathId']]
        by_path[hashes[entry['address']]].append({**entry,'indexedMeshMatches':[{k:r[k] for k in ['id','name','cab','source','sourceOffset','pathId']} for r in found]})
    report={'scope':'bounded name-prefiltered path-address metadata leads only; no geometry, material, assembly or global absence acceptance',
        'hashSchema':'XXH64 of lowercase UTF-8 path, seed 0; candidate schema tested against original address keys',
        'sourceCounts':counts,'namedMeshCandidates':len(candidates),'paths': [{'path':path,'addressMatches':by_path.get(path,[]),'resolution':inventory.resolve(address)} for address,path in sorted(hashes.items(),key=lambda item:item[1])],'assemblyVerified':False}
    a.out.parent.mkdir(parents=True,exist_ok=True);a.out.write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding='utf-8')
    print(json.dumps({'paths':len(paths),'pathsWithAddressMatches':len(by_path),'matchingEntries':len(entries),'sources':len(sources)}),flush=True)

if __name__=='__main__':main()
