"""Real optional-reader regression using an explicit tiny CAB record fixture.

Usage: py harness/anime-source-selection.py --record <json> --out <json>
No source folders/presets are discovered or modified by this harness.
"""
import argparse,json,os,sys
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'tools'))
import unity_bridge as bridge
from unity_cab_plan import resolve_cab_plan

p=argparse.ArgumentParser();p.add_argument('--record',type=Path,required=True);p.add_argument('--out',type=Path,required=True);a=p.parse_args()
row=json.loads(a.record.read_text(encoding='utf-8-sig'))
if row.get('dependencies') or Path(row['source']).stat().st_size>32*1024**2:raise ValueError('This harness requires one small dependency-free CAB')
a.out.parent.mkdir(parents=True,exist_ok=True)
for key in ['TEMP','TMP','TMPDIR']:os.environ[key]=str(a.out.parent.resolve())
clr,handle=bridge.load_runtime()
from AnimeStudio import GameManager,GameType
from anime_selected_assets import load_selected_assets
game=GameManager.GetGame(GameType.ZZZ)
plan=resolve_cab_plan([row],row['source'],row['name'],row['offset'])
manager,audit=load_selected_assets(plan,game)
try:
    assert manager.assetsFileList.Count==1
    assert str(manager.assetsFileList[0].fileName)==row['name']
    assert audit['createdObjects']==row['objects']
    assert audit['discardedMetadataCabs']>0
finally:manager.Clear()
rejections=[]
for label,change in [('changed-content',{'sha256':'0'*64}),('missing-segment',{'offset':str(int(row['offset'])+1)})]:
    altered={**row,**change};bad=resolve_cab_plan([altered],altered['source'],altered['name'],altered['offset'])
    try:
        unwanted,_=load_selected_assets(bad,game)
    except ValueError as error:
        expected='SELECTED_CAB_CONTENT_CHANGED' if label=='changed-content' else 'SELECTED_CAB_NOT_LOADED'
        assert expected in str(error),(expected,str(error))
        rejections.append({'case':label,'code':expected})
    else:
        unwanted.Clear();raise AssertionError('Invalid plan was accepted: '+label)
result={'status':'passed','scope':'actual selected-CAB body load and invalid-plan rejection; no appearance/app acceptance','audit':audit,'rejections':rejections}
a.out.write_text(json.dumps(result,ensure_ascii=False,indent=2),encoding='utf-8')
print(json.dumps(result,ensure_ascii=False))
