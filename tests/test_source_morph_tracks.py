import json,sys,unittest
from pathlib import Path
from types import SimpleNamespace as N
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'tools'))
from source_morph_tracks import source_morph_bindings,converted_morph_tracks,audit_morph_bindings,split_original_absent_targets
import zlib

class Rows(list):
    @property
    def Count(self):return len(self)

def source(weight=37.5):
    metadata={'version':1,'sourceFramePath':'Actor/Face','channels':[{'name':'Smile','sourceWeight':weight,'normalizationVerified':weight!=0}]}
    return {'nodes':[{'mesh':0,'extras':{'studioSourceFramePath':'Actor/Face'}}],'meshes':[{'extras':{'studioSourceMorphs':metadata}}]}

class MorphTrackTests(unittest.TestCase):
    def test_missing_legacy_reference_metadata_cannot_silently_drop_required_morph_curves(self):
        binding={'typeID':'SkinnedMeshRenderer','path':str(zlib.crc32(b'Face')),'attribute':str(zlib.crc32(b'Smile'))}
        self.assertEqual(len(audit_morph_bindings([binding],{},'Actor',[])),1)
        surfaces=source_morph_bindings(source())
        self.assertEqual(len(audit_morph_bindings([binding],surfaces,'Actor',[])),1)
        self.assertEqual(audit_morph_bindings([binding],surfaces,'Actor',[{'sourceFramePath':'Actor/Face','channelName':'Smile'}]),[])
    def test_only_targets_absent_from_complete_original_hierarchy_are_original_unbound(self):
        crc=lambda t:str(zlib.crc32(t.encode()))
        other_face={'typeID':'SkinnedMeshRenderer','path':crc('Other_Face'),'attribute':crc('Smile')}
        excluded_proxy={'typeID':'SkinnedMeshRenderer','path':crc('Actor_LOD3'),'attribute':crc('Smile')}
        own_face={'typeID':'SkinnedMeshRenderer','path':crc('Face'),'attribute':crc('Unknown')}
        hierarchy={'unresolved':[],'pathHashes':{crc('Face'):['Face'],crc('Actor_LOD3'):['Actor_LOD3'],crc(''):['']}}
        missing=audit_morph_bindings([other_face,excluded_proxy,own_face],source_morph_bindings(source()),'Actor',[])
        kept,absent=split_original_absent_targets(missing,hierarchy)
        self.assertEqual([b['path'] for b in absent],[other_face['path']])
        self.assertEqual(absent[0]['reason'],'original-target-path-absent-from-actor-hierarchy')
        self.assertEqual({b['path'] for b in kept},{excluded_proxy['path'],own_face['path']})
        # An incomplete original hierarchy cannot prove absence.
        kept,absent=split_original_absent_targets(missing,{**hierarchy,'unresolved':['Face:child:1']})
        self.assertEqual((len(kept),absent),(3,[]))
    def test_samples_use_source_weight_and_preserve_negative_values(self):
        model=N(AnimationList=[N(TrackList=[N(Path='Actor/Face',BlendShape=N(ChannelName='Smile',Keyframes=Rows([N(time=0,value=-18.75),N(time=1,value=37.5)])))])])
        rows=converted_morph_tracks(model,source_morph_bindings(source()))
        self.assertEqual(rows[0]['values'],[-.5,1]);self.assertEqual(rows[0]['sourceWeight'],37.5)
        self.assertEqual(rows[0]['channelName'],'Smile')
    def test_full_and_compact_references_have_identical_binding_identity(self):
        doc=source();surface=doc['meshes'][0]['extras']['studioSourceMorphs']
        compact={'extras':{'studioSourceMorphBindings':{'version':1,'surfaces':[surface]}}}
        self.assertEqual(source_morph_bindings(doc),source_morph_bindings(compact))
    def test_missing_zero_nonfinite_and_duplicate_metadata_are_not_guessed(self):
        for weight in [0,float('nan'),float('inf')]:
            with self.assertRaisesRegex(ValueError,'NORMALIZATION_UNVERIFIED'):source_morph_bindings(source(weight))
        doc=source();doc['nodes'][0]['extras']['studioSourceFramePath']='Other'
        with self.assertRaisesRegex(ValueError,'FRAME_MISMATCH'):source_morph_bindings(doc)
        doc=source();doc['meshes'][0]['extras']['studioSourceMorphs']['channels']*=2
        with self.assertRaisesRegex(ValueError,'CHANNEL_AMBIGUOUS'):source_morph_bindings(doc)

if __name__=='__main__':unittest.main()
