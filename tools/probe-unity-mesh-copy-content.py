"""Bounded comparison of physical Mesh copies and their streamed payloads.

Proves only Mesh payload equality, never material/appearance or source priority.
Each input is opened alone; no cross-container resource-name fallback is allowed.
"""
import argparse,hashlib,json,struct
from pathlib import Path
import unity_bridge as bridge
from anime_selected_assets import process_asset_bodies

def main():
    p=argparse.ArgumentParser();p.add_argument('--addresses',type=Path,required=True);p.add_argument('--limit',type=int,default=1);p.add_argument('--out',type=Path,required=True);a=p.parse_args()
    if not 1<=a.limit<=8:p.error('limit must be 1..8')
    report=json.loads(a.addresses.read_text(encoding='utf-8-sig'))
    selected=[p for p in report['paths'] if p['resolution']['status']=='ambiguous-physical-targets'][:a.limit]
    sources={t['source'] for row in selected for t in row['resolution']['targets']}
    if len(sources)>16 or sum(Path(s).stat().st_size for s in sources)>128*1024**2:raise ValueError('MESH_COPY_DIAGNOSTIC_BOUND_EXCEEDED')
    clr,handle=bridge.load_runtime()
    from System import Array,String,GC
    from System.Reflection import BindingFlags
    from System.Collections.Generic import List
    from AnimeStudio import AssetsManager,GameManager,GameType,ObjectInfo,ResourceReader
    flags=BindingFlags.Public|BindingFlags.NonPublic|BindingFlags.Instance
    cases=[]
    for row in selected:
        copies=[]
        for target in row['resolution']['targets']:
            manager=AssetsManager();manager.Game=GameManager.GetGame(GameType.ZZZ)
            manager.SkipProcess=True;manager.Silent=True;manager.ResolveDependencies=False
            result={'target':target,'payloadVerified':False}
            try:
                manager.LoadFiles(Array[String]([target['source']]),False)
                found=[]
                for file in manager.assetsFileList:
                    kept=List[ObjectInfo]()
                    if str(file.fileName).casefold()==target['cab'].casefold() and str(file.offset)==target['sourceOffset']:
                        for item in file.m_Objects:
                            if int(item.classID)==43 and str(item.m_PathID)==target['pathId']:kept.Add(item);found.append(file)
                    file.m_Objects=kept
                if len(found)!=1:raise ValueError('SELECTED_MESH_METADATA_NOT_UNIQUE')
                process_asset_bodies(manager)
                objects=bridge.all_objects(manager)
                if len(objects)!=1 or str(objects[0].GetType().Name)!='Mesh':raise ValueError('SELECTED_MESH_BODY_NOT_UNIQUE')
                mesh=objects[0];raw=bytes(mesh.GetRawData())
                result.update(objectBytes=len(raw),objectSha256=hashlib.sha256(raw).hexdigest())
                attributes={}
                for name in ['m_Vertices','m_Normals','m_Tangents','m_Colors']+['m_UV'+str(i) for i in range(8)]+['m_BoneNameHashes','m_Indices']:
                    value=getattr(mesh,name,None)
                    if value is None:attributes[name]=None;continue
                    numbers=list(value);fmt='I' if name in ['m_BoneNameHashes','m_Indices'] else 'f'
                    data=struct.pack('<'+str(len(numbers))+fmt,*numbers)
                    attributes[name]={'count':len(numbers),'sha256':hashlib.sha256(data).hexdigest()}
                result['decodedMesh']={'vertexCount':int(mesh.m_VertexCount),'subMeshes':int(mesh.m_SubMeshes.Count),'attributes':attributes}
                field=mesh.GetType().GetField('m_StreamData',flags)
                if field is None:raise ValueError('MESH_STREAM_FIELD_UNEXPOSED')
                stream=field.GetValue(mesh)
                if stream is not None and str(stream.path):
                    size=int(stream.size)
                    if size>32*1024**2:raise ValueError('MESH_STREAM_DIAGNOSTIC_BOUND_EXCEEDED')
                    resources=manager.GetType().GetField('resourceFileReaders',flags)
                    if resources is None:raise ValueError('RESOURCE_NAMESPACE_UNEXPOSED')
                    name=str(stream.path).replace('\\','/').rsplit('/',1)[-1].casefold()
                    keys=[str(pair.Key) for pair in resources.GetValue(manager) if str(pair.Key).replace('\\','/').rsplit('/',1)[-1].rsplit('\0',1)[-1].casefold()==name]
                    if len(keys)!=1:raise ValueError('MESH_RESOURCE_NAMESPACE_NOT_UNIQUE')
                    payload=bytes(ResourceReader(stream.path,mesh.assetsFile,stream.offset,stream.size).GetData())
                    if len(payload)!=size:raise ValueError('MESH_STREAM_TRUNCATED')
                    result['stream']={'path':str(stream.path),'offset':str(stream.offset),'size':size,'sha256':hashlib.sha256(payload).hexdigest(),'singleInputResourceKeys':keys}
                else:result['stream']=None
                result['payloadVerified']=True
            except Exception as error:result['error']=str(error)
            finally:manager.Clear();GC.Collect();GC.WaitForPendingFinalizers()
            copies.append(result)
        proofs={(r.get('objectSha256'),r.get('objectBytes'),(r.get('stream') or {}).get('sha256'),(r.get('stream') or {}).get('size')) for r in copies}
        cases.append({'path':row['path'],'copies':copies,'meshPayloadsEqual':all(r['payloadVerified'] for r in copies) and len(proofs)==1})
    result={'scope':'explicit Mesh serialized body plus single-input streamed payload equality only; not material, appearance or source priority','cases':cases,'assemblyVerified':False}
    a.out.parent.mkdir(parents=True,exist_ok=True);a.out.write_text(json.dumps(result,ensure_ascii=False,indent=2),encoding='utf-8')
    print(json.dumps({'cases':len(cases),'meshPayloadsEqual':sum(r['meshPayloadsEqual'] for r in cases),'errors':[c.get('error') for r in cases for c in r['copies'] if not c['payloadVerified']]}))

if __name__=='__main__':main()
