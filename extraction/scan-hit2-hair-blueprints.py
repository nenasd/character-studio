"""Read saved UE4.25 PC blueprint properties; join exact body and hair object references.

Does not load game code, infer a hair style from a folder name or mutate game files.
"""
import argparse, collections, hashlib, json, pathlib, struct

class Package:
    def __init__(self,path):
        self.path=path;self.data=path.read_bytes();self.extra=path.with_suffix('.uexp').read_bytes();b=self.data
        tag,legacy=struct.unpack_from('<Ii',b)
        if tag!=0x9e2a83c1 or legacy!=-7:raise ValueError('Unsupported package summary layout')
        custom_count=struct.unpack_from('<i',b,20)[0]
        if custom_count<0 or custom_count>1000:raise ValueError('Invalid custom version count')
        cursor=24+20*custom_count;self.header=struct.unpack_from('<I',b,cursor)[0];cursor+=4
        _,cursor=self.string(b,cursor)
        _,nc,no,_,_,ec,eo,ic,io=struct.unpack_from('<9I',b,cursor)
        if max(nc,ec,ic)>100000 or min(no,eo,io)<0 or io+ic*28>len(b) or eo+ec*104>len(b):raise ValueError('Invalid import/export boundaries')
        self.names=[]
        for _ in range(nc):
            s,no=self.string(b,no);self.names.append(s);no+=4
        self.imports=[]
        for i in range(ic):
            off=io+28*i;self.imports.append({'index':-i-1,'className':self.fname(b,off+8),'outer':struct.unpack_from('<i',b,off+16)[0],'name':self.fname(b,off+20)})
        self.exports=[]
        for i in range(ec):
            off=eo+104*i;size,serial=struct.unpack_from('<qq',b,off+28)
            if min(size,serial)<0:raise ValueError('Invalid export serial bounds')
            self.exports.append({'index':i,'name':self.fname(b,off+16),'serialSize':size,'serialOffset':serial,'classIndex':struct.unpack_from('<i',b,off)[0]})
    @staticmethod
    def string(b,cursor):
        n=struct.unpack_from('<i',b,cursor)[0];cursor+=4
        if abs(n)>1000000:raise ValueError('Invalid FString')
        if n>0:return b[cursor:cursor+n-1].decode('utf-8'),cursor+n
        if n<0:return b[cursor:cursor-n*2-2].decode('utf-16le'),cursor-n*2
        return '',cursor
    def fname(self,b,off):
        i,n=struct.unpack_from('<ii',b,off)
        if not 0<=i<len(self.names) or n<0:raise ValueError('Invalid FName')
        return self.names[i]+('_'+str(n-1) if n else '')
    def resolve(self,index,seen=None):
        if not index:return None
        if index>0:return self.exports[index-1]['name']
        seen=set() if seen is None else seen
        if index in seen:raise ValueError('Cyclic import')
        seen.add(index);row=self.imports[-index-1];parent=self.resolve(row['outer'],seen)
        return (parent+'.' if parent else '')+row['name']
    def properties(self,e):
        start=e['serialOffset']-self.header;payload=self.extra[start:start+e['serialSize']]
        if start<0 or len(payload)!=e['serialSize']:raise ValueError('Export outside .uexp')
        result=[];cursor=0
        for _ in range(1000):
            if cursor+8>len(payload):raise ValueError('Missing property terminator')
            tag=cursor;name=self.fname(payload,cursor);cursor+=8
            if name=='None':return result
            typ=self.fname(payload,cursor);cursor+=8;size,arr=struct.unpack_from('<ii',payload,cursor);cursor+=8
            meta={}
            if typ=='StructProperty':meta['structName']=self.fname(payload,cursor);cursor+=24
            elif typ=='BoolProperty':meta['boolValue']=bool(payload[cursor]);cursor+=1
            elif typ in ('ByteProperty','EnumProperty'):meta['enumName']=self.fname(payload,cursor);cursor+=8
            elif typ in ('ArrayProperty','SetProperty'):meta['innerType']=self.fname(payload,cursor);cursor+=8
            elif typ=='MapProperty':meta['keyType']=self.fname(payload,cursor);meta['valueType']=self.fname(payload,cursor+8);cursor+=16
            guid=payload[cursor];cursor+=1
            if guid not in (0,1):raise ValueError('Invalid property GUID flag')
            if guid:cursor+=16
            if size<0 or cursor+size>len(payload):raise ValueError('Property outside export')
            row={'name':name,'type':typ,'arrayIndex':arr,'tagOffset':tag,'valueOffset':cursor,'size':size,**meta};raw=payload[cursor:cursor+size];cursor+=size
            if typ=='ObjectProperty' and size==4:
                index=struct.unpack('<i',raw)[0];row.update(packageIndex=index,resolvedObject=self.resolve(index))
            elif typ=='NameProperty' and size==8:row['value']=self.fname(raw,0)
            elif typ=='ArrayProperty' and meta['innerType']=='ObjectProperty' and size>=4:
                count=struct.unpack_from('<i',raw)[0]
                if count<0 or 4+4*count!=size:raise ValueError('Invalid object array size')
                ids=list(struct.unpack_from('<'+str(count)+'i',raw,4));row.update(packageIndices=ids,resolvedObjects=[self.resolve(i) for i in ids])
            elif typ=='StructProperty' and meta['structName'] in ('Vector','Rotator') and size==12:row['value']=list(struct.unpack('<fff',raw))
            result.append(row)
        raise ValueError('Property count limit')

