"""Read binary FBX structure only; never execute the game or FBX scripts."""
import argparse, collections, json, pathlib, struct

def inspect(path):
    data = path.read_bytes()
    if not data.startswith(b'Kaydara FBX Binary  \x00\x1a\x00'):
        raise ValueError('Expected binary FBX')
    version = struct.unpack_from('<I', data, 23)[0]
    wide = version >= 7500
    fmt = '<QQQB' if wide else '<IIIB'
    header = 25 if wide else 13
    counts = collections.Counter()
    mesh_names, animation_names = [], []

    def properties(pos, count):
        result = []
        for _ in range(count):
            t = chr(data[pos]); pos += 1
            if t in 'YCLFDI':
                spec = {'Y':'h','C':'?','L':'q','F':'f','D':'d','I':'i'}[t]
                result.append(struct.unpack_from('<'+spec,data,pos)[0]); pos += struct.calcsize(spec)
            elif t in 'SR':
                n=struct.unpack_from('<I',data,pos)[0];pos+=4
                value=data[pos:pos+n];pos+=n
                result.append(value.decode('utf-8',errors='replace') if t=='S' else None)
            elif t in 'fdilbc':
                _,_,n=struct.unpack_from('<III',data,pos);pos+=12+n;result.append(None)
            else: raise ValueError(f'Unknown FBX property {t!r}')
        return result

    def walk(start, limit, parent=''):
        pos=start
        while pos+header<=limit:
            end,num_props,prop_bytes,name_len=struct.unpack_from(fmt,data,pos)
            if end==0:return
            if end>len(data) or end<=pos:raise ValueError('Invalid FBX record boundary')
            name=data[pos+header:pos+header+name_len].decode()
            props_start=pos+header+name_len
            if parent=='Objects':
                counts[name]+=1
                props=properties(props_start,num_props)
                if name=='Geometry' and len(props)>2 and props[2]=='Mesh':mesh_names.append(props[1])
                if name=='AnimationStack':animation_names.append(props[1])
            children=props_start+prop_bytes
            if children<end:walk(children,end,name)
            pos=end
    walk(27,len(data))
    return {'path':str(path),'bytes':len(data),'fbxVersion':version,'objectCounts':dict(counts),'meshNames':mesh_names,'animationNames':animation_names}

if __name__=='__main__':
    parser=argparse.ArgumentParser();parser.add_argument('fbx',type=pathlib.Path);parser.add_argument('--out',type=pathlib.Path)
    args=parser.parse_args();report=inspect(args.fbx)
    text=json.dumps(report,indent=2,ensure_ascii=True)
    if args.out:args.out.write_text(text,encoding='utf-8')
    print(text[:12000])
