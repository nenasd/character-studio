"""Bounded offline x64 constructor adapter. No game/component/bone-name constants."""
import sys,json,hashlib,struct,re,bisect
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'.cache/native-analysis'))
import pefile
from capstone import Cs,CS_ARCH_X86,CS_MODE_64
from capstone.x86 import X86_OP_REG,X86_OP_MEM,X86_OP_IMM,X86_REG_RIP
request=json.loads(Path(sys.argv[1]).read_text(encoding='utf-8-sig'));binary=Path(request['binary']);data=binary.read_bytes();pe=pefile.PE(data=data,fast_load=True);base=pe.OPTIONAL_HEADER.ImageBase
if pe.FILE_HEADER.Machine!=0x8664 or pe.OPTIONAL_HEADER.Magic!=0x20b:raise ValueError('Unsupported native constructor architecture')
md=Cs(CS_ARCH_X86,CS_MODE_64);md.detail=True
pdata=next(s for s in pe.sections if s.Name.startswith(b'.pdata')).get_data();funcs=[struct.unpack_from('<III',pdata,i) for i in range(0,len(pdata)-11,12)];funcs=[f for f in funcs if f[0] and f[1]>f[0]];starts=[f[0] for f in funcs]
text=next(s for s in pe.sections if s.Name.startswith(b'.text'));code=text.get_data();cache={}
def function_at(rva):
 i=bisect.bisect_right(starts,rva)-1
 return funcs[i] if i>=0 and funcs[i][0]<=rva<funcs[i][1] else None
def instructions(rva):
 f=function_at(rva)
 if not f:
  end=starts[bisect.bisect_right(starts,rva)] if bisect.bisect_right(starts,rva)<len(starts) else rva+4096
  leaf=[]
  for i in md.disasm(pe.get_data(rva,min(end-rva,4096)),base+rva):
   leaf.append(i)
   if i.mnemonic=='ret':break
  return leaf
 if f[0] not in cache:cache[f[0]]=list(md.disasm(pe.get_data(f[0],f[1]-f[0]),base+f[0]))
 return cache[f[0]]
def literal(rva):
 try:
  off=pe.get_offset_from_rva(rva);end=off
  while end+1<len(data) and data[end:end+2]!=b'\0\0' and end-off<512:end+=2
  value=data[off:end].decode('utf-16-le');return value if value and all(c.isprintable() for c in value) else None
 except:return None
def reg(name):
 return {'eax':'rax','ecx':'rcx','edx':'rdx','ebx':'rbx','esi':'rsi','edi':'rdi','ebp':'rbp','esp':'rsp'}.get(name,re.sub(r'^(r[0-9]+)[dwb]$',r'\1',name))
def setup_function(rva):
 writes={}
 for i in instructions(rva):
  if i.mnemonic=='mov' and len(i.operands)==2:
   a,b=i.operands
   if a.type==X86_OP_MEM and a.mem.base and reg(i.reg_name(a.mem.base))=='rcx' and b.type==X86_OP_REG:writes[reg(i.reg_name(b.reg))]=a.mem.disp
 return 'r8' in writes and any(writes.get(parent) is not None and writes['r8']==writes[parent]+8 for parent in ['r9','rdx'])
