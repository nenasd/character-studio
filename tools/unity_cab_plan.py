"""Unity CAB dependency plan from adapter metadata, without asset-body loading.

Names identify reference candidates, not a winning physical copy. Multiple copies
are interchangeable only when the producer proved an identical serialized span.
No game/folder/character policy or implicit built-in exceptions live here.
"""
from collections import defaultdict,deque
import os
import re

class CabPlanError(ValueError):
    def __init__(self,code,reference):
        self.code=code;self.reference=reference
        super().__init__(code+': '+reference)

def cab_key(name):
    return str(name).replace('\\','/').rsplit('/',1)[-1].casefold()

def source_key(path):
    return os.path.normcase(os.path.abspath(path))

def identity(row):
    return (source_key(row['source']),str(int(row.get('offset',0))),cab_key(row['name']))

def equivalent_span(row):
    digest=row.get('sha256','')
    size=row.get('serializedBytes')
    if row.get('sha256Scope')!='serialized-header-file-size' or not re.fullmatch('[a-fA-F0-9]{64}',digest) or not isinstance(size,int) or size<=0:
        return None
    return digest.lower(),size

class CabInventory:
    def __init__(self,records):
        by_name=defaultdict(dict)
        ordered={}
        for row in records:
            key=cab_key(row['name']);physical=identity(row)
            previous=by_name[key].get(physical)
            if previous is not None and previous!=row:
                raise CabPlanError('CONFLICTING_CAB_METADATA',str(row['name']))
            by_name[key][physical]=row
            ordered.setdefault(physical,row)
        self._by_name=by_name
        self._order={key:n for n,key in enumerate(ordered)}

    def resolve(self,source,cab,offset=None,*,include_dependencies=True,extra_cabs=(),builtins=()):
        by_name=self._by_name
        roots=[r for r in by_name.get(cab_key(cab),{}).values() if source_key(r['source'])==source_key(source) and (offset is None or str(int(r.get('offset',0)))==str(int(offset)))]
        if len(roots)!=1:raise CabPlanError('SELECTED_CAB_NOT_UNIQUE',str(cab))
        root=roots[0];chosen={cab_key(cab):root};queue=deque([(cab_key(cab),source)])
        queue.extend((cab_key(name),source) for name in extra_cabs)
        visited=set();selected=[];exemptions=[];builtin_keys={cab_key(n) for n in builtins}
        while queue:
            key,owner=queue.popleft()
            if key in visited:continue
            visited.add(key)
            if key in chosen:
                row=chosen[key]
            else:
                candidates=list(by_name.get(key,{}).values())
                if not candidates:
                    if key in builtin_keys:
                        exemptions.append({'name':key,'basis':'caller-declared-engine-builtin'});continue
                    raise CabPlanError('SOURCE_DEPENDENCY_NOT_INDEXED',key)
                if len(candidates)>1:
                    proofs=[equivalent_span(r) for r in candidates]
                    if any(p is None for p in proofs) or len(set(proofs))!=1:
                        raise CabPlanError('AMBIGUOUS_SOURCE_CAB',key)
                    # Equality is already proved. Prefer a copy in the referencing
                    # physical file, then preserve source inventory order.
                    row=next((r for r in candidates if source_key(r['source'])==source_key(owner)),candidates[0])
                else:row=candidates[0]
                chosen[key]=row
            selected.append(row)
            if include_dependencies:
                queue.extend((cab_key(n),row['source']) for n in row.get('dependencies',[]))
        # Sort only the chosen rows; scanning the installation-sized inventory for
        # every model would repeat work unrelated to this dependency closure.
        sources={}
        for row in sorted(selected,key=lambda r:self._order[identity(r)]):
            key=source_key(row['source'])
            sources.setdefault(key,{'path':row['source'],'offsets':[],'cabs':[]})
            if str(int(row.get('offset',0))) not in sources[key]['offsets']:sources[key]['offsets'].append(str(int(row.get('offset',0))))
            sources[key]['cabs'].append(row['name'])
        return {'cabs':selected,'sources':list(sources.values()),'exemptions':exemptions,'scope':'serialized-CAB-dependencies-not-appearance-completeness'}

def resolve_cab_plan(records,source,cab,offset=None,*,include_dependencies=True,extra_cabs=(),builtins=()):
    return CabInventory(records).resolve(source,cab,offset,include_dependencies=include_dependencies,extra_cabs=extra_cabs,builtins=builtins)
