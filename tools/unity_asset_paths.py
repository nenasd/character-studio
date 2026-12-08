"""Recover exact length-prefixed asset path strings from configuration bytes.

This recognizes serialized strings, not field meanings, LOD order or bindings.
Callers must independently prove the source component and target relationship.
"""
import re,struct

_PATH=re.compile(rb'(?:Assets|Packages)[^\x00\r\n]*?\.(?:mesh|mat|prefab|asset)',re.I)

def length_prefixed_asset_paths(data):
    data=bytes(data);paths=[]
    for match in _PATH.finditer(data):
        offset=match.start();raw=match.group()
        if offset<4 or struct.unpack_from('<i',data,offset-4)[0]!=len(raw):continue
        try:value=raw.decode('utf-8',errors='strict')
        except UnicodeDecodeError:continue
        paths.append({'offset':offset,'path':value,'evidence':'exact-length-prefixed-path-only'})
    return paths
