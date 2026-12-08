import copy,sys,unittest
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'tools'))
from anime_owner_plan import selected_owner_inputs

def fixture():
    source=str(Path('root/a.blk').resolve());owner=[source,'10','cab','11']
    actor={'identity':[source,'10','cab','9007199254740993'],'ownerIdentity':owner,'name':'same-name',
           'metadata':{'ownerResolved':True,'unresolved':[]},'componentIds':['10:cab:12'],
           'bundleAddresses':[{'source':source,'offset':'10','cab':'cab','target':{'pathId':'11','fileId':0},'bundleName':'123.bundle'}]}
    control={'ownerIdentity':owner,'scriptClass':'NapLodController','verifiedPayloadOffset':32,'cab':'cab','offset':'10','pathId':'13',
             'orderedMeshPathArray':{'entries':[{'index':0,'value':'assets/high.mesh'},{'index':1,'value':'assets/low.mesh'}]}}
    return {'actors':[actor],'renderers':[{'ownerIdentity':owner,'offset':'10','cab':'cab','pathId':'12'}],'controlsWithPaths':[control]}

class OwnerPlanTests(unittest.TestCase):
    def run_plan(self,rows):return selected_owner_inputs(rows,fixture()['actors'][0]['identity'],lambda p:'hash:'+p)
    def test_exact_owner_and_original_address_choose_quality_without_names(self):
        rows=fixture();other=copy.deepcopy(rows['actors'][0]);other['identity'][3]='9007199254740994';rows['actors'].insert(0,other)
        result=self.run_plan(rows)
        self.assertEqual(result['rootBundleName'],'123');self.assertEqual(result['assetHashes'],['hash:assets/high.mesh'])
        self.assertEqual(len(result['sourceQualitySelections']),1)
    def test_same_component_id_from_another_physical_source_cannot_join(self):
        rows=fixture();other=copy.deepcopy(rows['controlsWithPaths'][0]);other['ownerIdentity'][0]=str(Path('root/b.blk').resolve())
        other['orderedMeshPathArray']['entries'][0]['value']='assets/wrong.mesh';rows['controlsWithPaths'].insert(0,other)
        self.assertEqual(self.run_plan(rows)['assetHashes'],['hash:assets/high.mesh'])
    def test_ambiguous_original_bundle_is_not_first_match(self):
        rows=fixture();rows['actors'][0]['bundleAddresses'].append({**rows['actors'][0]['bundleAddresses'][0],'bundleName':'456.bundle'})
        with self.assertRaisesRegex(ValueError,'ROOT_BUNDLE_NOT_UNIQUE'):self.run_plan(rows)
    def test_nested_actor_uses_original_parent_prefab_bundle(self):
        rows=fixture();actor=rows['actors'][0]
        ancestor=[*actor['ownerIdentity'][:3],'99']
        actor['ownerAncestors']=[ancestor]
        actor['bundleAddresses'][0]['target']['pathId']='99'
        self.assertEqual(self.run_plan(rows)['rootBundleName'],'123')
    def test_unrelated_or_foreign_parent_identity_cannot_supply_bundle(self):
        for ancestor in [None,[str(Path('root/b.blk').resolve()),'10','cab','99']]:
            rows=fixture();actor=rows['actors'][0]
            actor['ownerAncestors']=[ancestor] if ancestor else []
            actor['bundleAddresses'][0]['target']['pathId']='99'
            with self.assertRaisesRegex(ValueError,'ROOT_BUNDLE_NOT_UNIQUE'):self.run_plan(rows)
    def test_unverified_control_header_cannot_select_an_asset(self):
        rows=fixture();rows['controlsWithPaths'][0]['verifiedPayloadOffset']=None
        with self.assertRaisesRegex(ValueError,'QUALITY_PATH_ARRAY_UNRESOLVED'):self.run_plan(rows)
    def test_unresolved_owner_or_missing_renderer_does_not_create_partial_plan(self):
        rows=fixture();rows['actors'][0]['metadata']['unresolved']=[{'pathId':'99'}]
        with self.assertRaisesRegex(ValueError,'OWNER_UNRESOLVED'):self.run_plan(rows)
        rows=fixture();rows['renderers'][0]['ownerIdentity']=None
        with self.assertRaisesRegex(ValueError,'RENDERER_IDENTITY_UNRESOLVED'):self.run_plan(rows)

if __name__=='__main__':unittest.main()
