"""Independent structural QA for the locally extracted glTF, using standard library only."""
import argparse, hashlib, json, math, pathlib, struct, zipfile

def inspect(model, charpack=None):
    d=json.loads(model.read_text(encoding='utf-8')); base=model.parent
    buffers=[(base/b['uri']).read_bytes() for b in d['buffers']]
    errors=[]; checks={}
    component={5120:('b',1),5121:('B',1),5122:('h',2),5123:('H',2),5125:('I',4),5126:('f',4)}
    widths={'SCALAR':1,'VEC2':2,'VEC3':3,'VEC4':4,'MAT2':4,'MAT3':9,'MAT4':16}
    def read(index):
        a=d['accessors'][index];v=d['bufferViews'][a['bufferView']];fmt,size=component[a['componentType']];n=widths[a['type']]
        stride=v.get('byteStride',size*n);start=v.get('byteOffset',0)+a.get('byteOffset',0);buf=buffers[v['buffer']]
        if a['count'] and start+(a['count']-1)*stride+size*n>v.get('byteOffset',0)+v['byteLength']:
            raise ValueError(f'accessor {index} outside bufferView')
        if a['count'] and start+(a['count']-1)*stride+size*n>len(buf):raise ValueError(f'accessor {index} outside buffer')
        return [struct.unpack_from('<'+fmt*n,buf,start+k*stride) for k in range(a['count'])]
    checks['bufferByteLengthsMatch']=all(len(b)==meta['byteLength'] for b,meta in zip(buffers,d['buffers']))
    finite=True
    for i in range(len(d['accessors'])):
        if not all(math.isfinite(x) for row in read(i) for x in row):finite=False;errors.append(f'nonfinite accessor {i}')
    checks['allAccessorsInBounds']=True;checks['allAccessorNumbersFinite']=finite
    skin_stats=[]
    for i,s in enumerate(d['skins']):
        matrices=read(s['inverseBindMatrices'])
        affine_error=max(abs(row[k]-(1 if k==15 else 0)) for row in matrices for k in (3,7,11,15))
        joint_valid=all(0<=j<len(d['nodes']) for j in s['joints']) and len(matrices)==len(s['joints'])
        skin_stats.append({'skin':i,'joints':len(s['joints']),'matrices':len(matrices),'affineLastRowMaxError':affine_error,'jointReferencesValid':joint_valid})
        if affine_error>1e-5 or not joint_valid:errors.append(f'skin {i} invalid matrices/joints')
    checks['inverseBindMatricesAffine']=all(x['affineLastRowMaxError']<=1e-5 for x in skin_stats)
    checks['allSkinJointReferencesValid']=all(x['jointReferencesValid'] for x in skin_stats)
    mesh_stats=[]
    for node in d['nodes']:
        if 'mesh' not in node:continue
        mesh=d['meshes'][node['mesh']];joint_count=len(d['skins'][node['skin']]['joints']);verts=0;indices=0;weight_error=0;joint_max=0
        for p in mesh['primitives']:
            positions=read(p['attributes']['POSITION']);joints=read(p['attributes']['JOINTS_0']);weights=read(p['attributes']['WEIGHTS_0'])
            verts+=len(positions);inds=read(p['indices']);indices+=len(inds)
            if not(len(positions)==len(joints)==len(weights)):errors.append('attribute counts differ')
            if not all(0<=row[0]<len(positions) for row in inds):errors.append('index outside position accessor')
            joint_max=max(joint_max,max(x for row in joints for x in row))
            weight_error=max(weight_error,max(abs(sum(row)-1) for row in weights))
            if any(x<0 for row in weights for x in row):errors.append('negative skin weight')
        if joint_max>=joint_count or weight_error>1e-4:errors.append('invalid joint index/weight normalization')
        mesh_stats.append({'name':mesh.get('name'),'verticesIncludingSubmeshCopies':verts,'indices':indices,'skinJointCount':joint_count,'maxJointIndex':joint_max,'weightSumMaxError':weight_error})
    manifest=json.loads((base/'manifest.json').read_text(encoding='utf-8'))
    original=json.loads((base.parent.parent/'reports/zzz/fbx-anbi.json').read_text(encoding='utf-8'))
    source_names={n.split('\x00')[0] for n in original['animationNames']}
    animation_names=[a['name'] for a in d['animations']]
    anim_stats=[]
    for a in d['animations']:
        duration=0;ordered=True;valid=True
        for c in a['channels']:
            if not 0<=c['target']['node']<len(d['nodes']):valid=False
            sampler=a['samplers'][c['sampler']];times=[r[0] for r in read(sampler['input'])]
            if times:duration=max(duration,times[-1])
            ordered=ordered and all(x<y for x,y in zip(times,times[1:]))
        if not ordered or not valid:errors.append('animation time/node invalid')
        anim_stats.append({'name':a['name'],'channels':len(a['channels']),'durationSeconds':duration,'strictlyIncreasingSamplerTimes':ordered,'originalFBXClipNamePresent':a['name'] in source_names})
    checks['allClipNamesMatchExtractedOriginalAnimations']=all(x['originalFBXClipNamePresent'] for x in anim_stats)
    checks['manifestClipsExactlyMatchGLTF']=set(x['clip'] for x in manifest['animations'])==set(animation_names)
    checks['meshSetIsFullBodyFaceHair']=set(x['name'] for x in d['meshes'])=={'Anbi_Body','Anbi_Face','Anbi_Hair'}
    checks['allImagesExist']=all((base/x['uri']).is_file() for x in d.get('images',[]))
    checks['declaresRealUnitySource']=manifest['source']['engine']=='unity' and manifest['source']['synthetic'] is False
    package=None
    if charpack:
        with zipfile.ZipFile(charpack) as z:
            names=set(z.namelist()); required={'manifest.json','character.gltf','character.bin'}|{x['uri'] for x in d.get('images',[])}
            package={'path':str(charpack),'bytes':charpack.stat().st_size,'sha256':hashlib.sha256(charpack.read_bytes()).hexdigest(),'requiredFilesPresent':required<=names,'modelMatchesFolder':z.read('character.gltf')==model.read_bytes(),'bufferMatchesFolder':z.read('character.bin')==buffers[0]}
            checks['charpackContentsMatchFolder']=package['requiredFilesPresent'] and package['modelMatchesFolder'] and package['bufferMatchesFolder']
    errors.extend(name for name,passed in checks.items() if not passed)
    return {'status':'pass' if not errors else 'fail','scope':'Static glTF buffers, skin matrix structure, mesh indices/weights, original clip names and archive contents. No visual or runtime playback QA.','model':str(model),'modelSha256':hashlib.sha256(model.read_bytes()).hexdigest(),'bufferSha256':hashlib.sha256(buffers[0]).hexdigest(),'nodes':len(d['nodes']),'accessors':len(d['accessors']),'materials':len(d['materials']),'images':len(d.get('images',[])),'checks':checks,'skins':skin_stats,'meshes':mesh_stats,'animations':anim_stats,'package':package,'errors':errors}

if __name__=='__main__':
    ap=argparse.ArgumentParser();ap.add_argument('model',type=pathlib.Path);ap.add_argument('--charpack',type=pathlib.Path);ap.add_argument('--out',type=pathlib.Path,required=True);args=ap.parse_args()
    r=inspect(args.model,args.charpack);args.out.write_text(json.dumps(r,indent=2),encoding='utf-8');print(json.dumps(r,indent=2));raise SystemExit(0 if r['status']=='pass' else 1)
