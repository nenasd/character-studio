"""Bounded serialized configuration fields, with verified schema boundaries.

These primitives do not infer field semantics or choose meshes. An adapter must
identify its component schema before interpreting an ordered string array.
"""
import struct

def mono_payload_offset(data,owner,script,name):
    """Unity 2019 little-endian stripped MonoBehaviour header, or no proof."""
    data=bytes(data)
    if len(data)<32:return None
    try:
        if struct.unpack_from('<iq',data,0)!=(owner['fileId'],int(owner['pathId'])):return None
        if struct.unpack_from('<iq',data,16)!=(script['fileId'],int(script['pathId'])):return None
        length=struct.unpack_from('<i',data,28)[0];raw=name.encode('utf-8')
        if length!=len(raw) or length<0 or 32+length>len(data) or data[32:32+length]!=raw:return None
        offset=(32+length+3)&~3
        return offset if offset<=len(data) else None
    except (KeyError,TypeError,ValueError,struct.error):return None

def aligned_string_array(data,offset,*,max_count=64,max_string_bytes=8192):
    data=bytes(data)
    if type(offset) is not int or offset<0 or offset+4>len(data):raise ValueError('CONFIG_ARRAY_BOUNDARY_INVALID')
    count=struct.unpack_from('<i',data,offset)[0];at=offset+4
    if count<0 or count>max_count:raise ValueError('CONFIG_ARRAY_COUNT_INVALID')
    entries=[]
    for index in range(count):
        if at+4>len(data):raise ValueError('CONFIG_STRING_TRUNCATED')
        size=struct.unpack_from('<i',data,at)[0];at+=4
        if size<0 or size>max_string_bytes or at+size>len(data):raise ValueError('CONFIG_STRING_SIZE_INVALID')
        try:value=data[at:at+size].decode('utf-8',errors='strict')
        except UnicodeDecodeError as error:raise ValueError('CONFIG_STRING_UTF8_INVALID') from error
        entries.append({'index':index,'offset':at,'value':value});at=(at+size+3)&~3
        if at>len(data):raise ValueError('CONFIG_STRING_ALIGNMENT_TRUNCATED')
    return {'entries':entries,'endOffset':at}
