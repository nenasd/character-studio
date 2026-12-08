import struct,sys,unittest
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'tools'))
from unity_native_routes import NativeRouteTable,decode_native_route_table

def data(child=1,tail=b'',unknown=((99,100),(101,102))):
    raw=struct.pack('<i',3)+b'Res\0'+struct.pack('<iIq',1,0,-1)+struct.pack('<i',2)
    raw+=struct.pack('<IQQIIIIII',0,17,18,123,0,1,*unknown[0],456)
    raw+=struct.pack('<IQQIIIIII',1,19,20,234,1,1,*unknown[1],567)
    raw+=struct.pack('<iQBQB',2,55,3,66,4);raw+=b'\0'*((-len(raw))%4)
    return raw+struct.pack('<iI',1,child)+tail

class NativeRouteTests(unittest.TestCase):
    def test_detects_original_36_byte_layout_and_complete_44_byte_layout(self):
        legacy=struct.pack('<i',3)+b'Res\0'+struct.pack('<iIq',1,0,-1)+struct.pack('<i',1)
        legacy+=struct.pack('<IQQIIII',0,17,18,123,0,0,456)
        legacy+=struct.pack('<iQB',1,55,3);legacy+=b'\0'*((-len(legacy))%4)+struct.pack('<i',0)
        for raw,stride in [(legacy,36),(data(unknown=((0,0),(0,0))),44)]:
            table=decode_native_route_table(raw)
            self.assertEqual(table.bundle_stride,stride)
            self.assertEqual(table.bundle(0)['bundleHashName'],'17')
        with self.assertRaisesRegex(ValueError,'SCHEMA_NOT_UNIQUE: 0'):decode_native_route_table(legacy+b'extra')
    def test_ambiguous_empty_layout_is_rejected(self):
        with self.assertRaisesRegex(ValueError,'SCHEMA_NOT_UNIQUE: 2'):
            decode_native_route_table(struct.pack('<i',3)+b'Res\0'+struct.pack('<iiii',0,0,0,0))
    def test_signed_hash_and_explicit_block_offset_and_unknown_fields_are_preserved(self):
        t=NativeRouteTable(data());r=t.routes(['18446744073709551615'])[0]
        self.assertEqual(r['bundle']['blockHashName'],'55');self.assertEqual(r['bundle']['offset'],'123')
        self.assertEqual(r['bundle']['fileSize'],456);self.assertEqual(r['bundle']['uninterpretedFields'],[99,100])
        self.assertEqual(r['bundle']['children'],[1]);self.assertTrue(t.evidence()['allBytesAccountedFor']);self.assertFalse(t.evidence()['fullSchemaVerified'])
    def test_tail_cannot_be_claimed_as_fully_decoded(self):
        self.assertEqual(NativeRouteTable(data(tail=b'extra')).evidence()['unparsedTailBytes'],5)
    def test_wrong_record_width_truncation_and_bad_references_are_rejected(self):
        for raw,stride in [(data(),36),(data()[:-4],44),(data(child=2),44)]:
            with self.subTest(stride=stride),self.assertRaises(ValueError):NativeRouteTable(raw,bundle_stride=stride)
    def test_lookup_does_not_return_an_unrequested_hash(self):
        self.assertEqual(NativeRouteTable(data()).routes(['42']),[])
    def test_closure_keeps_referenced_nodes_only(self):
        table=NativeRouteTable(data(unknown=((0,0),(0,0))))
        self.assertEqual([b['index'] for b in table.closure(0)],[0,1])
        self.assertEqual([b['index'] for b in table.closure(1)],[1])
    def test_second_index_array_is_preserved_and_missing_semantics_not_silently_ignored(self):
        table=NativeRouteTable(data(unknown=((0,1),(1,1)),tail=struct.pack('<iI',1,1)))
        self.assertEqual(table.bundle(0)['auxiliaryIndices'],[1]);self.assertEqual(table.evidence()['auxiliaryIndexCount'],1)
        self.assertEqual(len(table.closure(0)),2)
        with self.assertRaisesRegex(ValueError,'ROUTE_AUXILIARY_ARRAY_NOT_DECODED'):NativeRouteTable(data()).closure(0)

if __name__=='__main__':unittest.main()
