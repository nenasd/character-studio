"""Public SkipProcess API experiment: metadata without creating asset bodies.

Explicit small inputs only. Not registered as a production source reader.
"""
import argparse
import json
import os
from pathlib import Path
import unity_bridge as bridge

parser=argparse.ArgumentParser()
parser.add_argument('--file',action='append',required=True)
parser.add_argument('--out',type=Path,required=True)
args=parser.parse_args()
sources=[Path(f).resolve() for f in args.file]
if len(sources)>8 or sum(p.stat().st_size for p in sources)>128*1024**2:
    raise ValueError('Diagnostic input bound exceeded')
args.out.parent.mkdir(parents=True,exist_ok=True)
for key in ['TEMP','TMP','TMPDIR']:
    os.environ[key]=str(args.out.parent.resolve())
clr,handle=bridge.load_runtime()
from System import Array,String
from AnimeStudio import AssetsManager,GameManager,GameType
report={'scope':'Metadata-only pinned loader API experiment; no assembly or complete game scan','inputs':[]}
for source in sources:
    manager=AssetsManager();manager.Game=GameManager.GetGame(GameType.ZZZ);manager.Silent=True;manager.ResolveDependencies=False;manager.SkipProcess=True
    try:
        manager.LoadFiles(Array[String]([str(source)]),False)
        files=list(manager.assetsFileList)
        row={'source':str(source),'managerFiles':int(manager.assetsFileList.Count),'assets':[]}
        for f in files:
            row['assets'].append({'cab':str(f.fileName),'source':str(f.originalPath),'offset':str(f.offset),
                'objectHeaders':int(f.m_Objects.Count),'createdObjects':int(f.Objects.Count),
                'streamBytes':int(f.reader.BaseStream.Length),
                'dependencies':[str(e.fileName) for e in f.m_Externals]})
        report['inputs'].append(row)
        if not files or any(f.Objects.Count for f in files):
            raise RuntimeError('Metadata-only loader invariant did not hold')
    finally:
        manager.Clear()
args.out.write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding='utf-8')
print(json.dumps({'status':'recorded','inputs':len(report['inputs']),'serializedFiles':sum(len(r['assets']) for r in report['inputs']),
                  'createdObjects':sum(f['createdObjects'] for r in report['inputs'] for f in r['assets']),'out':str(args.out)}))
