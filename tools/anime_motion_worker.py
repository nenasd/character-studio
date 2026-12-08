"""Native-source optional motion adapter. No geometry or texture body decoding."""
import json,sys,runpy
from pathlib import Path
import unity_bridge as bridge
from anime_request_plan import prepare_actor_plan
from native_motion_sources import planned_clips,clip_identity,audit_transform_tracks,source_transform_paths,classify_transform_bindings,audit_selected_transform_channels,authoring_rig_evidence,rig_transform_paths
from source_morph_tracks import source_morph_bindings,converted_morph_tracks,audit_morph_bindings,split_original_absent_targets
from unity_body_selection import body_identity
from anime_controller_refs import controller_clip_targets,partition_by_controller

def emit(row):print(json.dumps(row,ensure_ascii=True),flush=True)
def read(path):return json.loads(Path(path).read_text(encoding='utf-8-sig'))

def controller_evidence(req,plan):
    """Read only Animator/controller bodies of the planned sources; no clip bodies."""
    runpy.run_path(str(bridge.ROOT/'tools/export-unity.py'))['native_host']()
    clr,handle=bridge.load_runtime()
    from AnimeStudio import GameManager,GameType
    from anime_planned_load import load_native_source_plan
    from anime_hierarchy import object_identity
    from anime_bundle_addresses import pointer_target
    manager,_=load_native_source_plan(plan,GameManager.GetGame(GameType.ZZZ),body_classes={95,91,221,142})
    try:
        entry=req['selection'];identity=(str(Path(entry['sourceInput']).resolve()),str(entry['sourceOffset']),entry['cab'],str(entry['pathId']))
        actors=[o for o in bridge.all_objects(manager) if str(o.GetType().Name)=='Animator' and object_identity(o)==identity]
        if len(actors)!=1:return {'status':'unresolved','reason':'selected-actor-not-unique'}
        return controller_clip_targets(actors[0],pointer_target)
    finally:manager.Clear()

