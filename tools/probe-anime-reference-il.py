"""Diagnostic CIL, using the already loaded reader runtime, not a game process.

REA metadata inspection is recorded separately. This reflection-based observation
does not claim source recovery or execution of the inspected methods.
"""
import argparse,hashlib,json,struct
from pathlib import Path
import unity_bridge as bridge
p=argparse.ArgumentParser();p.add_argument('--out',type=Path,required=True);p.add_argument('--type',action='append',dest='types');p.add_argument('--method',action='append',dest='methods');p.add_argument('--summary',action='store_true');p.add_argument('--assembly',choices=['AnimeStudio.dll','AnimeStudio.Utility.dll'],default='AnimeStudio.dll');a=p.parse_args()
clr,handle=bridge.load_runtime()
from System.Reflection import Assembly,BindingFlags
from System.Reflection.Emit import OpCodes
flags=BindingFlags.Public|BindingFlags.NonPublic|BindingFlags.Instance|BindingFlags.Static
asm=Assembly.LoadFrom(str(bridge.VENDOR/a.assembly))
opcodes={int(o.Value)&65535:o for o in (f.GetValue(None) for f in clr.GetClrType(OpCodes).GetFields())}
reports=[]
for t in asm.GetTypes():
    if t.Name not in (a.types or ['PPtr`1','SerializedFile']):continue
    for method in t.GetMethods(flags):
        if method.Name not in (a.methods or ['TryGetAssetsFile','Pick','get_ContainerKey']):continue
        raw=bytes(method.GetMethodBody().GetILAsByteArray());at=0;lines=[]
        while at<len(raw):
            start=at;code=raw[at];at+=1
            if code==254:code=(code<<8)|raw[at];at+=1
            op=opcodes[code];kind=str(op.OperandType);value=None
            if kind=='ShortInlineI':value=struct.unpack_from('<b',raw,at)[0];at+=1
            elif kind=='InlineI':value=struct.unpack_from('<i',raw,at)[0];at+=4
            elif kind=='InlineI8':value=str(struct.unpack_from('<q',raw,at)[0]);at+=8
            elif kind=='ShortInlineR':value=struct.unpack_from('<f',raw,at)[0];at+=4
            elif kind=='InlineR':value=struct.unpack_from('<d',raw,at)[0];at+=8
            elif kind=='InlineSwitch':
                count=struct.unpack_from('<I',raw,at)[0];at+=4
                deltas=struct.unpack_from('<'+'i'*count,raw,at);at+=4*count;value=[at+d for d in deltas]
            elif kind=='ShortInlineVar':value=raw[at];at+=1
            elif kind=='InlineVar':value=struct.unpack_from('<H',raw,at)[0];at+=2
            elif kind=='ShortInlineBrTarget':delta=struct.unpack_from('<b',raw,at)[0];at+=1;value=at+delta
            elif kind=='InlineBrTarget':delta=struct.unpack_from('<i',raw,at)[0];at+=4;value=at+delta
            elif kind in ['InlineField','InlineMethod','InlineType','InlineTok','InlineString','InlineSig']:
                token=struct.unpack_from('<I',raw,at)[0];at+=4
                try:
                    if kind=='InlineString':name=str(method.Module.ResolveString(token))
                    else:name=str(method.Module.ResolveMember(token,t.GetGenericArguments(),method.GetGenericArguments()))
                except Exception:name='unresolved-token'
                value={'token':hex(token),'name':name}
            elif kind=='InlineNone':pass
            else:raise ValueError('Unsupported diagnostic operand: '+kind)
            lines.append({'offset':start,'opcode':str(op.Name),'operand':value})
        reports.append({'type':str(t.FullName),'method':str(method),'metadataToken':hex(method.MetadataToken),'cil':lines})
result={'scope':'reader-runtime reflection and method-body CIL observation; no target game or inspected method execution',
        'sha256':hashlib.sha256((bridge.VENDOR/a.assembly).read_bytes()).hexdigest(),'mvid':str(asm.ManifestModule.ModuleVersionId),'methods':reports}
a.out.parent.mkdir(parents=True,exist_ok=True);a.out.write_text(json.dumps(result,ensure_ascii=False,indent=2),encoding='utf-8')
for item in reports:
    print(item['method'])
    if not a.summary:
        for line in item['cil']:print(line['offset'],line['opcode'],line['operand'])
