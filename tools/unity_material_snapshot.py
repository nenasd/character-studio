"""Retain selected Unity material properties and exact converter texture IDs.

No shader semantics are inferred here. Custom shader properties remain data.
"""
import json
import math
import pathlib


def identity(obj):
    return {'cab': str(obj.assetsFile.fileName), 'pathId': str(obj.m_PathID)}


def source_materials(model, materials, output):
    from System.Reflection import BindingFlags
    from AnimeStudio import Texture2D
    field = model.GetType().GetField('textureNameDictionary', BindingFlags.NonPublic | BindingFlags.Instance)
    mapping = {} if field is None else {
        (str(p.Key.assetsFile.fileName), str(p.Key.m_PathID)): str(p.Value)
        for p in field.GetValue(model)}
    from unity_shader_snapshot import shader_snapshot, material_keywords
    rows = []
    shaders = {}
    for material in materials:
        shader_result = material.m_Shader.TryGet()
        shader = shader_result[1] if shader_result[0] else None
        parsed = getattr(shader, 'm_ParsedForm', None)
        shader_name = str(getattr(parsed, 'm_Name', '') or getattr(shader, 'Name', '') or '')
        shader_key = (str(shader.assetsFile.fileName), str(shader.m_PathID)) if shader is not None else None
        if shader_key is not None and shader_key not in shaders:
            try:
                shaders[shader_key] = shader_snapshot(shader, output)
            except Exception as error:
                shaders[shader_key] = {'status': 'unavailable', 'reason': str(error)}
        saved = material.m_SavedProperties
        textures = []
        for pair in saved.m_TexEnvs:
            env = pair.Value
            try:
                result = env.m_Texture.TryGet[Texture2D]()
                tex = result[1] if result[0] else None
            except Exception:
                tex = None
            ref = identity(tex) if tex is not None else None
            key = (ref['cab'], ref['pathId']) if ref else None
            textures.append({'parameter': str(pair.Key), 'source': ref,
                             'file': mapping.get(key),
                             'scale': [float(env.m_Scale.X), float(env.m_Scale.Y)],
                             'offset': [float(env.m_Offset.X), float(env.m_Offset.Y)],
                             'width': int(tex.m_Width) if tex is not None else None,
                             'height': int(tex.m_Height) if tex is not None else None,
                             'referencePresent': int(env.m_Texture.m_PathID) != 0,
                             'evidence': 'serialized-pptr-and-converter-identity'})
        floats = {str(p.Key): float(p.Value) for p in saved.m_Floats if math.isfinite(float(p.Value))}
        ints = {str(p.Key): int(p.Value) for p in (saved.m_Ints or [])}
        colors = {str(p.Key): [float(p.Value.R), float(p.Value.G), float(p.Value.B), float(p.Value.A)] for p in saved.m_Colors}
        rows.append({'slot': str(material.Name), 'source': identity(material),
                     'shader': {'name': shader_name, 'source': identity(shader) if shader is not None else None, 'compiled': shaders.get(shader_key)},
                     'keywords': material_keywords(material),
                     'textures': textures, 'floats': floats, 'ints': ints, 'colors': colors})
    snapshot = {'schemaVersion': 1, 'engine': 'unity', 'materials': rows,
                'sourceShaderReproduced': False, 'sceneReproduced': False}
    pathlib.Path(output, 'unity-material-source.json').write_text(json.dumps(snapshot, ensure_ascii=False, indent=2), encoding='utf8')
    return snapshot
