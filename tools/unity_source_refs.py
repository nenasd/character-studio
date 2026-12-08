"""Resolve selected renderers by serialized PPtr identity, never mesh name.

The loader must receive all source block seeds first. A plain Mesh and a
SeparateMesh follow the same native pointer path. Retry only a nonzero original
external reference against the final loaded CAB snapshot; never substitute a
similarly named mesh or attach a null reference by filename.
"""
from unity_asset_paths import length_prefixed_asset_paths
from unity_components import resolve, reference, pointer_reference


def resolve_renderer_mesh_references(actor, manager):
    root = resolve(actor.m_GameObject)
    entries, visited = [], set()
    cache_refreshed = False
    if root is None or root.m_Transform is None:
        return {'policy': 'serialized-pptr-identity', 'resolved': 0, 'unresolved': 1,
                'entries': [], 'error': 'actor_transform_unresolved', 'nameBasedAssignments': 0, 'unverifiedAliases': [], 'warnings': ['Actor transform could not be resolved']}
    queue = [(root.m_Transform, [])]
    while queue:
        transform, parent = queue.pop()
        key = (str(transform.assetsFile.fileName), str(transform.m_PathID))
        if key in visited:
            continue
        visited.add(key)
        go = resolve(transform.m_GameObject)
        if go is None:
            continue
        path = parent + [str(go.Name)]
        queue.extend((child, path) for p in transform.m_Children if (child := resolve(p)) is not None)
        for attribute in ('m_MeshRenderer', 'm_SkinnedMeshRenderer'):
            renderer = getattr(go, attribute, None)
            if renderer is None:
                continue
            kind = str(renderer.GetType().Name)
            owner = renderer if kind == 'SkinnedMeshRenderer' else go.m_MeshFilter
            pointer = getattr(owner, 'm_Mesh', None) if owner is not None else None
            original = pointer_reference(pointer)
            pointer_file = owner.assetsFile if owner is not None else None
            if pointer is not None:
                from System.Reflection import BindingFlags
                field = pointer.GetType().GetField('assetsFile', BindingFlags.NonPublic | BindingFlags.Instance)
                if field is not None:
                    pointer_file = field.GetValue(pointer)
            lod_path = None
            lod_paths = []
            for component_pointer in go.m_Components:
                component = resolve(component_pointer)
                if component is not None and str(component.GetType().Name) == 'MonoBehaviour':
                    script = resolve(component.m_Script)
                    if script is not None and str(script.m_ClassName) == 'NapLodController':
                        paths = [p for p in length_prefixed_asset_paths(component.GetRawData()) if p['path'].lower().endswith('.mesh')]
                        lod_paths.extend(paths)
                        if paths:
                            lod_path = paths[0]['path']
            external_cab = None
            if pointer is not None and owner is not None:
                file_id = int(pointer.m_FileID)
                if file_id == 0:
                    external_cab = str(pointer_file.fileName)
                elif 0 < file_id <= int(pointer_file.m_Externals.Count):
                    external_cab = str(pointer_file.m_Externals[file_id - 1].fileName)
            mesh = resolve(pointer)
            mode = 'native-serialized-reference' if mesh is not None else 'unresolved-original-reference'
            if mesh is None and pointer is not None and int(pointer.m_PathID) != 0 and int(pointer.m_FileID) > 0:
                # PPtr may cache an unavailable CAB before all explicit seeds
                # have loaded. A fresh PPtr retains the original FileID/PathID.
                from AnimeStudio import Mesh
                if not cache_refreshed:
                    from System.Reflection import BindingFlags
                    cache_field = manager.GetType().GetField('assetsFileIndexCache', BindingFlags.NonPublic | BindingFlags.Public | BindingFlags.Instance)
                    if cache_field is not None:
                        cache_field.GetValue(manager).Clear()
                        cache_refreshed = True
                fresh = pointer.Cast[Mesh]()
                candidate = resolve(fresh)
                if candidate is not None and str(candidate.m_PathID) == original['pathId'] and str(candidate.assetsFile.fileName).lower() == str(external_cab).lower():
                    pointer.Set(candidate)
                    mesh = candidate
                    mode = 'refreshed-original-external-reference'
            if mesh is not None and str(mesh.GetType().Name) != 'Mesh':
                raise ValueError('Renderer Mesh pointer resolved to an unexpected object type')
            pointer_replaced_by_loader = pointer_file is not None and owner is not None and pointer_file != owner.assetsFile
            if mesh is not None and (pointer_replaced_by_loader or (external_cab and str(mesh.assetsFile.fileName).lower() != external_cab.lower())):
                # Upstream runtime-LOD restoration can add an explicit Mesh
                # object alias to a serialized file. Preserve and disclose it.
                mode = 'upstream-explicit-mesh-alias'
            container_path = None
            container_linked = False
            if mesh is not None and hasattr(manager, 'ContainerLinkedAssets'):
                container_linked = bool(manager.ContainerLinkedAssets.Contains(mesh))
                found_path = manager.ResolvedAssetPaths.TryGetValue(mesh)
                if found_path[0]:
                    container_path = str(found_path[1])
            path_agrees = bool(lod_path and container_path and lod_path.lower() == container_path.lower())
            if container_linked and path_agrees:
                mode = 'source-nap-lod-container-reference'
            entries.append({'rendererPath': '/'.join(path), 'renderer': reference(renderer),
                            'serializedPointer': original, 'pointerStage': 'after-upstream-source-lod-resolution', 'pointerOwnerCab': str(pointer_file.fileName) if pointer_file is not None else None, 'serializedTargetCab': external_cab, 'sourceLodAssetPath': lod_path, 'sourceLodAssetPaths': lod_paths, 'resolvedContainerAssetPath': container_path, 'sourceLodContainerMatch': path_agrees and container_linked,
                            'resolution': mode, 'resolvedMesh': reference(mesh),
                            'meshNaming': ('separate-mesh' if str(mesh.Name).startswith('SeparateMesh_') else 'plain') if mesh is not None else None})
    unverified_aliases = [{'rendererPath': e['rendererPath'], 'pointer': e['serializedPointer'], 'resolvedMesh': e['resolvedMesh'], 'reason': 'upstream-mesh-alias-without-matching-source-lod-container-path'} for e in entries if e['resolution'] == 'upstream-explicit-mesh-alias' and not e['sourceLodContainerMatch']]
    warnings = ['Source Mesh alias lacks verified source LOD container path: ' + e['rendererPath'] for e in unverified_aliases]
    return {'policy': 'serialized-pptr-identity', 'unverifiedAliases': unverified_aliases, 'warnings': warnings, 'resolved': sum(e['resolvedMesh'] is not None for e in entries),
            'unresolved': sum(e['resolvedMesh'] is None for e in entries), 'entries': entries,
            'nameBasedAssignments': 0, 'externalCabCacheRefreshed': cache_refreshed}
