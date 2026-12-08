import json,sys,tempfile,unittest
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'tools'))
from anime_reader_output import normalize_shard,RAW_VERSION,VERSION

class OutputTests(unittest.TestCase):
    def test_compatible_metadata_migration_preserves_identity_and_original_components(self):
        with tempfile.TemporaryDirectory() as tmp:
            source=Path(tmp)/'old';target=Path(tmp)/'new'
            old={'contractVersion':1,'id':'animestudio','engine':'unity','version':RAW_VERSION};new={**old,'version':VERSION}
            row={'id':'physical:9007199254740993','readerBinding':old,'components':[{'id':'unmodified','active':None}],'extractable':True}
            source.write_text(json.dumps(row)+'\n',encoding='utf-8');normalize_shard(source,target,new,1)
            got=json.loads(target.read_text(encoding='utf-8'));got['readerBinding']=old;self.assertEqual(got,row)
            self.assertEqual(json.loads(source.read_text(encoding='utf-8')),row)
    def test_unrelated_reader_version_cannot_be_relabeled_and_previous_output_survives(self):
        with tempfile.TemporaryDirectory() as tmp:
            source=Path(tmp)/'old';target=Path(tmp)/'new';target.write_text('previous')
            for version in ['unknown',VERSION]:
                row={'readerBinding':{'contractVersion':1,'id':'another-reader','engine':'unity','version':version}}
                source.write_text(json.dumps(row)+'\n')
                with self.assertRaisesRegex(ValueError,'INCOMPATIBLE'):normalize_shard(source,target,{},1)
                self.assertEqual(target.read_text(),'previous');self.assertFalse(target.with_suffix('.tmp').exists())
    def test_truncated_shard_cannot_replace_previous_inventory(self):
        with tempfile.TemporaryDirectory() as tmp:
            source=Path(tmp)/'old';target=Path(tmp)/'new';source.write_text('');target.write_text('previous')
            with self.assertRaisesRegex(ValueError,'COUNT_CHANGED'):normalize_shard(source,target,{},1)
            self.assertEqual(target.read_text(),'previous')

if __name__=='__main__':unittest.main()
