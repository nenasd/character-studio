import struct,sys,unittest
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'tools'))
from anime_render_proxies import renderer_arrays,distance_proxies

BODY,FACE,HAIR,PROXY,WEAPON_PROXY,GO=1872801692219563938,-1813013561223298496,7330243714796417838,-5,9007199254740993,-8466405772793547715


def payload(*arrays,prefix=b''):
    raw=bytearray(prefix)
    raw+=struct.pack('<iq',0,GO)+struct.pack('<i',1)  # owner GameObject pointer and an unrelated int field
    for items in arrays:
        raw+=struct.pack('<i',len(items))
        for item in items:raw+=struct.pack('<iq',0,item)
        raw+=struct.pack('<i',1)  # unrelated serialized field between arrays
    return bytes(raw)


class RenderProxyTests(unittest.TestCase):
    renderers={BODY,FACE,HAIR,PROXY,WEAPON_PROXY}

    def test_primary_lod_controlled_and_secondary_uncontrolled_marks_only_secondary(self):
        proxies,evidence=distance_proxies([payload([BODY,FACE,HAIR],[PROXY])],self.renderers,{BODY,FACE,HAIR})
        self.assertEqual(proxies,[PROXY]);self.assertEqual(evidence['status'],'proxies-identified');self.assertFalse(evidence['fieldNamesVerified'])

    def test_actor_made_only_of_proxies_is_not_stripped(self):
        # Counterexample from ZZZ: an actor variant whose single array holds only merged proxies.
        proxies,evidence=distance_proxies([payload([PROXY,WEAPON_PROXY])],self.renderers,set())
        self.assertEqual(proxies,[]);self.assertEqual(evidence['reason'],'renderer-array-count-1')

    def test_missing_entity_or_unexpected_shapes_keep_every_renderer(self):
        self.assertEqual(distance_proxies([],self.renderers,{BODY})[0],[])
        self.assertEqual(distance_proxies([payload([BODY]),payload([BODY])],self.renderers,{BODY})[0],[])
        self.assertEqual(distance_proxies([payload([BODY,FACE],[PROXY],[HAIR])],self.renderers,{BODY,FACE})[1]['reason'],'renderer-array-count-3')
        self.assertEqual(distance_proxies([payload([BODY,FACE],[PROXY])],self.renderers,{BODY})[1]['reason'],'primary-renderers-not-all-lod-controlled')
        self.assertEqual(distance_proxies([payload([BODY],[PROXY])],self.renderers,{BODY,PROXY})[1]['reason'],'secondary-renderer-has-lod-controller')
        self.assertEqual(distance_proxies([payload([BODY],[BODY])],self.renderers,{BODY})[1]['reason'],'renderer-arrays-overlap')

    def test_pointers_to_non_renderers_and_large_path_ids_are_exact(self):
        arrays=renderer_arrays(payload([WEAPON_PROXY]),self.renderers)
        self.assertEqual(arrays[0]['pathIds'],[WEAPON_PROXY])
        self.assertEqual(renderer_arrays(payload([GO]),self.renderers),[])
        foreign=bytes(struct.pack('<i',1)+struct.pack('<iq',2,BODY))  # nonzero fileId is another file
        self.assertEqual(renderer_arrays(foreign,self.renderers),[])


if __name__=='__main__':unittest.main()
