"""File membership in a publisher's base/current resource lists.

This schema adapter interprets relative remoteName/fileSize/isPatch records. The
caller supplies proven roots and revision linkage; no game names or directory
priorities live here. Membership is not a content-hash or assembly proof.
"""
import hashlib,json,ntpath,os
from pathlib import Path

class ResourceManifestError(ValueError):pass

def _key(path):return os.path.normcase(str(Path(path).resolve()))

def _relative(value):
    if not isinstance(value,str) or not value or ':' in value or ntpath.isabs(value):raise ResourceManifestError('INVALID_RESOURCE_RELATIVE_PATH')
    parts=value.replace('\\','/').split('/')
    if any(p in ['', '.', '..'] for p in parts):raise ResourceManifestError('INVALID_RESOURCE_RELATIVE_PATH')
    return '/'.join(parts)

def _read(path):
    raw=Path(path).read_bytes();data=json.loads(raw.decode('utf-8-sig'))
    if not isinstance(data,dict) or not isinstance(data.get('files'),list):raise ResourceManifestError('RESOURCE_FILE_LIST_SCHEMA_UNSUPPORTED')
    records={}
    for row in data['files']:
        if not isinstance(row,dict):raise ResourceManifestError('INVALID_RESOURCE_FILE_RECORD')
        name=_relative(row.get('remoteName'));size=row.get('fileSize')
        if type(size) is not int or size<0 or type(row.get('isPatch')) is not bool:raise ResourceManifestError('INVALID_RESOURCE_FILE_RECORD')
        if name in records and records[name]!=row:raise ResourceManifestError('CONFLICTING_RESOURCE_FILE_RECORD')
        records[name]=row
    return records,hashlib.sha256(raw).hexdigest()

class ResourceFileSet:
    def __init__(self,base_manifest,current_manifest,base_root,overlay_root,*,base_revision,overlay_base_revision):
        if not base_revision or str(base_revision)!=str(overlay_base_revision):raise ResourceManifestError('RESOURCE_BASE_REVISION_MISMATCH')
        self.base_root=Path(base_root).resolve();self.overlay_root=Path(overlay_root).resolve()
        if self.base_root==self.overlay_root:raise ResourceManifestError('RESOURCE_ROOTS_NOT_DISTINCT')
        self.base,self.base_sha=_read(base_manifest);self.current,self.current_sha=_read(current_manifest)
        self.current_paths={};self.base_paths={};self._classified={}
        def target(root,name):
            path=(root/name).resolve()
            if not path.is_relative_to(root):raise ResourceManifestError('RESOURCE_PATH_ESCAPES_ROOT')
            return _key(path)
        for name,row in self.base.items():
            if row['isPatch']:raise ResourceManifestError('BASE_RESOURCE_RECORD_USES_OVERLAY')
            self.base_paths[target(self.base_root,name)]=row
        for name,row in self.current.items():
            self.current_paths[target(self.overlay_root if row['isPatch'] else self.base_root,name)]=row
        self.evidence={'schema':'relative-remoteName-fileSize-isPatch','baseManifestSha256':self.base_sha,'currentManifestSha256':self.current_sha,
            'baseRevision':str(base_revision),'baseRecords':len(self.base),'currentRecords':len(self.current),'contentHashVerified':False,'assemblyVerified':False}

    def classify(self,source):
        source=str(source)
        if source in self._classified:return self._classified[source]
        key=_key(source);row=self.current_paths.get(key)
        if row is not None:
            file=Path(source)
            status='current-file-missing' if not file.is_file() else 'active' if file.stat().st_size==row['fileSize'] else 'current-size-mismatch'
            result={'status':status,'relativePath':row['remoteName'],'declaredBytes':row['fileSize'],'declaredHash':row.get('md5'),'contentHashVerified':False}
        elif key in self.base_paths:result={'status':'superseded-base-record','relativePath':self.base_paths[key]['remoteName']}
        else:result={'status':'unlisted','reason':'No membership proof in this resource-list namespace'}
        self._classified[source]=result;return result

    def eligible_cabs(self,records):
        # Unlisted files may belong to another legitimate namespace. Retain them
        # as unknown; only explicit contrary membership/size evidence excludes.
        return [r for r in records if self.classify(r['source'])['status'] in ['active','unlisted']]

    def current_source(self,name):
        name=_relative(name);row=self.current.get(name)
        if row is None:raise ResourceManifestError('CURRENT_RESOURCE_NOT_LISTED: '+name)
        source=(self.overlay_root if row['isPatch'] else self.base_root)/name
        if self.classify(source)['status']!='active':raise ResourceManifestError('CURRENT_RESOURCE_NOT_READABLE: '+name)
        return str(source.resolve())
