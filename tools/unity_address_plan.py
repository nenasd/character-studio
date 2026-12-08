"""Original bundle address -> physical object relations, without name joining.

Caller adapters decode the address schema (plain path or hash). This index only
joins actual serialized pointers. Multiple physical targets remain ambiguous;
matching CAB, PathID or serialized-file hash alone cannot erase their variants.
"""
from collections import defaultdict
import os

def _cab(value):return str(value).replace('\\','/').rsplit('/',1)[-1].casefold()
def _source(value):return os.path.normcase(os.path.abspath(value))
def _id(value):
    if not isinstance(value,str) or str(int(value))!=value:raise ValueError('ADDRESS_ID_MUST_BE_CANONICAL_DECIMAL_STRING')
    return value

def physical_object(row):
    return (_source(row['source']),_id(str(row['sourceOffset'])),_cab(row['cab']),_id(row['pathId']))

class AddressInventory:
    def __init__(self,addresses,objects):
        self.addresses=defaultdict(list);self.objects={};self.by_reference=defaultdict(list)
        for obj in objects:
            key=physical_object(obj)
            if key in self.objects:
                if self.objects[key]!=obj:raise ValueError('CONFLICTING_ADDRESS_OBJECT_METADATA')
                continue
            self.objects[key]=obj;self.by_reference[(key[2],key[3])].append(key)
        for row in addresses:
            pointer=row['target'];_id(pointer['pathId'])
            if type(pointer['fileId']) is not int or pointer['fileId']<0:raise ValueError('INVALID_ADDRESS_TARGET_FILE_ID')
            if pointer['fileId']==0 and _cab(pointer['cab'])!=_cab(row['cab']):raise ValueError('LOCAL_ADDRESS_TARGET_CAB_MISMATCH')
            self.addresses[str(row['address'])].append(row)

    def resolve(self,address):
        relations=[];missing=[];selected={}
        rows=self.addresses.get(str(address),[])
        for row in rows:
            pointer=row['target'];reference=(_cab(pointer['cab']),pointer['pathId'])
            if pointer['pathId']=='0':
                missing.append({'addressRecord':row,'reason':'null-address-target'});continue
            if pointer['fileId']==0:
                key=(_source(row['source']),_id(str(row['offset'])),*reference)
                matches=[key] if key in self.objects else []
            else:matches=self.by_reference.get(reference,[])
            if not matches:missing.append({'addressRecord':row,'reason':'target-not-indexed-in-supplied-object-scope'})
            for key in matches:
                obj=self.objects[key];selected[key]=obj
                relations.append({'addressRecord':row,'object':obj,'basis':'serialized-bundle-address-target'})
        status='address-not-indexed' if not rows else 'unresolved-target' if missing else 'unique-physical-target' if len(selected)==1 else 'ambiguous-physical-targets'
        return {'status':status,'address':str(address),'targets':list(selected.values()),'relations':relations,'unresolved':missing,
                'scope':'address-pointer-relations-not-appearance-acceptance','assemblyVerified':False}

def resolve_routed_address(resolution,route,source_paths):
    """Intersect an original address with a separately decoded physical route.

    The format adapter supplies block->source paths. This join never derives a
    winner from filenames, order, mesh names, or equality of CAB/PathID alone.
    """
    if route['pathHash']!=resolution['address']:raise ValueError('NATIVE_ROUTE_ADDRESS_MISMATCH')
    bundle=route['bundle'];allowed={_source(p) for p in source_paths};selected={};relations=[]
    for relation in resolution['relations']:
        row=relation['addressRecord'];obj=relation['object']
        if _source(row['source']) not in allowed or str(row['offset'])!=bundle['offset']:continue
        if row['bundleName']!=bundle['bundleHashName']+'.bundle':continue
        # AddressInventory has already checked the original address PPtr. The
        # native route additionally pins its physical bundle source/segment.
        selected[physical_object(obj)]=obj;relations.append(relation)
    return {'status':'unique-routed-target' if len(selected)==1 else 'ambiguous-routed-targets' if selected else 'routed-target-not-indexed',
        'address':resolution['address'],'route':route,'targets':list(selected.values()),'relations':relations,
        'originalTargets':resolution['targets'],'basis':'serialized-native-route-and-bundle-address',
        'scope':'source-target-binding-not-appearance-acceptance','assemblyVerified':False}
