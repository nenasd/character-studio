"""Read-only literal/provenance search of explicitly selected installed artifacts."""
from pathlib import Path
import mmap,json,hashlib,sys
root=Path('F:/ZenlessZoneZero Game');out=Path(sys.argv[1]);out.mkdir(parents=True,exist_ok=True)
files=['GameAssembly.dll','UnityPlayer.dll','ZenlessZoneZero.exe','ZenlessZoneZero_Data/il2cpp_data/Metadata/global-metadata.dat','ZenlessZoneZero_Data/resources.assets','ZenlessZoneZero_Data/globalgamemanagers.assets']
needles=['_AlphaBlendAlphaParams','_DitherAlpha','MonoRenderHandlerForAvatar','MonoRenderEntity','SetGlobalVectorImpl','Shader::SetGlobalVector','Shader::PropertyToID']
rows=[]
for name in files:
 p=root/name
 if not p.exists():rows.append({'file':str(p),'missing':True});continue
 with p.open('rb') as f,mmap.mmap(f.fileno(),0,access=mmap.ACCESS_READ) as data:
  row={'file':str(p),'size':len(data),'sha256':hashlib.file_digest(f,'sha256').hexdigest(),'headerHex':bytes(data[:16]).hex(),'matches':[]}
  for needle in needles:
   for enc in ['utf-8','utf-16-le']:
    b=needle.encode(enc);positions=[];cursor=0
    while len(positions)<48:
     i=data.find(b,cursor)
     if i<0:break
     positions.append(i);cursor=i+len(b)
    row['matches'].append({'text':needle,'encoding':enc,'offsets':positions,'truncated':len(positions)==48})
 rows.append(row);(out/'literal-search.json').write_text(json.dumps({'scope':'Explicit artifact literal search only; no target execution or proof of runtime setter behavior. Absent plaintext is not absent code. Ordinary shell evidence, not REA decompilation.','files':rows},indent=2),encoding='utf-8');print(json.dumps({'file':name,'hits':[{ 'text':m['text'],'encoding':m['encoding'],'count':len(m['offsets'])} for m in row['matches'] if m['offsets']]},ensure_ascii=True),flush=True)
