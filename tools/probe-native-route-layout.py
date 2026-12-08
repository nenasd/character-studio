"""Explicit original route-table view with strict counts/ranges, no asset bodies."""
import argparse,hashlib,json
from pathlib import Path
import unity_bridge as bridge
from unity_native_routes import decode_native_route_table

def main():
    p=argparse.ArgumentParser();p.add_argument('--index-source',type=Path,required=True);p.add_argument('--addresses',type=Path,required=True);p.add_argument('--bundle-name',action='append',default=[]);p.add_argument('--out',type=Path,required=True);a=p.parse_args()
    if len(a.bundle_name)>16:raise ValueError('NAMED_BUNDLE_DIAGNOSTIC_BOUND_EXCEEDED')
    if a.index_source.stat().st_size>64*1024**2:raise ValueError('ROUTE_INPUT_BOUND_EXCEEDED')
    paths=json.loads(a.addresses.read_text(encoding='utf-8-sig'))['paths'];wanted={p['resolution']['address']:p['path'] for p in paths}
    clr,handle=bridge.load_runtime()
    from System import Array,String
    from AnimeStudio import AssetsManager,GameManager,GameType
    manager=AssetsManager();manager.Game=GameManager.GetGame(GameType.ZZZ);manager.SkipProcess=True;manager.Silent=True;manager.ResolveDependencies=False
    tables=[]
    try:
        manager.LoadFiles(Array[String]([str(a.index_source.resolve())]),False)
        for file in manager.assetsFileList:
            for item in file.m_Objects:
                if int(item.classID)!=6776977:continue
                if int(item.byteSize)>128*1024**2:raise ValueError('ROUTE_OBJECT_BOUND_EXCEEDED')
                file.reader.Position=item.byteStart;data=bytes(file.reader.ReadBytes(int(item.byteSize)))
                if len(data)!=int(item.byteSize):raise ValueError('ROUTE_OBJECT_TRUNCATED')
                table=decode_native_route_table(data)
                routes=table.routes(wanted)
                for route in routes:
                    route['path']=wanted[route['pathHash']]
                    route['dependencies']=[table.bundle(i) for i in route['bundle']['children']]
                tables.append({'source':str(a.index_source.resolve()),'cab':str(file.fileName),'pathId':str(item.m_PathID),
                    'objectSha256':hashlib.sha256(data).hexdigest(),'schema':table.evidence(),'routes':routes,'namedBundleRoutes':table.named_bundles(a.bundle_name)})
        if not tables:raise ValueError('NATIVE_ROUTE_METADATA_NOT_FOUND')
        result={'scope':'observed v2-44 routing fields with global reference-range checks; physical path/offset matching still required','tables':tables,'assemblyVerified':False}
        a.out.parent.mkdir(parents=True,exist_ok=True);a.out.write_text(json.dumps(result,ensure_ascii=False,indent=2),encoding='utf-8')
        print(json.dumps({'tables':[t['schema'] for t in tables],'routes':sum(len(t['routes']) for t in tables)}))
    finally:manager.Clear()

if __name__=='__main__':main()
