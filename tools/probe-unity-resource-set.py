"""Read the supplied installation's res-version layout; no source modifications.

The layout/revision syntax is an explicit adapter hypothesis. Generic membership
rules live in resource_file_manifest.py, and never choose a material winner.
"""
import argparse,collections,json,re
from pathlib import Path
from resource_file_manifest import ResourceFileSet,ResourceManifestError
p=argparse.ArgumentParser();p.add_argument('--data-root',type=Path,required=True);p.add_argument('--catalog',type=Path,required=True);p.add_argument('--out',type=Path,required=True);a=p.parse_args()
base=a.data_root/'StreamingAssets';overlay=a.data_root/'Persistent'
revision=(base/'res_revision').read_text(encoding='utf-8-sig').strip()
anchor=(overlay/'base_revision').read_text(encoding='utf-8-sig').strip()
match=re.fullmatch(r'(\d+)_[0-9a-fA-F]+',anchor)
if not revision.isdecimal() or match is None:raise ResourceManifestError('RESOURCE_REVISION_LAYOUT_UNSUPPORTED')
resources=ResourceFileSet(base/'res_version',overlay/'res_version_persist',base,overlay,base_revision=revision,overlay_base_revision=match[1])
catalog=json.loads(a.catalog.read_text(encoding='utf-8-sig'));before=collections.defaultdict(set);after=collections.defaultdict(set);samples={}
for row in catalog['cabs']:
    proof=(row['sha256'],row['serializedBytes']);key=row['name'].casefold();before[key].add(proof)
    state=resources.classify(row['source'])
    if state['status'] in ['active','unlisted']:after[key].add(proof)
    if key in ['cab-8f1ade485e6dbb268cac1df590e456c6','cab-d42e155ff86f1b2bc735ad7143131c25']:
        samples.setdefault(key,[]).append({'source':row['source'],'sha256':row['sha256'],'state':state})
states=collections.Counter(s['status'] for s in resources._classified.values())
report={'scope':'manifest membership and CAB candidate classification only; not current-file hash, material equivalence, model or running-game acceptance',
    'evidence':resources.evidence,'sourceStates':dict(states),'differentContentCabNamesBefore':sum(len(v)>1 for v in before.values()),
    'differentContentCabNamesAfter':sum(len(v)>1 for v in after.values()),'selectedCases':samples}
a.out.parent.mkdir(parents=True,exist_ok=True);a.out.write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding='utf-8')
print(json.dumps({k:report[k] for k in ['sourceStates','differentContentCabNamesBefore','differentContentCabNamesAfter','selectedCases']},ensure_ascii=False))
