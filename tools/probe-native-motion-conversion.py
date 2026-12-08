"""Protected adapter experiment: native source plan -> skeleton/clip glTF only."""
import json,sys,runpy
from pathlib import Path
import unity_bridge as bridge

def main():
    file=Path(sys.argv[1]).resolve();req=json.loads(file.read_text(encoding='utf-8-sig'))
    if req.get('operation')!='verify-motion-conversion':raise ValueError('MOTION_PROBE_OPERATION_INVALID')
    output=Path(req['output']).resolve();plan_file=Path(req['sourcePlanFile']).resolve()
    if not output.is_relative_to(file.parent) or not plan_file.is_relative_to(file.parent):raise ValueError('MOTION_PROBE_ESCAPES_JOB')
    plan=json.loads(plan_file.read_text(encoding='utf-8'));actor=req['actor']
    root=Path(req['root']).resolve()
    if any(not Path(s['path']).resolve().is_relative_to(root) for s in plan['sources']):raise ValueError('MOTION_PROBE_SOURCE_ESCAPES_ROOT')
    runpy.run_path(str(bridge.ROOT/'tools/export-unity.py'))['native_host']()
    clr,handle=bridge.load_runtime()
    from AnimeStudio import GameManager,GameType,ModelConverter
    from anime_planned_load import load_native_source_plan
    from anime_hierarchy import object_identity
    from unity_gltf import export_model
    # Preserve typed component metadata required by ProcessAssets; do not decode
    # geometry, image, material, shader or text payload bodies for motion work.
    classes={1,4,23,33,137,90,91,95,111,142,221,74}
    manager,audit=load_native_source_plan(plan,GameManager.GetGame(GameType.ZZZ),body_classes=classes)
    try:
        objects=bridge.all_objects(manager);types={}
        for o in objects:types[str(o.GetType().Name)]=types.get(str(o.GetType().Name),0)+1
        if any(types.get(k,0) for k in ['Mesh','Texture2D','Material']):raise ValueError('MOTION_PROBE_READ_GEOMETRY_BODIES')
        # Renderer metadata keeps original component pointers typed during
        # ProcessAssets. Detach renderers only in this motion-only manager.
        detached=0
        for o in objects:
            if str(o.GetType().Name)!='GameObject':continue
            for field in ['m_SkinnedMeshRenderer','m_MeshRenderer','m_MeshFilter']:
                if getattr(o,field,None) is not None:setattr(o,field,None);detached+=1
        identity=(str(Path(actor['source']).resolve()),actor['offset'],actor['cab'],actor['pathId'])
        found=[o for o in objects if str(o.GetType().Name)=='Animator' and object_identity(o)==identity]
        if len(found)!=1:raise ValueError('MOTION_PROBE_ACTOR_NOT_UNIQUE')
        options=bridge.model_options(manager.Game,collect_animations=True,materials=False)
        model=ModelConverter(found[0],options)
        if model.MeshList.Count or model.TextureList.Count or model.MaterialList.Count:raise ValueError('MOTION_PROBE_EXPORTED_GEOMETRY')
        output.mkdir(parents=True,exist_ok=True);target=export_model(model,output)
        clips=[{'name':str(a.Name),'tracks':int(a.TrackList.Count)} for a in model.AnimationList]
        result={'model':str(target),'clips':clips,'sourceSelection':audit,'bodyTypes':types,'detachedRendererMetadata':detached,'meshes':0,'textures':0,'scope':'animation adapter diagnostic; no compatibility, UI or motion acceptance'}
        (output/'result.json').write_text(json.dumps(result,indent=2),encoding='utf-8')
        print(json.dumps({'stage':'native-motion-conversion','clips':len(clips),'bodyTypes':types,'meshes':0}),flush=True)
    finally:manager.Clear()

if __name__=='__main__':main()
