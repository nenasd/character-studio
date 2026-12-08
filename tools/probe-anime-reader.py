"""Bounded API probe, not the production scanner. Explicit source files only."""
import argparse
import json
import os
from pathlib import Path
import sys
import unity_bridge as bridge

parser=argparse.ArgumentParser()
parser.add_argument('--file',action='append',required=True)
parser.add_argument('--out',type=Path,required=True)
args=parser.parse_args()
output=args.out.resolve();output.mkdir(parents=True,exist_ok=True)
for key in ['TEMP','TMP','TMPDIR']:
    os.environ[key]=str(output)
clr,handle=bridge.load_runtime()
clr.AddReference('System.Text.RegularExpressions')
from System import Array,String
from System.Text.RegularExpressions import Regex
from AnimeStudio import AssetsHelper,ClassIDType,ExportListType,GameManager,GameType
sources=[str(Path(f).resolve()) for f in args.file]
if len(sources)>8 or sum(Path(f).stat().st_size for f in sources)>128*1024**2:
    raise ValueError('Explicit probe input exceeded its bounded diagnostic scope')
types=Array[ClassIDType]([ClassIDType.Animator,ClassIDType.Mesh,ClassIDType.Avatar,ClassIDType.AnimationClip])
game=GameManager.GetGame(GameType.ZZZ)
AssetsHelper.BuildAssetMap(Array[String](sources),'reader-probe',game,str(output),ExportListType.JSON,types,Array[Regex]([]),Array[Regex]([])).GetAwaiter().GetResult()
files=[{'path':str(p),'bytes':p.stat().st_size} for p in output.glob('*.json')]
(output/'probe-summary.json').write_text(json.dumps({'scope':'Explicit small input API probe, not installed-game coverage or model assembly','inputFiles':sources,'outputFiles':files},ensure_ascii=False,indent=2),encoding='utf-8')
print(json.dumps({'outputs':files},ensure_ascii=True))
