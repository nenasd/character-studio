"""Inspect selected global serialized Unity objects without executing game code."""
import json,hashlib,sys,re,collections
from pathlib import Path
import unity_bridge as bridge
from unity_components import resolve,reference,pointer_reference
clr,native_directory=bridge.load_runtime()
files=['F:/ZenlessZoneZero Game/ZenlessZoneZero_Data/globalgamemanagers','F:/ZenlessZoneZero Game/ZenlessZoneZero_Data/globalgamemanagers.assets','F:/ZenlessZoneZero Game/ZenlessZoneZero_Data/resources.assets','F:/ZenlessZoneZero Game/ZenlessZoneZero_Data/level0','F:/ZenlessZoneZero Game/ZenlessZoneZero_Data/sharedassets0.assets'];manager=bridge.load_assets(files);objects=bridge.all_objects(manager);scripts=[];behaviours=[]
for obj in objects:
 kind=str(obj.GetType().Name)
 if kind=='MonoScript':
  name=str(obj.m_ClassName)
  if re.search('alpha|render|shader|global|transparen|dither|halfres|transmitt',name,re.I):scripts.append({'object':reference(obj),'class':name,'namespace':str(obj.m_Namespace),'assembly':str(obj.m_AssemblyName)})
 elif kind=='MonoBehaviour':
  script=resolve(obj.m_Script);name=str(script.m_ClassName) if script is not None else None
  if True:
   size=int(obj.byteSize);data=bytes(obj.GetRawData()) if size<=1024*1024 else None
   behaviours.append({'object':reference(obj),'class':name,'scriptPointer':pointer_reference(obj.m_Script),'bytes':size,'typeTreeAvailable':obj.serializedType.m_Type is not None,'rawSha256':hashlib.sha256(data).hexdigest() if data is not None else None,'readerMethods':[str(m.Name) for m in obj.GetType().GetMethods() if any(t in str(m.Name).lower() for t in ['dump','type','read'])],'literalAlphaSelector':bool(data is not None and (b'_AlphaBlendAlphaParams' in data or '_AlphaBlendAlphaParams'.encode('utf-16-le') in data))})
dumps=[]
for obj in objects:
 if str(obj.GetType().Name)!='MonoBehaviour':continue
 script=resolve(obj.m_Script)
 if script is None or str(script.m_ClassName) not in ['ForwardRendererData','UniversalRenderPipelineAsset','GlobalShaderPropertyController']:continue
 try:dumps.append({'object':reference(obj),'class':str(script.m_ClassName),'dump':str(obj.Dump())})
 except Exception as e:dumps.append({'object':reference(obj),'class':str(script.m_ClassName),'error':str(e)})
report={'treeDumps':dumps,'scope':'Only specified serialized startup/global files; no game code execution or runtime values observed','sources':[{'file':f,'sha256':hashlib.sha256(Path(f).read_bytes()).hexdigest()} for f in files],'loadedFiles':len(manager.assetsFileList),'objectCount':len(objects),'types':dict(collections.Counter(str(o.GetType().Name) for o in objects)),'scripts':scripts,'behaviours':behaviours};out=Path(sys.argv[1]);out.write_text(json.dumps(report,indent=2),encoding='utf-8');print(json.dumps({'files':report['loadedFiles'],'objects':len(objects),'candidateScripts':len(scripts),'candidateBehaviours':len(behaviours),'selectorHits':sum(b['literalAlphaSelector'] for b in behaviours)},ensure_ascii=True));manager.Clear()
