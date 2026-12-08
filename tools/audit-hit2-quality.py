"""Audit known geometry/texture downscaling without claiming unobserved source quality.

Only reads assets and writes the requested JSON report. Missing original top-mip
evidence produces warning/unknown, never a 'passed' highest-quality assertion.
"""
import argparse, hashlib, json, pathlib, re, struct

def png_size(path):
    b=path.read_bytes()
    if b[:8]!=b'\x89PNG\r\n\x1a\n' or b[12:16]!=b'IHDR':raise ValueError(f'Invalid PNG: {path}')
    return list(struct.unpack_from('>II',b,16))

def digest(path):return hashlib.sha256(path.read_bytes()).hexdigest()

def audit(prepared,exports,observations=None):
    failures=[];warnings=[]
    manifest=json.loads((prepared/'manifest.json').read_text(encoding='utf-8'))
    if not manifest['model'].endswith('.gltf'):raise ValueError('Expected the HIT2 glTF bridge output')
    model=json.loads((prepared/manifest['model']).read_text(encoding='utf-8'))
    conversion_path=prepared/'conversion-report.json';conversion=json.loads(conversion_path.read_text(encoding='utf-8')) if conversion_path.exists() else {}
    observations=observations or exports/'quality-source-observations.json'
    obs=json.loads(observations.read_text(encoding='utf-8')) if observations.exists() else {'textures':[]}
    source_dumps={};source_path_dumps={}
    for row in obs.get('textures',[]):
        p=pathlib.Path(row['sourceDump']);p=p if p.is_absolute() else observations.parent/p
        if not p.exists():warnings.append(f'Missing source dump: {row.get("name")}');continue
        raw=p.read_text(encoding='utf-8-sig')
        try:raw=json.loads(raw).get('output',raw)
        except json.JSONDecodeError:pass
        raw=raw.replace('\r','')
        text=raw.split('Object info:')[-1]
        name=re.search(r'ObjectName:\s*(\S+)',text)
        width=re.search(r'^\s*SizeX\s*=\s*(\d+)',text,re.M);height=re.search(r'^\s*SizeY\s*=\s*(\d+)',text,re.M)
        if not(name and width and height) or name.group(1)!=row.get('name') or not re.search(r'ClassName:\s*Texture2D\b',text) or min(int(width.group(1)),int(height.group(1)))<=0:
            warnings.append(f'Unrecognized or mismatched Texture2D source dump: {row.get("name")}');continue
        proof={'size':[int(width.group(1)),int(height.group(1))],'evidence':str(p),'sha256':digest(p),'sourceAsset':row.get('sourceAsset'),'availableSize':row.get('availableSize'),'availableMipEvidence':row.get('availableMipEvidence'),'scope':'Declared cooked platform dimensions; FirstMip may strip higher levels. Source-art authoring quality is not established'}
        source_dumps.setdefault(name.group(1),[]).append(proof)
        if row.get('exportedPNG'):source_path_dumps[str(pathlib.Path(row['exportedPNG']).resolve())]=proof
    def source_proof(p):
        exact=source_path_dumps.get(str(p.resolve()))
        candidates=source_dumps.get(p.stem,[])
        return exact or (candidates[0] if len(candidates)==1 else None)
    source_pngs={}
    for p in exports.rglob('*.png'):source_pngs.setdefault(p.name,[]).append(p)
    textures=[]
    for image in model.get('images',[]):
        p=prepared/image['uri'];row={'image':image['uri'],'highestAvailableStatus':'unknown'}
        if not p.exists():failures.append('Missing image '+image['uri']);textures.append(row);continue
        if p.suffix.lower()!='.png':warnings.append('Non-PNG image not audited '+image['uri']);textures.append(row);continue
        row['preparedSize']=png_size(p);matches=source_pngs.get(p.name,[])
        if not matches:warnings.append('No matching exported PNG '+p.name)
        else:
            equal=[s for s in matches if digest(s)==digest(p)]
            source=equal[0] if equal else matches[0];row['exportedSourcePNG']=str(source);row['exportedSourceSize']=png_size(source);row['bytesPreserved']=bool(equal)
            if row['preparedSize']!=row['exportedSourceSize']:failures.append('PNG resized after UModel export: '+p.name)
            if not equal:warnings.append('PNG bytes changed after UModel export: '+p.name)
        proof=source_proof(source) if matches else None
        if proof:
            row['originalCookedTexture']=proof
            available=proof.get('availableSize')
            if available and any(a<b for a,b in zip(row['preparedSize'],available)):
                row['highestAvailableStatus']='failed';failures.append('Output below observed original Texture2D dimensions: '+p.name)
            elif available and row['preparedSize']==available:
                row['highestAvailableStatus']='verified-at-observed-cooked-dimensions'
                if available!=proof['size']:warnings.append('Higher declared mip levels stripped from cooked source: '+p.name)
            elif row['preparedSize']==proof['size']:
                row['highestAvailableStatus']='verified-at-observed-cooked-dimensions'
            else:warnings.append('Declared/source output dimensions differ without available-mip proof: '+p.name)
        else:warnings.append('Original top-resolution evidence unavailable: '+p.name)
        textures.append(row)
    exported_textures=[]
    for candidates in source_pngs.values():
        for p in candidates:
            row={'exportedPNG':str(p),'size':png_size(p),'highestAvailableStatus':'unknown'};proof=source_proof(p)
            if proof:
                row['originalCookedTexture']=proof
                available=proof.get('availableSize')
                if available and any(a<b for a,b in zip(row['size'],available)):
                    row['highestAvailableStatus']='failed';failures.append('Export below observed original Texture2D dimensions: '+str(p))
                elif available and row['size']==available:
                    row['highestAvailableStatus']='verified-at-observed-cooked-dimensions'
                    if available!=proof['size']:warnings.append('Higher declared mip levels stripped from cooked source: '+str(p))
                elif row['size']==proof['size']:row['highestAvailableStatus']='verified-at-observed-cooked-dimensions'
                else:warnings.append('Export differs from declared dimensions without available-mip proof: '+str(p))
            else:warnings.append('Exported PNG original top-resolution evidence unavailable: '+str(p))
            preserved=prepared/'source-assets'/'textures'/p.relative_to(exports)
            row['preservedSourceCopy']=str(preserved) if preserved.exists() else None
            row['sourceCopyBytesPreserved']=preserved.exists() and digest(preserved)==digest(p)
            if preserved.exists() and not row['sourceCopyBytesPreserved']:failures.append('Preserved source PNG bytes changed: '+str(p))
            exported_textures.append(row)
    geometry=[]
    selected=[conversion.get('body'),conversion.get('hair')]
    for source in filter(None,selected):
        source=pathlib.Path(source);row={'source':str(source),'lodPolicyStatus':'unknown','bufferBytesPreserved':False}
        if not source.exists():warnings.append('Original exported glTF unavailable: '+str(source));geometry.append(row);continue
        if re.search(r'_Lod[1-9]\d*$',source.stem,re.I):failures.append('Selected a lower LOD export: '+source.name);row['lodPolicyStatus']='failed'
        else:row['lodPolicyStatus']='UModel-base-export-LOD0-by-verified-exporter-policy'
        doc=json.loads(source.read_text(encoding='utf-8'));row['meshes']=len(doc.get('meshes',[]));row['bufferMatches']=[]
        if not row['meshes'] or not doc.get('buffers'):failures.append('Source geometry missing meshes or buffers: '+str(source))
        for buf in doc.get('buffers',[]):
            original=source.parent/buf['uri'];sha=digest(original)
            matches=[b['uri'] for b in model.get('buffers',[]) if (prepared/b['uri']).exists() and digest(prepared/b['uri'])==sha]
            row['bufferMatches'].append({'original':str(original),'preparedBuffers':matches,'sha256':sha})
            if not matches:failures.append('Exported geometry buffer changed or absent: '+original.name)
        row['bufferBytesPreserved']=all(x['preparedBuffers'] for x in row['bufferMatches']);geometry.append(row)
    if not geometry:warnings.append('No source body/hair glTF lineage supplied by conversion report')
    all_texture_tops=bool(textures) and all(x['highestAvailableStatus']=='verified-at-observed-cooked-dimensions' for x in textures+exported_textures)
    status='failed' if failures else 'warning' if warnings or not all_texture_tops else 'passed'
    return {'status':status,'highestAvailableQualityVerified':status=='passed','scope':'Read-only preservation gate for extracted LOD0 geometry and observed cooked texture dimensions. Does not certify original shaders, physics, authoring SourceArt or game-native rendering.','input':str(prepared),'exports':str(exports),'geometry':geometry,'textures':textures,'exportedTextures':exported_textures,'allReferencedTextureTopDimensionsVerified':bool(textures) and all(x['highestAvailableStatus']=='verified-at-observed-cooked-dimensions' for x in textures),'allExportedTextureTopDimensionsVerified':all_texture_tops,'failures':failures,'warnings':warnings,'sourcePolicyReferences':['https://github.com/djhaled/UEViewer/blob/release-addi/Exporters/ExportGLTF.cpp','https://github.com/djhaled/UEViewer/blob/release-addi/Exporters/ExportTexture.cpp','https://github.com/djhaled/UEViewer/blob/release-addi/Unreal/UnrealMaterial/UnTexture3.cpp'],'rendererLimitations':['Hair color/alpha and cornea use app approximations; original Unreal material shader graph is not reproduced.','Not all original texture channels are necessarily bound in the simplified viewer materials.','Secondary motion is not original game physics reconstruction.','Installed cooked assets cannot restore authoring SourceArt or higher detail omitted by the shipped build.']}

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('--input',type=pathlib.Path,required=True);p.add_argument('--exports',type=pathlib.Path,required=True);p.add_argument('--report',type=pathlib.Path,required=True);p.add_argument('--source-observations',type=pathlib.Path);a=p.parse_args()
    try:r=audit(a.input.resolve(),a.exports.resolve(),a.source_observations.resolve() if a.source_observations else None)
    except Exception as e:r={'status':'failed','highestAvailableQualityVerified':False,'failures':[str(e)],'warnings':[]}
    a.report.parent.mkdir(parents=True,exist_ok=True);a.report.write_text(json.dumps(r,indent=2),encoding='utf-8')
    print(json.dumps({'status':r['status'],'highestAvailableQualityVerified':r['highestAvailableQualityVerified'],'failures':len(r['failures']),'warnings':len(r['warnings']),'report':str(a.report)}));raise SystemExit(1 if r['status']=='failed' else 0)
