import sys,re,json,hashlib,bisect
from pathlib import Path
sys.path.insert(0,str(Path('.cache/native-analysis').resolve()))
import pefile
from capstone import Cs,CS_ARCH_X86,CS_MODE_64
binary=Path(sys.argv[1]);data=binary.read_bytes();pe=pefile.PE(data=data,fast_load=True);base=pe.OPTIONAL_HEADER.ImageBase
pdata=next(s for s in pe.sections if s.Name.startswith(b'.pdata'));p=bytes(pdata.get_data());import struct
funcs=[struct.unpack_from('<III',p,i) for i in range(0,len(p)-11,12)];funcs=[f for f in funcs if f[0] and f[1]>f[0]];starts=[f[0] for f in funcs]
text=next(s for s in pe.sections if s.Name.startswith(b'.text'));code=bytes(text.get_data());md=Cs(CS_ARCH_X86,CS_MODE_64)
report={'binary':str(binary),'sha256':hashlib.sha256(data).hexdigest(),'evidenceKind':'offline PE and Capstone disassembly; not REA Evidence','literals':[]}
for needle in sys.argv[2:]:
 offsets=[];cursor=0
 for encoding in ['utf-16-le','utf-8']:
  n=needle.encode(encoding);cursor=0
  while (off:=data.find(n,cursor))>=0:offsets.append((off,encoding));cursor=off+len(n)
 locations=[]
 for off,encoding in offsets:
  rva=pe.get_rva_from_offset(off);refs=[]
  for m in re.finditer(rb'[\x48\x4c]\x8d[\x05\x0d\x15\x1d\x25\x2d\x35\x3d]',code):
   pos=m.start();target=text.VirtualAddress+pos+7+struct.unpack_from('<i',code,pos+3)[0]
   if target!=rva:continue
   addr=text.VirtualAddress+pos;i=bisect.bisect_right(starts,addr)-1;f=funcs[i] if i>=0 and funcs[i][0]<=addr<funcs[i][1] else (max(addr-64,0),addr+96,0)
   raw=pe.get_data(f[0],f[1]-f[0]);ins=[{'address':hex(ins.address),'op':ins.mnemonic,'args':ins.op_str} for ins in md.disasm(raw,base+f[0])]
   refs.append({'address':hex(base+addr),'function':hex(base+f[0]),'end':hex(base+f[1]),'instructions':ins})
  locations.append({'offset':hex(off),'rva':hex(rva),'encoding':encoding,'references':refs})
 report['literals'].append({'text':needle,'locations':locations})
Path('reports/component-native-xrefs.json').write_text(json.dumps(report,indent=2),encoding='utf-8')
print(json.dumps([{'text':l['text'],'locations':[{'rva':x['rva'],'refs':[{'address':r['address'],'function':r['function'],'instructions':len(r['instructions'])} for r in x['references']]} for x in l['locations']]} for l in report['literals']]))
