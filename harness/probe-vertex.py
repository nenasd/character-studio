"""Bounded diagnostic of serialized vertex bytecode; never runs the game."""
import argparse,base64,json,pathlib,sys,importlib.util
sys.path.insert(0,str(pathlib.Path(__file__).resolve().parents[1]/'tools'))
import unity_shader_snapshot as decoder
from bounded_process import limit_memory
spec=importlib.util.spec_from_file_location('enrich',pathlib.Path(__file__).resolve().parents[1]/'tools/enrich-unity-shaders.py');enrich=importlib.util.module_from_spec(spec);spec.loader.exec_module(enrich)
limit_memory();decoder.MAX_DECODED=96*1024**2
p=argparse.ArgumentParser();p.add_argument('root',type=pathlib.Path);p.add_argument('out',type=pathlib.Path);p.add_argument('--slot',required=True);args=p.parse_args();args.out.mkdir(parents=True,exist_ok=True)
source=json.loads((args.root/'unity-material-source.json').read_text(encoding='utf8'));material=next(m for m in source['materials'] if m['slot']==args.slot);ref=material['shader']['compiledInput'];file=(args.root/ref['file']).resolve()
if not file.is_relative_to(args.root.resolve()) or file.stat().st_size>128*1024**2:raise ValueError('input budget')
doc=json.loads(file.read_text(encoding='utf8'));parsed=enrich.convert(doc['parsed']);packed=base64.b64decode(doc['compressedBlob']);rows=[]
for platform in range(len(doc['platforms'])):
 if 'D3D11' not in str(doc['platforms'][platform]).upper():continue
 sizes=doc['decompressedLengths'][platform]
 if sum(sizes)>decoder.MAX_DECODED:raise ValueError('segment budget')
 segments=[decoder.lz4_block(packed[int(o):int(o)+int(n)],int(s)) for o,n,s in zip(doc['offsets'][platform],doc['compressedLengths'][platform],sizes)]
 import struct,hashlib
 count=struct.unpack_from('<i',segments[0])[0];entries=[struct.unpack_from('<iii',segments[0],4+i*12) for i in range(count)]
 for si,sub in enumerate(parsed.m_SubShaders):
  for pi,rp in enumerate(sub.m_Passes):
   prog=getattr(rp,'progVertex',None)
   if prog is None:continue
   for candidate in prog.m_SubPrograms:
    if not any(s in str(candidate.m_GpuProgramType) for s in ['DX11Vertex','D3D11Vertex']):continue
    offset,length,segment=entries[int(candidate.m_BlobIndex)]
    if segment<0 or segment>=len(segments) or offset<0 or length<0 or offset+length>len(segments[segment]):raise ValueError('program range')
    code,keywords,local=decoder.program_data(bytes(segments[segment][offset:offset+length]));params=candidate.m_Parameters or prog.m_CommonParameters or candidate;bind={'names':{int(v.Value):str(v.Key) for v in rp.m_NameIndices},'parameters':enrich.plain(params)}
    rows.append({'passId':f'{si}/{pi}','pass':rp.m_State.m_Name,'keywords':keywords,'localKeywords':local,'sha256':hashlib.sha256(code).hexdigest(),'code':code,'binding':bind})
summary=[]
for pass_id in dict.fromkeys(r['passId'] for r in rows):
 group=[r for r in rows if r['passId']==pass_id];universe=set(k for r in group for k in r['keywords']+r['localKeywords']);active=set(material['keywords']['values']);matched=[r for r in group if set(r['keywords']+r['localKeywords'])==active&universe];selected=(matched or group)[0];name=pass_id.replace('/','-');(args.out/(name+'.asm.txt')).write_text(decoder.disassemble(selected['code']),encoding='utf8');(args.out/(name+'.binding.json')).write_text(json.dumps({k:v for k,v in selected.items() if k!='code'},indent=2),encoding='utf8');summary.append({'passId':pass_id,'programs':len(group),'baseline':len(matched),'sha256':selected['sha256'],'keywords':selected['keywords'],'localKeywords':selected['localKeywords']})
(args.out/'results.json').write_text(json.dumps({'status':'diagnostic','slot':args.slot,'scope':'Selected representative vertex programs, not all-variant proof','passes':summary},indent=2),encoding='utf8');print(json.dumps(summary))
