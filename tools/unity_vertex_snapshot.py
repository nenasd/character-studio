"""Bounded, separately cached vertex-stage evidence for source varying proofs."""
import base64,hashlib,json,pathlib,struct,uuid,zlib
import unity_shader_snapshot as shared
VERSION=3
MAX_EVIDENCE=48*1024**2

def vertex_snapshot(shader,output,serialize):
 raw=bytes(shader.GetRawData());digest=hashlib.sha256(raw).hexdigest();target=pathlib.Path(output,'unity-vertices',digest+'.json');cache=pathlib.Path(__file__).resolve().parents[1]/'.cache/unity-vertex-evidence'/f'{VERSION}-{digest}.json'
 if cache.is_file():
  data=cache.read_bytes();wrapper=json.loads(data)
  if wrapper.get('decodedBytes',MAX_EVIDENCE+1)>MAX_EVIDENCE:raise ValueError('Vertex cache budget')
  target.parent.mkdir(parents=True,exist_ok=True);target.write_bytes(data);return {'status':'available','file':'unity-vertices/'+target.name,'sha256':digest,'decoderVersion':VERSION}
 if shader.compressedBlob is None or shader.platformInfos is not None:return {'status':'unavailable','reason':'vertex-container-unsupported'}
 parsed=shader.m_ParsedForm;programs={};bindings={};failures=[];candidate_count=0;assembly_bytes=0;packed=bytes(shader.compressedBlob);assemblies={}
 texture_names={str(p.m_Name) for p in parsed.m_PropInfo.m_Props if 'tex' in str(p.m_Type).lower()}
 for platform in range(len(shader.platforms)):
  if 'D3D11' not in str(shader.platforms[platform]).upper():continue
  sizes=[int(n) for n in shader.decompressedLengths[platform]]
  if sum(sizes)>shared.MAX_DECODED:raise ValueError('Vertex segment budget')
  segments=[shared.lz4_block(packed[int(o):int(o)+int(n)],s) for o,n,s in zip(shader.offsets[platform],shader.compressedLengths[platform],sizes)]
  count=struct.unpack_from('<i',segments[0])[0]
  if not 0<=count<=100000 or 4+count*12>len(segments[0]):raise ValueError('Vertex table bounds')
  entries=[struct.unpack_from('<iii',segments[0],4+i*12) for i in range(count)]
  for si,sub in enumerate(parsed.m_SubShaders):
   for pi,rp in enumerate(sub.m_Passes):
    stage=getattr(rp,'progVertex',None)
    if stage is None:continue
    names={int(p.Value):str(p.Key) for p in rp.m_NameIndices}
    for candidate in stage.m_SubPrograms:
     if not any(s in str(candidate.m_GpuProgramType) for s in ['DX11Vertex','D3D11Vertex']):continue
     candidate_count+=1
     if candidate_count>100000:raise ValueError('Vertex candidate budget')
     try:
      index=int(candidate.m_BlobIndex)
      if not 0<=index<len(entries):raise ValueError('Vertex blob index')
      offset,length,segment=entries[index]
      if not 0<=segment<len(segments) or offset<0 or length<0 or offset+length>len(segments[segment]):raise ValueError('Vertex range')
      raw_program=bytes(segments[segment][offset:offset+length]);code,keywords,local=shared.program_data(raw_program);sha=hashlib.sha256(code).hexdigest()
      if sha not in assemblies:
       assemblies[sha]=shared.disassemble(code);assembly_bytes+=len(assemblies[sha].encode())
       if assembly_bytes>MAX_EVIDENCE:raise ValueError('Vertex assembly budget')
      common=stage.m_CommonParameters;params=shared.program_parameters(raw_program,assemblies[sha],serialize(candidate.m_Parameters or common or candidate),serialize(common) if common else {},names,texture_names)
      bind={'names':names,'parameters':params};binding_id=hashlib.sha256(json.dumps(bind,sort_keys=True).encode()).hexdigest();bindings[binding_id]=bind
      key=sha+':'+binding_id
      if key not in programs:
       programs[key]={'sha256':sha,'binding':binding_id,'assembly':assemblies[sha],'variants':[]}
      programs[key]['variants'].append({'pass':str(rp.m_State.m_Name),'passId':f'{si}/{pi}','keywords':keywords,'localKeywords':local,'blobIndex':index})
     except Exception as error:
      if 'budget' in str(error).lower():raise
      failures.append({'passId':f'{si}/{pi}','blobIndex':int(candidate.m_BlobIndex),'reason':str(error)})
 if not candidate_count:return {'status':'unavailable','reason':'no-supported-vertex-programs'}
 properties={str(p.m_Name):{'type':str(p.m_Type),'default':[float(v) for v in p.m_DefValue],'attributes':[str(a) for a in (getattr(p,'m_Attributes',[]) or [])],'defaultTexture':str(getattr(getattr(p,'m_DefTexture',None),'m_DefaultName',''))} for p in parsed.m_PropInfo.m_Props}
 evidence={'schemaVersion':VERSION,'stage':'vertex','sha256':digest,'shaderSource':{'cab':str(shader.assetsFile.fileName),'pathId':str(shader.m_PathID)},'properties':properties,'bindings':bindings,'programs':list(programs.values()),'candidateCount':candidate_count,'failures':failures,'allCandidatesVisited':True}
 data=json.dumps(evidence,separators=(',',':')).encode()
 if len(data)>MAX_EVIDENCE:raise ValueError('Vertex evidence budget')
 wrapper={'encoding':'zlib-base64','decodedBytes':len(data),'sha256':hashlib.sha256(data).hexdigest(),'payload':base64.b64encode(zlib.compress(data)).decode()};payload=json.dumps(wrapper).encode();cache.parent.mkdir(parents=True,exist_ok=True);pending=cache.with_name(cache.name+'.'+uuid.uuid4().hex+'.pending');pending.write_bytes(payload);pending.replace(cache);target.parent.mkdir(parents=True,exist_ok=True);target.write_bytes(payload)
 return {'status':'available','file':'unity-vertices/'+target.name,'sha256':digest,'decoderVersion':VERSION}
