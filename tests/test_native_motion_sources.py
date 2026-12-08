import sys,unittest
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'tools'))
from native_motion_sources import planned_clips,source_transform_paths,classify_transform_bindings,authoring_rig_evidence
import zlib
from types import SimpleNamespace as N

class MotionSourcesTests(unittest.TestCase):
    def test_absent_variant_channel_needs_original_hierarchy_avatar_and_direct_reference(self):
        path='Bone/Optional';key=str(zlib.crc32(path.encode()));binding={'path':key,'attribute':'2','typeID':'Transform'}
        hierarchy={'paths':['','Bone'],'pathHashes':{},'unresolved':[]};other=[{'identity':['original-avatar'],'paths':{key:path}}]
        result=classify_transform_bindings([binding],hierarchy,{},other,source_linked=True)
        self.assertEqual(len(result['outsideSelectedVariant']),1)
        for avatar,linked,unresolved in [({key:path},True,[]),(None,True,[]),({},False,[]),({},True,['missing-child'])]:
            result=classify_transform_bindings([binding],{**hierarchy,'unresolved':unresolved},avatar,other,source_linked=linked)
            self.assertEqual(len(result['unresolved']),1);self.assertEqual(result['outsideSelectedVariant'],[])
    def test_authoring_rig_only_path_is_original_unbound_and_every_missing_proof_keeps_it_required(self):
        crc=lambda t:str(zlib.crc32(t.encode()))
        old='Bone_Root/Skn_Pet_Body_01';key=crc(old);binding={'path':key,'attribute':'2','typeID':'Transform'}
        hierarchy={'paths':['','Bone_Root','Bone_Root/Skn_Pet_Root/Skn_Pet_Body_01'],'pathHashes':{},'unresolved':[]}
        rows={'CAB-clip':[('ClipRig/'+old,old)],'CAB-other-clip':[('OtherClip/'+old,old)],'CAB-actor':[('Actor/Bone_Root','Bone_Root')]}
        rig=authoring_rig_evidence(rows,'CAB-clip',{'CAB-clip','CAB-other-clip'},'CAB-actor',hierarchy['paths'])
        result=classify_transform_bindings([binding],hierarchy,{},[],source_linked=True,authoring_rig=rig)
        self.assertEqual(len(result['originalUnbound']),1);self.assertEqual(result['unresolved'],[])
        self.assertEqual(result['originalUnbound'][0]['reason'],'path-only-in-clip-authoring-rig')
        # A non-clip prefab that could be attached under an actor bone provides the path at runtime.
        attach=authoring_rig_evidence({**rows,'CAB-pet-prefab':[('PetRoot/Skn_Pet_Body_01','Skn_Pet_Body_01')]},'CAB-clip',{'CAB-clip','CAB-other-clip'},'CAB-actor',hierarchy['paths'])
        cases=[(hierarchy,{},True,attach),(hierarchy,{},True,{'own':set(),'attachable':set()}),(hierarchy,{},False,rig),
               (hierarchy,None,True,rig),(hierarchy,{key:old},True,rig),({**hierarchy,'unresolved':['child']},{},True,rig),(hierarchy,{},True,None)]
        for h,avatar,linked,evidence in cases:
            result=classify_transform_bindings([binding],h,avatar,[],source_linked=linked,authoring_rig=evidence)
            self.assertEqual((len(result['unresolved']),result['originalUnbound']),(1,[]))
    def test_unproven_alternate_path_is_not_an_exemption_and_runtime_bindings_are_retained(self):
        row={'path':'123','attribute':'2','typeID':'Transform'};runtime={'path':'0','attribute':'8','typeID':'Animator'}
        result=classify_transform_bindings([row,runtime],{'paths':[],'pathHashes':{},'unresolved':[]},{},[{'identity':['other'],'paths':{'123':'WrongHash'}}],source_linked=True)
        self.assertEqual(result['runtimeBindings'],[runtime]);self.assertEqual(len(result['unresolved']),1)
    def fixture(self):
        source=str(Path('source/a').resolve());other=str(Path('source/b').resolve())
        plan={'cabs':[{'source':source,'offset':'9007199254740993','name':'CAB'}]}
        row={'sourceInput':source,'sourceOffset':'9007199254740993','cab':'CAB','pathId':'9007199254740995','name':'same'}
        facts={'source':source,'sourceSha256':'hash','clips':[row,{**row,'pathId':'9007199254740996'},{**row,'sourceInput':other}]}
        catalog={'root':str(Path('source').resolve()),'inputs':[{'path':source,'sha256':'hash','snapshot':'facts'}]}
        return plan,catalog,facts
    def test_physical_clip_identity_preserves_same_names_and_excludes_other_sources(self):
        plan,catalog,facts=self.fixture();rows=planned_clips(plan,catalog,lambda p:facts)
        self.assertEqual(len(rows),2);self.assertNotEqual(rows[0]['source'],rows[1]['source']);self.assertEqual(rows[0]['name'],rows[1]['name'])
    def test_changed_snapshot_is_not_a_source_plan(self):
        plan,catalog,facts=self.fixture();facts['sourceSha256']='changed'
        with self.assertRaisesRegex(ValueError,'SNAPSHOT_CHANGED'):planned_clips(plan,catalog,lambda p:facts)
    def test_duplicate_original_identity_is_not_name_deduplication(self):
        plan,catalog,facts=self.fixture();facts['clips'].append(facts['clips'][0])
        with self.assertRaisesRegex(ValueError,'DUPLICATE_ORIGINAL'):planned_clips(plan,catalog,lambda p:facts)
    def test_selected_hierarchy_paths_come_from_original_pointers_and_keep_unresolved_edges(self):
        class Pointer:
            def __init__(self,obj,pid):self.obj=obj;self.m_PathID=pid
            def TryGet(self):return self.obj is not None,self.obj
        file=N(originalPath='source',offset='0',fileName='CAB')
        child=N(Name='Bone_Root',assetsFile=file,m_PathID=2,m_Transform=N(m_Children=[Pointer(None,99)]))
        transform=N(m_GameObject=Pointer(child,2));root=N(Name='Actor',assetsFile=file,m_PathID=1,m_Transform=N(m_Children=[Pointer(transform,3)]))
        result=source_transform_paths(N(m_GameObject=Pointer(root,1)))
        self.assertEqual(result['paths'],['','Bone_Root']);self.assertEqual(result['pathHashes']['0'],['']);self.assertEqual(result['unresolved'],['Bone_Root:child:99'])

if __name__=='__main__':unittest.main()
