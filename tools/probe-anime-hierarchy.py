"""Bounded real hierarchy-only reader probe; no geometry/material conversion."""
import argparse,collections,json,os
from pathlib import Path
import unity_bridge as bridge
from anime_hierarchy import HIERARCHY_CLASSES,animator_hierarchies
p=argparse.ArgumentParser();p.add_argument('--file',action='append',required=True);p.add_argument('--out',type=Path,required=True);a=p.parse_args()
paths=[Path(f).resolve() for f in a.file]
if len(paths)>8 or sum(f.stat().st_size for f in paths)>128*1024**2:raise ValueError('Diagnostic input bound exceeded')
a.out.parent.mkdir(parents=True,exist_ok=True)
for key in ['TEMP','TMP','TMPDIR']:os.environ[key]=str(a.out.parent.resolve())
clr,handle=bridge.load_runtime()
from System import Array,String
from AnimeStudio import AssetsManager,GameManager,GameType
from anime_selected_assets import process_asset_bodies
m=AssetsManager();m.Game=GameManager.GetGame(GameType.ZZZ);m.SkipProcess=True;m.Silent=True;m.ResolveDependencies=False
try:
    m.LoadFiles(Array[String]([str(f) for f in paths]),False)
    original_headers=sum(int(f.m_Objects.Count) for f in m.assetsFileList)
    process_asset_bodies(m,HIERARCHY_CLASSES)
    objects=bridge.all_objects(m);types=dict(collections.Counter(str(o.GetType().Name) for o in objects))
    if any(k in types for k in ['Mesh','Texture2D','Material','AnimationClip']):raise ValueError('Hierarchy filter created heavy asset bodies')
    rows=animator_hierarchies(m)
    report={'scope':'explicit inputs and hierarchy metadata only; no full installation or model acceptance','objectHeaders':original_headers,'createdObjectTypes':types,'animators':[{'identity':list(k),**v} for k,v in rows.items()]}
    a.out.write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding='utf-8')
    print(json.dumps({'animators':len(rows),'objectHeaders':original_headers,'createdObjectTypes':types,'rendererLinks':sum(len(v['components']) for v in rows.values()),'out':str(a.out)},ensure_ascii=False))
finally:m.Clear()
