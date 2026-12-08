import json,sys,tempfile,unittest
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'tools'))
from anime_index_routes import classify_copies,data_root_for,routed_locations,write_copies
from resource_file_manifest import ResourceManifestError
from unity_cab_plan import source_key


class FakeTable:
    def __init__(self,rows):self.rows=rows;self.bundle_count=len(rows)
    def bundle(self,index):
        block,offset,name=self.rows[index]
        return {'index':index,'blockHashName':block,'offset':offset,'bundleHashName':name}


class RouteCopyTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory();root=Path(self.tmp.name)
        self.base=root/'Data/StreamingAssets/Blocks';self.overlay=root/'Data/Persistent/Blocks'
        self.base.mkdir(parents=True);self.overlay.mkdir(parents=True);self.root=root
        (root/'Data/StreamingAssets/res_version').write_text('{}');(root/'Data/Persistent/res_version_persist').write_text('{}')
        self.current={'1185312585':self.base/'1185312585.blk','2837526243':self.overlay/'2837526243.blk'}
    def tearDown(self):self.tmp.cleanup()
    def current_source(self,name):
        block=name.split('/')[-1][:-4]
        if block not in self.current:raise ResourceManifestError('CURRENT_RESOURCE_NOT_LISTED: '+name)
        return str(self.current[block])

    def test_only_the_routed_physical_copy_is_marked_and_names_are_ignored(self):
        table=FakeTable([('1185312585','2106988','14864947456062259608'),('2837526243','0','other')])
        locations,counts=routed_locations(table,self.current_source)
        rows=[{'id':f'copy-{i}','type':'Animator','name':'SameName','cab':'CAB-same','pathId':'601726201463455717',
               'sourceInput':str(path),'sourceOffset':offset} for i,(path,offset) in enumerate([
               (self.base/'1185312585.blk','2106988'),(self.base/'1851161831.blk','3164138'),(self.base/'1185312585.blk','0')])]
        rows.append({'id':'mesh','type':'Mesh','sourceInput':str(self.base/'1185312585.blk'),'sourceOffset':'2106988'})
        self.assertEqual(classify_copies(rows,locations),{'copy-0':'routed','copy-1':'off-route','copy-2':'off-route'})
        self.assertEqual(counts['locations'],2)

    def test_stale_base_copy_overridden_by_current_overlay_is_not_routed(self):
        (self.overlay/'1185312585.blk').write_bytes(b'');self.current['1185312585']=self.overlay/'1185312585.blk'
        locations,_=routed_locations(FakeTable([('1185312585','2106988','root')]),self.current_source)
        rows=[{'id':'base','type':'Animator','sourceInput':str(self.base/'1185312585.blk'),'sourceOffset':'2106988'},
              {'id':'overlay','type':'Animator','sourceInput':str(self.overlay/'1185312585.blk'),'sourceOffset':'2106988'}]
        self.assertEqual(classify_copies(rows,locations),{'base':'off-route','overlay':'routed'})

    def test_unlisted_route_block_loads_nothing_and_is_counted(self):
        locations,counts=routed_locations(FakeTable([('9999','10','missing'),('1185312585','5','root')]),self.current_source)
        self.assertEqual(locations,{(source_key(self.base/'1185312585.blk'),'5')})
        self.assertEqual((counts['unavailableBlocks'],counts['bundlesInUnavailableBlocks']),(1,1))

    def test_duplicate_entry_ids_and_ambiguous_data_roots_fail(self):
        row={'id':'x','type':'Animator','sourceInput':str(self.base/'a.blk'),'sourceOffset':'0'}
        with self.assertRaisesRegex(ValueError,'ENTRY_ID_DUPLICATED'):classify_copies([row,row],set())
        self.assertEqual(data_root_for([self.base/'a.blk',self.overlay/'b.blk'],self.root),(self.root/'Data').resolve())
        other=self.root/'Other';(other/'StreamingAssets/Blocks').mkdir(parents=True);(other/'Persistent').mkdir()
        (other/'StreamingAssets/res_version').write_text('{}');(other/'Persistent/res_version_persist').write_text('{}')
        with self.assertRaisesRegex(ValueError,'DATA_ROOT_NOT_UNIQUE'):data_root_for([self.base/'a.blk',other/'StreamingAssets/Blocks/c.blk'],self.root)

    def test_written_marks_record_digest_counts_and_scope(self):
        summary=write_copies(self.root,{'a':'routed','b':'off-route','c':'off-route'},{'cab':'CAB-route'},{'locations':1})
        saved=json.loads(Path(summary['file']).read_text(encoding='utf-8'))
        self.assertEqual((summary['status'],summary['routed'],summary['offRoute']),('complete',1,2))
        self.assertEqual(saved['copies']['b'],'off-route');self.assertIn('not-appearance-acceptance',summary['scope'])


if __name__=='__main__':unittest.main()