def main():
    file=Path(sys.argv[1]).resolve();req=read(file);out=Path(req['output']).resolve()
    if req.get('backend')!='animestudio' or req.get('operation') not in ['motion-plan','motion-batch']:raise ValueError('NATIVE_MOTION_OPERATION_INVALID')
    if not out.is_relative_to(file.parent):raise ValueError('NATIVE_MOTION_OUTPUT_ESCAPES_JOB')
    if req['operation']=='motion-plan':
        plan_file,plan,selected,source=prepare_actor_plan(req,file,out)
        catalog=read(req['sourceIndexFile'])
        if catalog['fingerprint']!=req['fingerprint']:raise ValueError('SOURCE_CATALOG_STALE')
        clips=planned_clips(plan,catalog,read)
        # Fail-soft elimination: any error keeps every planned clip (previous behaviour).
        try:
            evidence=controller_evidence(req,plan)
        except Exception as error:
            evidence={'status':'error','reason':str(error)[:300]}
        try:
            kept,unreferenced,references=partition_by_controller(clips,evidence)
            # Elimination is recorded but not applied by default: the 2026-11-05 record check found
            # own clips played outside the controller (Velina 6, Summer 1, Jufufu 24). Opt-in only.
            if req.get('eliminateUnreferencedMotions') is True:clips,excluded=kept,unreferenced
            else:excluded=[];references={**references,'applied':False,'wouldExclude':len(unreferenced),'excluded':0,'unreferencedNames':[c['name'] for c in unreferenced][:500]}
        except Exception as error:
            excluded,references=[],{'version':1,'status':'error','reason':str(error)[:300],'applied':False,'excluded':0,'candidates':len(clips)}
        result={'schemaVersion':1,'scope':'selected-original-native-dependency-clips','installationCoverageVerified':False,
                'nativeSourcePlanFile':str(plan_file),'clips':clips,'fingerprint':req['fingerprint'],'entryId':selected['id'],
                'excludedClips':excluded,'controllerReferences':references}
        (out/'motion-plan.json').write_text(json.dumps(result),encoding='utf-8')
        emit({'stage':'native-motion-plan','clips':len(clips),'excluded':len(excluded),'controllerReferences':{k:v for k,v in references.items() if k!='targets'},'installationCoverageVerified':False});return
    work=Path(req['motionWorkRoot']).resolve();plan_file=Path(req['nativeMotionPlanFile']).resolve()
    if not file.is_relative_to(work) or not plan_file.is_relative_to(work):raise ValueError('NATIVE_MOTION_PLAN_ESCAPES_JOB')
    description=read(plan_file)
    if description['schemaVersion']!=1 or description['fingerprint']!=req['fingerprint'] or description['entryId']!=req['selection']['id']:raise ValueError('NATIVE_MOTION_PLAN_CONTEXT_CHANGED')
    source_plan=Path(description['nativeSourcePlanFile']).resolve()
    if not source_plan.is_relative_to(work):raise ValueError('NATIVE_MOTION_PLAN_ESCAPES_JOB')
    plan=read(source_plan);root=Path(req['root']).resolve()
    if any(not Path(s['path']).resolve().is_relative_to(root) for s in plan['sources']):raise ValueError('NATIVE_MOTION_SOURCE_ESCAPES_ROOT')
    requested=req['motionClipSources'];selected={c['source']:c for c in description['clips']}
    if not requested or len(set(requested))!=len(requested) or any(s not in selected for s in requested):raise ValueError('NATIVE_MOTION_CLIP_SELECTION_INVALID')
    runpy.run_path(str(bridge.ROOT/'tools/export-unity.py'))['native_host']()
    clr,handle=bridge.load_runtime()
    from System import Array,Object,UInt32,String
    from System.Reflection import BindingFlags
    from System.Collections.Generic import Dictionary
    from AnimeStudio import GameManager,GameType,ModelConverter,AnimationClip
    from anime_planned_load import load_native_source_plan
    from anime_hierarchy import object_identity
    from unity_gltf import export_model
    requested_identities={clip_identity(selected[source]) for source in requested}
    if len(requested_identities)!=len(requested):raise ValueError('NATIVE_MOTION_DUPLICATE_PHYSICAL_CLIP')
    manager,audit=load_native_source_plan(plan,GameManager.GetGame(GameType.ZZZ),body_classes={1,4,23,33,137,90,91,95,111,142,221,74},
                                         body_object_ids={74:requested_identities})
    try:
        objects=bridge.all_objects(manager);types={}
        for o in objects:types[str(o.GetType().Name)]=types.get(str(o.GetType().Name),0)+1
        if any(types.get(k,0) for k in ['Mesh','Material','Texture2D']):raise ValueError('MOTION_WORKER_READ_GEOMETRY_BODIES')
        entry=req['selection'];identity=(str(Path(entry['sourceInput']).resolve()),str(entry['sourceOffset']),entry['cab'],str(entry['pathId']))
        actors=[o for o in objects if str(o.GetType().Name)=='Animator' and object_identity(o)==identity]
        if len(actors)!=1:raise ValueError('NATIVE_MOTION_ACTOR_NOT_UNIQUE')
        actor=actors[0];direct=set();ok,controller=actor.m_Controller.TryGet()
        if ok and str(controller.GetType().Name)=='AnimatorController':
            for pointer in controller.m_AnimationClips:
                found,clip=pointer.TryGet()
                if found:direct.add(object_identity(clip))
        hierarchy=source_transform_paths(actor)
        if hierarchy['unresolved']:raise ValueError('ORIGINAL_MOTION_HIERARCHY_INCOMPLETE')
        avatar_ok,avatar=actor.m_Avatar.TryGet()
        def avatar_paths(item):return {str(pair.Key):str(pair.Value) for pair in item.m_TOS}
        selected_avatar=avatar_paths(avatar) if avatar_ok else None
        other_avatars=[{'identity':list(object_identity(o)),'paths':avatar_paths(o)} for o in objects
                       if str(o.GetType().Name)=='Avatar' and (not avatar_ok or object_identity(o)!=object_identity(avatar))]
        reference=read(req['motionReference'])
        morph_bindings=source_morph_bindings(reference)
        for obj in objects:
            if str(obj.GetType().Name)=='GameObject':
                for field in ['m_SkinnedMeshRenderer','m_MeshRenderer','m_MeshFilter']:
                    if getattr(obj,field,None) is not None:setattr(obj,field,None)
        clips={object_identity(o):o for o in objects if str(o.GetType().Name)=='AnimationClip'}
        actual_clip_ids={body_identity(*k) for k in clips}
        if actual_clip_ids!=requested_identities:raise ValueError('NATIVE_MOTION_BODY_SELECTION_CHANGED')
        motions=[];failures=[];files=[];out.mkdir(parents=True,exist_ok=True)
        rig_cache={};clip_cabs={c['cab'] for c in description['clips']}
        for at,source in enumerate(requested):
            row=selected[source];key=(str(Path(row['sourceInput']).resolve()),str(row['sourceOffset']),row['cab'],str(row['pathId']))
            clip=clips.get(key)
            if clip is None or str(clip.Name)!=row['name']:raise ValueError('NATIVE_MOTION_CLIP_IDENTITY_CHANGED')
            linked=key in direct
            if req.get('includeCompatibleMotions') is False and not linked:
                failures.append({'source':source,'name':row['name'],'code':'COMPATIBLE_CANDIDATE_NOT_REQUESTED'});continue
            options=bridge.model_options(manager.Game,collect_animations=False,materials=False)
            model=ModelConverter(actor,options,Array[AnimationClip]([clip]))
            # Rebuild only the animation after supplying the selected model's
            # exact morph map. No Mesh/Material/Texture2D body is loaded here.
            flags=BindingFlags.Instance|BindingFlags.NonPublic
            field=model.GetType().GetField('morphChannelsByPath',flags)
            if field is None:raise ValueError('MORPH_READER_API_CHANGED')
            lookup=field.GetValue(model)
            frame_paths=set()
            def collect_paths(frame):
                frame_paths.add(str(frame.Path))
                for child in range(frame.Count):collect_paths(frame[child])
            collect_paths(model.RootFrame)
            for path,surface in morph_bindings.items():
                if path not in frame_paths:raise ValueError('SOURCE_MORPH_FRAME_NOT_IN_SELECTED_MODEL')
                names=Dictionary[UInt32,String]()
                for hash_value,name in surface['hashes'].items():names[UInt32(hash_value)]=name
                lookup[path]=names
            if morph_bindings:
                model.AnimationList.Clear()
                model.GetType().GetMethod('ConvertAnimations',flags).Invoke(model,Array[Object]([]))
            if model.MeshList.Count or model.MaterialList.Count or model.TextureList.Count:raise ValueError('MOTION_WORKER_EXPORTED_GEOMETRY')
            if model.AnimationList.Count!=1:raise ValueError('ORIGINAL_CLIP_CONVERSION_COUNT_CHANGED')
            tracks=audit_transform_tracks(model)
            if req.get('diagnoseUnbound') and tracks['unboundTransformPaths']:
                from System import Object,UInt32
                from System.Reflection import BindingFlags
                resolver=model.GetType().GetMethod('GetPathFromHash',BindingFlags.Instance|BindingFlags.NonPublic)
                avatar_ok,avatar=actor.m_Avatar.TryGet()
                frame_paths=[]
                def visit_frame(frame):
                    frame_paths.append(str(frame.Path))
                    for i in range(frame.Count):visit_frame(frame[i])
                visit_frame(model.RootFrame)
                unknown_hashes={int(b.path) for b in clip.m_ClipBindingConstant.genericBindings if str(b.typeID)=='Transform' and (not avatar_ok or not avatar.m_TOS.ContainsKey(UInt32(b.path)))}
                diagnostics={'clip':row['name'],'rootFrame':str(model.RootFrame.Path),'bindings':[
                    {'path':str(b.path),'attribute':str(b.attribute),'typeID':str(b.typeID),'customType':int(b.customType),
                     'resolvedPath':str(resolver.Invoke(model,Array[Object]([UInt32(b.path)]))) if resolver else None,
                     'avatarPath':str(avatar.m_TOS[UInt32(b.path)]) if avatar_ok and avatar.m_TOS.ContainsKey(UInt32(b.path)) else None} for b in clip.m_ClipBindingConstant.genericBindings],
                    'sourceHierarchy':source_transform_paths(actor),'framePaths':frame_paths,'otherOriginalAvatars':[{'identity':list(object_identity(o)),'name':str(o.Name),
                        'matchingPaths':{str(h):str(o.m_TOS[UInt32(h)]) for h in unknown_hashes if o.m_TOS.ContainsKey(UInt32(h))}}
                        for o in objects if str(o.GetType().Name)=='Avatar'],'unboundTracks':[]}
                for animation in model.AnimationList:
                    for track in animation.TrackList:
                        if track.Path:continue
                        diagnostics['unboundTracks'].append({'path':None,'fields':[str(f.Name) for f in track.GetType().GetFields()],
                            'translations':[{'time':float(k.time),'value':[float(k.value.X),float(k.value.Y),float(k.value.Z)]} for k in list(track.Translations)[:3]],
                            'rotationKeys':track.Rotations.Count,'scaleKeys':track.Scalings.Count})
                out.mkdir(parents=True,exist_ok=True);(out/'unbound-diagnostic.json').write_text(json.dumps(diagnostics,indent=2),encoding='utf-8')
            bindings=[{'path':str(b.path),'attribute':str(b.attribute),'typeID':str(b.typeID),'customType':int(b.customType)}
                      for b in clip.m_ClipBindingConstant.genericBindings]
            scope=classify_transform_bindings(bindings,hierarchy,selected_avatar,other_avatars,source_linked=linked)
            if scope['unresolved'] and linked:
                # Evidence is built once per batch and only when a directly referenced
                # clip has unbound channels; game-independent (Unity path binding).
                if 'attachable' not in rig_cache:
                    rig_cache['byCab']=rig_transform_paths(objects)
                    rig_cache['attachable']=authoring_rig_evidence(rig_cache['byCab'],None,clip_cabs,str(actor.assetsFile.fileName),hierarchy['paths'])['attachable']
                own=authoring_rig_evidence({row['cab']:rig_cache['byCab'].get(row['cab'],[])},row['cab'],set(),None,[])['own']
                scope=classify_transform_bindings(bindings,hierarchy,selected_avatar,other_avatars,source_linked=linked,
                                                  authoring_rig={'own':own,'attachable':rig_cache['attachable']})
            tracks['sourceScope']=scope
            tracks['missingSelectedChannels']=audit_selected_transform_channels(model,scope)
            if not scope['unresolved'] and not tracks['missingSelectedChannels'] and (scope['outsideSelectedVariant'] or scope['originalUnbound']):
                # The converter merges unresolved paths into one null track.
                # Drop that aggregate only with original evidence for *every*
                # absent binding, never transplant a different outfit's bones.
                for animation in model.AnimationList:
                    for track in list(animation.TrackList):
                        if not track.Path and not track.BlendShape:animation.TrackList.Remove(track)
                resolved=audit_transform_tracks(model)
                tracks.update(resolved)
            if scope['unresolved'] or tracks['missingSelectedChannels'] or tracks['unboundTransformPaths'] or not tracks['transformTracks']:
                failures.append({'source':source,'name':row['name'],'code':'MOTION_TRANSFORM_BINDING_UNRESOLVED','audit':tracks});continue
            morph_tracks=converted_morph_tracks(model,morph_bindings)
            missing_morphs=audit_morph_bindings(bindings,morph_bindings,str(model.RootFrame.Path),morph_tracks)
            # Only a clip the selected actor's own controller references is proven to be
            # played on this actor; compatible candidates keep absent targets as failures.
            tracks['missingMorphChannels'],tracks['originalUnboundMorphChannels']=split_original_absent_targets(missing_morphs,hierarchy) if linked else (missing_morphs,[])
            if tracks['missingMorphChannels']:
                failures.append({'source':source,'name':row['name'],'code':'MOTION_MORPH_BINDING_UNRESOLVED','audit':tracks});continue
            target=export_model(model,out/str(at));document=read(target);animation=document['animations'][0]
            if morph_tracks:
                document.setdefault('extras',{})['studioMorphAnimations']={'version':1,'tracks':morph_tracks}
                # Supplemental morph transport carries the exact channels;
                # remove only the corresponding surface-free writer warnings.
                writer_audit=document['extras'].get('studioAnimationAudit')
                if writer_audit:
                    for record in writer_audit['animations']:
                        record['unconverted']=[r for r in record['unconverted'] if r['reason']!='source-morph-target-not-in-exported-surface']
                    writer_audit['animations']=[r for r in writer_audit['animations'] if r['unconverted']]
                    if not writer_audit['animations']:del document['extras']['studioAnimationAudit']
                target.write_text(json.dumps(document,separators=(',',':')),encoding='utf-8')
            duration=max((document['accessors'][s['input']].get('max',[0])[0] for s in animation['samplers']),default=0)
            motions.append({'name':row['name'],'source':source,'file':str(target),'clip':0,'duration':duration,'tracks':len(animation['channels']),
                            'association':'source-reference' if linked else 'compatible-binding-paths','trackAudit':tracks,
                            'morphTracks':len(morph_tracks),'channelCompletenessVerified':False,
                            'motionAssessment':{'version':1,'scope':'selected-original-hierarchy','requiredChannels':'verified',
                                'runtimeControls':'unverified' if any(b['typeID']!='SkinnedMeshRenderer' for b in scope['runtimeBindings']) else 'not-required',
                                'additiveComposition':'unverified','viewerVerified':False,
                                'originalUnboundMorphChannels':len(tracks['originalUnboundMorphChannels']),
                                'originalUnboundTransformChannels':len(scope['originalUnbound'])}})
            files.append(str(target));del model
            emit({'stage':'convert-native-motions','completed':at+1,'total':len(requested)})
        result={'backend':'animestudio','model':files[0] if files else None,'motionFiles':files,'motions':motions,'failures':failures,
                'meshes':0,'textures':0,'geometryExported':False,'sourceSelection':audit,'bodyTypes':types,'motionCompletenessVerified':False}
        (out/'result.json').write_text(json.dumps(result),encoding='utf-8')
    finally:manager.Clear()

if __name__=='__main__':
    try:main()
    except Exception as error:
        from worker_runtime import failure_event
        emit(failure_event(error,'ANIME_MOTION_FAILED'));sys.exit(1)
