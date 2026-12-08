"""Bridge UModel's real glTF+PSA exports into the engine-neutral viewer format.

Uses UModel's documented export coordinate conventions (ExportGLTF.cpp and
ExportPsk.cpp) and .config missing-track metadata. Does not synthesize motions.
This is extraction glue, not part of the viewer or an original-game shader.
"""
import argparse
import copy
import hashlib
import json
import math
import pathlib
import re
import shutil
import struct


def chunks(data):
    result = {}
    offset = 0
    while offset + 32 <= len(data):
        tag, flags, size, count = struct.unpack_from('<20s3i', data, offset)
        if min(size, count) < 0 or offset + 32 + size * count > len(data):
            raise ValueError('Invalid PSA chunk bounds')
        result[tag.rstrip(b'\0').decode()] = (size, count, offset + 32)
        offset += 32 + size * count
    return result


def import_mesh(source, target, output):
    incoming = json.loads(source.read_text())
    offsets = {key: len(target.setdefault(key, [])) for key in ['buffers', 'bufferViews', 'accessors', 'materials', 'meshes', 'skins']}
    node_map = {}
    names = {n.get('name'): i for i, n in enumerate(target.setdefault('nodes', [])) if n.get('name') and 'mesh' not in n}
    new_nodes = []
    for i, node in enumerate(incoming['nodes']):
        if 'mesh' not in node and node.get('name') in names:
            node_map[i] = names[node['name']]
        else:
            node_map[i] = len(target['nodes']) + len(new_nodes)
            new_nodes.append(i)
    for i in new_nodes:
        n = copy.deepcopy(incoming['nodes'][i])
        if 'children' in n:
            n['children'] = [node_map[c] for c in n['children']]
        if 'mesh' in n:
            n['mesh'] += offsets['meshes']
        if 'skin' in n:
            n['skin'] += offsets['skins']
        target['nodes'].append(n)
    for i, n in enumerate(incoming['nodes']):
        if i not in new_nodes:
            dst = target['nodes'][node_map[i]]
            dst['children'] = sorted(set(dst.get('children', []) + [node_map[c] for c in n.get('children', [])]))
    for i, item in enumerate(incoming.get('buffers', [])):
        filename = f'mesh-{offsets["buffers"] + i}.bin'
        shutil.copyfile(source.parent / item['uri'], output / filename)
        target['buffers'].append({**item, 'uri': filename})
    for item in incoming.get('bufferViews', []):
        target['bufferViews'].append({**item, 'buffer': item['buffer'] + offsets['buffers']})
    for item in incoming.get('accessors', []):
        if 'sparse' in item:
            raise ValueError('Unexpected sparse UModel accessor')
        target['accessors'].append({**item, 'bufferView': item['bufferView'] + offsets['bufferViews']})
    target['materials'].extend(copy.deepcopy(incoming.get('materials', [])))
    for mesh in incoming.get('meshes', []):
        m = copy.deepcopy(mesh)
        for p in m['primitives']:
            p['attributes'] = {k: v + offsets['accessors'] for k, v in p['attributes'].items()}
            if 'indices' in p:
                p['indices'] += offsets['accessors']
            if 'material' in p:
                p['material'] += offsets['materials']
        target['meshes'].append(m)
    for skin in incoming.get('skins', []):
        s = copy.deepcopy(skin)
        s['joints'] = [node_map[j] for j in s['joints']]
        if 'skeleton' in s:
            s['skeleton'] = node_map[s['skeleton']]
        s['inverseBindMatrices'] += offsets['accessors']
        target['skins'].append(s)
    roots = target.setdefault('scenes', [{'nodes': []}])[0]['nodes']
    roots.extend(node_map[i] for i in incoming['scenes'][incoming.get('scene', 0)]['nodes'] if node_map[i] not in roots)


