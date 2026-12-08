"""Pre-deserialization object selection by class and complete physical identity.

Headers and source content proofs remain available. This policy controls object
body decoding, not which bytes are read for container/hash verification.
"""
from unity_cab_plan import source_key
import re

def _integer_identity(value):
    if isinstance(value,bool) or not (isinstance(value,int) or isinstance(value,str) and re.fullmatch(r'-?[0-9]+',value)):
        raise ValueError('BODY_OBJECT_INTEGER_IDENTITY_REQUIRED')
    return str(int(value))

def body_identity(source,offset,cab,path_id):
    if not isinstance(cab,str) or not cab:raise ValueError('BODY_OBJECT_CAB_REQUIRED')
    return source_key(source),_integer_identity(offset),cab,_integer_identity(path_id)

class BodySelection:
    def __init__(self,class_ids=None,objects_by_class=None):
        self.classes=None if class_ids is None else frozenset(int(c) for c in class_ids)
        self.objects={};self.seen={};self.decoded={};self.deferred={};self.decoded_bytes={};self.deferred_bytes={}
        for kind,rows in (objects_by_class or {}).items():
            kind=int(kind)
            if self.classes is not None and kind not in self.classes:raise ValueError('BODY_OBJECT_CLASS_NOT_REQUESTED')
            values=[body_identity(*r) for r in rows]
            if len(set(values))!=len(values):raise ValueError('DUPLICATE_BODY_OBJECT_REQUEST')
            self.objects[kind]=frozenset(values);self.seen[kind]=set()

    def keep(self,kind,physical,path_id,byte_size=0):
        kind=int(kind);size=int(byte_size)
        if size<0:raise ValueError('BODY_OBJECT_SIZE_INVALID')
        selected=self.classes is None or kind in self.classes
        if selected and kind in self.objects:
            key=body_identity(*physical,path_id)
            selected=key in self.objects[kind]
            if selected:
                if key in self.seen[kind]:raise ValueError('BODY_OBJECT_HEADER_AMBIGUOUS')
                self.seen[kind].add(key)
        counts=self.decoded if selected else self.deferred;counts[kind]=counts.get(kind,0)+1
        sizes=self.decoded_bytes if selected else self.deferred_bytes;sizes[kind]=sizes.get(kind,0)+size
        return selected

    def finish(self):
        for kind,wanted in self.objects.items():
            if wanted!=self.seen[kind]:raise ValueError('REQUESTED_BODY_OBJECT_NOT_IN_SELECTED_HEADERS')
        return {'version':1,'scope':'serialized-object-body-decoding-not-container-io',
                'filteredClasses':sorted(self.objects),'requestedObjects':sum(len(v) for v in self.objects.values()),
                'decodedByClass':{str(k):v for k,v in sorted(self.decoded.items())},
                'deferredByClass':{str(k):v for k,v in sorted(self.deferred.items())},
                'decodedBytesByClass':{str(k):v for k,v in sorted(self.decoded_bytes.items())},
                'deferredBytesByClass':{str(k):v for k,v in sorted(self.deferred_bytes.items())}}
