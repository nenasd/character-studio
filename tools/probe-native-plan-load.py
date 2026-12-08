"""Protected host-only source-body verification, never model acceptance."""
import collections,json,os,sys
from pathlib import Path
import unity_bridge as bridge
from anime_planned_load import load_native_source_plan

def main():
    request_file=Path(sys.argv[1]).resolve();request=json.loads(request_file.read_text(encoding='utf-8-sig'))
    if request.get('operation')!='verify-source-plan':raise ValueError('SOURCE_PLAN_PROBE_OPERATION_INVALID')
    output=Path(request['output']).resolve();plan_file=Path(request['sourcePlanFile']).resolve();root=Path(request['root']).resolve()
    if not output.is_relative_to(request_file.parent) or not plan_file.is_relative_to(request_file.parent):raise ValueError('SOURCE_PLAN_PROBE_ESCAPES_JOB')
    plan=json.loads(plan_file.read_text(encoding='utf-8-sig'))
    if any(not Path(s['path']).resolve().is_relative_to(root) for s in plan['sources']):raise ValueError('SOURCE_PLAN_INPUT_ESCAPES_ROOT')
    output.mkdir(parents=True,exist_ok=True)
    for key in ['TEMP','TMP','TMPDIR']:os.environ[key]=str(output)
    clr,handle=bridge.load_runtime()
    from AnimeStudio import GameManager,GameType
    hierarchy_only=request.get('hierarchyOnly') is True
    from anime_hierarchy import HIERARCHY_CLASSES,animator_hierarchies
    manager,audit=load_native_source_plan(plan,GameManager.GetGame(GameType.ZZZ),include_motions=request.get('includeMotions',True),
                                         body_classes=HIERARCHY_CLASSES|{142} if hierarchy_only else None)
    try:
        types=collections.Counter(str(o.GetType().Name) for file in manager.assetsFileList for o in file.Objects)
        if hierarchy_only:
            if not set(types).issubset({'GameObject','Transform','Animator','SkinnedMeshRenderer','MeshRenderer','MeshFilter','AssetBundle'}):raise ValueError('HIERARCHY_PROBE_READ_HEAVY_BODY')
            result={'scope':'protected selected-plan hierarchy body policy only; not model acceptance','audit':audit,'bodyTypes':dict(types),
                    'animators':[{'identity':list(k),**v} for k,v in animator_hierarchies(manager).items()]}
            (output/'result.json').write_text(json.dumps(result,ensure_ascii=False,indent=2),encoding='utf-8')
            print(json.dumps({'stage':'source-hierarchy-verified','bodyTypes':dict(types),'animators':len(result['animators'])}),flush=True);return
        unknown=[o for file in manager.assetsFileList for o in file.Objects if str(o.GetType().Name)=='Object']
        unknown_classes=collections.Counter(str(o.type) for o in unknown)
        lod_groups=[{'source':str(o.assetsFile.originalPath),'cab':str(o.assetsFile.fileName),'offset':str(o.assetsFile.offset),'pathId':str(o.m_PathID),
            'bytes':int(o.byteSize),'headHex':bytes(o.GetRawData())[:96].hex()} for o in unknown if str(o.type)=='LODGroup']
        config_classes=collections.Counter();quality_groups=[]
        root=plan['cabs'][0];renderer_flags=[]
        for file in manager.assetsFileList:
            for obj in file.Objects:
                if str(obj.GetType().Name)!='MonoBehaviour':continue
                found,script=obj.m_Script.TryGet();name=str(script.m_ClassName) if found else 'unresolved-script'
                config_classes[name]+=1
                if 'lod' in name.casefold() and name!='NapLodController':
                    found,owner=obj.m_GameObject.TryGet()
                    quality_groups.append({'source':str(file.originalPath),'cab':str(file.fileName),'offset':str(file.offset),'pathId':str(obj.m_PathID),
                        'scriptClass':name,'owner':str(owner.Name) if found else None,'bytes':int(obj.byteSize),'rawHex':bytes(obj.GetRawData())[:8192].hex()})
        for file in manager.assetsFileList:
            if str(file.originalPath)!=root['source'] or str(file.offset)!=root['offset'] or str(file.fileName)!=root['name']:continue
            for obj in file.Objects:
                if str(obj.GetType().Name) not in ['SkinnedMeshRenderer','MeshRenderer']:continue
                found,owner=obj.m_GameObject.TryGet();raw=bytes(obj.GetRawData())
                renderer_flags.append({'name':str(owner.Name) if found else None,'pathId':str(obj.m_PathID),'rendererHeaderHex':raw[:20].hex(),
                    'ownerTailHex':bytes(owner.GetRawData())[-12:].hex() if found else None,'sourceMeshPathId':str(obj.m_Mesh.m_PathID) if hasattr(obj,'m_Mesh') else None})
        result={'scope':'protected original-source-body and bundle-identity validation only; no assembly, model, motion, UI or package acceptance',
            'audit':audit,'bodyTypes':dict(types),'unparsedBodyTypes':dict(unknown_classes),'lodGroupHeaders':lod_groups,
            'configurationClasses':dict(config_classes),'qualityGroupPayloads':quality_groups,'assemblyVerified':False}
        result['selectedSourceRendererHeaders']=renderer_flags
        selected_actors=[o for file in manager.assetsFileList for o in file.Objects if str(o.GetType().Name)=='Animator' and
            str(file.originalPath)==root['source'] and str(file.offset)==root['offset'] and str(file.fileName)==root['name']]
        from unity_source_refs import resolve_renderer_mesh_references
        result['selectedActorReferences']=[{'name':str(actor.Name),'pathId':str(actor.m_PathID),'meshReferences':resolve_renderer_mesh_references(actor,manager)} for actor in selected_actors]
        (output/'result.json').write_text(json.dumps(result,ensure_ascii=False,indent=2),encoding='utf-8')
        print(json.dumps({'stage':'source-plan-verified','audit':audit,'bodyTypes':dict(types),'assemblyVerified':False}),flush=True)
    finally:manager.Clear()

if __name__=='__main__':
    try:main()
    except Exception as error:
        pressure=isinstance(error,MemoryError) or 'outofmemory' in type(error).__name__.lower() or 'out of memory' in str(error).lower()
        print(json.dumps({'status':'failed','code':'WORKER_MEMORY_PRESSURE' if pressure else 'SOURCE_PLAN_PROBE_FAILED','message':str(error)}),flush=True);sys.exit(1)
