"""Read explicit native bundle-routing table and selected path routes.

Location numbers and offsets are retained as source fields until verified
against actual indexed containers. No hardcoded source priority is applied.
"""
import argparse,json,hashlib,struct
from pathlib import Path
import unity_bridge as bridge
from anime_selected_assets import process_asset_bodies

def main():
    p=argparse.ArgumentParser();p.add_argument('--index-source',type=Path,required=True);p.add_argument('--addresses',type=Path,required=True);p.add_argument('--out',type=Path,required=True);a=p.parse_args()
    if a.index_source.stat().st_size>64*1024**2:raise ValueError('ROUTE_TABLE_DIAGNOSTIC_INPUT_BOUND_EXCEEDED')
    address_report=json.loads(a.addresses.read_text(encoding='utf-8-sig'))
    wanted={str(int(r['resolution']['address'])&((1<<64)-1)):r['path'] for r in address_report['paths']}
    clr,handle=bridge.load_runtime()
    from System import Array,String
    from AnimeStudio import AssetsManager,GameManager,GameType
    manager=AssetsManager();manager.Game=GameManager.GetGame(GameType.ZZZ);manager.SkipProcess=True
    manager.Silent=True;manager.ResolveDependencies=False
    try:
        manager.LoadFiles(Array[String]([str(a.index_source.resolve())]),False)
        for file in manager.assetsFileList:
            if int(file.header.m_FileSize)>128*1024**2:raise ValueError('ROUTE_TABLE_SERIALIZED_BOUND_EXCEEDED')
        process_asset_bodies(manager,{6776977})
        tables=[]
        for obj in bridge.all_objects(manager):
            if str(obj.GetType().Name)!='NapAssetBundleIndexAsset':raise ValueError('ROUTE_TABLE_CREATED_UNREQUESTED_BODY')
            bundles=obj.m_BundleArray;blocks=obj.m_BlockArray;children=obj.m_ChildrenIndexArray
            def bundle_at(index):
                if not 0<=index<int(bundles.Count):raise ValueError('ROUTE_BUNDLE_INDEX_OUT_OF_RANGE')
                bundle=bundles[index];block_index=int(bundle.blockIndex)
                if not 0<=block_index<int(blocks.Count):raise ValueError('ROUTE_BLOCK_INDEX_OUT_OF_RANGE')
                block=blocks[block_index];start=int(bundle.childrenStartIndex);end=int(bundle.childrenEndIndex)
                if not 0<=start<=end<=int(children.Count):raise ValueError('ROUTE_CHILD_RANGE_INVALID')
                return {'index':index,'blockIndex':block_index,'blockHashName':str(block.blockHashName),'location':int(block.location),
                    'bundleHashName':str(bundle.bundleHashName),'bundleHash':str(bundle.bundleHash),'offset':str(bundle.offset),
                    'fileSize':int(bundle.fileSize),'children':[int(children[i]) for i in range(start,end)]}
            routes=[]
            raw=bytes(obj.GetRawData())
            raw_hits=[key for key in wanted if struct.pack('<Q',int(key)) in raw]
            for asset in obj.m_AssetArray:
                key=str(int(asset.pathHash)&((1<<64)-1))
                if key in wanted:
                    bundle=bundle_at(int(asset.bundle))
                    routes.append({'path':wanted[key],'pathHash':key,'bundle':bundle,'dependencies':[bundle_at(i) for i in bundle['children']]})
            tables.append({'name':str(obj.Name),'cab':str(obj.assetsFile.fileName),'pathId':str(obj.m_PathID),
                'assetCount':int(obj.m_AssetArray.Count),'bundleCount':int(bundles.Count),'blockCount':int(blocks.Count),'childIndexCount':int(children.Count),'routes':routes,
                'rawBytes':len(raw),'rawSha256':hashlib.sha256(raw).hexdigest(),'rawHeadHex':raw[:96].hex(),'rawPathHashHits':raw_hits,
                'assetSamples':[{'bundle':int(obj.m_AssetArray[i].bundle),'pathHash':str(obj.m_AssetArray[i].pathHash)} for i in range(min(3,int(obj.m_AssetArray.Count)))],
                'invalidAssetBundleIndices':sum(not 0<=int(v.bundle)<int(bundles.Count) for v in obj.m_AssetArray)})
        if not tables:raise ValueError('NATIVE_ROUTE_TABLE_NOT_FOUND')
        result={'scope':'explicit native routing fields and selected paths; location/path/offset semantics require independent container verification',
            'source':str(a.index_source.resolve()),'tables':tables,'assemblyVerified':False}
        a.out.parent.mkdir(parents=True,exist_ok=True);a.out.write_text(json.dumps(result,ensure_ascii=False,indent=2),encoding='utf-8')
        print(json.dumps({'tables':len(tables),'counts':[{k:t[k] for k in ['assetCount','bundleCount','blockCount','childIndexCount']} for t in tables],'pathRoutes':sum(len(t['routes']) for t in tables)}))
    finally:manager.Clear()

if __name__=='__main__':main()
