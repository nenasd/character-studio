"""Original auxiliary vertex channels are kept under application-specific glTF
semantics, unreinterpreted, and absent channels leave the output unchanged."""
import json, struct, tempfile
from pathlib import Path
from types import SimpleNamespace as S
from unity_gltf import export_model

class Items(list):
    @property
    def Count(self): return len(self)

def vec(x, y, z): return S(X=x, Y=y, Z=z)
frame = S(Path='actor', Name='actor', LocalRotation=S(X=0, Y=0, Z=0, W=1), LocalPosition=vec(0, 0, 0), LocalScale=vec(1, 1, 1), Count=0)

def model(with_channels):
    verts = []
    for i, (x, y, z) in enumerate([(0, 0, 0), (1, 0, 0), (0, 1, 0)]):
        verts.append(S(Vertex=vec(x, y, z), Normal=vec(0, 0, 1), UV=[[0.25 * i, 0.1], [-0.5 + 0.25 * i, 0.75]],
                       Tangent=S(X=1, Y=0, Z=0, W=-1), Color=S(R=0.502, G=0.498 + 0.001 * i, B=0.1, A=1.0)))
    mesh = S(Path='actor', VertexList=Items(verts), hasNormal=True, hasUV=[True, with_channels], hasTangent=with_channels,
             hasColor=with_channels, BoneList=[], SubmeshList=Items([S(BaseVertex=0, FaceList=Items([S(VertexIndices=[0, 1, 2])]), Material='m')]))
    return S(RootFrame=frame, TextureList=[], MaterialList=[], MorphList=[], MeshList=[mesh], AnimationList=[])

def read(out, d, index):
    a = d['accessors'][index]; view = d['bufferViews'][a['bufferView']]; width = {'VEC2': 2, 'VEC4': 4}[a['type']]
    blob = (out / 'character.bin').read_bytes()
    flat = struct.unpack_from('<%df' % (a['count'] * width), blob, view['byteOffset'])
    return [list(flat[i * width:(i + 1) * width]) for i in range(a['count'])]

with tempfile.TemporaryDirectory(prefix='gltf-source-channels-', dir=Path(__file__).resolve().parents[1] / '.cache') as temp:
    out = Path(temp)
    d = json.load(open(export_model(model(True), out), encoding='utf-8'))
    attrs = d['meshes'][0]['primitives'][0]['attributes']
    for standard in ['COLOR_0', 'TANGENT', 'TEXCOORD_1']:
        assert standard not in attrs, standard + ' must not be emitted (would change existing rendering)'
    close = lambda a, b: all(abs(x - y) < 1e-6 for x, y in zip(a, b))
    assert all(close(r, [0.502, 0.498 + 0.001 * i, 0.1, 1.0]) for i, r in enumerate(read(out, d, attrs['_SOURCE_COLOR'])))
    assert all(close(r, [1, 0, 0, -1]) for r in read(out, d, attrs['_SOURCE_TANGENT']))
    assert all(close(r, [-0.5 + 0.25 * i, 0.75]) for i, r in enumerate(read(out, d, attrs['_SOURCE_TEXCOORD_1']))), 'UV1 must not be V-flipped'
    assert all(close(r, [0.25 * i, 0.9]) for i, r in enumerate(read(out, d, attrs['TEXCOORD_0']))), 'UV0 convention unchanged'
    meta = d['meshes'][0]['extras']['studioSourceVertexChannels']
    assert meta['attributes'] == {'color': '_SOURCE_COLOR', 'tangent': '_SOURCE_TANGENT', 'texcoord1': '_SOURCE_TEXCOORD_1'} and meta['uvVFlip'] is False
    assert meta['tangentFrame'] == {'xyz': 'mirrored-with-positions', 'w': 'source', 'bitangent': '-cross(normal,tangent)*w'}
with tempfile.TemporaryDirectory(prefix='gltf-source-channels-', dir=Path(__file__).resolve().parents[1] / '.cache') as temp:
    out = Path(temp)
    d = json.load(open(export_model(model(False), out), encoding='utf-8'))
    assert set(d['meshes'][0]['primitives'][0]['attributes']) == {'POSITION', 'NORMAL', 'TEXCOORD_0'}
    assert 'extras' not in d['meshes'][0], 'meshes without auxiliary channels keep their previous output'
with tempfile.TemporaryDirectory(prefix='gltf-source-channels-', dir=Path(__file__).resolve().parents[1] / '.cache') as temp:
    out = Path(temp); broken = model(True)
    broken.MeshList[0].VertexList[1].UV[1] = [float('nan'), 0.5]
    d = json.load(open(export_model(broken, out), encoding='utf-8'))
    attrs = d['meshes'][0]['primitives'][0]['attributes']
    assert '_SOURCE_TEXCOORD_1' not in attrs and '_SOURCE_COLOR' in attrs and '_SOURCE_TANGENT' in attrs, 'only the non-finite channel is omitted'
    meta = d['meshes'][0]['extras']['studioSourceVertexChannels']
    assert meta['omitted'] == {'texcoord1': {'reason': 'non-finite-source-values', 'vertices': 1}} and 'texcoord1' not in meta['attributes']
with tempfile.TemporaryDirectory(prefix='gltf-source-channels-', dir=Path(__file__).resolve().parents[1] / '.cache') as temp:
    out = Path(temp); broken = model(True)
    del broken.MeshList[0].VertexList[2].Color  # unexpected upstream shape
    d = json.load(open(export_model(broken, out), encoding='utf-8'))
    attrs = d['meshes'][0]['primitives'][0]['attributes']
    assert set(attrs) == {'POSITION', 'NORMAL', 'TEXCOORD_0'}, 'any error reverts this mesh to the previous attribute set'
    meta = d['meshes'][0]['extras']['studioSourceVertexChannels']
    assert meta['attributes'] == {} and meta['omitted']['all']['reason'] == 'error'
print('PASS: source COLOR/TANGENT/UV1 kept under application semantics; absent channels leave output unchanged; non-finite channel omitted without failing export')
