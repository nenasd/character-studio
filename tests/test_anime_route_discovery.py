import json,sys,tempfile,unittest
from pathlib import Path
from unittest.mock import patch
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'tools'))
from anime_route_discovery import discover_route_sources,discover_native_route_table

class Resources:
    def classify(self,source):return {'status':'active'}

class RouteDiscoveryTests(unittest.TestCase):
    def test_metadata_cache_preserves_multiple_namespaces_and_invalidates_changed_input(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp);source=root/'arbitrary-name';source.write_bytes(b'source');calls=[]
            catalog={'root':tmp,'inputs':[{'path':str(source),'sha256':'declared'}]}
            def inspect(p):
                calls.append(p);return [{'namespace':'Data','cab':'a','pathId':'1','offset':'0'},{'namespace':'Res','cab':'b','pathId':'9007199254740993','offset':'2'}]
            a,c=discover_route_sources(catalog,Resources(),inspect,root/'cache','v1')
            b,c=discover_route_sources(catalog,Resources(),inspect,root/'cache','v1')
            self.assertEqual(a,b);self.assertEqual(len(calls),1);self.assertEqual(c['cached'],1)
            source.write_bytes(b'changed-length')
            discover_route_sources(catalog,Resources(),inspect,root/'cache','v1');self.assertEqual(len(calls),2)
    def test_wrong_resource_namespace_is_preserved_without_inspection(self):
        with tempfile.TemporaryDirectory() as tmp:
            source=Path(tmp)/'unknown'
            class Unknown:
                def classify(self,p):return {'status':'unlisted'}
            matches,counts=discover_route_sources({'root':tmp,'inputs':[{'path':str(source),'sha256':'x'}]},Unknown(),lambda p:self.fail('not active'),Path(tmp)/'cache','v')
            self.assertEqual(matches,[]);self.assertEqual(counts['outsideNamespace'],1)
    def test_two_current_res_tables_never_choose_first(self):
        candidates=[{'namespace':'Res','source':'first'},{'namespace':'Res','source':'second'}]
        with patch('anime_route_discovery.discover_route_sources',return_value=(candidates,{})):
            with self.assertRaisesRegex(ValueError,'NOT_UNIQUE: 2'):
                discover_native_route_table({},None,None,'v')
    def test_catalog_hash_mismatch_cannot_promote_a_discovered_table(self):
        with tempfile.TemporaryDirectory() as tmp:
            source=Path(tmp)/'input';source.write_bytes(b'changed')
            candidate={'namespace':'Res','source':str(source),'sourceSha256':'wrong'}
            with patch('anime_route_discovery.discover_route_sources',return_value=([candidate],{})):
                with self.assertRaisesRegex(ValueError,'CATALOG_CHANGED'):discover_native_route_table({},None,None,'v')
    def test_changed_source_during_header_read_is_not_cached(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp);source=root/'input';source.write_bytes(b'a')
            def inspect(p):p.write_bytes(b'longer');return []
            with self.assertRaisesRegex(ValueError,'CHANGED_DURING'):
                discover_route_sources({'root':tmp,'inputs':[{'path':str(source),'sha256':'x'}]},Resources(),inspect,root/'cache','v')
            self.assertEqual(list((root/'cache').iterdir()),[])

if __name__=='__main__':unittest.main()
