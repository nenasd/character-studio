"""Audit the selected actor renderer graph against ModelConverter output.

Expected components come from actual Transform->GameObject->Renderer->Mesh
references, not guessed Body/Face/Hair naming conventions. Runs after upstream
runtime LOD repair and before glTF serialization. No installation writes.
"""
from collections import defaultdict


def resolve(pointer):
    if pointer is None:
        return None
    result = pointer.TryGet()
    return result[1] if result[0] else None


def reference(obj):
    if obj is None:
        return None
    return {'name': str(obj.Name), 'pathId': str(obj.m_PathID),
            'cab': str(obj.assetsFile.fileName),
            'source': str(obj.assetsFile.originalPath)}


def pointer_reference(pointer):
    if pointer is None:
        return None
    return {'fileId': int(pointer.m_FileID), 'pathId': str(pointer.m_PathID)}


def inspect_source_components(actor, excluded_names, excluded_renderers=None):
    # excluded_renderers: {(cab, offset, pathId): reason} from a source plan; identity, never names.
    excluded_renderers = excluded_renderers or {}
    expected, warnings, runtime_dependencies = [], [], []
    root = resolve(actor.m_GameObject)
    if root is None or root.m_Transform is None:
        return [{'rendererPath': None, 'excluded': False, 'mesh': None,
                 'sourceProblem': 'actor_gameobject_or_transform_unresolved'}], warnings, runtime_dependencies
    excluded_names = set(excluded_names)
    visited = set()

    def walk(transform, parent):
        key = (str(transform.assetsFile.fileName), str(transform.m_PathID))
        if key in visited:
            warnings.append('Repeated/cyclic source transform: ' + '/'.join(parent))
            return
        visited.add(key)
        go = resolve(transform.m_GameObject)
        if go is None:
            expected.append({'rendererPath': '/'.join(parent), 'excluded': False,
                             'mesh': None, 'sourceProblem': 'transform_gameobject_unresolved',
                             'transform': reference(transform)})
            return
        current = parent + [str(go.Name)]
        for component_pointer in go.m_Components:
            component = resolve(component_pointer)
            if component is None or str(component.GetType().Name) != 'MonoBehaviour':
                continue
            script = resolve(component.m_Script)
            if script is None:
                continue
            class_name = str(script.m_ClassName)
            if class_name not in ('MonoAttachPoint', 'BoneAdjust') and 'Constraint' not in class_name:
                continue
            runtime_dependencies.append({'gameObjectPath': '/'.join(current), 'gameObject': reference(go),
                                         'component': reference(component), 'componentPointer': pointer_reference(component_pointer),
                                         'script': {'className': class_name, 'namespace': str(script.m_Namespace),
                                                    'assembly': str(script.m_AssemblyName), 'source': reference(script)},
                                         'scriptPointer': pointer_reference(component.m_Script),
                                         'capability': 'unimplemented-custom-attachment',
                                         'verifiedSource': True, 'behaviorReproduced': False,
                                         'serializedTypeTreeAvailable': component.serializedType.m_Type is not None,
                                         'note': 'Source component presence is verified; its game-specific attachment/constraint code and execution order are not evaluated.'})
        for attr in ['m_MeshRenderer', 'm_SkinnedMeshRenderer']:
            renderer = getattr(go, attr, None)
            if renderer is None:
                continue
            kind = str(renderer.GetType().Name)
            mesh_pointer = (renderer.m_Mesh if kind == 'SkinnedMeshRenderer'
                            else getattr(go.m_MeshFilter, 'm_Mesh', None)
                            if go.m_MeshFilter is not None else None)
            mesh = resolve(mesh_pointer)
            renderer_key = (str(renderer.assetsFile.fileName), str(renderer.assetsFile.offset), str(renderer.m_PathID))
            planned_reason = excluded_renderers.get(renderer_key)
            excluded = planned_reason is not None or str(go.Name) in excluded_names or (mesh is not None and str(mesh.Name) in excluded_names)
            materials = list(renderer.m_Materials or [])
            missing_materials = [i for i, p in enumerate(materials) if resolve(p) is None]
            bones = list(renderer.m_Bones or []) if kind == 'SkinnedMeshRenderer' else []
            unresolved_bones = [i for i, p in enumerate(bones) if resolve(p) is None]
            item = {'rendererPath': '/'.join(current), 'rendererName': str(go.Name),
                    'rendererType': kind, 'renderer': reference(renderer),
                    'meshPointer': pointer_reference(mesh_pointer), 'mesh': reference(mesh),
                    'sourceVertexCount': int(mesh.m_VertexCount) if mesh is not None else None,
                    'sourceSubmeshCount': int(mesh.m_SubMeshes.Count) if mesh is not None else None,
                    'sourceSubmeshes': [{'firstVertex': int(sm.firstVertex), 'vertexCount': int(sm.vertexCount), 'indexCount': int(sm.indexCount)} for sm in mesh.m_SubMeshes] if mesh is not None else [],
                    'sourceMaterialSlots': len(materials), 'materials': [reference(resolve(p)) for p in materials], 'unresolvedMaterialSlots': missing_materials,
                    'sourceBoneSlots': len(bones), 'unresolvedBoneSlots': unresolved_bones,
                    'excluded': excluded,
                    'exclusionReason': planned_reason or ('explicit_export_configuration' if excluded else None)}
            if mesh is None:
                item['sourceProblem'] = 'renderer_mesh_pointer_unresolved'
            expected.append(item)
            if missing_materials and not excluded:
                warnings.append(f"Unresolved material slots on {item['rendererPath']}: {missing_materials}")
            if unresolved_bones and not excluded:
                warnings.append(f"Unresolved source bone slots on {item['rendererPath']}: {unresolved_bones}; optimized Avatar hierarchy may reconstruct bones")
        for child_pointer in transform.m_Children:
            child = resolve(child_pointer)
            if child is None:
                expected.append({'rendererPath': '/'.join(current) + '/<unresolved-child>',
                                 'excluded': False, 'mesh': None,
                                 'sourceProblem': 'child_transform_unresolved',
                                 'transformPointer': pointer_reference(child_pointer)})
            else:
                walk(child, current)

    walk(root.m_Transform, [])
    if not bool(actor.m_HasTransformHierarchy):
        warnings.append('Actor uses optimized Avatar hierarchy; this audit checks serialized renderer components, not unreferenced external runtime attachments.')
    warnings.append('Completeness scope is the selected serialized actor subtree; runtime-spawned external attachments and visual/material correctness need separate verification. No standalone Hair mesh is required by naming.')
    if runtime_dependencies:
        warnings.append('Serialized custom attachment/constraint behavior is not evaluated: ' + ', '.join(sorted({d['script']['className'] for d in runtime_dependencies})))
    return expected, warnings, runtime_dependencies