def prepare(exports, output, body=None, hair=None, character_id=None, character_name=None):
    output.mkdir(parents=True, exist_ok=True)
    legacy_default = body is None
    body = body or next(exports.rglob('PC_HF_Class_Bow_002_SKEL.gltf'))
    if legacy_default and hair is None:
        hair = next(exports.rglob('PC_HF_Class_Bow_002_Hair_SKEL.gltf'), None)
    if not body.is_file() or hair is not None and not hair.is_file():
        raise ValueError('Selected body/hair glTF export is missing')
    doc = {'asset': {'version': '2.0', 'generator': 'Character Studio UModel bridge v1'}, 'scene': 0}
    import_mesh(body, doc, output)
    if hair is not None:
        import_mesh(hair, doc, output)
    # Hair is a separate socket-mounted rig in this export, not a second full
    # character skeleton. Attach its local-space mesh/rig to the original head.
    head_node = next((i for i, n in enumerate(doc['nodes']) if n.get('name') in ('Bip001-Head', 'Bip001_Head')), None)
    hair_node = next((i for i, n in enumerate(doc['nodes']) if hair is not None and n.get('name') == hair.stem), None)
    hair_attachment = 'not-present'
    if hair_node is not None and head_node is not None and hair_node in doc['scenes'][0]['nodes']:
        doc['scenes'][0]['nodes'].remove(hair_node)
        doc['nodes'][head_node].setdefault('children', []).append(hair_node)
        hair_attachment = 'original-head-local-space'
    elif hair is not None:
        raise ValueError('Hair rig/head attachment is unresolved for this appearance')
    textures = {f.stem: f for f in exports.rglob('*.png')}
    materials = {f.stem: f for f in exports.rglob('*.mat')}
    texture_ids = {}
    notes = []

    def texture(name):
        if name not in textures:
            return None
        if name not in texture_ids:
            filename = f'textures/{textures[name].name}'
            (output / 'textures').mkdir(exist_ok=True)
            shutil.copyfile(textures[name], output / filename)
            image = len(doc.setdefault('images', []))
            doc['images'].append({'uri': filename})
            texture_ids[name] = len(doc.setdefault('textures', []))
            doc['textures'].append({'source': image})
        return texture_ids[name]

    for material in doc['materials']:
        name = material.get('name', '')
        source = materials.get(name)
        refs = dict(re.findall(r'^([^=\r\n]+)=([^\r\n]+)', source.read_text(), re.M)) if source else {}
        diffuse = refs.get('Diffuse')
        pbr = material['pbrMetallicRoughness'] = {'baseColorFactor': [1, 1, 1, 1], 'metallicFactor': 0, 'roughnessFactor': .65}
        material['doubleSided'] = True
        if 'Eyeout' in name:
            pbr['baseColorFactor'] = [1, 1, 1, 0]
            material['alphaMode'] = 'BLEND'
            notes.append(f'{name}: transparent cornea approximation; original shader not reproduced')
            continue
        if 'Hair_' in name:
            diffuse = refs.get('Opacity')
            pbr['baseColorFactor'] = [.23, .13, .055, 1]
            material['alphaMode'] = 'MASK'
            material['alphaCutoff'] = .4
            notes.append(f'{name}: hair color/alpha approximation; original hair shader not reproduced')
        index = texture(diffuse)
        if index is not None:
            if 'Hair_' in name:
                # UModel's opacity texture stores its mask in RGB rather than
                # alpha. The viewer uses this explicit, app-specific alpha map.
                material['extras'] = {'studioAlphaTexture': index}
            else:
                pbr['baseColorTexture'] = {'index': index}
        else:
            notes.append(f'{name}: diffuse reference unavailable: {diffuse}')

    blob = bytearray()
    anim_buffer = len(doc['buffers'])

    def floats(values, kind):
        while len(blob) % 4:
            blob.append(0)
        offset = len(blob)
        flattened = values if kind == 'SCALAR' else [x for row in values for x in row]
        blob.extend(struct.pack('<' + 'f' * len(flattened), *flattened))
        view = len(doc['bufferViews'])
        doc['bufferViews'].append({'buffer': anim_buffer, 'byteOffset': offset, 'byteLength': len(flattened) * 4})
        index = len(doc['accessors'])
        a = {'bufferView': view, 'componentType': 5126, 'count': len(values), 'type': kind}
        if kind == 'SCALAR':
            a.update(min=[min(values)], max=[max(values)])
        doc['accessors'].append(a)
        return index

    nodes = {n['name']: i for i, n in enumerate(doc['nodes']) if n.get('name')}
    motions = []
    report = []
    for psa in sorted(exports.rglob('*.psa')):
        data = psa.read_bytes()
        cs = chunks(data)
        bone_size, num_bones, bone_offset = cs['BONENAMES']
        bone_names = [data[bone_offset + i * bone_size:bone_offset + i * bone_size + 64].split(b'\0')[0].decode() for i in range(num_bones)]
        info_size, info_count, info_offset = cs['ANIMINFO']
        if info_count != 1:
            raise ValueError('This bridge expects one original clip per PSA')
        seq_name = data[info_offset:info_offset + 64].split(b'\0')[0].decode()
        params = struct.unpack_from('<4i3f3i', data, info_offset + 128)
        total_bones, rate, first, frames = params[0], params[6], params[8], params[9]
        if total_bones != num_bones or frames < 1 or not math.isfinite(rate) or rate <= 0:
            raise ValueError(f'Invalid animation dimensions: {psa}')
        key_size, key_count, key_offset = cs['ANIMKEYS']
        if key_size != 32 or (first + frames) * num_bones > key_count:
            raise ValueError(f'Invalid animation key count: {psa}')
        cfg = psa.with_suffix('.config')
        cfg_text = cfg.read_text() if cfg.exists() else ''
        removes = {int(i): mode for i, mode in re.findall(re.escape(seq_name) + r'\.(\d+)=(all|rot|trans)', cfg_text)}
        input_accessor = floats([i / rate for i in range(frames)], 'SCALAR')
        anim = {'name': seq_name, 'samplers': [], 'channels': []}
        matched = []
        for b, name in enumerate(bone_names):
            if name not in nodes or removes.get(b) == 'all':
                continue
            translations, rotations, scales = [], [], []
            for frame in range(frames):
                key_index = (first + frame) * num_bones + b
                x, y, z, qx, qy, qz, qw, _ = struct.unpack_from('<8f', data, key_offset + key_index * key_size)
                # Undo PSA mirror Y/W; apply glTF Y/Z exchange and root conjugation.
                translations.append([x * .01, z * .01, -y * .01])
                q = [qx, qz, -qy, -qw]
                if b == 0:
                    q[:3] = [-v for v in q[:3]]
                length = math.sqrt(sum(v * v for v in q))
                rotations.append([v / length for v in q])
                if 'SCALEKEYS' in cs and cs['SCALEKEYS'][1] > key_index:
                    ss, _, so = cs['SCALEKEYS']
                    sx, sy, sz, _ = struct.unpack_from('<4f', data, so + key_index * ss)
                    scales.append([sx, sz, sy])
            for kind, values, accessor_kind in [('translation', translations, 'VEC3'), ('rotation', rotations, 'VEC4'), ('scale', scales, 'VEC3')]:
                if not values or kind == 'rotation' and removes.get(b) == 'rot' or kind == 'translation' and removes.get(b) == 'trans':
                    continue
                idx = len(anim['samplers'])
                anim['samplers'].append({'input': input_accessor, 'output': floats(values, accessor_kind), 'interpolation': 'LINEAR'})
                anim['channels'].append({'sampler': idx, 'target': {'node': nodes[name], 'path': kind}})
            matched.append(name)
        if not matched or not anim['channels']:
            raise ValueError(f'Original animation has no matching body bones: {psa}')
        category = 'attack' if 'NormalAtk' in seq_name else 'run' if 'Run' in seq_name else 'idle' if 'Stand' in seq_name else 'walk' if 'Walk' in seq_name else 'emote'
        if category == 'emote' and not re.match(r'^(Greet|Clap|Laugh|Anger|Compliment|Refuse|Weeping|SpecialIdle|Dance)', seq_name, re.I):
            category = 'other'
        labels = {'Greet': '인사', 'Clap': '박수', 'Laugh': '웃기', 'Anger': '분노', 'Compliment': '칭찬', 'Refuse': '거절', 'Weeping': '울기', 'Run': '달리기', 'Run_Fast': '빠른 달리기', 'Stand': '대기', 'Bow_NormalAtk1_Action': '활 평타 · 공격', 'Bow_NormalAtk1_Delay': '활 평타 · 준비', 'Bow_NormalAtk1_Return': '활 평타 · 복귀'}
        anim['name'] = labels.get(seq_name, seq_name)
        clip_index = len(doc.setdefault('animations', []))
        doc['animations'].append(anim)
        motions.append({'id': seq_name, 'name': anim['name'], 'category': category, 'file': 'character.gltf', 'clip': clip_index})
        report.append({'source': str(psa), 'sha256': hashlib.sha256(data).hexdigest(), 'frames': frames, 'fps': rate, 'sourceBones': num_bones, 'mappedBones': len(matched), 'skippedByOriginalConfig': len(removes)})
    (output / 'animations.bin').write_bytes(blob)
    doc['buffers'].append({'uri': 'animations.bin', 'byteLength': len(blob)})
    (output / 'character.gltf').write_text(json.dumps(doc, ensure_ascii=False, separators=(',', ':')), encoding='utf8')
    manifest = {
        'version': 1,
        'character': {'id': character_id or ('PC_HF_Class_Bow_002' if legacy_default else re.sub(r'_SKEL$', '', body.stem)), 'name': character_name or ('HIT2 · 여성 인간 궁수 002' if legacy_default else f'HIT2 · {body.stem}')},
        'source': {'engine': 'unreal', 'game': 'HIT2', 'synthetic': False, 'provenance': f'Local HIT2 PAK -> djhaled UEViewer build 1628 glTF/PSA export -> tools/prepare-hit2.py; source body {body.stem}; materials approximated from exported .mat texture references'},
        'model': 'character.gltf', 'animations': motions,
        'rig': {'secondaryMotionDriver': doc['nodes'][head_node]['name'] if head_node is not None else next(iter(nodes)), 'secondaryBones': [name for name in nodes if name.startswith('Bone_hairBack_C_')]}
    }
    (output / 'manifest.json').write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding='utf8')
    conversion = {'status': 'converted-needs-visual-verification', 'body': str(body), 'hair': str(hair) if hair is not None else None, 'hairAttachment': hair_attachment, 'nodes': len(doc['nodes']), 'meshes': len(doc['meshes']), 'animations': report, 'materialLimitations': notes, 'coordinateReferences': ['https://github.com/gildor2/UEViewer/blob/master/Exporters/ExportGLTF.cpp', 'https://github.com/gildor2/UEViewer/blob/master/Exporters/ExportPsk.cpp'], 'walkVerified': any(m['category'] == 'walk' for m in motions)}
    (output / 'conversion-report.json').write_text(json.dumps(conversion, ensure_ascii=False, indent=2), encoding='utf8')
    print(json.dumps({'output': str(output), 'nodes': len(doc['nodes']), 'animations': len(motions), 'textures': len(texture_ids), 'walk': conversion['walkVerified']}))


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--exports', required=True, type=pathlib.Path)
    parser.add_argument('--output', required=True, type=pathlib.Path)
    parser.add_argument('--body', type=pathlib.Path)
    parser.add_argument('--hair', type=pathlib.Path)
    parser.add_argument('--id', dest='character_id')
    parser.add_argument('--name', dest='character_name')
    a = parser.parse_args()
    prepare(a.exports.resolve(), a.output.resolve(), a.body.resolve() if a.body else None, a.hair.resolve() if a.hair else None, a.character_id, a.character_name)
