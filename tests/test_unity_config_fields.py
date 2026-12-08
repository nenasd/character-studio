import struct,sys,unittest
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'tools'))
from unity_config_fields import mono_payload_offset,aligned_string_array

def text(value):
    raw=value.encode('utf-8');data=struct.pack('<i',len(raw))+raw
    return data+b'\0'*((-len(data))%4)

class ConfigFieldTests(unittest.TestCase):
    def test_verified_header_keeps_64bit_owner_and_script_identity(self):
        owner={'fileId':0,'pathId':'9007199254740993'};script={'fileId':2,'pathId':'-44'}
        raw=struct.pack('<iq',0,int(owner['pathId']))+b'\1\0\0\0'+struct.pack('<iq',2,-44)+text('名前')
        self.assertEqual(mono_payload_offset(raw,owner,script,'名前'),len(raw))
        self.assertIsNone(mono_payload_offset(raw,{**owner,'pathId':'8'},script,'名前'))
        self.assertIsNone(mono_payload_offset(raw,owner,script,'other'))
    def test_array_preserves_source_order_offsets_and_unused_tail(self):
        raw=b'head'+struct.pack('<i',2)+text('Assets/B.mesh')+text('Assets/A.mesh')+b'tail'
        result=aligned_string_array(raw,4)
        self.assertEqual([r['value'] for r in result['entries']],['Assets/B.mesh','Assets/A.mesh'])
        self.assertEqual(result['entries'][0]['offset'],12)
        self.assertEqual(result['endOffset'],len(raw)-4)
    def test_bad_boundaries_counts_lengths_and_encoding_are_not_path_guesses(self):
        for data in [b'',struct.pack('<i',-1),struct.pack('<i',65),struct.pack('<ii',1,100),struct.pack('<ii',1,1)+b'\xff\0\0\0']:
            with self.subTest(data=data),self.assertRaises(ValueError):aligned_string_array(data,0)
    def test_truncated_alignment_is_not_accepted(self):
        with self.assertRaises(ValueError):aligned_string_array(struct.pack('<ii',1,1)+b'a',0)

if __name__=='__main__':unittest.main()