global_names={};fname_calls=set()
def analyze(rva):
 registers={'rcx':('this',),'rdx':('initializer',),'rsp':('stack',),'rbp':('stack',)};slots={};creations=[];links=[];supers=[];own_created=False
 def get(i,o):
  if o.type==X86_OP_REG:return registers.get(reg(i.reg_name(o.reg)))
  if o.type==X86_OP_IMM:return ('number',o.imm)
  if o.type==X86_OP_MEM:
   if o.mem.base==X86_REG_RIP:
    address=i.address-base+i.size+o.mem.disp
    if i.mnemonic!='lea' and address in global_names:return ('fname',global_names[address])
    value=literal(address);return ('literal',value) if value else None
   v=registers.get(reg(i.reg_name(o.mem.base))) if o.mem.base else None
   if v and v[0]=='fname-pointer':return ('fname',v[1])
   if v and v[0]=='this':return slots.get(o.mem.disp,('slot',o.mem.disp))
   if v and v[0]=='stack':return ('stack',o.mem.disp)
  return None
 for i in instructions(rva):
  ops=i.operands
  if i.mnemonic in ['mov','lea'] and len(ops)==2:
   a,b=ops
   if a.type==X86_OP_REG:
    value=get(i,b);registers[reg(i.reg_name(a.reg))]=value
   elif a.type==X86_OP_MEM and a.mem.base and registers.get(reg(i.reg_name(a.mem.base)))==('this',):
    value=get(i,b);slots[a.mem.disp]=value
    if value and value[0]=='component':creations.append({'name':value[1],'offset':a.mem.disp,'storeRva':hex(i.address-base)})
  elif i.mnemonic=='xor' and len(ops)==2 and ops[0].type==X86_OP_REG and ops[1].type==X86_OP_REG and ops[0].reg==ops[1].reg:registers[reg(i.reg_name(ops[0].reg))]=('number',0)
  elif i.mnemonic=='call':
   target=ops[0].imm-base if ops[0].type==X86_OP_IMM else None;a=registers.get('rcx');b=registers.get('rdx');c=registers.get('r8');d=registers.get('r9');result=('return',target)
   if b and b[0]=='literal' and a and a[0]=='stack' and c==('number',1):result=('fname-pointer',b[1]);fname_calls.add(target)
   elif a==('this',) and b and b[0]=='fname' and c and c==d and c[0]=='return':result=('component',b[1]);own_created=True
   elif a and a[0]=='component' and b and b[0] in ['component','slot'] and c and c[0] in ['fname','number'] and target is not None and setup_function(target):
    if c[0]=='fname':links.append({'component':a[1],'parent':b,'socket':c[1],'callRva':hex(i.address-base),'setupRva':hex(target),'constructorRva':hex(rva)})
   elif a==('this',) and b==('initializer',) and not own_created and target is not None:supers.append(target)
   for name in ['rax','rcx','rdx','r8','r9','r10','r11']:registers.pop(name,None)
   registers['rax']=result
  elif ops and ops[0].type==X86_OP_REG and i.mnemonic not in ['cmp','test','push']:
   registers.pop(reg(i.reg_name(ops[0].reg)),None)
 return {'constructorRva':hex(rva),'creations':creations,'links':links,'supers':supers}
# UE x64 native-class registration: constructor argument at stack slot 0x48.
# Bind the recovered constructor to the exact reflected class, not just a component name.
def registered_constructors(owner):
 needle=(owner.split('.')[-1]+chr(0)).encode('utf-16-le');locations=set();cursor=0
 while (off:=data.find(needle,cursor))>=0:locations.add(pe.get_rva_from_offset(off));cursor=off+len(needle)
 found=[]
 for m in re.finditer(rb'[\x48\x4c]\x8d[\x05\x0d\x15\x1d\x25\x2d\x35\x3d]',code):
  pos=m.start();target=text.VirtualAddress+pos+7+struct.unpack_from('<i',code,pos+3)[0]
  if target not in locations:continue
  operand=list(md.disasm(code[pos:pos+7],base+text.VirtualAddress+pos))
  if not operand or operand[0].operands[0].type!=X86_OP_REG or operand[0].reg_name(operand[0].operands[0].reg)!='rdx':continue
  f=function_at(text.VirtualAddress+pos)
  if not f:continue
  pointers={};stack={'rsp':0};current_sp=0;ctor=None
  for ins in instructions(f[0]):
   ops=ins.operands
   if ins.mnemonic=='mov' and len(ops)==2 and ops[0].type==X86_OP_REG and ops[1].type==X86_OP_REG:
    dest=reg(ins.reg_name(ops[0].reg));src=reg(ins.reg_name(ops[1].reg))
    if src in stack:stack[dest]=stack[src]
   elif ins.mnemonic=='sub' and len(ops)==2 and ops[0].type==X86_OP_REG and ins.reg_name(ops[0].reg)=='rsp' and ops[1].type==X86_OP_IMM:current_sp-=ops[1].imm;stack['rsp']=current_sp
   elif ins.mnemonic=='lea' and len(ops)==2 and ops[0].type==X86_OP_REG and ops[1].type==X86_OP_MEM and ops[1].mem.base==X86_REG_RIP:pointers[reg(ins.reg_name(ops[0].reg))]=ins.address-base+ins.size+ops[1].mem.disp
   elif ins.mnemonic=='mov' and len(ops)==2 and ops[0].type==X86_OP_MEM and ops[1].type==X86_OP_REG:
    mem=ops[0].mem;name=reg(ins.reg_name(mem.base)) if mem.base else '';src=reg(ins.reg_name(ops[1].reg))
    if name in stack and stack[name]+mem.disp-current_sp==0x48:ctor=pointers.get(src)
  if ctor is None:continue
  # InternalConstructor<T>: FObjectInitializer.Object -> this, initializer -> rdx.
  regs={'rcx':'initializer'}
  for ins in instructions(ctor):
   ops=ins.operands
   if ins.mnemonic=='mov' and len(ops)==2 and ops[0].type==X86_OP_REG:
    dst=reg(ins.reg_name(ops[0].reg));src=ops[1];value=None
    if src.type==X86_OP_REG:value=regs.get(reg(ins.reg_name(src.reg)))
    elif src.type==X86_OP_MEM and src.mem.base and src.mem.disp==0 and regs.get(reg(ins.reg_name(src.mem.base)))=='initializer':value='this'
    regs[dst]=value
   elif ins.mnemonic in ['jmp','call'] and ops[0].type==X86_OP_IMM and regs.get('rcx')=='this' and regs.get('rdx')=='initializer':found.append({'constructor':ops[0].imm-base,'registrationRva':hex(f[0]),'wrapperRva':hex(ctor)});break
 return {x['constructor']:x for x in found}

