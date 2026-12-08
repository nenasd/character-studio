"""Explicit bounded shader property defaults, not shader-equivalence proof."""
import argparse,json,os
from pathlib import Path
import unity_bridge as bridge
from unity_cab_plan import resolve_cab_plan
p=argparse.ArgumentParser();p.add_argument('--records',type=Path,required=True);p.add_argument('--out',type=Path,required=True);a=p.parse_args()
rows=json.loads(a.records.read_text(encoding='utf-8-sig'))
if len(rows)>8 or sum(Path(s).stat().st_size for s in {r['source'] for r in rows})>128*1024**2:raise ValueError('Diagnostic input bound exceeded')
a.out.parent.mkdir(parents=True,exist_ok=True)
for key in ['TEMP','TMP','TMPDIR']:os.environ[key]=str(a.out.parent.resolve())
clr,handle=bridge.load_runtime()
from AnimeStudio import GameManager,GameType
from anime_selected_assets import load_selected_assets
report=[]
for row in rows:
    plan=resolve_cab_plan(rows,row['source'],row['name'],row['offset'],include_dependencies=False)
    manager,audit=load_selected_assets(plan,GameManager.GetGame(GameType.ZZZ))
    try:
        objects=[]
        for obj in bridge.all_objects(manager):
            if str(obj.GetType().Name)!='Shader':continue
            parsed=obj.m_ParsedForm
            props={str(p.m_Name):{'type':str(p.m_Type),'default':[float(v) for v in p.m_DefValue]} for p in parsed.m_PropInfo.m_Props}
            objects.append({'name':str(parsed.m_Name),'pathId':str(obj.m_PathID),'properties':props})
        report.append({'source':row,'audit':audit,'shaders':objects})
    finally:manager.Clear()
a.out.write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding='utf-8')
print(json.dumps({'out':str(a.out),'copies':len(report),'shaders':[[{'name':s['name'],'properties':len(s['properties'])} for s in r['shaders']] for r in report]},ensure_ascii=False))
