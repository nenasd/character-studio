"""Bounded static UE4.25 import/export-table evidence for the supplied MistMessis blueprint."""
import hashlib,json,pathlib,struct
root=pathlib.Path(__file__).resolve().parents[1]
p=next((root/'extraction/UmodelSaved').rglob('KK_Scythe_Grade3_MistMessis.uasset'))
b=p.read_bytes();x=p.with_suffix('.uexp').read_bytes()
pos=24;header=struct.unpack_from('<I',b,pos)[0];pos+=4
size=struct.unpack_from('<i',b,pos)[0];pos+=4+size
flags,name_count,name_offset,gather_count,gather_offset,export_count,export_offset,import_count,import_offset=struct.unpack_from('<9I',b,pos)
names=[];np=name_offset
for _ in range(name_count):
 n=struct.unpack_from('<i',b,np)[0];np+=4
 if n>0:s=b[np:np+n-1].decode('utf-8');np+=n
 else:s=b[np:np-n*2-2].decode('utf-16le');np-=n*2
 names.append(s);np+=4
def fname(off):
 i,n=struct.unpack_from('<2i',b,off);return names[i]+('_'+str(n-1) if n else '')
imports=[]
for i in range(import_count):
 off=import_offset+i*28
 imports.append({'index':-i-1,'classPackage':fname(off),'className':fname(off+8),'outer':struct.unpack_from('<i',b,off+16)[0],'name':fname(off+20)})
def resolve(index,seen=None):
 seen=seen or set()
 if index==0:return ''
 if index>0:return f'<export:{index}>'
 if index in seen:return '<cycle>'
 seen.add(index);row=imports[-index-1];outer=resolve(row['outer'],seen);return (outer+'.' if outer else '')+row['name']
for row in imports:row['resolvedPath']=resolve(row['index'])
exports=[]
for i in range(export_count):
 off=export_offset+i*104
 size,serial=struct.unpack_from('<2q',b,off+28)
 exports.append({'index':i,'name':fname(off+16),'serialSize':size,'serialOffset':serial})
target=next(e for e in exports if e['name']=='HairMeshComponent0')
payload=x[target['serialOffset']-header:target['serialOffset']-header+target['serialSize']]
hits=[]
for imp in imports:
 if imp['className']!='SkeletalMesh':continue
 needle=struct.pack('<i',imp['index']);positions=[i for i in range(len(payload)-3) if payload[i:i+4]==needle]
 if positions:hits.append({**imp,'payloadOffsets':positions})
properties=[];cursor=0
def payload_fname(off):
 i,n=struct.unpack_from('<2i',payload,off);return names[i]+('_'+str(n-1) if n else '')
while cursor+8<=len(payload):
 start=cursor;name=payload_fname(cursor);cursor+=8
 if name=='None':break
 typ=payload_fname(cursor);cursor+=8
 size,array_index=struct.unpack_from('<2i',payload,cursor);cursor+=8
 inner=None
 if typ=='ArrayProperty':inner=payload_fname(cursor);cursor+=8
 guid=payload[cursor];cursor+=1
 if guid:cursor+=16
 value_offset=cursor;raw=payload[cursor:cursor+size];cursor+=size
 prop={'name':name,'type':typ,'arrayIndex':array_index,'tagOffset':start,'valueOffset':value_offset,'size':size}
 if typ=='ObjectProperty' and size==4:
  index=struct.unpack('<i',raw)[0];prop['packageIndex']=index
  prop['resolvedObject']=resolve(index) if index<0 else exports[index-1]['name'] if index>0 else None
 elif typ=='ArrayProperty' and inner=='ObjectProperty':
  count=struct.unpack_from('<i',raw)[0];prop['innerType']=inner;prop['packageIndices']=list(struct.unpack_from('<'+str(count)+'i',raw,4));prop['resolvedObjects']=[resolve(i) if i<0 else exports[i-1]['name'] if i>0 else None for i in prop['packageIndices']]
 else:raise ValueError(f'Unsupported exact property tag {name}/{typ}')
 properties.append(prop)
report={'evidenceType':'ordinary_static_UE4_tagged_property_and_import_export_table_inspection','asset':str(p),'uassetSha256':hashlib.sha256(b).hexdigest(),'uexpSha256':hashlib.sha256(x).hexdigest(),'formatAssumption':'UE4.25: 28-byte FObjectImport, 104-byte FObjectExport and named FPropertyTag values; package version fields are zero but these component properties are name-tagged, not schema-less unversioned properties. Counts/offsets and target serial size verified against UModel listing.','nameCount':name_count,'importCount':import_count,'exportCount':export_count,'targetExport':target,'payloadLength':len(payload),'taggedProperties':properties,'skeletalMeshImportReferencesInTargetPayload':hits,'allSkeletalMeshImports':[r for r in imports if r['className']=='SkeletalMesh'],'limitations':['Named SkeletalMesh, AnimClass, OverrideMaterials and AttachParent properties were statically decoded. Runtime overrides and inherited/default socket names were not dynamically observed.','No game process or native decompiler was run.']}
(root/'reports/extraction/hair-mist-reference.json').write_text(json.dumps(report,indent=2),encoding='utf-8')
print(json.dumps(report,indent=2))
