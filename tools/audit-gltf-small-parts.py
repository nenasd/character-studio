"""Read-only stored glTF geometry/material audit; no game-specific repair rules."""
import argparse
import collections
import json
import math
from pathlib import Path
import struct
import zipfile

parser = argparse.ArgumentParser()
parser.add_argument('package')
parser.add_argument('--node', action='append', required=True)
parser.add_argument('--out', required=True)
args = parser.parse_args()
formats = {5120: 'b', 5121: 'B', 5122: 'h', 5123: 'H', 5125: 'I', 5126: 'f'}
widths = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4, 'MAT4': 16}
with zipfile.ZipFile(args.package) as archive:
    gltf = json.loads(archive.read('character.gltf'))
    buffers = {}

    def accessor(index):
        a = gltf['accessors'][index]
        if a.get('sparse') or a.get('normalized'):
            raise ValueError('Sparse/normalized attributes need explicit decoding')
        v = gltf['bufferViews'][a['bufferView']]
        bi = v['buffer']
        if bi not in buffers:
            buffers[bi] = archive.read(gltf['buffers'][bi]['uri'])
        fmt = '<' + formats[a['componentType']] * widths[a['type']]
        size = struct.calcsize(fmt)
        stride = v.get('byteStride', size)
        start = v.get('byteOffset', 0) + a.get('byteOffset', 0)
        return [struct.unpack_from(fmt, buffers[bi], start + i * stride)
                for i in range(a['count'])]

    report = {'package': args.package, 'scope': 'Stored bind-space primitives. '
              'Exact positional triangle duplicates are candidates, not proof of '
              'animated z-fighting; deformation, UV seams, and material roles matter.',
              'nodes': []}
    for name in args.node:
        nodes = [n for n in gltf['nodes'] if n.get('name') == name and 'mesh' in n]
        if len(nodes) != 1:
            raise ValueError(f'Expected one mesh node: {name}')
        row = {'name': name, 'primitives': []}
        for primitive in gltf['meshes'][nodes[0]['mesh']]['primitives']:
            if primitive.get('mode', 4) != 4:
                raise ValueError('Only triangle primitives supported')
            attr = primitive['attributes']
            positions = accessor(attr['POSITION'])
            normals = accessor(attr['NORMAL']) if 'NORMAL' in attr else []
            indices = ([x[0] for x in accessor(primitive['indices'])]
                       if 'indices' in primitive else list(range(len(positions))))
            triangles = collections.Counter()
            degenerate = 0
            for i in range(0, len(indices), 3):
                tri = [positions[j] for j in indices[i:i + 3]]
                if len(tri) != 3:
                    raise ValueError('Incomplete triangle')
                key = tuple(sorted(tri))
                triangles[key] += 1
                if len(set(tri)) < 3:
                    degenerate += 1
            lengths = [math.sqrt(sum(x*x for x in n)) for n in normals]
            material = gltf.get('materials', [])[primitive['material']]
            row['primitives'].append({
                'vertices': len(positions), 'triangles': len(indices)//3,
                'exactDuplicatePositionTriangles': sum(c-1 for c in triangles.values()),
                'repeatedVertexDegenerateTriangles': degenerate,
                'nonfinitePositions': sum(not all(math.isfinite(x) for x in p)
                                          for p in positions),
                'normalLengthRange': [min(lengths), max(lengths)] if lengths else None,
                'nonfiniteNormals': sum(not math.isfinite(x) for x in lengths),
                'nearZeroNormals': sum(x < 1e-6 for x in lengths),
                'material': material})
        report['nodes'].append(row)
    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding='utf-8')
    print(json.dumps({'out': str(out), 'nodes': [{
        'name': r['name'], 'primitives': [{k: v for k, v in p.items() if k != 'material'}
                                        for p in r['primitives']]}
        for r in report['nodes']]}, ensure_ascii=False))
