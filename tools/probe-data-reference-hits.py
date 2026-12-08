"""Bounded sequential TextAsset reference search in an explicit data manifest.

Exact integer/ASCII matches are leads, not field semantics or resolved bindings.
No game process, account data, source writes or model/texture bodies are used.
"""
import argparse,hashlib,json,os,re,struct
from pathlib import Path
import unity_bridge as bridge
from resource_file_manifest import ResourceFileSet
p=argparse.ArgumentParser();p.add_argument('--data-root',type=Path,required=True);p.add_argument('--u64',type=int,action='append',required=True);p.add_argument('--out',type=Path,required=True);a=p.parse_args()
if len(a.u64)>32 or any(v<0 or v>=2**64 for v in a.u64):raise ValueError('Diagnostic pattern bound exceeded')
base=a.data_root/'StreamingAssets';overlay=a.data_root/'Persistent';revision=(base/'data_revision').read_text().strip();anchor=(overlay/'base_revision').read_text().strip();match=re.fullmatch(r'(\d+)_[0-9a-fA-F]+',anchor)
if match is None:raise ValueError('Unsupported revision anchor')
resources=ResourceFileSet(base/'data_version',overlay/'data_version_persist',base,overlay,base_revision=revision,overlay_base_revision=match[1])
paths=[(overlay if row['isPatch'] else base)/row['remoteName'] for row in resources.current.values()]
if len(paths)>64 or sum(f.stat().st_size for f in paths)>512*1024**2 or any(f.stat().st_size>32*1024**2 for f in paths):raise ValueError('Explicit diagnostic input bound exceeded')
a.out.parent.mkdir(parents=True,exist_ok=True)
for key in ['TEMP','TMP','TMPDIR']:os.environ[key]=str(a.out.parent.resolve())
clr,handle=bridge.load_runtime()
from System import Array,String,GC
from AnimeStudio import AssetsManager,GameManager,GameType
from anime_selected_assets import process_asset_bodies
patterns=[(str(n),kind,value) for n in a.u64 for kind,value in [('u64le',struct.pack('<Q',n)),('decimal-ascii',str(n).encode())]]
report={'scope':'explicit data-namespace TextAsset pattern leads only; no semantic binding or model acceptance','manifest':resources.evidence,'inputs':[],'hits':[]}
for at,source in enumerate(paths):
    if resources.classify(source)['status']!='active':raise ValueError('Current data file is missing or has wrong size')
    manager=AssetsManager();manager.Game=GameManager.GetGame(GameType.ZZZ);manager.SkipProcess=True;manager.Silent=True;manager.ResolveDependencies=False
    count=0;total=0
    try:
        manager.LoadFiles(Array[String]([str(source.resolve())]),False);process_asset_bodies(manager,{49})
        for f in manager.assetsFileList:
            for obj in f.Objects:
                if str(obj.GetType().Name)!='TextAsset':raise ValueError('Unexpected object body type')
                count+=1;data=bytes(obj.m_Script);total+=len(data)
                for number,kind,pattern in patterns:
                    offset=data.find(pattern)
                    if offset>=0:report['hits'].append({'source':str(source),'name':str(obj.Name),'cab':str(f.fileName),'pathId':str(obj.m_PathID),'bytes':len(data),'sha256':hashlib.sha256(data).hexdigest(),'pattern':number,'encoding':kind,'firstOffset':offset})
        report['inputs'].append({'source':str(source),'textAssets':count,'payloadBytes':total})
    finally:manager.Clear()
    GC.Collect();GC.WaitForPendingFinalizers()
    print(json.dumps({'stage':'search-data-reference-leads','completed':at+1,'total':len(paths),'hits':len(report['hits'])}),flush=True)
a.out.write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding='utf-8')
print(json.dumps({'out':str(a.out),'inputs':len(paths),'hits':len(report['hits'])}))
