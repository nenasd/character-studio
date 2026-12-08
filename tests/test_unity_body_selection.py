import sys,unittest
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'tools'))
from unity_body_selection import BodySelection,body_identity

class BodySelectionTests(unittest.TestCase):
    def test_float_or_boolean_identity_is_not_coerced_into_a_different_original_object(self):
        for value in [9007199254740995.0,1.5,True,'1e5',' 1']:
            with self.assertRaisesRegex(ValueError,'INTEGER_IDENTITY_REQUIRED'):body_identity('source','0','CAB',value)
            with self.assertRaisesRegex(ValueError,'INTEGER_IDENTITY_REQUIRED'):body_identity('source',value,'CAB','1')
    def test_large_clip_inventory_decodes_only_requested_body_and_keeps_rig_classes(self):
        physical=(str(Path('original/block').resolve()),'9007199254740993','CAB-A')
        wanted=body_identity(*physical,'9007199254740995')
        policy=BodySelection({1,4,74},{74:[wanted]})
        kept=[]
        for i in range(10000):
            pid=str(9007199254740994+i)
            if policy.keep(74,physical,pid,128):kept.append(pid)
        self.assertTrue(policy.keep(1,physical,'12',32));self.assertTrue(policy.keep(4,physical,'13',64))
        self.assertFalse(policy.keep(43,physical,'14',1024))
        audit=policy.finish();self.assertEqual(kept,['9007199254740995'])
        self.assertEqual(audit['decodedByClass']['74'],1);self.assertEqual(audit['deferredByClass']['74'],9999)
        self.assertEqual(audit['decodedBytesByClass']['74'],128);self.assertEqual(audit['deferredBytesByClass']['74'],9999*128)

    def test_full_physical_identity_prevents_same_pid_from_another_container_segment_or_input(self):
        physical=(str(Path('original/a').resolve()),'4','CAB-A');wanted=body_identity(*physical,'-9223372036854775807')
        policy=BodySelection({74},{74:[wanted]})
        for other in [(physical[0],'5','CAB-A'),(physical[0],'4','CAB-B'),(str(Path('original/b').resolve()),'4','CAB-A')]:
            self.assertFalse(policy.keep(74,other,wanted[3]))
        self.assertTrue(policy.keep(74,physical,wanted[3]));self.assertEqual(policy.finish()['requestedObjects'],1)

    def test_absent_ambiguous_duplicate_or_wrong_class_requests_fail_before_body_decoding(self):
        physical=('original','0','CAB');wanted=body_identity(*physical,'1')
        with self.assertRaisesRegex(ValueError,'DUPLICATE_BODY_OBJECT_REQUEST'):BodySelection({74},{74:[wanted,wanted]})
        with self.assertRaisesRegex(ValueError,'BODY_OBJECT_CLASS_NOT_REQUESTED'):BodySelection({4},{74:[wanted]})
        policy=BodySelection({74},{74:[wanted]})
        self.assertFalse(policy.keep(4,physical,'1'))
        with self.assertRaisesRegex(ValueError,'NOT_IN_SELECTED_HEADERS'):policy.finish()
        self.assertTrue(policy.keep(74,physical,'1'))
        with self.assertRaisesRegex(ValueError,'HEADER_AMBIGUOUS'):policy.keep(74,physical,'1')

    def test_default_full_model_and_class_only_modes_preserve_their_existing_scope(self):
        physical=('original','0','CAB');full=BodySelection();hierarchy=BodySelection({1,4,95})
        for kind in [1,4,43,74,95,137,142]:
            self.assertTrue(full.keep(kind,physical,str(kind)))
            self.assertEqual(hierarchy.keep(kind,physical,str(kind)),kind in {1,4,95})
        self.assertEqual(full.finish()['filteredClasses'],[]);self.assertEqual(hierarchy.finish()['requestedObjects'],0)

    def test_explicit_empty_clip_selection_does_not_mean_all_clip_bodies(self):
        policy=BodySelection({1,74},{74:[]})
        self.assertFalse(policy.keep(74,('original','0','CAB'),'7'));self.assertTrue(policy.keep(1,('original','0','CAB'),'1'))
        self.assertEqual(policy.finish()['deferredByClass']['74'],1)

if __name__=='__main__':unittest.main()
