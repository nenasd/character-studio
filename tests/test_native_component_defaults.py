import unittest,tempfile,struct,json,subprocess,sys
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1]
def fixture(path,ambiguous=False):
 data=bytearray(0x2400);data[:2]=b'MZ';struct.pack_into('<I',data,0x3c,0x80);data[0x80:0x84]=b'PE\0\0';struct.pack_into('<HHIIIHH',data,0x84,0x8664,3,0,0,0,240,0x22);o=0x98;struct.pack_into('<H',data,o,0x20b);struct.pack_into('<Q',data,o+24,0x140000000);struct.pack_into('<II',data,o+32,0x1000,0x200);struct.pack_into('<II',data,o+56,0x4000,0x200);struct.pack_into('<H',data,o+68,3);struct.pack_into('<I',data,o+108,16)
 for n,(name,rva,raw,size,flags) in enumerate([(b'.text',0x1000,0x200,0x1000,0x60000020),(b'.rdata',0x2000,0x1200,0x1000,0x40000040),(b'.pdata',0x3000,0x2200,0x200,0x40000040)]):
  s=o+240+n*40;data[s:s+len(name)]=name;struct.pack_into('<IIII',data,s+8,size,rva,size,raw);struct.pack_into('<I',data,s+36,flags)
 texts={};cursor=0x2000
 for name in ['OrnamentPiece','TorsoRoot','Anchor_Joint_42','DifferentOwner']:
  value=(name+'\0').encode('utf-16-le');texts[name]=cursor;raw=0x1200+cursor-0x2000;data[raw:raw+len(value)]=value;cursor+=len(value)
 def constructor(start,name,offset,parent=False):
  b=bytearray(b'\x49\x89\xcf\x49\x89\xd6')
  def call(target):b.extend(b'\xe8'+struct.pack('<i',target-(start+len(b)+5)))
  def lea(prefix,target):b.extend(prefix+struct.pack('<i',target-(start+len(b)+7)))
  if parent:b.extend(b'\x4c\x89\xf9\x4c\x89\xf2');call(0x1100)
  b.extend(b'\x41\xb8\x01\0\0\0');lea(b'\x48\x8d\x15',texts[name]);b.extend(b'\x48\x8d\x4d\x50');call(0x1400);b.extend(b'\x48\x8b\x18');call(0x1300);b.extend(b'\x49\x89\xc1\x49\x89\xc0\x48\x89\xda\x4c\x89\xf9');call(0x1500);b.extend(b'\x49\x89\x87'+struct.pack('<i',offset))
  if parent:
   b.extend(b'\x49\x8b\x9f\x80\x02\0\0\x41\xb8\x01\0\0\0');lea(b'\x48\x8d\x15',texts['Anchor_Joint_42']);b.extend(b'\x48\x8d\x4d\x50');call(0x1400);b.extend(b'\x4c\x8b\0\x48\x89\xda\x49\x8b\x8f'+struct.pack('<i',offset));call(0x1200)
  b.append(0xc3);return b
 funcs=[(0x1000,constructor(0x1000,'OrnamentPiece',0x568,True)),(0x1100,constructor(0x1100,'TorsoRoot',0x280))]
 if ambiguous:funcs.append((0x1600,constructor(0x1600,'OrnamentPiece',0x568,True)))
 def registration(start,wrapper):
  b=bytearray();b.extend(b'\x48\x8d\x05'+struct.pack('<i',wrapper-(start+7)));b.extend(b'\x48\x89\x44\x24\x48');b.extend(b'\x48\x8d\x15'+struct.pack('<i',texts['DifferentOwner']-(start+len(b)+7)));b.append(0xc3);return b
 def wrapper(start,target):return b'\x48\x8b\x01\x48\x89\xca\x48\x89\xc1\xe9'+struct.pack('<i',target-(start+14))+b'\xc3'
 funcs.extend([(0x1700,registration(0x1700,0x1800)),(0x1800,wrapper(0x1800,0x1000))])
 if ambiguous:funcs.extend([(0x1900,registration(0x1900,0x1a00)),(0x1a00,wrapper(0x1a00,0x1600))])
 funcs.sort()
 for rva,b in funcs:data[0x200+rva-0x1000:0x200+rva-0x1000+len(b)]=b
 setup=b'\x49\x89\xd1\x4c\x89\x89\xc0\0\0\0\x4c\x89\x81\xc8\0\0\0\xc3';data[0x400:0x400+len(setup)]=setup
 for rva in [0x1300,0x1400,0x1500]:data[0x200+rva-0x1000]=0xc3
 for n,(rva,b) in enumerate(funcs):struct.pack_into('<III',data,0x2200+n*12,rva,rva+len(b),0)
 struct.pack_into('<II',data,o+112+3*8,0x3000,len(funcs)*12);path.write_bytes(data)
class NativeDefaultsTests(unittest.TestCase):
 def run_case(self,ambiguous=False,primary='TorsoRoot'):
  with tempfile.TemporaryDirectory(dir=ROOT/'.cache') as temp:
   d=Path(temp);exe=d/'sample.exe';fixture(exe,ambiguous);req=d/'request.json';out=d/'result.json';req.write_text(json.dumps({'binary':str(exe),'ownerClass':'/Script/Other.DifferentOwner','primaryComponent':primary,'components':['OrnamentPiece','TorsoRoot']}));subprocess.run([sys.executable,str(ROOT/'tools/native-component-defaults.py'),str(req),str(out)],cwd=ROOT,stdout=subprocess.PIPE,stderr=subprocess.PIPE,check=True);return json.loads(out.read_text())
 def test_arbitrary_names_and_bone_are_recovered_from_code(self):
  r=self.run_case();self.assertEqual(len(r['bindings']),1);b=r['bindings'][0];self.assertEqual(b['socket'],'Anchor_Joint_42');self.assertEqual(b['parentComponent'],'TorsoRoot');self.assertEqual(b['component'],'OrnamentPiece')
 def test_ambiguous_constructor_is_not_guessed(self):self.assertEqual(self.run_case(True)['bindings'],[])
 def test_wrong_parent_identity_is_not_accepted(self):self.assertEqual(self.run_case(primary='UnrelatedRoot')['bindings'],[])
if __name__=='__main__':unittest.main()
