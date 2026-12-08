"""Bounded metadata audit of indexed skinned owners; never accepts a model.

Samples one owner per physical input in inventory order, without character-name
rules. Separate owners are never merged. No mesh/material/texture bodies load.
"""
import argparse,collections,json,re,time
from pathlib import Path
from unity_cab_plan import CabInventory,CabPlanError
from resource_file_manifest import ResourceFileSet,ResourceManifestError

def main():
    p=argparse.ArgumentParser()
    p.add_argument('--result',type=Path,required=True)
    p.add_argument('--data-root',type=Path,required=True)
    p.add_argument('--limit',type=int,default=32)
    p.add_argument('--out',type=Path,required=True)
    a=p.parse_args()
    if not 1<=a.limit<=128:p.error('limit must be 1..128')
    start=time.monotonic()
    result=json.loads(a.result.read_text(encoding='utf-8-sig'))
    base=a.data_root/'StreamingAssets';overlay=a.data_root/'Persistent'
    revision=(base/'res_revision').read_text(encoding='utf-8-sig').strip()
    anchor=(overlay/'base_revision').read_text(encoding='utf-8-sig').strip()
    match=re.fullmatch(r'(\d+)_[0-9a-fA-F]+',anchor)
    if not revision.isdecimal() or match is None:raise ResourceManifestError('RESOURCE_REVISION_LAYOUT_UNSUPPORTED')
    resources=ResourceFileSet(base/'res_version',overlay/'res_version_persist',base,overlay,base_revision=revision,overlay_base_revision=match[1])
    selected=[];seen=set()
    for shard in result['entryShards']:
        with Path(shard['path']).open(encoding='utf-8') as stream:
            for line in stream:
                row=json.loads(line)
                if row.get('type')!='Animator' or not row.get('hasSkin') or row['source'] in seen:continue
                if resources.classify(row['source'])['status'] not in ['active','unlisted']:continue
                seen.add(row['source']);selected.append(row);break
        if len(selected)>=a.limit:break
    print(json.dumps({'stage':'closure-audit','selected':len(selected)}),flush=True)
    catalog=json.loads(Path(result['sourceIndexFile']).read_text(encoding='utf-8-sig'))
    original_count=len(catalog['cabs'])
    rows=resources.eligible_cabs(catalog.pop('cabs'))
    inventory=CabInventory(rows)
    cases=[];counts=collections.Counter()
    for row in selected:
        case={k:row.get(k) for k in ['id','name','source','sourceOffset','cab']}
        components=row.get('components',[])
        case['rendererCount']=len(components)
        case['renderersWithoutMeshReference']=sum(not c.get('referencePresent') for c in components)
        try:
            plan=inventory.resolve(row['source'],row['cab'],row['sourceOffset'])
            case.update(status='metadata-closure-resolved',cabCount=len(plan['cabs']),inputCount=len(plan['sources']))
        except CabPlanError as error:
            case.update(status=error.code,reference=error.reference)
        counts[case['status']]+=1;cases.append(case)
    report={'scope':'bounded inventory-order sample, one skinned owner per physical input; CAB metadata closure only, not appearance or model acceptance',
        'selection':'first eligible owner per input, no name-based filter','manifest':resources.evidence,
        'catalogCabRecords':original_count,'eligibleCabRecords':len(rows),'cases':cases,'counts':dict(counts),
        'elapsedSeconds':round(time.monotonic()-start,3),'assemblyVerified':False}
    a.out.parent.mkdir(parents=True,exist_ok=True)
    a.out.write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding='utf-8')
    print(json.dumps({'counts':dict(counts),'elapsedSeconds':report['elapsedSeconds']}),flush=True)

if __name__=='__main__':main()
