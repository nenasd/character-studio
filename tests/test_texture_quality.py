import pathlib,sys,unittest
sys.path.insert(0,str(pathlib.Path(__file__).resolve().parents[1]/'tools'))
from unity_texture_quality import evaluate_texture_policy
class TextureQualityTests(unittest.TestCase):
 def texture(self,width,height,exported_width,exported_height):
  return {'name':'source.png','source':{'width':width,'height':height},'width':width,'height':height,'exported':{'width':exported_width,'height':exported_height},'dimensionsMatch':(width,height)==(exported_width,exported_height)}
 def test_full_source_size_passes(self):
  q=evaluate_texture_policy([self.texture(2048,2048,2048,2048)]);self.assertTrue(q['allSelectedTexturesKeepSourceDimensions']);self.assertFalse(q['downscaleDetected'])
 def test_downscale_in_either_axis_is_rejected(self):
  for size in [(1024,2048),(2048,1024),(1024,1024)]:
   with self.subTest(size=size):
    q=evaluate_texture_policy([self.texture(2048,2048,*size)]);self.assertTrue(q['downscaleDetected']);self.assertEqual(q['downscaledTextures'],['source.png'])
 def test_unknown_original_is_unverified_not_fabricated(self):
  q=evaluate_texture_policy([{'name':'unknown.png','source':None,'width':None,'height':None,'exported':{'width':512,'height':512},'dimensionsMatch':False}]);self.assertEqual(q['unresolvedSourceMappings'],1);self.assertFalse(q['allSelectedTexturesKeepSourceDimensions']);self.assertFalse(q['downscaleDetected'])
if __name__=='__main__':unittest.main()
