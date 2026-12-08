import struct,sys,unittest
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'tools'))
from unity_asset_paths import length_prefixed_asset_paths

def string(value):
    raw=value.encode('utf-8');return struct.pack('<i',len(raw))+raw

class AssetPathTests(unittest.TestCase):
    def test_preserves_all_original_paths_and_offsets_without_binding_them(self):
        a='Assets/Shared/몸.mesh';b='Packages/example/body_LOD1.mesh'
        raw=b'head'+string(a)+b'\x00'+string(b)
        rows=length_prefixed_asset_paths(raw)
        self.assertEqual([r['path'] for r in rows],[a,b])
        self.assertEqual([r['offset'] for r in rows],[8,13+len(a.encode('utf-8'))])
        self.assertTrue(all(r['evidence']=='exact-length-prefixed-path-only' for r in rows))
    def test_substrings_and_suffixes_are_not_complete_serialized_paths(self):
        for raw in [b'Assets/a.mesh',string('prefixAssets/a.mesh'),string('Assets/a.mesh.backup'),struct.pack('<i',100)+b'Assets/a.mesh']:
            with self.subTest(raw=raw):self.assertEqual(length_prefixed_asset_paths(raw),[])
    def test_invalid_utf8_is_not_repaired_into_binding_evidence(self):
        raw=b'Assets/\xff.mesh'
        self.assertEqual(length_prefixed_asset_paths(struct.pack('<i',len(raw))+raw),[])
    def test_repeated_paths_remain_distinct_source_fields(self):
        rows=length_prefixed_asset_paths(string('Assets/a.mesh')+string('Assets/a.mesh'))
        self.assertEqual(len(rows),2);self.assertNotEqual(rows[0]['offset'],rows[1]['offset'])

if __name__=='__main__':unittest.main()