# Locate constructors only through actual component-name literal references.
names=set(request['components']);targets={}
for name in names:
 needle=name.encode('utf-16-le');pos=0
 while (off:=data.find(needle,pos))>=0:targets[pe.get_rva_from_offset(off)]=name;pos=off+len(needle)
candidates={}
for m in re.finditer(rb'[\x48\x4c]\x8d[\x05\x0d\x15\x1d\x25\x2d\x35\x3d]',code):
 pos=m.start();dest=text.VirtualAddress+pos+7+struct.unpack_from('<i',code,pos+3)[0]
 if dest in targets:
  f=function_at(text.VirtualAddress+pos)
  if f:candidates.setdefault(f[0],set()).add(targets[dest])
analyses=[analyze(f) for f in candidates]
# Recover global FName initializers only when they tail-call the same observed FName constructor.
for m in re.finditer(rb'[\x48\x4c]\x8d[\x05\x0d\x15\x1d\x25\x2d\x35\x3d]',code):
 pos=m.start();dest=text.VirtualAddress+pos+7+struct.unpack_from('<i',code,pos+3)[0]
 if dest not in targets:continue
 seq=list(md.disasm(code[pos:pos+24],base+text.VirtualAddress+pos))
 if len(seq)<3:continue
 first,second,third=seq[:3]
 if first.op_str.startswith('rdx,') and second.mnemonic=='lea' and second.operands[0].type==X86_OP_REG and second.reg_name(second.operands[0].reg)=='rcx' and second.operands[1].type==X86_OP_MEM and second.operands[1].mem.base==X86_REG_RIP and third.mnemonic in ['jmp','call'] and third.operands[0].type==X86_OP_IMM and third.operands[0].imm-base in fname_calls:
  global_names[second.address-base+second.size+second.operands[1].mem.disp]=targets[dest]
registrations=registered_constructors(request['ownerClass'])
analyses=[analyze(f) for f in candidates];own=[a for a in analyses if int(a['constructorRva'],16) in registrations and any(l['component'] in names for l in a['links'])]
resolved=[]
for a in own:
 ancestors=[];todo=list(a['supers']);seen={int(a['constructorRva'],16)}
 while todo:
  f=todo.pop()
  if f in seen:continue
  seen.add(f);parent=analyze(f);ancestors.append(parent);todo.extend(parent['supers'])
 a['ancestorChain']=ancestors
 creates=a['creations']+[c for p in ancestors for c in p['creations']]
 for link in a['links']:
  if link['component'] not in names:continue
  parent=link['parent'];matches=[c['name'] for c in creates if parent[0]=='slot' and c['offset']==parent[1]] if parent[0]=='slot' else [parent[1]]
  matches=set(matches)
  if len(matches)!=1:continue
  resolved.append({**link,**{k:v for k,v in registrations[int(a['constructorRva'],16)].items() if k!='constructor'},'parentComponent':matches.pop(),'ownerClass':request['ownerClass'],'binarySha256':hashlib.sha256(data).hexdigest(),'constructorChain':[a['constructorRva']]+[p['constructorRva'] for p in ancestors]})
# Ambiguous matches are not accepted.
accepted=[]
for name in names:
 matches=[r for r in resolved if r['component']==name]
 if len(matches)==1 and matches[0]['parentComponent']==request['primaryComponent']:accepted+=matches
result={'schemaVersion':1,'adapter':'x64-ue-constructor-dataflow-v1','binary':str(binary),'binarySha256':hashlib.sha256(data).hexdigest(),'ownerClass':request['ownerClass'],'bindings':accepted,'diagnostics':analyses}
Path(sys.argv[2]).write_text(json.dumps(result,indent=2),encoding='utf-8');print(json.dumps({'bindings':accepted,'candidates':len(analyses)}))
