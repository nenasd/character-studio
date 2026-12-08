"""Explicit owner metadata/configuration inspection, without geometry bodies.

Length-prefixed asset paths are evidence leads, not resolved mesh assignments.
The selected source comes from the caller's audit, never a character preset.
"""
import argparse,collections,json
from pathlib import Path
import unity_bridge as bridge
from anime_selected_assets import process_asset_bodies
from anime_owner_controls import collect_owner_controls

def main():
    p=argparse.ArgumentParser();p.add_argument('--source',type=Path,required=True);p.add_argument('--out',type=Path,required=True);a=p.parse_args()
    if a.source.stat().st_size>32*1024**2:raise ValueError('DIAGNOSTIC_SOURCE_BOUND_EXCEEDED')
    clr,handle=bridge.load_runtime()
    from System import Array,String
    from AnimeStudio import AssetsManager,GameManager,GameType
    manager=AssetsManager();manager.Game=GameManager.GetGame(GameType.ZZZ)
    manager.SkipProcess=True;manager.Silent=True;manager.ResolveDependencies=False
    try:
        manager.LoadFiles(Array[String]([str(a.source.resolve())]),False)
        process_asset_bodies(manager,{1,4,23,33,95,114,115,137,142})
        result=collect_owner_controls(manager,str(a.source.resolve()))
        a.out.parent.mkdir(parents=True,exist_ok=True);a.out.write_text(json.dumps(result,ensure_ascii=False,indent=2),encoding='utf-8')
        print(json.dumps({'controlsWithPaths':len(result['controlsWithPaths']),'renderers':len(result['renderers']),'bodyTypes':result['bodyTypes']}))
    finally:manager.Clear()

if __name__=='__main__':main()
