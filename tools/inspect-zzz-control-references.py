"""Read-only payload reference candidates; never infer behaviour from class names."""
from pathlib import Path
import sys,json,struct,hashlib
import unity_bridge as bridge
from unity_components import resolve,reference
clr,native_directory=bridge.load_runtime();reports=[]
for label,cfg in [('jufufu','.cache/extraction-jobs/zzz-Jufufu-default-c68dde75-d958-4c5b-8577-05eacde0bf2d/config.json'),('summer','.cache/extraction-jobs/zzz-Summer-default-9715c1e2-83da-47a8-b6d8-b53d9976c36a/config.json')]:
 c=json.loads(Path(cfg).read_text(encoding='utf-8'));manager=bridge.load_assets(c['files']);objects=bridge.all_objects(manager);by_file={}
 for obj in objects:by_file.setdefault(str(obj.assetsFile.fileName).lower(),{}).setdefault(int(obj.m_PathID),[]).append(obj)
 actor=next(o for o in objects if str(o.GetType().Name)=='Animator' and str(o.Name)==c['animatorName'] and str(o.m_PathID)==str(c['animatorPathID']));rows=[]
 def walk(t):
  go=resolve(t.m_GameObject)
  for pointer in go.m_Components:
   obj=resolve(pointer)
   if obj is None or str(obj.GetType().Name)!='MonoBehaviour':continue
   script=resolve(obj.m_Script);kind=str(script.m_ClassName) if script is not None else None
   if kind not in ['BoneAdjust','MonoAttachPoint','MonoRenderEntity','MonoRenderHandlerForAvatar','NapLodControllerGroup','NapLodController']:continue
   data=bytes(obj.GetRawData());start=None
   if len(data)>=32:
    length=struct.unpack_from('<i',data,28)[0]
    if 0<=length<=4096 and 32+length<=len(data) and struct.unpack_from('<iq',data,0)==(int(obj.m_GameObject.m_FileID),int(obj.m_GameObject.m_PathID)) and struct.unpack_from('<iq',data,16)==(int(obj.m_Script.m_FileID),int(obj.m_Script.m_PathID)):start=(32+length+3)&~3
   refs=[]
   if start is not None:
    externals=list(obj.assetsFile.m_Externals)
    for offset in range(start,len(data)-11,4):
     file_id,path_id=struct.unpack_from('<iq',data,offset)
     if path_id==0 or not 0<=file_id<=len(externals):continue
     cab=str(obj.assetsFile.fileName) if file_id==0 else str(externals[file_id-1].fileName)
     found=by_file.get(cab.lower(),{}).get(path_id,[])
     if found:refs.append({'offset':offset,'fileId':file_id,'pathId':str(path_id),'targets':[{'type':str(x.GetType().Name),'name':str(x.Name),'gameObject':str(resolve(x.m_GameObject).Name) if hasattr(x,'m_GameObject') and resolve(x.m_GameObject) is not None else None} for x in found]})
   names=[]
   for candidate in objects:
    if str(candidate.GetType().Name)!='GameObject':continue
    name=str(candidate.Name)
    if len(name)<4:continue
    needle=struct.pack('<i',len(name.encode('utf-8')))+name.encode('utf-8');offset=data.find(needle,start or 0)
    if offset>=0:names.append({'offset':offset,'name':name})
   rows.append({'owner':str(go.Name),'script':kind,'object':reference(obj),'bytes':len(data),'sha256':hashlib.sha256(data).hexdigest(),'verifiedNameBoundary':start,'headerHex':data[:48].hex(),'reportedName':str(obj.Name),'rawNameField':str(getattr(obj,'m_Name','<unavailable>')),'pointerCandidates':refs,'serializedNameMatches':[{'offset':off,'name':name} for off,name in sorted(set((n['offset'],n['name']) for n in names))]})
  for p in t.m_Children:
   child=resolve(p)
   if child is not None:walk(child)
 walk(resolve(actor.m_GameObject).m_Transform);reports.append({'actor':label,'scope':'Aligned 12-byte fileID/pathID candidates after a verified MonoBehaviour name boundary and length-prefixed name matches; field meanings and execution are not recovered','components':rows});Path(sys.argv[1]).write_text(json.dumps(reports,indent=2),encoding='utf-8');print(json.dumps({'actor':label,'components':len(rows),'rootComponents':[{'script':r['script'],'bytes':r['bytes'],'references':len(r['pointerCandidates']),'names':len(r['serializedNameMatches'])} for r in rows if r['owner']==c['animatorName']]},ensure_ascii=True),flush=True);manager.Clear()
