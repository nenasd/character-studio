import json,sys,tempfile,unittest
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'tools'))
from resource_file_manifest import ResourceFileSet,ResourceManifestError

def row(name,size=3,patch=False):return {'remoteName':name,'fileSize':size,'isPatch':patch,'md5':'opaque64bitidentifier'}

class ResourceFileSetTests(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory();self.root=Path(self.temp.name);self.base=self.root/'base';self.overlay=self.root/'overlay';self.base.mkdir();self.overlay.mkdir()
    def tearDown(self):self.temp.cleanup()
    def build(self,base,current,anchor='1'):
        b=self.root/'base.json';c=self.root/'current.json';b.write_text(json.dumps({'files':base}));c.write_text(json.dumps({'files':current}));return ResourceFileSet(b,c,self.base,self.overlay,base_revision='1',overlay_base_revision=anchor)
    def test_current_membership_selects_overlay_and_keeps_original_inventory(self):
        for p in [self.base/'old',self.base/'same',self.overlay/'same']:p.write_bytes(b'abc')
        data=self.build([row('old'),row('same')],[row('same',patch=True)])
        self.assertEqual(data.classify(self.base/'old')['status'],'superseded-base-record')
        self.assertEqual(data.classify(self.base/'same')['status'],'superseded-base-record')
        self.assertEqual(data.classify(self.overlay/'same')['status'],'active')
        records=[{'source':str(self.base/'same'),'name':'CAB'},{'source':str(self.overlay/'same'),'name':'CAB'},{'source':str(self.root/'other-namespace'),'name':'Other'}]
        self.assertEqual(len(data.eligible_cabs(records)),2);self.assertEqual(len(records),3)
        self.assertFalse(data.evidence['contentHashVerified'])
    def test_missing_or_wrong_size_current_file_cannot_fall_back_to_base(self):
        (self.base/'same').write_bytes(b'abc');data=self.build([row('same')],[row('same',patch=True)])
        self.assertEqual(data.classify(self.overlay/'same')['status'],'current-file-missing')
        self.assertEqual(data.eligible_cabs([{'source':str(self.base/'same')},{'source':str(self.overlay/'same')}]),[])
        (self.overlay/'same').write_bytes(b'x');data=self.build([row('same')],[row('same',patch=True)])
        self.assertEqual(data.classify(self.overlay/'same')['status'],'current-size-mismatch')
    def test_two_active_material_copies_stay_distinct(self):
        for n in ['a','b']:(self.base/n).write_bytes(b'abc')
        data=self.build([row('a'),row('b')],[row('a'),row('b')]);records=[{'name':'same','source':str(self.base/n)} for n in ['a','b']]
        self.assertEqual(data.eligible_cabs(records),records)
    def test_explicit_current_source_uses_manifest_and_rejects_missing_overlay(self):
        (self.base/'same').write_bytes(b'abc')
        data=self.build([row('same')],[row('same',patch=True)])
        with self.assertRaises(ResourceManifestError):data.current_source('same')
        with self.assertRaises(ResourceManifestError):data.current_source('unlisted')
        (self.overlay/'same').write_bytes(b'abc');data=self.build([row('same')],[row('same',patch=True)])
        self.assertEqual(data.current_source('same'),str((self.overlay/'same').resolve()))
    def test_wrong_revision_conflicting_records_and_unsafe_paths_are_rejected(self):
        with self.assertRaises(ResourceManifestError):self.build([],[],anchor='other')
        with self.assertRaises(ResourceManifestError):self.build([row('a'),row('a',4)],[])
        for n in ['../a','C:/a','/a','a/../../b','a//b']:
            with self.subTest(n=n),self.assertRaises(ResourceManifestError):self.build([row(n)],[])

if __name__=='__main__':unittest.main()
