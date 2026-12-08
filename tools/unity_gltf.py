"""Write upstream AnimeStudio IImported data as glTF, preserving quaternion keys.

The upstream loader, rig reconstruction and ACL decoder remain unmodified.
This bridge avoids FBX Euler conversion and shared-bone aliases.
"""
import bisect
import json
import math
import pathlib
import struct
import sys


def vector(value, components='XYZ'):
    return [float(getattr(value, component)) for component in components]


def export_model(model, output):
    output = pathlib.Path(output)
    output.mkdir(parents=True, exist_ok=True)
    doc = {'asset': {'version': '2.0', 'generator': 'Character Studio AnimeStudio IImported bridge'}, 'scene': 0, 'scenes': [{'nodes': [0]}], 'nodes': [], 'meshes': [], 'skins': [], 'materials': [], 'accessors': [], 'bufferViews': [], 'buffers': []}
    blob = bytearray()
    nodes = {}
    names = set()

    def accessor(rows, kind, component=5126, bounds=False):
        width = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4, 'MAT4': 16}[kind]
        flat = rows if width == 1 else [v for row in rows for v in row]
        if not flat or not all(math.isfinite(v) for v in flat):
            raise ValueError('Empty or non-finite glTF accessor')
        while len(blob) % 4:
            blob.append(0)
        offset = len(blob)
        code = {5126: 'f', 5125: 'I', 5123: 'H'}[component]
        blob.extend(struct.pack('<' + code * len(flat), *flat))
        view = len(doc['bufferViews'])
        doc['bufferViews'].append({'buffer': 0, 'byteOffset': offset, 'byteLength': len(blob) - offset})
        index = len(doc['accessors'])
        item = {'bufferView': view, 'componentType': component, 'count': len(rows), 'type': kind}
        if bounds:
            item['min'] = [min(rows)] if width == 1 else [min(row[i] for row in rows) for i in range(width)]
            item['max'] = [max(rows)] if width == 1 else [max(row[i] for row in rows) for i in range(width)]
        doc['accessors'].append(item)
        return index

    def frame(node):
        index = len(doc['nodes'])
        path = str(node.Path)
        name = str(node.Name)
        if name in names:
            name = path.replace('/', '__')
        names.add(name)
        q = vector(node.LocalRotation, 'XYZW')
        length = math.sqrt(sum(v*v for v in q))
        if length < .00001:
            q = [0, 0, 0, 1]
        else:
            q = [v/length for v in q]
        item = {'name': name, 'translation': vector(node.LocalPosition), 'rotation': q, 'scale': vector(node.LocalScale),
                'extras': {'studioSourceFramePath': path}}
        nodes[path] = index
        doc['nodes'].append(item)
        if node.Count:
            item['children'] = [frame(node[i]) for i in range(node.Count)]
        return index
    frame(model.RootFrame)

    texture_names = {}
    for texture in model.TextureList:
        name = pathlib.Path(str(texture.Name)).name
        (output / name).write_bytes(bytes(texture.Data))
        image = len(doc.setdefault('images', []))
        doc['images'].append({'uri': name})
        texture_names[str(texture.Name)] = len(doc.setdefault('textures', []))
        doc['textures'].append({'source': image})
    material_ids = {}
    for mat in model.MaterialList:
        name = str(mat.Name)
        pbr = {'baseColorFactor': [1, 1, 1, 1], 'metallicFactor': 0, 'roughnessFactor': .8}
        item = {'name': name, 'pbrMetallicRoughness': pbr, 'doubleSided': True}
        # Use the original diffuse texture explicitly; toon shader controls,
        # packed masks and effect textures are not ordinary PBR channels.
        for texture in mat.Textures or []:
            if int(texture.Dest) == 0 and str(texture.Name) in texture_names:
                pbr['baseColorTexture'] = {'index': texture_names[str(texture.Name)]}
                break
        material_ids[name] = len(doc['materials'])
        doc['materials'].append(item)

    morphs = {str(m.Path): m for m in model.MorphList}
    morph_metadata = {}
    for mesh in model.MeshList:
        path = str(mesh.Path)
        if path not in nodes:
            raise ValueError('Mesh frame missing: ' + path)
        node_id = nodes[path]
        verts = list(mesh.VertexList)
        positions = [vector(v.Vertex) for v in verts]
        attributes = {'POSITION': accessor(positions, 'VEC3', bounds=True)}
        if mesh.hasNormal:
            attributes['NORMAL'] = accessor([vector(v.Normal) for v in verts], 'VEC3')
        if mesh.hasUV[0]:
            attributes['TEXCOORD_0'] = accessor([[float(v.UV[0][0]), 1-float(v.UV[0][1])] for v in verts], 'VEC2')
        # Original auxiliary vertex channels (e.g. outline passes read a
        # tangent-space normal from UV1 and per-vertex factors from COLOR).
        # Application-specific semantics keep them out of standard vertex
        # color / normal-map tangent paths, so existing rendering is unchanged.
        # Values are the upstream IImported values without reinterpretation.
        # Optional data: a channel with non-finite source values is omitted for
        # this mesh (reason and count recorded), never repaired or allowed to
        # fail the model conversion.
        source_channels_meta, omitted_channels = {}, {}
        # Fail-soft: any error while adding optional channels restores this
        # mesh's previous attributes (no _SOURCE_*) and records the reason.
        try:
            def optional_channel(key, name, read, kind):
                rows = [read(v) for v in verts]
                bad = sum(1 for row in rows if not all(math.isfinite(x) for x in row))
                if bad:
                    omitted_channels[key] = {'reason': 'non-finite-source-values', 'vertices': bad}
                    return
                attributes[name] = accessor(rows, kind)
                source_channels_meta[key] = name
            if bool(getattr(mesh, 'hasColor', False)):
                optional_channel('color', '_SOURCE_COLOR', lambda v: [float(v.Color.R), float(v.Color.G), float(v.Color.B), float(v.Color.A)], 'VEC4')
            if bool(getattr(mesh, 'hasTangent', False)):
                optional_channel('tangent', '_SOURCE_TANGENT', lambda v: vector(v.Tangent, 'XYZW'), 'VEC4')
            has_uv = list(getattr(mesh, 'hasUV', None) or [])
            if len(has_uv) > 1 and bool(has_uv[1]):
                optional_channel('texcoord1', '_SOURCE_TEXCOORD_1', lambda v: [float(v.UV[1][0]), float(v.UV[1][1])], 'VEC2')
        except Exception as error:
            for name in [k for k in attributes if k.startswith('_SOURCE_')]:
                del attributes[name]
            source_channels_meta = {}
            omitted_channels = {'all': {'reason': 'error', 'detail': str(error)[:300]}}
        bones = list(mesh.BoneList or [])
        if bones:
            joints = []
            for bone in bones:
                bone_path = str(bone.Path) if bone.Path else None
                if bone_path not in nodes:
                    raise ValueError('Skin joint missing: ' + str(bone_path))
                joints.append(nodes[bone_path])
            attributes['JOINTS_0'] = accessor([[int(i) for i in v.BoneIndices] for v in verts], 'VEC4', 5123)
            weights = []
            for v in verts:
                values = [float(w) for w in v.Weights]
                total = sum(values)
                weights.append([w / total for w in values] if total > 1e-8 else [1, 0, 0, 0])
            attributes['WEIGHTS_0'] = accessor(weights, 'VEC4')
            # IImported exposes row-vector bind matrices. glTF stores column-
            # vector matrices; transpose so translation is in slots 12..14.
            matrices = [[float(b.Matrix[(i % 4)*4 + i//4]) for i in range(16)] for b in bones]
            if any(max(abs(m[3]),abs(m[7]),abs(m[11]),abs(m[15]-1))>1e-4 for m in matrices):
                raise ValueError('Skin inverse bind matrix is not affine')
            doc['nodes'][node_id]['skin'] = len(doc['skins'])
            doc['skins'].append({'joints': joints, 'inverseBindMatrices': accessor(matrices, 'MAT4')})
        targets = []
        channel_names, channel_weights, source_channels = [], [], []
        morph = morphs.get(path)
        if morph:
            for channel in morph.Channels:
                if not channel.KeyframeList.Count:
                    continue
                key = channel.KeyframeList[channel.KeyframeList.Count-1]
                values = [[0., 0., 0.] for _ in verts]
                for vertex in key.VertexList:
                    index = int(vertex.Index)
                    absolute = vector(vertex.Vertex.Vertex)
                    values[index] = [value-base for value,base in zip(absolute,positions[index])]
                targets.append({'POSITION': accessor(values, 'VEC3', bounds=True)})
                channel_names.append(str(channel.Name))
                source_weight = float(key.Weight)
                if not math.isfinite(source_weight):
                    raise ValueError('Non-finite source morph weight: ' + path)
                channel_weights.append(source_weight or 100.)
                source_channels.append({'name': str(channel.Name), 'sourceWeight': source_weight,
                                        'normalizationVerified': source_weight != 0})
            morph_metadata[path] = (channel_names, channel_weights)
        primitives = []
        for submesh in mesh.SubmeshList:
            # IImported faces use indices local to this submesh's BaseVertex.
            # All glTF primitives share the complete mesh vertex accessors.
            # Match upstream FbxExporterContext and restore that offset.
            base_vertex = int(submesh.BaseVertex)
            indices = [base_vertex + int(i) for face in submesh.FaceList for i in face.VertexIndices]
            if indices and (min(indices) < 0 or max(indices) >= len(verts)):
                raise ValueError(f'Submesh vertex indices out of bounds at {path}: base={base_vertex}, range={min(indices)}..{max(indices)}, vertices={len(verts)}')
            if not indices:
                continue
            primitive = {'attributes': attributes, 'indices': accessor(indices, 'SCALAR', 5125), 'mode': 4}
            if str(submesh.Material) in material_ids:
                primitive['material'] = material_ids[str(submesh.Material)]
            if targets:
                primitive['targets'] = targets
            primitives.append(primitive)
        item = {'name': path.split('/')[-1], 'primitives': primitives}
        if targets:
            item['weights'] = [0.] * len(targets)
            item['extras'] = {'targetNames': channel_names, 'studioSourceMorphs':
                              {'version': 1, 'sourceFramePath': path, 'channels': source_channels}}
        if omitted_channels:
            print(json.dumps({'stage': 'source-vertex-channels-omitted', 'mesh': path, 'omitted': omitted_channels}, ensure_ascii=False), file=sys.stderr)
        if source_channels_meta or omitted_channels:
            item.setdefault('extras', {})['studioSourceVertexChannels'] = {
                'version': 1, 'attributes': source_channels_meta,
                'values': 'upstream-imported-unreinterpreted', 'uvVFlip': False,
                # Upstream mirrors X for positions, normals and tangent xyz but
                # keeps the source tangent w, so the source bitangent in this
                # space is -cross(N, T) * w (checked against original Mesh arrays).
                'tangentFrame': {'xyz': 'mirrored-with-positions', 'w': 'source', 'bitangent': '-cross(normal,tangent)*w'},
                **({'omitted': omitted_channels} if omitted_channels else {})}
        doc['nodes'][node_id]['mesh'] = len(doc['meshes'])
        doc['meshes'].append(item)

    for animation in model.AnimationList:
        item = {'name': str(animation.Name), 'samplers': [], 'channels': []}
        shape_tracks = {}
        omitted=[]

        def channel(node, kind, times, values, width):
            if not times:
                return
            # Keep the last value at duplicate timestamps, preserving strict
            # increasing input times required by glTF.
            pairs = dict(zip(times, values))
            ts = sorted(pairs)
            sampler = len(item['samplers'])
            item['samplers'].append({'input': accessor(ts, 'SCALAR', bounds=True), 'output': accessor([pairs[t] for t in ts], width), 'interpolation': 'LINEAR'})
            item['channels'].append({'sampler': sampler, 'target': {'node': node, 'path': kind}})

        for track in animation.TrackList:
            path = str(track.Path) if track.Path else None
            if path not in nodes:
                counts={field:len(list(getattr(track,field))) for field in ['Translations','Rotations','Scalings']}
                if any(counts.values()) or track.BlendShape:
                    omitted.append({'path':path,'reason':'source-track-target-not-in-exported-hierarchy','keyCounts':counts})
                continue
            for attr, kind, components in [('Translations', 'translation', 'XYZ'), ('Rotations', 'rotation', 'XYZW'), ('Scalings', 'scale', 'XYZ')]:
                keys = list(getattr(track, attr))
                if keys:
                    values = [vector(k.value, components) for k in keys]
                    if kind == 'rotation':
                        values = [[v / math.sqrt(sum(c*c for c in q)) for v in q] for q in values]
                    channel(nodes[path], kind, [float(k.time) for k in keys], values, 'VEC4' if kind == 'rotation' else 'VEC3')
            if track.BlendShape and path in morph_metadata:
                shape_tracks.setdefault(path, {})[str(track.BlendShape.ChannelName)] = [(float(k.time), float(k.value)) for k in track.BlendShape.Keyframes]
            elif track.BlendShape and track.BlendShape.Keyframes.Count:
                omitted.append({'path':path,'reason':'source-morph-target-not-in-exported-surface','channel':str(track.BlendShape.ChannelName),'keys':int(track.BlendShape.Keyframes.Count)})
        for path, shapes in shape_tracks.items():
            channel_names, weights = morph_metadata[path]
            times = sorted({t for keys in shapes.values() for t, _ in keys})
            flat = []
            for t in times:
                for name, weight in zip(channel_names, weights):
                    keys = shapes.get(name, [])
                    if not keys:
                        flat.append(0.)
                        continue
                    index = bisect.bisect_right([k[0] for k in keys], t)
                    if index == 0:
                        value = keys[0][1]
                    elif index >= len(keys):
                        value = keys[-1][1]
                    else:
                        a, b = keys[index-1], keys[index]
                        value = a[1] + (b[1]-a[1]) * (t-a[0]) / max(b[0]-a[0], 1e-9)
                    flat.append(value/weight)
            if flat:
                index = len(item['samplers'])
                item['samplers'].append({'input': accessor(times, 'SCALAR', bounds=True), 'output': accessor(flat, 'SCALAR'), 'interpolation': 'LINEAR'})
                item['channels'].append({'sampler': index, 'target': {'node': nodes[path], 'path': 'weights'}})
        doc.setdefault('animations', []).append(item)
        if omitted:
            audit=doc.setdefault('extras',{}).setdefault('studioAnimationAudit',{'version':1,'channelCompletenessVerified':False,'animations':[]})
            audit['animations'].append({'index':len(doc['animations'])-1,'name':str(animation.Name),'unconverted':omitted})
    (output / 'character.bin').write_bytes(blob)
    doc['buffers'].append({'uri': 'character.bin', 'byteLength': len(blob)})
    target = output / 'character.gltf'
    target.write_text(json.dumps(doc, ensure_ascii=False, separators=(',', ':')), encoding='utf8')
    return target
