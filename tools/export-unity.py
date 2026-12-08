"""Extract an explicitly configured Unity character with upstream converters.

Configuration: files[], optional cabMap, animatorName, optional animatorPathID,
optional clipNames[], meshBindings {renderer GameObject name: Mesh name}, output.
Original source files are never written. See unity_bridge.py for prerequisites.
"""
import argparse
import hashlib
import json
import os
import pathlib
import re
import shutil
import subprocess
import sys
import uuid
import unity_bridge as bridge
from unity_components import inspect_source_components, audit_components
from unity_texture_quality import inspect_texture_quality
from unity_source_refs import resolve_renderer_mesh_references


def native_host():
    # Native DLLs loaded by another extraction cannot be overwritten on Windows.
    # Publish a complete content-addressed host atomically, then treat it as
    # immutable. Concurrent first runs build separate staging folders; only one
    # publishes and the others reuse that exact completed runtime.
    inherited = os.environ.get('CHARACTER_STUDIO_NATIVE_HOST')
    if inherited and pathlib.Path(sys.executable).parent.resolve() == pathlib.Path(inherited).resolve():
        return
    python_dir = pathlib.Path(sys.executable).parent
    sources = [(pathlib.Path(sys.executable), pathlib.Path(sys.executable).name)]
    sources += [(p, p.name) for p in python_dir.glob('python*.dll')]
    sources += [(p, 'bin/' + p.name) for p in bridge.VENDOR.glob('*.dll')]
    for name in ['x64', 'x86']:
        if (bridge.VENDOR / name).is_dir():
            sources += [(p, 'bin/' + p.relative_to(bridge.VENDOR).as_posix())
                        for p in (bridge.VENDOR / name).rglob('*') if p.is_file()]
    records = []
    for source, relative in sorted(sources, key=lambda pair: pair[1]):
        records.append({'path': relative, 'sha256': hashlib.sha256(source.read_bytes()).hexdigest()})
    signature = hashlib.sha256(json.dumps(records, sort_keys=True).encode()).hexdigest()
    cache = bridge.ROOT / '.cache/unity-host-v2'
    cache.mkdir(parents=True, exist_ok=True)
    host = cache / signature[:24]
    marker = host / '.complete.json'
    if not marker.is_file():
        staging = cache / ('.initializing-' + uuid.uuid4().hex)
        staging.mkdir()
        try:
            for source, relative in sources:
                target = staging / relative
                target.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(source, target)
            (staging / '.complete.json').write_text(json.dumps({'signature': signature, 'files': records}), encoding='utf8')
            try:
                staging.rename(host)
            except OSError:
                # Another process can win publication, but an incomplete host
                # never counts as usable and is never patched while in use.
                if not marker.is_file():
                    raise
        finally:
            if staging.exists():
                if not staging.resolve().is_relative_to(cache.resolve()):
                    raise RuntimeError('Native host staging cleanup escaped its cache')
                shutil.rmtree(staging)
    if json.loads(marker.read_text(encoding='utf8')).get('signature') != signature:
        raise RuntimeError('Native host cache signature mismatch; refusing to overwrite a loaded runtime')
    environment = dict(os.environ, PYTHONHOME=str(python_dir), PYTHONDONTWRITEBYTECODE='1',
                       CHARACTER_STUDIO_NATIVE_HOST=str(host))
    raise SystemExit(subprocess.run([str(host / pathlib.Path(sys.executable).name), *sys.argv], env=environment).returncode)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--config', type=pathlib.Path)
    parser.add_argument('--native-probe', action='store_true')
    args = parser.parse_args()
    if not args.config and not args.native_probe:
        parser.error('--config or --native-probe is required')
    native_host()
    clr, native_directory = bridge.load_runtime()
    clr.AddReference(str(bridge.VENDOR / 'AnimeStudio.FBXWrapper.dll'))
    from System import Array
    from AnimeStudio import AnimationClip, ModelConverter, ModelExporter, Fbx, Quaternion
    if args.native_probe:
        value = Fbx.QuaternionToEuler(Quaternion(0, 0, 0, 1))
        print(json.dumps({'nativeFBXLoaded': True, 'identityEuler': [float(value.X), float(value.Y), float(value.Z)]}))
        return
    config = json.loads(args.config.read_text(encoding='utf8'))
    include_motions=config.get('includeMotions',True)
    if not isinstance(include_motions,bool) or not include_motions and config.get('clipNames'):
        raise ValueError('Model-only export cannot request animation clips')
    source_selection = None
    if config.get('sourcePlan') is not None:
        if config.get('readerProfile') != 'ZZZ':
            raise ValueError('Explicit supported reader profile is required')
        if config.get('cabMap') or config.get('meshBindings') or config.get('excludeMeshNames'):
            raise ValueError('Reference-selected export cannot use legacy dependency/mesh overrides')
        planned_files = [pathlib.Path(r['path']).resolve() for r in config['sourcePlan']['sources']]
        if planned_files != [pathlib.Path(f).resolve() for f in config['files']]:
            raise ValueError('Source plan does not match configured physical inputs')
        from AnimeStudio import GameManager, GameType
        if config['sourcePlan'].get('bundleRoutes'):
            from anime_planned_load import load_native_source_plan
            manager, source_selection = load_native_source_plan(config['sourcePlan'], GameManager.GetGame(GameType.ZZZ),include_motions=include_motions)
        else:
            from anime_selected_assets import load_selected_assets
            manager, source_selection = load_selected_assets(config['sourcePlan'], GameManager.GetGame(GameType.ZZZ))
    else:
        manager = bridge.load_assets(config['files'], config.get('cabMap'))
    objects = bridge.all_objects(manager)
    animators = [o for o in objects if str(o.GetType().Name) == 'Animator' and str(o.Name) == config['animatorName']]
    if 'animatorPathID' in config:
        animators = [o for o in animators if int(o.m_PathID) == int(config['animatorPathID'])]
    if 'animatorCab' in config:
        animators = [o for o in animators if str(o.assetsFile.fileName) == config['animatorCab']]
    if 'animatorSource' in config:
        animators = [o for o in animators if pathlib.Path(str(o.assetsFile.originalPath)).resolve()==pathlib.Path(config['animatorSource']).resolve()]
    if 'animatorSourceOffset' in config:
        animators = [o for o in animators if str(o.assetsFile.offset)==str(config['animatorSourceOffset'])]
    if config.get('sourcePlan') is None and len(animators) > 1 and len({(str(o.assetsFile.fileName), int(o.m_PathID)) for o in animators}) == 1:
        # Identical CABs may be embedded in several source blocks. Prefer the
        # explicitly supplied actor block; never combine different identities.
        preferred = [o for o in animators if pathlib.Path(str(o.assetsFile.originalPath)).resolve() == pathlib.Path(config['files'][0]).resolve()]
        animators = (preferred or animators)[:1]
    if len(animators) != 1:
        raise ValueError(f'Expected one animator, found {len(animators)}. Specify animatorPathID.')
    actor = animators[0]
    print('Resolved actor:', str(actor.Name), flush=True)
    meshes = {str(o.Name): o for o in objects if str(o.GetType().Name) == 'Mesh'}
    repaired = []
    for obj in objects:
        if str(obj.GetType().Name) != 'SkinnedMeshRenderer':
            continue
        result = obj.m_GameObject.TryGet()
        if not result[0]:
            continue
        name = str(result[1].Name)
        mesh_name = config.get('meshBindings', {}).get(name)
        if mesh_name:
            if mesh_name not in meshes:
                raise ValueError(f'Replacement mesh not loaded: {mesh_name}')
            obj.m_Mesh.Set(meshes[mesh_name])
            repaired.append({'renderer': name, 'mesh': mesh_name})
    mesh_reference_resolution = resolve_renderer_mesh_references(actor, manager)
    planned_proxies = (config.get('sourcePlan') or {}).get('distanceProxyRenderers') or {'renderers': []}
    excluded_renderers = {(r['cab'], str(r['offset']), str(r['pathId'])): 'source-distance-lod-proxy' for r in planned_proxies['renderers']}
    source_components, component_warnings, runtime_dependencies = inspect_source_components(actor, config.get('excludeMeshNames', []), excluded_renderers)
    matched = {(c['renderer']['cab'], c['renderer']['pathId']) for c in source_components if c.get('exclusionReason') == 'source-distance-lod-proxy'}
    if len(matched) != len(excluded_renderers):
        raise ValueError('PLANNED_DISTANCE_PROXY_RENDERER_NOT_IN_ACTOR')
    component_warnings.extend(mesh_reference_resolution.get('warnings', []))
    output = pathlib.Path(config['output']).resolve()
    output.mkdir(parents=True, exist_ok=True)
    unresolved_components = [c for c in source_components if c.get('sourceProblem') and not c.get('excluded')]
    if unresolved_components:
        audit = audit_components(source_components, component_warnings, None, runtime_dependencies)
        (output / 'export-report.json').write_text(json.dumps({'status': 'incomplete-source-components', 'meshReferenceResolution': mesh_reference_resolution, 'animator': str(actor.Name), 'componentAudit': audit}, ensure_ascii=False, indent=2), encoding='utf8')
        raise ValueError(f'Component audit: {len(unresolved_components)} unresolved actor renderer/hierarchy references; see export-report.json')
    candidates = [o for o in objects if str(o.GetType().Name) == 'AnimationClip']
    requested = set(config.get('clipNames', []))
    include_motions = config.get('includeMotions', True)
    if not isinstance(include_motions, bool) or not include_motions and requested:
        raise ValueError('Model-only export cannot request animation clips')
    clips = []
    seen_clips = set()
    for obj in candidates:
        if str(obj.Name) in requested and str(obj.Name) not in seen_clips:
            clips.append(obj)
            seen_clips.add(str(obj.Name))
    missing = requested - {str(o.Name) for o in clips}
    if missing:
        raise ValueError(f'Requested original clips were not loaded: {sorted(missing)}')
    options = bridge.model_options(manager.Game, collect_animations=include_motions and not bool(requested), materials=True)
    options.exportAnimations = include_motions
    print('Converting selected meshes and', len(clips), 'original clips', flush=True)
    model = ModelConverter(actor, options, Array[AnimationClip](clips)) if requested else ModelConverter(actor, options)
    if not include_motions and model.AnimationList.Count:
        raise ValueError('Model-only converter unexpectedly collected animations')
    excluded=[]
    proxy_paths = [c['rendererPath'] for c in source_components if c.get('exclusionReason') == 'source-distance-lod-proxy']
    for mesh in list(model.MeshList):
        path = str(mesh.Path)
        if path.split('/')[-1] in config.get('excludeMeshNames', []) or any(path == p or path.endswith('/' + p) for p in proxy_paths):
            excluded.append(path)
            model.MeshList.Remove(mesh)
    if len([p for p in excluded if any(p == q or p.endswith('/' + q) for q in proxy_paths)]) != len(proxy_paths):
        raise ValueError('PLANNED_DISTANCE_PROXY_MESH_NOT_CONVERTED')
    component_audit = audit_components(source_components, component_warnings, model, runtime_dependencies)
    component_audit['referenceResolution'] = mesh_reference_resolution
    if component_audit['status'] != 'pass':
        (output / 'export-report.json').write_text(json.dumps({'status': 'incomplete-export-components', 'meshReferenceResolution': mesh_reference_resolution, 'animator': str(actor.Name), 'componentAudit': component_audit}, ensure_ascii=False, indent=2), encoding='utf8')
        raise ValueError(f"Component audit: {len(component_audit['missing'])} actor components absent from export; see export-report.json")
    if not model.MeshList.Count:
        raise ValueError('Animator has no resolved mesh. Restore runtime LOD references before export.')
    print('Converted', model.MeshList.Count, 'meshes /', model.AnimationList.Count, 'clips', flush=True)
    output = pathlib.Path(config['output']).resolve()
    output.mkdir(parents=True, exist_ok=True)
    export = Fbx.ExportOptions()
    export.eulerFilter = True
    export.filterPrecision = .25
    export.exportAllNodes = True
    export.exportSkins = True
    export.exportAnimations = include_motions
    export.exportBlendShape = True
    export.castToBone = False
    export.boneSize = 1
    export.scaleFactor = 1
    export.fbxVersion = 3
    export.fbxFormat = 0
    if config.get('format') == 'gltf':
        from unity_gltf import export_model
        target = export_model(model, output)
        from unity_material_snapshot import source_materials
        source_materials(model, options.materials, output)
    else:
        target = output / 'character.fbx'
        ModelExporter.ExportFbx(str(target), model, export)
    upstream = 'LegionInstaller/AnimeStudioUltimate v1.7.0; unmodified managed loader, ModelConverter and ACL decoder reused; ' + ('Character Studio IImported-to-glTF bridge' if config.get('format') == 'gltf' else 'upstream ModelExporter FBX writer')
    texture_quality = inspect_texture_quality(model, output)
    lower_lod_alternatives = []
    selected_mesh_quality = []
    for component in source_components:
        if component.get('excluded') or not component.get('mesh'):
            continue
        mesh_name = component['mesh']['name']
        full_name = re.sub(r'_LOD(?:00)?[1-9][0-9]*$', '', mesh_name, flags=re.I)
        lower_lod = full_name != mesh_name
        if lower_lod and full_name in meshes and int(meshes[full_name].m_VertexCount) > int(component.get('sourceVertexCount') or 0):
            lower_lod_alternatives.append({'selected': mesh_name, 'higherDetailAvailable': full_name})
        selected_mesh_quality.append({'rendererPath': component['rendererPath'], 'mesh': component['mesh'], 'vertices': component.get('sourceVertexCount'), 'namedLod': int(re.search(r'_LOD(?:00)?([0-9]+)$', mesh_name, re.I).group(1)) if lower_lod else 0, 'levelInference': 'asset-name-and-source-renderer-reference'})
    mesh_quality = {'policy': 'prefer-full-detail-source-components; exclude-explicit-LOD1/LOD2/LOD3-proxies', 'selected': selected_mesh_quality, 'knownHigherDetailAlternatives': lower_lod_alternatives, 'globalInstalledMaximumVerified': False}
    quality_code = 'QUALITY_DOWNSCALE_DETECTED' if texture_quality['checks']['downscaleDetected'] else 'QUALITY_LOWER_LOD_SELECTED' if lower_lod_alternatives else None
    report = {'status': 'quality-policy-failed' if quality_code else 'exported-needs-viewer-verification', 'animator': str(actor.Name), 'pathID': str(actor.m_PathID), 'sourceFiles': config['files'], 'cabMap': config.get('cabMap'), 'meshReferenceResolution': mesh_reference_resolution, 'textureQuality': texture_quality, 'meshQuality': mesh_quality, 'qualityPolicy': {'id': 'highest-available-selected-source', 'version': 1, 'textureDownscalingAllowed': False, 'knownLowerLodSubstitutionAllowed': False, 'gameShaderFidelityVerified': False}, 'code': quality_code, 'componentAudit': component_audit, 'restoredMeshBindings': repaired, 'excludedHelperMeshes': excluded, 'meshes': int(model.MeshList.Count), 'textures': int(model.TextureList.Count), 'materials': int(model.MaterialList.Count), 'animations': [{'name': str(a.Name), 'tracks': int(a.TrackList.Count), 'sampleRate': float(a.SampleRate)} for a in model.AnimationList], 'output': str(target), 'upstream': upstream}
    report['sourceSelection'] = source_selection
    report['distanceProxyRenderers'] = {'evidence': planned_proxies.get('evidence'), 'excludedRendererPaths': proxy_paths}
    report['motionsDeferred'] = not include_motions
    (output / 'export-report.json').write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding='utf8')
    if quality_code:
        raise ValueError(f'{quality_code}: source quality policy rejected this export; see export-report.json')
    print(json.dumps(report, ensure_ascii=True))
    manager.Clear()


if __name__ == '__main__':
    main()
