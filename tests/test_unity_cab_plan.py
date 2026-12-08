import sys
from pathlib import Path
import unittest
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'tools'))
from unity_cab_plan import CabPlanError,resolve_cab_plan

def record(name,source,offset=0,deps=(),digest='a'*64):
    return {'name':name,'source':source,'offset':str(offset),'dependencies':list(deps),'sha256':digest,'sha256Scope':'serialized-header-file-size','serializedBytes':100}

class CabPlanTests(unittest.TestCase):
    def test_cycle_preserves_required_segments_and_64bit_offsets(self):
        rows=[record('a','first',9007199254740993,['b']),record('b','second',3,['a']),record('unused','first',7)]
        plan=resolve_cab_plan(rows,'first','a','9007199254740993')
        self.assertEqual([r['name'] for r in plan['cabs']],['a','b'])
        self.assertEqual(plan['sources'][0]['offsets'],['9007199254740993'])
    def test_equal_named_different_bytes_is_ambiguous(self):
        rows=[record('a','first',deps=['b']),record('b','x'),record('b','y',digest='b'*64)]
        with self.assertRaises(CabPlanError) as failure:resolve_cab_plan(rows,'first','a')
        self.assertEqual(failure.exception.code,'AMBIGUOUS_SOURCE_CAB')
    def test_same_name_without_content_proof_cannot_be_merged(self):
        rows=[record('a','first',deps=['b']),record('b','x'),record('b','y')]
        del rows[2]['sha256Scope']
        with self.assertRaises(CabPlanError):resolve_cab_plan(rows,'first','a')
    def test_verified_equal_copy_prefers_current_input(self):
        rows=[record('a','owner',deps=['b']),record('b','unrelated'),record('b','owner',20)]
        plan=resolve_cab_plan(rows,'owner','a')
        self.assertEqual([r['source'] for r in plan['cabs']],['owner','owner'])
        self.assertEqual(plan['sources'][0]['offsets'],['0','20'])
    def test_selected_source_is_pinned_and_not_replaced_by_same_name(self):
        rows=[record('a','other',digest='b'*64),record('a','selected')]
        plan=resolve_cab_plan(rows,'selected','a')
        self.assertEqual(plan['cabs'][0]['source'],'selected')
    def test_duplicate_metadata_and_conflicting_metadata(self):
        row=record('a','first')
        self.assertEqual(len(resolve_cab_plan([row,row],'first','a')['cabs']),1)
        with self.assertRaises(CabPlanError):resolve_cab_plan([row,{**row,'sha256':'b'*64}],'first','a')
    def test_missing_dependency_is_not_a_builtin_by_default(self):
        rows=[record('a','first',deps=['unity_builtin_extra'])]
        with self.assertRaises(CabPlanError):resolve_cab_plan(rows,'first','a')
        plan=resolve_cab_plan(rows,'first','a',builtins=['unity_builtin_extra'])
        self.assertEqual(plan['exemptions'][0]['name'],'unity_builtin_extra')
    def test_requested_clips_are_not_silently_included_or_limited(self):
        rows=[record('actor','a')]+[record('clip'+str(i),'b',i) for i in range(150)]
        self.assertEqual(len(resolve_cab_plan(rows,'a','actor')['cabs']),1)
        self.assertEqual(len(resolve_cab_plan(rows,'a','actor',extra_cabs=[r['name'] for r in rows[1:]])['cabs']),151)
    def test_missing_selected_offset_cannot_fall_back_to_another(self):
        rows=[record('a','first',3)]
        with self.assertRaises(CabPlanError):resolve_cab_plan(rows,'first','a',4)
    def test_interleaved_duplicate_cab_keeps_inventory_source_order(self):
        rows=[record('b','unused'),record('a','actor',deps=['b','c']),record('c','middle'),record('b','actor',2)]
        plan=resolve_cab_plan(rows,'actor','a')
        self.assertEqual([r['path'] for r in plan['sources']],['actor','middle'])
        self.assertEqual(plan['sources'][0]['cabs'],['a','b'])

if __name__=='__main__':unittest.main()