def asset_path(obj):
    return obj.split('.')[0]+'.uasset' if obj and obj.startswith('/Game/') else None

def scan(folder):
    bindings=[];errors=[];examined=[];considered=0;skipped=0
    for path in sorted(folder.rglob('*.uasset')):
        if '/Bluprints/Character/PC/' not in path.as_posix() or '/Weapon/' in path.as_posix():continue
        considered+=1
        try:
            pkg=Package(path);body=next((e for e in pkg.exports if e['name']=='CharacterMesh0'),None);hair=next((e for e in pkg.exports if e['name']=='HairMeshComponent0'),None)
            if body is None or hair is None:skipped+=1;continue
            body_props=pkg.properties(body);hair_props=pkg.properties(hair)
            body_mesh=next((x for x in body_props if x['name']=='SkeletalMesh'),None);hair_mesh=next((x for x in hair_props if x['name']=='SkeletalMesh'),None)
            record={'blueprint':'/Game/'+path.as_posix().split('/X/Content/',1)[1],'sourceFile':str(path),'sourceUassetSha256':hashlib.sha256(pkg.data).hexdigest(),'sourceUexpSha256':hashlib.sha256(pkg.extra).hexdigest(),'bodyComponent':body,'hairComponent':hair,'bodyProperties':body_props,'hairProperties':hair_props}
            examined.append(record)
            if body_mesh and hair_mesh:
                if any(prop.get('packageIndex',0)>=0 or pkg.imports[-prop['packageIndex']-1]['className']!='SkeletalMesh' for prop in (body_mesh,hair_mesh)):
                    continue
                b=asset_path(body_mesh.get('resolvedObject'));h=asset_path(hair_mesh.get('resolvedObject'))
                if b and h:
                    materials=next((x.get('resolvedObjects',[]) for x in hair_props if x['name']=='OverrideMaterials'),[])
                    bindings.append({'bodyAsset':b,'hairAsset':h,'blueprint':record['blueprint'],'component':'HairMeshComponent0','property':'SkeletalMesh','packageIndex':hair_mesh['packageIndex'],'propertyValueOffset':hair_mesh['valueOffset'],'sourceUassetSha256':record['sourceUassetSha256'],'sourceUexpSha256':record['sourceUexpSha256'],'materialOverrides':[asset_path(x) for x in materials],'attachParent':next((x.get('resolvedObject') for x in hair_props if x['name']=='AttachParent'),None),'attachSocketName':next((x.get('value') for x in hair_props if x['name']=='AttachSocketName'),None),'referenceType':'named-blueprint-body-and-hair-SkeletalMesh-properties','sourceCompositionVerified':True,'runtimeOverridesObserved':False})
        except Exception as e:errors.append({'path':str(path),'error':str(e)})
    return {'evidenceType':'ordinary_static_UE4_named_property_scan','scope':str(folder),'savedPackagesConsidered':considered,'skippedWithoutBothComponents':skipped,'examinedBlueprints':len(examined),'bindings':bindings,'blueprints':examined,'errors':errors,'limitations':['Original game was not executed. Static component defaults can be overridden at runtime.','Only named property values explicitly serialized on CharacterMesh0 and HairMeshComponent0, resolving to typed SkeletalMesh imports, establish an automatic association. Inherited values without source bytes remain unresolved.']}

if __name__=='__main__':
    ap=argparse.ArgumentParser();ap.add_argument('--saved',type=pathlib.Path,required=True);ap.add_argument('--out',type=pathlib.Path,required=True);args=ap.parse_args();report=scan(args.saved);args.out.write_text(json.dumps(report,indent=2),encoding='utf-8')
    print(json.dumps({'examinedBlueprints':report['examinedBlueprints'],'bindings':len(report['bindings']),'errors':report['errors'][:5],'staff001':[x for x in report['bindings'] if '/Staff/001/' in x['bodyAsset']]},indent=2))
