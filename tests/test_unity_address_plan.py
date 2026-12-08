import sys,unittest
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'tools'))
from unity_address_plan import AddressInventory,resolve_routed_address

def obj(source='one',cab='CAB-a',pid='9007199254740993',offset='0',name='Body'):
    return {'source':source,'cab':cab,'pathId':pid,'sourceOffset':offset,'name':name,'type':'Mesh'}
def addr(source='one',cab='CAB-a',pid='9007199254740993',offset='0',key='42',external=0):
    return {'source':source,'cab':cab,'offset':offset,'address':key,'target':{'fileId':external,'cab':cab if external==0 else 'CAB-b','pathId':pid}}

class AddressPlanTests(unittest.TestCase):
    def test_same_name_wrong_address_cannot_become_binding(self):
        right=obj();wrong=obj('other','CAB-wrong',pid='15')
        data=AddressInventory([addr(),addr('other','CAB-wrong','15',key='other')],[wrong,right])
        result=data.resolve('42')
        self.assertEqual(result['status'],'unique-physical-target');self.assertEqual(result['targets'],[right])
        self.assertFalse(result['assemblyVerified'])
    def test_local_pointer_cannot_escape_to_equal_cab_pathid_in_other_input_or_segment(self):
        data=AddressInventory([addr()],[obj('other'),obj(offset='99')])
        self.assertEqual(data.resolve('42')['status'],'unresolved-target')
        self.assertEqual(data.resolve('42')['targets'],[])
    def test_copied_target_keeps_distinct_physical_identity_even_with_same_name(self):
        data=AddressInventory([addr(),addr('other')],[obj(),obj('other')])
        result=data.resolve('42')
        self.assertEqual(result['status'],'ambiguous-physical-targets');self.assertEqual(len(result['targets']),2)
    def test_external_pointer_preserves_all_candidates_and_does_not_prefer_same_source(self):
        data=AddressInventory([addr(external=1)],[obj(cab='CAB-b'),obj('other',cab='CAB-b')])
        self.assertEqual(data.resolve('42')['status'],'ambiguous-physical-targets')
    def test_repeated_address_relations_do_not_create_a_second_object(self):
        row=addr();result=AddressInventory([row,row],[obj()]).resolve('42')
        self.assertEqual(result['status'],'unique-physical-target');self.assertEqual(len(result['relations']),2)
    def test_input_order_and_unrelated_names_cannot_change_a_unique_target(self):
        a=obj();b=obj('other',pid='12',name='A completely unrelated label')
        for objects in [[a,b],[b,a]]:
            result=AddressInventory([addr()],objects).resolve('42')
            self.assertEqual(result['targets'],[a])
    def test_missing_null_and_conflicting_targets_remain_explicit(self):
        self.assertEqual(AddressInventory([],[]).resolve('42')['status'],'address-not-indexed')
        self.assertEqual(AddressInventory([addr(pid='0')],[]).resolve('42')['status'],'unresolved-target')
        with self.assertRaises(ValueError):AddressInventory([],[obj(),obj(name='Different metadata')])
        with self.assertRaises(ValueError):AddressInventory([addr(pid=9007199254740993)],[])
    def test_native_route_selects_exact_copy_without_erasing_other_targets(self):
        addresses=[{**addr(),'bundleName':'17.bundle'},{**addr('other'),'bundleName':'17.bundle'}]
        original=AddressInventory(addresses,[obj(),obj('other')]).resolve('42')
        route={'pathHash':'42','bundle':{'offset':'0','bundleHashName':'17'}}
        result=resolve_routed_address(original,route,['other'])
        self.assertEqual(result['status'],'unique-routed-target');self.assertEqual(result['targets'],[obj('other')])
        self.assertEqual(len(result['originalTargets']),2);self.assertEqual(original['status'],'ambiguous-physical-targets')
        self.assertEqual(resolve_routed_address(original,route,[])['status'],'routed-target-not-indexed')
        self.assertEqual(resolve_routed_address(original,{'pathHash':'42','bundle':{'offset':'99','bundleHashName':'17'}},['other'])['targets'],[])
        with self.assertRaises(ValueError):resolve_routed_address(original,{**route,'pathHash':'other'},['other'])

if __name__=='__main__':unittest.main()
