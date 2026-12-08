import json,zipfile,struct,math
from pathlib import Path
out=Path(json.loads(Path('reports/zzz/investigation/latest.json').read_text(encoding='utf-8'))['out']);sources=json.loads((out/'original-tracks.json').read_text(encoding='utf-8'));results=[]
for source in sources:
 file={'jufufu':'local-assets/ZZZ-Jufufu-all.charpack','summer':'local-assets/ZZZ-Summer-materials.charpack'}[source['actor']]
 with zipfile.ZipFile(file) as z:
  m=json.loads(z.read('manifest.json'));d=json.loads(z.read(m['model']));buffers=[z.read(b['uri']) for b in d['buffers']]
  def vals(ai):
   a=d['accessors'][ai];v=d['bufferViews'][a['bufferView']];n={'SCALAR':1,'VEC2':2,'VEC3':3,'VEC4':4}[a['type']];start=v.get('byteOffset',0)+a.get('byteOffset',0);step=v.get('byteStride',n*4);return [struct.unpack_from('<'+'f'*n,buffers[v['buffer']],start+i*step) for i in range(a['count'])]
  for ani in source['animations']:
   gltf=next(a for a in d['animations'] if a['name']==ani['clip'])
   for track in ani['tracks']:
    name=track['path'].split('/')[-1];nodeids=[i for i,n in enumerate(d['nodes']) if n.get('name')==name];assert len(nodeids)==1
    for attr,kind in [('Translations','translation'),('Rotations','rotation'),('Scalings','scale')]:
     c=next(c for c in gltf['channels'] if c['target']=={'node':nodeids[0],'path':kind});s=gltf['samplers'][c['sampler']];times=[x[0] for x in vals(s['input'])];values=vals(s['output']);dedup={k['time']:k['value'] for k in track[attr]};expected=sorted(dedup)
     errs=[]
     if times==expected:
      for t,actual in zip(times,values):
       wanted=dedup[t]
       if kind=='rotation':norm=math.sqrt(sum(x*x for x in wanted));wanted=[x/norm for x in wanted]
       errs.append(max(abs(a-b) for a,b in zip(actual,wanted)))
     results.append({'actor':source['actor'],'node':name,'channel':kind,'sourceKeys':len(track[attr]),'serializedKeys':len(times),'timestampsMatch':times==expected,'maxValueError':max(errs) if errs else None})
(out/'original-vs-gltf.json').write_text(json.dumps(results,indent=2),encoding='utf-8');print(json.dumps({'channels':len(results),'timestampsMatch':all(r['timestampsMatch'] for r in results),'maxValueError':max(r['maxValueError'] or 0 for r in results),'mismatches':[r for r in results if not r['timestampsMatch'] or (r['maxValueError'] or 0)>1e-6]},ensure_ascii=True))
