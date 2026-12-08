import sys,unittest
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'tools'))
from anime_native_plan import native_source_plan,native_root_location,routed_actor_identity,selected_model_plan

class Table:
    def named_bundles(self,names):return [self.closure(0)[0]]
    def closure(self,index):return [{'index':0,'blockHashName':'11','bundleHashName':'100','offset':'9007199254740993'}, {'index':1,'blockHashName':'22','bundleHashName':'200','offset':'2'}]
    def evidence(self):return {'referenceRangesVerified':True}
class Resources:
    evidence={'contentHashVerified':False}
    def current_source(self,name):return str(Path('current')/name)
def cab(name,block,offset):return {'name':name,'source':str(Path('current/Blocks')/(block+'.blk')),'offset':offset}

class NativePlanTests(unittest.TestCase):
    def test_nested_actor_model_keeps_referenced_material_closure_and_quality_assets(self):
        nodes=[{'index':i,'blockHashName':str(i+11),'bundleHashName':str(i+100),'offset':'0',
                'source':str(Path('current/Blocks')/(str(i+11)+'.blk'))} for i in range(5)]
        class SceneTable:
            def named_bundles(self,names):return [nodes[0]]
            def closure(self,index):return [nodes[index],nodes[3]] if index==1 else [nodes[index]]
            def routes(self,hashes):return [{'pathHash':'42','bundle':nodes[2]}]
        plan={'bundleRoutes':nodes,'cabs':[cab(name,str(i+11),'0') for i,name in enumerate(['scene','material','quality-mesh','texture','unrelated-actor'])],
              'sources':[],'nativeRouteEvidence':{'rootBundleName':'100','additionalAssetHashes':['42']}}
        selected=selected_model_plan(SceneTable(),plan,['material'])
        self.assertEqual([r['name'] for r in selected['cabs']],['scene','material','quality-mesh','texture'])
        self.assertEqual(selected['selectedModelScope']['originalSceneBundles'],5)
        self.assertEqual(len(selected['sources']),4)
        with self.assertRaisesRegex(ValueError,'MODEL_REFERENCE_NOT_UNIQUE'):
            selected_model_plan(SceneTable(),plan,['unknown'])
        duplicated={**plan,'cabs':[*plan['cabs'],{**plan['cabs'][4],'name':'material'}]}
        with self.assertRaisesRegex(ValueError,'MODEL_REFERENCE_NOT_UNIQUE'):
            selected_model_plan(SceneTable(),duplicated,['material'])

    def test_native_route_pins_copy_and_segment_without_names_or_catalog_order(self):
        actor=cab('actor','11','9007199254740993');chosen=cab('shared','22','2');other=cab('shared','99','2')
        for rows in [[actor,other,chosen],[chosen,other,actor]]:
            plan=native_source_plan(Table(),{'cabs':rows},Resources(),'100')
            self.assertEqual(plan['cabs'],[actor,chosen]);self.assertEqual(len(plan['bundleRoutes']),2)
            self.assertEqual(len(rows),3)
    def test_missing_required_segment_cannot_fall_back_to_an_equal_named_copy(self):
        with self.assertRaisesRegex(ValueError,'NATIVE_REQUIRED_CAB_NOT_INDEXED'):
            native_source_plan(Table(),{'cabs':[cab('actor','11','9007199254740993'),cab('shared','99','2')]},Resources(),'100')
    def test_unknown_unselected_global_inputs_do_not_block_selected_plan(self):
        rows=[cab('actor','11','9007199254740993'),cab('mesh','22','2'),{'name':'unrelated','source':'other-namespace','offset':'8'}]
        self.assertEqual(len(native_source_plan(Table(),{'cabs':rows},Resources(),'100')['cabs']),2)
    def test_conflicting_physical_cab_facts_are_not_silently_overwritten(self):
        actor=cab('actor','11','9007199254740993');mesh=cab('mesh','22','2')
        with self.assertRaisesRegex(ValueError,'CONFLICTING_NATIVE_CAB_METADATA'):
            native_source_plan(Table(),{'cabs':[actor,mesh,{**mesh,'sha256':'different'}]},Resources(),'100')
    def test_implicit_config_asset_uses_its_own_native_dependency_route(self):
        class ConfigTable(Table):
            def routes(self,hashes):return [{'pathHash':'42','bundle':{'index':2}}]
            def closure(self,index):
                return [{'index':2,'blockHashName':'33','bundleHashName':'300','offset':'3'}] if index==2 else super().closure(index)
        rows=[cab('actor','11','9007199254740993'),cab('mesh','22','2'),cab('implicit','33','3')]
        self.assertEqual(len(native_source_plan(ConfigTable(),{'cabs':rows},Resources(),'100',asset_hashes=['42'])['cabs']),3)
        with self.assertRaisesRegex(ValueError,'NATIVE_REQUIRED_ASSET_ROUTE_NOT_UNIQUE'):
            native_source_plan(ConfigTable(),{'cabs':rows},Resources(),'100',asset_hashes=['43'])

    def test_root_location_is_the_routed_physical_copy(self):
        root=native_root_location(Table(),Resources(),'100')
        self.assertEqual(root,{'source':str(Path('current/Blocks/11.blk')),'offset':'9007199254740993','bundleHashName':'100'})
        class Ambiguous(Table):
            def named_bundles(self,names):return [{'index':0},{'index':1}]
        with self.assertRaisesRegex(ValueError,'NATIVE_ROOT_BUNDLE_NOT_UNIQUE'):native_root_location(Ambiguous(),Resources(),'100')
    def test_selected_copy_on_route_is_kept(self):
        root={'source':str(Path('current/Blocks/11.blk')),'offset':'9007199254740993'}
        self.assertIsNone(routed_actor_identity([str(Path('current/Blocks/11.blk')),'9007199254740993','CAB-a','5'],root))
    def test_equal_named_copy_off_route_resolves_to_routed_copy_keeping_cab_and_large_path_id(self):
        root={'source':str(Path('current/Blocks/11.blk')),'offset':'2106988'}
        resolved=routed_actor_identity([str(Path('current/Blocks/99.blk')),'3164138','CAB-a','601726201463455717'],root)
        self.assertEqual(resolved,[root['source'],'2106988','CAB-a','601726201463455717'])
        # Same block, different segment is still a different physical copy.
        self.assertIsNotNone(routed_actor_identity([root['source'],'3164138','CAB-a','1'],root))

if __name__=='__main__':unittest.main()
