"""Regression for upstream IImported submesh-local index semantics."""
import json,struct,tempfile
from pathlib import Path
from types import SimpleNamespace as S
from unity_gltf import export_model
class Items(list):
 @property
 def Count(self):return len(self)
def vec(x,y,z):return S(X=x,Y=y,Z=z)
frame=S(Path='actor',Name='actor',LocalRotation=S(X=0,Y=0,Z=0,W=1),LocalPosition=vec(0,0,0),LocalScale=vec(1,1,1),Count=0)
def model(base):
 # The first triangle is a different vertex range. This primitive must select
 # only the final triangle using the upstream base offset, not the first one.
 vertices=[S(Vertex=vec(x,y,z)) for x,y,z in [(100,0,0),(101,0,0),(100,1,0),(0,0,0),(1,0,0),(0,1,0)]]
 mesh=S(Path='actor',VertexList=Items(vertices),hasNormal=False,hasUV=[False],BoneList=[],SubmeshList=Items([S(BaseVertex=base,FaceList=Items([S(VertexIndices=[0,1,2])]),Material='material')]))
 return S(RootFrame=frame,TextureList=[],MaterialList=[],MorphList=[],MeshList=[mesh],AnimationList=[])
with tempfile.TemporaryDirectory(prefix='gltf-indices-',dir=Path(__file__).resolve().parents[1]/'.cache') as temp:
 out=Path(temp);p=export_model(model(3),out);d=json.load(open(p,encoding='utf-8'));primitive=d['meshes'][0]['primitives'][0];a=d['accessors'][primitive['indices']];view=d['bufferViews'][a['bufferView']];blob=(out/'character.bin').read_bytes();indices=struct.unpack_from('<3I',blob,view['byteOffset'])
 assert indices==(3,4,5),indices
 try:export_model(model(99),out)
 except ValueError as e:assert 'out of bounds' in str(e)
 else:raise AssertionError('Invalid submesh offset was accepted')
print('PASS: nonzero BaseVertex selects correct vertex range; invalid range rejected')
