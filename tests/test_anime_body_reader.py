import sys,types,unittest
from pathlib import Path
from unittest.mock import patch
from types import SimpleNamespace as N
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'tools'))
from anime_body_reader import process_asset_bodies
from unity_body_selection import body_identity

class CLRList(list):
    def Add(self,item):self.append(item)
    @classmethod
    def __class_getitem__(cls,item):return cls

def runtime_modules():
    modules={name:types.ModuleType(name) for name in ['System','System.Reflection','System.Collections','System.Collections.Generic','AnimeStudio']}
    modules['System.Reflection'].BindingFlags=N(Instance=1,NonPublic=2)
    modules['System.Collections.Generic'].List=CLRList;modules['AnimeStudio'].ObjectInfo=object
    return modules

def manager(headers):
    file=N(originalPath=str(Path('source').resolve()),offset=0,fileName='CAB',m_Objects=headers)
    result=N(assetsFileList=[file],SkipProcess=True,calls=[])
    def method(name):
        def invoke(target,args):
            if target.SkipProcess:raise AssertionError('Reader did not enable body processing')
            target.calls.append((name,list(file.m_Objects)))
        return N(Name=name,ReturnType='System.Void',GetParameters=lambda:[],Invoke=invoke)
    result.GetType=lambda:N(GetMethods=lambda flags:[method('ReadAssets'),method('ProcessAssets')])
    return result,file

class BodyReaderTests(unittest.TestCase):
    def test_class_only_indexing_needs_only_class_headers_and_retains_original_read_order(self):
        headers=[N(classID=k) for k in [1,43,4,74,95,21]];target,file=manager(headers)
        with patch.dict(sys.modules,{**runtime_modules(),'unity_body_selection':None}):audit=process_asset_bodies(target,{1,4,95})
        self.assertIsNone(audit);self.assertEqual([h.classID for h in file.m_Objects],[1,4,95])
        self.assertEqual([name for name,rows in target.calls],['ReadAssets','ProcessAssets'])
        self.assertTrue(all([h.classID for h in rows]==[1,4,95] for name,rows in target.calls))

    def test_full_model_read_does_not_filter_or_replace_the_header_inventory(self):
        headers=[N(classID=k) for k in [1,4,21,28,43,74]];target,file=manager(headers)
        with patch.dict(sys.modules,runtime_modules()):self.assertIsNone(process_asset_bodies(target))
        self.assertIs(file.m_Objects,headers);self.assertEqual(target.calls[0][1],headers)

    def test_clip_selection_happens_before_upstream_body_deserialization(self):
        headers=[N(classID=74,m_PathID=i,byteSize=128) for i in [5,6]]+[N(classID=4,m_PathID=7,byteSize=32)]
        target,file=manager(headers);wanted=body_identity(file.originalPath,file.offset,file.fileName,'6')
        with patch.dict(sys.modules,runtime_modules()):audit=process_asset_bodies(target,{4,74},body_object_ids={74:[wanted]})
        self.assertEqual(audit['decodedByClass']['74'],1);self.assertEqual(audit['deferredByClass']['74'],1)
        self.assertEqual([h.m_PathID for h in target.calls[0][1]],[6,7])
        target,file=manager(headers);missing=body_identity(file.originalPath,file.offset,file.fileName,'99')
        with patch.dict(sys.modules,runtime_modules()):
            with self.assertRaisesRegex(ValueError,'NOT_IN_SELECTED_HEADERS'):process_asset_bodies(target,{4,74},body_object_ids={74:[missing]})
        self.assertEqual(target.calls,[])

if __name__=='__main__':unittest.main()
