"""Bounded UE4.25 cooked Texture2D first-mip evidence, not a general UE parser.

Requires a unique platform FString pixel-format header, consistent dimensions,
FirstMip/count, cooked mip header, known bulk storage flags, payload size and
first-mip dimensions. Unsupported/ambiguous records remain unknown.
"""
import argparse,hashlib,json,pathlib,re,struct

def inspect(uexp):
    b=uexp.read_bytes();found=[]
    for match in re.finditer(rb'PF_[A-Za-z0-9_]+\x00',b):
        i=match.start();n=len(match[0]);fmt=match[0][:-1].decode()
        if i<16 or struct.unpack_from('<i',b,i-4)[0]!=n:continue
        width,height,slices=struct.unpack_from('<iii',b,i-16)
        if width<=0 or height<=0 or slices!=1 or width>32768 or height>32768:continue
        p=i+n
        if p+44>len(b):continue
        first,count,cooked,flags,elements,disk,offset=struct.unpack_from('<iiiiiiq',b,p)
        if not(0<=first<16 and 1<=count<=16 and cooked==1 and elements>0 and disk>0):continue
        # UE4.25 FByteBulkData: int32 flags/count/disk-size, int64 file offset.
        data=p+32;inline=bool(flags&0x40)
        if flags&0x20 or flags&0x2000:continue # unused / 64-bit bulk size unsupported
        if inline:
            if data+disk+12>len(b):continue
            dims=data+disk;payload={'storage':'inline-uexp','offset':data,'bytes':disk}
        elif flags&0x100:
            bulk=uexp.with_suffix('.ubulk')
            if not bulk.exists() or bulk.stat().st_size<disk:continue
            dims=data;payload={'storage':'external-ubulk','file':str(bulk),'bytes':disk,'fileBytes':bulk.stat().st_size,'sha256':hashlib.sha256(bulk.read_bytes()).hexdigest()}
        else:continue
        x,y,z=struct.unpack_from('<iii',b,dims)
        if (x,y,z)!=(max(1,width>>first),max(1,height>>first),1):continue
        expected=((x+3)//4)*((y+3)//4)*(8 if fmt=='PF_DXT1' else 16) if fmt in ('PF_DXT1','PF_DXT3','PF_DXT5','PF_BC5','PF_BC7') else x*y*4 if fmt=='PF_B8G8R8A8' else None
        if expected is None or elements!=expected or disk!=expected:continue
        found.append({'status':'verified-first-stored-mip','declaredSize':[width,height],'firstMip':first,'storedMipCount':count,'availableSize':[x,y],'format':fmt,'bulkFlags':flags,'bulkElementCount':elements,'bulkOffsetHeader':offset,'payload':payload,'uexp':str(uexp),'uexpSHA256':hashlib.sha256(b).hexdigest(),'platformHeaderOffset':i-16})
    return found[0] if len(found)==1 else {'status':'unknown','reason':'unsupported-or-ambiguous-cooked-platform-header','candidates':len(found)}

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('--observations',type=pathlib.Path,required=True);p.add_argument('--raw-root',type=pathlib.Path,required=True);p.add_argument('--report',type=pathlib.Path,required=True);a=p.parse_args()
    obs=json.loads(a.observations.read_text(encoding='utf-8'));report=[]
    for row in obs.get('textures',[]):
        asset=row.get('sourceAsset','');raw=a.raw_root/'UmodelSaved'/pathlib.Path(asset.lstrip('/')).with_suffix('.uexp')
        if not raw.exists():continue
        result=inspect(raw);result['sourceAsset']=asset;report.append(result)
        if result['status']=='verified-first-stored-mip':row['availableSize']=result['availableSize'];row['availableMipEvidence']=result
    a.observations.write_text(json.dumps(obs,indent=2),encoding='utf-8');a.report.write_text(json.dumps(report,indent=2),encoding='utf-8')
    print(json.dumps({'inspected':len(report),'verified':sum(r['status']=='verified-first-stored-mip' for r in report)}))
