"""Bounded, offline original clip inspection. No game process or installation writes."""
import json,sys,hashlib,runpy
from pathlib import Path
import unity_bridge as bridge
runpy.run_path(str(Path(__file__).with_name('export-unity.py')))['native_host']()
clr,native_directory=bridge.load_runtime()
from System import Array
from AnimeStudio import AnimationClip,ModelConverter
from unity_components import resolve,reference,pointer_reference
out=Path(sys.argv[1]);reports=[]
for label,configfile in [('jufufu','.cache/extraction-jobs/zzz-Jufufu-default-c68dde75-d958-4c5b-8577-05eacde0bf2d/config.json'),('summer','.cache/extraction-jobs/zzz-Summer-default-9715c1e2-83da-47a8-b6d8-b53d9976c36a/config.json')]:
 c=json.loads(Path(configfile).read_text(encoding='utf-8-sig'));manager=bridge.load_assets(c['files']);objects=bridge.all_objects(manager)
 actors=[o for o in objects if str(o.GetType().Name)=='Animator' and str(o.Name)==c['animatorName'] and str(o.m_PathID)==str(c['animatorPathID'])]
 actor=next((o for o in actors if Path(str(o.assetsFile.originalPath)).resolve()==Path(c['files'][0]).resolve()),actors[0])
 def describe(value,depth=0):
  if value is None:return None
  if isinstance(value,(bool,int,float,str)):return value
  if depth>3:return {'type':str(value.GetType().FullName) if hasattr(value,'GetType') else str(type(value))}
  if hasattr(value,'Length') or hasattr(value,'Count'):
   try:
    total=int(value.Length if hasattr(value,'Length') else value.Count)
    return {'count':total,'items':[describe(v,depth+1) for i,v in enumerate(value) if i<16],'truncated':total>16}
   except Exception:pass
  if hasattr(value,'GetType'):
   return {'type':str(value.GetType().FullName),'fields':{str(f.Name):describe(f.GetValue(value),depth+1) for f in value.GetType().GetFields() if not f.IsStatic and str(f.Name) not in ['assetsFile','reader','serializedType']}}
  return str(value)[:200]
 controller_pointer=getattr(actor,'m_Controller',None);controller=resolve(controller_pointer) if controller_pointer is not None else None
 controller_clips=[];state_inventory=[];layer_inventory=[]
 if controller is not None:
  tos={int(kv.Key):str(kv.Value) for kv in controller.m_TOS}
  for index,pointer in enumerate(controller.m_AnimationClips):
   clip=resolve(pointer);controller_clips.append({'index':index,'pointer':pointer_reference(pointer),'resolved':clip is not None,'clip':reference(clip)})
  for machine_index,machine in enumerate(controller.m_Controller.m_StateMachineArray):
   for state_index,state in enumerate(machine.m_StateConstantArray):
    trees=[]
    for tree_index,tree in enumerate(state.m_BlendTreeConstantArray):
     nodes=[]
     for node in tree.m_NodeArray:
      props={}
      for field in node.GetType().GetFields():
       value=field.GetValue(node)
       if isinstance(value,(bool,int,float,str)):props[str(field.Name)]=value
      clip_id=props.get('m_ClipID');nodes.append({'fields':props,'clipIndexCandidate':controller_clips[clip_id] if isinstance(clip_id,int) and 0<=clip_id<len(controller_clips) else None})
     trees.append({'index':tree_index,'nodes':nodes})
    state_inventory.append({'machine':machine_index,'state':state_index,'name':tos.get(int(state.m_NameID)),'path':tos.get(int(state.m_FullPathID)),'motionSetTreeIndices':[int(v) for v in state.m_BlendTreeConstantIndexArray],'trees':trees})
  for layer in controller.m_Controller.m_LayerArray:
   sm=controller.m_Controller.m_StateMachineArray[int(layer.m_StateMachineIndex)];default=sm.m_StateConstantArray[int(sm.m_DefaultState)] if int(sm.m_DefaultState)<int(sm.m_StateConstantArray.Count) else None
   state_names={str(f.Name):tos.get(int(f.GetValue(default))) for f in (default.GetType().GetFields() if default is not None else []) if str(f.Name).endswith('ID') and str(f.FieldType.Name) in ['UInt32','Int32']}
   layer_inventory.append({'binding':int(layer.m_Binding),'name':tos.get(int(layer.m_Binding)),'weight':float(layer.m_DefaultWeight),'blendMode':int(layer.m_LayerBlendingMode),'stateCount':int(sm.m_StateConstantArray.Count),'defaultStateIndex':int(sm.m_DefaultState),'defaultStateNames':state_names,'defaultState':describe(default),'mask':describe(layer.m_SkeletonMask)})
 graph=[]
 def walk(transform):
  go=resolve(transform.m_GameObject)
  for pointer in go.m_Components:
   component=resolve(pointer)
   if component is None:continue
   if str(component.GetType().Name)=='MonoBehaviour':
    script=resolve(component.m_Script);graph.append({'owner':str(go.Name),'object':reference(component),'script':str(script.m_ClassName) if script is not None else None,'namespace':str(script.m_Namespace) if script is not None else None,'typeTreeAvailable':component.serializedType.m_Type is not None})
  for p in transform.m_Children:
   child=resolve(p)
   if child is not None:walk(child)
 walk(resolve(actor.m_GameObject).m_Transform)
 wanted=[c['animatorName']+'_Ani_Idle_Loop'];seen=set();clips=[]
 for o in objects:
  if str(o.GetType().Name)=='AnimationClip' and str(o.Name) in wanted and str(o.Name) not in seen:clips.append(o);seen.add(str(o.Name))
 if set(wanted)!=seen:raise ValueError('Missing explicitly selected original clip')
 options=bridge.model_options(manager.Game,collect_animations=False,materials=False);model=ModelConverter(actor,options,Array[AnimationClip](clips))
 rows=[]
 for a in model.AnimationList:
  tracks=[]
  for t in a.TrackList:
   if str(t.Path).split('/')[-1] not in ['Ctr_L_Claw','Ctr_R_Claw','Skn_Wpn_Reverse_Root','Ctr_Wpn_01','Ctr_Wpn_17','Ctr_Weapon_01','Ctr_Hammer_01','Ctr_Phone_01','Skn_Elf_Root','Bip001']:continue
   record={'path':str(t.Path)}
   for attr,components in [('Translations','XYZ'),('Rotations','XYZW'),('Scalings','XYZ')]:record[attr]=[{'time':float(k.time),'value':[float(getattr(k.value,x)) for x in components]} for k in getattr(t,attr)]
   tracks.append(record)
  rows.append({'clip':str(a.Name),'tracks':tracks})
 reports.append({'actor':label,'config':configfile,'scope':'Original files decoded by upstream AnimeStudio ModelConverter, before Character Studio glTF serialization; not independent ACL decoder or running-game behavior','sources':[{'file':f,'sha256':hashlib.sha256(Path(f).read_bytes()).hexdigest()} for f in c['files']],'animations':rows,'controllerPointer':pointer_reference(controller_pointer),'controllerResolved':controller is not None,'controllerType':str(controller.GetType().Name) if controller is not None else None,'controllerInventory':describe(controller),'customComponents':graph,'layers':layer_inventory,'controllerClips':controller_clips,'controllerStates':state_inventory})
 out.write_text(json.dumps(reports,indent=2),encoding='utf-8');print(json.dumps({'actor':label,'clips':len(rows),'tracks':sum(len(a['tracks']) for a in rows)},ensure_ascii=True),flush=True);manager.Clear()
