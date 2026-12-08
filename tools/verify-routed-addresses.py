"""Join observed block-name routes to already verified physical addresses.

The numeric block stem convention is explicit in this adapter harness. The
common join gets explicit paths and never implements that naming convention.
"""
import argparse,collections,json
from pathlib import Path
from unity_address_plan import resolve_routed_address

def main():
    p=argparse.ArgumentParser();p.add_argument('--addresses',type=Path,required=True);p.add_argument('--routes',type=Path,required=True);p.add_argument('--out',type=Path,required=True);a=p.parse_args()
    addresses=json.loads(a.addresses.read_text(encoding='utf-8-sig'));tables=json.loads(a.routes.read_text(encoding='utf-8-sig'))['tables']
    by_hash={p['resolution']['address']:p for p in addresses['paths']};inputs=[r['source'] for r in addresses['sourceCounts']]
    cases=[]
    for table in tables:
        for route in table['routes']:
            paths=[p for p in inputs if Path(p).stem==route['bundle']['blockHashName']]
            result=resolve_routed_address(by_hash[route['pathHash']]['resolution'],route,paths)
            cases.append({'path':route['path'],'resolution':result})
    report={'scope':'selected configuration path -> native route -> independently read bundle address -> indexed physical Mesh; no geometry/material/assembly/UI/package acceptance',
        'sourceSchemas':[t['schema'] for t in tables],'cases':cases,'counts':dict(collections.Counter(c['resolution']['status'] for c in cases)),'assemblyVerified':False}
    a.out.parent.mkdir(parents=True,exist_ok=True);a.out.write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding='utf-8')
    print(json.dumps(report['counts']))

if __name__=='__main__':main()