def audit_components(expected, warnings, model, runtime_dependencies=None):
    exported = []
    if model is not None:
        for mesh in model.MeshList:
            weighted_bone_indices = set()
            for vertex in mesh.VertexList:
                if vertex.Weights is not None and vertex.BoneIndices is not None:
                    for index, weight in zip(vertex.BoneIndices, vertex.Weights):
                        if float(weight) > 0:
                            weighted_bone_indices.add(int(index))
            bone_paths = [str(b.Path) for b in mesh.BoneList] if mesh.BoneList is not None else []
            exported.append({'rendererPath': str(mesh.Path),
                             'vertexCount': int(mesh.VertexList.Count),
                             'submeshCount': int(mesh.SubmeshList.Count),
                             'materialNames': [str(s.Material) for s in mesh.SubmeshList],
                             'submeshes': [{'baseVertex': int(sm.BaseVertex), 'faceCount': int(sm.FaceList.Count), 'localIndexMin': min((int(i) for f in sm.FaceList for i in f.VertexIndices), default=None), 'localIndexMax': max((int(i) for f in sm.FaceList for i in f.VertexIndices), default=None)} for sm in mesh.SubmeshList],
                             'weightedBonePaths': [bone_paths[i] for i in sorted(weighted_bone_indices) if 0 <= i < len(bone_paths)],
                             'boneCount': int(mesh.BoneList.Count) if mesh.BoneList is not None else 0})
    missing, used = [], set()
    for item in expected:
        if item.get('excluded'):
            continue
        reason = item.get('sourceProblem')
        found = None
        if not reason:
            p = item['rendererPath']
            found = next((i for i, output in enumerate(exported)
                          if i not in used and (output['rendererPath'] == p or output['rendererPath'].endswith('/' + p))), None)
            if found is None:
                reason = 'resolved_renderer_not_in_export'
            elif exported[found]['vertexCount'] == 0 or exported[found]['submeshCount'] == 0:
                reason = 'exported_component_has_no_geometry'
            else:
                used.add(found)
                if item.get('sourceVertexCount') != exported[found]['vertexCount']:
                    warnings.append(f"Source/export vertex count differs at {p}: {item.get('sourceVertexCount')} -> {exported[found]['vertexCount']}; inspect static batching/submesh selection")
        if reason:
            missing.append({'rendererPath': item.get('rendererPath'), 'renderer': item.get('renderer'),
                            'mesh': item.get('mesh'), 'meshPointer': item.get('meshPointer'), 'reason': reason})
    if not expected:
        missing.append({'rendererPath': None, 'reason': 'no_source_renderer_components_discovered'})
    return {'status': 'incomplete' if missing else 'pass', 'expected': expected,
            'exported': exported, 'missing': missing, 'warnings': warnings,
            'runtimeDependencies': runtime_dependencies or [],
            'runtimeBehaviorStatus': 'unimplemented-custom-attachment' if runtime_dependencies else 'no-tracked-custom-attachment-observed'}
