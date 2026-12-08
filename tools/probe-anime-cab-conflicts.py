"""Bounded diagnostic of physical CAB copies; never chooses a winning variant."""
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
        for o in bridge.all_objects(manager):
            item={'type':str(o.GetType().Name),'name':str(getattr(o,'Name','')),'pathId':str(o.m_PathID)}
            if item['type']=='AssetBundle':
                from AnimeStudio import AssetBundle
                reader=o.reader;position=reader.Position
                try:
                    reader.Reset();start=int(reader.Position);again=AssetBundle(reader);consumed=int(reader.Position)-start
                    tail=int(o.byteSize)-consumed
                    item['bundleMetadata']={'publicFields':[str(f.Name) for f in o.GetType().GetFields()],'constructorConsumed':consumed,'remainingBytes':tail,'unityVersion':str(o.assetsFile.unityVersion)}
                    if tail>=28 and str(o.assetsFile.unityVersion).startswith('2019.4.'):
                        value={'mainAssetPreloadIndex':int(reader.ReadInt32()),'mainAssetPreloadSize':int(reader.ReadInt32()),'mainAssetFileId':int(reader.ReadInt32()),'mainAssetPathId':str(reader.ReadInt64()),'runtimeCompatibility':int(reader.ReadUInt32()),'assetBundleName':str(reader.ReadAlignedString())}
                        count=int(reader.ReadInt32())
                        if count<0 or count>10000:raise ValueError('AssetBundle dependency count outside diagnostic bound')
                        value['dependencies']=[str(reader.ReadAlignedString()) for _ in range(count)]
                        value['streamedScene']=bool(reader.ReadBoolean());value['consumedAfterTail']=int(reader.Position)-start
                        if value['consumedAfterTail']>int(o.byteSize):raise ValueError('AssetBundle tail exceeded object bounds')
                        item['bundleMetadata']['standard2019Tail']=value
                finally:reader.Position=position
            saved=getattr(o,'m_SavedProperties',None)
            if saved is not None:
                shader=o.m_Shader
                item['shaderReference']={'fileId':int(shader.m_FileID),'pathId':str(shader.m_PathID),
                    'cab':str(o.assetsFile.m_Externals[int(shader.m_FileID)-1].fileName) if int(shader.m_FileID)>0 else str(o.assetsFile.fileName)}
                item['renderSettings']={name:str(getattr(o,name,None)) for name in ['m_CustomRenderQueue','m_ShaderKeywords','m_ValidKeywords','m_InvalidKeywords','m_LightmapFlags','m_DoubleSidedGI','m_EnableInstancingVariants']}
                item['publicFields']=[str(f.Name) for f in o.GetType().GetFields()]
                item['floats']={str(p.Key):float(p.Value) for p in saved.m_Floats}
                item['ints']={str(p.Key):int(p.Value) for p in saved.m_Ints or []}
                item['colors']={str(p.Key):[float(p.Value.R),float(p.Value.G),float(p.Value.B),float(p.Value.A)] for p in saved.m_Colors}
                item['textures']=[{'parameter':str(p.Key),'fileId':int(p.Value.m_Texture.m_FileID),'pathId':str(p.Value.m_Texture.m_PathID)} for p in saved.m_TexEnvs]
            objects.append(item)
        report.append({'source':row,'audit':audit,'objects':objects})
    finally:manager.Clear()
a.out.write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding='utf-8')
print(json.dumps({'out':str(a.out),'copies':len(report),'objects':[[{'type':o['type'],'name':o['name']} for o in r['objects']] for r in report]},ensure_ascii=False))
