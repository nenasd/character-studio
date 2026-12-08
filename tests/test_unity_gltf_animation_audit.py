import json,sys,tempfile,unittest
from pathlib import Path
from types import SimpleNamespace as N
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'tools'))
from unity_gltf import export_model

def vector(**values):return N(X=values.get('X',0),Y=values.get('Y',0),Z=values.get('Z',0),W=values.get('W',1))
def model(path):
    frame=N(Path='Root',Name='Root',LocalRotation=vector(),LocalPosition=vector(),LocalScale=vector(X=1,Y=1,Z=1),Count=0)
    track=N(Path=path,Translations=[N(time=0,value=vector()),N(time=1,value=vector(X=1))],Rotations=[],Scalings=[],BlendShape=None)
    return N(RootFrame=frame,TextureList=[],MaterialList=[],MeshList=[],MorphList=[],AnimationList=[N(Name='Original',TrackList=[track])])

class Rows(list):
    @property
    def Count(self):return len(self)

def morph_model(weight):
    result=model('Root');result.AnimationList=[]
    vertex=N(Vertex=vector(),Normal=vector(),UV=[],BoneIndices=[],Weights=[])
    result.MeshList=[N(Path='Root',VertexList=[vertex],hasNormal=False,hasUV=[False],BoneList=[],SubmeshList=[])]
    result.MorphList=[N(Path='Root',Channels=[N(Name='OriginalExpression',KeyframeList=Rows([N(Weight=weight,VertexList=[])]))])]
    return result

class AnimationAuditTests(unittest.TestCase):
    def test_morph_binding_metadata_retains_exact_source_path_name_and_weight(self):
        with tempfile.TemporaryDirectory() as tmp:
            doc=json.loads(export_model(morph_model(37.5),tmp).read_text(encoding='utf-8'))
            self.assertEqual(doc['nodes'][0]['extras']['studioSourceFramePath'],'Root')
            metadata=doc['meshes'][0]['extras']['studioSourceMorphs']
            self.assertEqual(metadata,{'version':1,'sourceFramePath':'Root','channels':[
                {'name':'OriginalExpression','sourceWeight':37.5,'normalizationVerified':True}]})
    def test_zero_source_weight_does_not_certify_an_invented_normalization(self):
        with tempfile.TemporaryDirectory() as tmp:
            doc=json.loads(export_model(morph_model(0),tmp).read_text(encoding='utf-8'))
            channel=doc['meshes'][0]['extras']['studioSourceMorphs']['channels'][0]
            self.assertEqual(channel['sourceWeight'],0);self.assertFalse(channel['normalizationVerified'])
    def test_nonfinite_source_morph_weight_is_rejected(self):
        with tempfile.TemporaryDirectory() as tmp:
            with self.assertRaisesRegex(ValueError,'Non-finite source morph weight'):export_model(morph_model(float('nan')),tmp)
    def test_unresolved_motion_channel_is_retained_as_explicit_loss_evidence(self):
        with tempfile.TemporaryDirectory() as tmp:
            target=export_model(model(None),tmp);doc=json.loads(target.read_text(encoding='utf-8'))
            audit=doc['extras']['studioAnimationAudit'];self.assertFalse(audit['channelCompletenessVerified'])
            self.assertEqual(audit['animations'][0]['unconverted'][0]['keyCounts']['Translations'],2)
            self.assertEqual(doc['animations'][0]['channels'],[])
    def test_resolved_track_keeps_all_keys_and_no_false_missing_target(self):
        with tempfile.TemporaryDirectory() as tmp:
            doc=json.loads(export_model(model('Root'),tmp).read_text(encoding='utf-8'))
            self.assertNotIn('studioAnimationAudit',doc.get('extras',{}));self.assertEqual(len(doc['animations'][0]['channels']),1)
            accessor=doc['animations'][0]['samplers'][0]['input'];self.assertEqual(doc['accessors'][accessor]['count'],2)

if __name__=='__main__':unittest.main()
