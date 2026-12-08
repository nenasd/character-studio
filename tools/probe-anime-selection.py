"""Explicit selection probe; uses the same planned-body loader as the adapter."""
import argparse,json,os
from pathlib import Path
import unity_bridge as bridge
from unity_cab_plan import resolve_cab_plan

parser=argparse.ArgumentParser()
parser.add_argument('--catalog',type=Path,required=True)
parser.add_argument('--source',required=True)
parser.add_argument('--cab',required=True)
parser.add_argument('--offset',required=True)
parser.add_argument('--out',type=Path,required=True)
args=parser.parse_args()
args.out.parent.mkdir(parents=True,exist_ok=True)
for key in ['TEMP','TMP','TMPDIR']:os.environ[key]=str(args.out.parent.resolve())
catalog=json.loads(args.catalog.read_text(encoding='utf-8-sig'))
plan=resolve_cab_plan(catalog['cabs'],args.source,args.cab,args.offset,
    builtins=['unity default resources','unity_builtin_extra','unity editor resources'])
if len(plan['sources'])>8 or sum(Path(s['path']).stat().st_size for s in plan['sources'])>128*1024**2:
    raise ValueError('Explicit diagnostic input bound exceeded; use the protected worker for larger plans')
clr,handle=bridge.load_runtime()
from AnimeStudio import GameManager,GameType
from anime_selected_assets import load_selected_assets
manager,audit=load_selected_assets(plan,GameManager.GetGame(GameType.ZZZ))
try:
    objects=bridge.all_objects(manager)
    animators=[{'name':str(o.Name),'pathId':str(o.m_PathID),'cab':str(o.assetsFile.fileName)} for o in objects if str(o.GetType().Name)=='Animator']
    result={'scope':'selected original dependencies, not app/model completion','plan':plan,'audit':audit,'animators':animators}
    args.out.write_text(json.dumps(result,ensure_ascii=False,indent=2),encoding='utf-8')
    print(json.dumps({'status':'recorded','audit':audit,'animators':animators,'out':str(args.out)},ensure_ascii=False))
finally:manager.Clear()
