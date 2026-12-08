import json
import pathlib
import sys
import tempfile
import unittest

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1] / 'tools'))
from component_audit import audit_prepared


class ComponentAuditTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = pathlib.Path(self.temp.name)
        self.addCleanup(self.temp.cleanup)
        self.doc = {'meshes': [{'primitives': [{'attributes': {'POSITION': 0}, 'material': 0}]} for _ in range(2)], 'accessors': [{'count': 10}], 'materials': [{'pbrMetallicRoughness': {'baseColorFactor': [1, 1, 1, 1]}}], 'nodes': [{'name': 'Bip001-Head', 'children': [1]}, {'name': 'hair'}]}
        for role in ['body', 'hair']:
            (self.root / (role + '.gltf')).write_text(json.dumps({'meshes': [self.doc['meshes'][0]]}))
        self.plan = {'body': {'asset': '/Game/Body', 'exported': str(self.root / 'body.gltf')}, 'hair': {'asset': '/Game/Hair', 'exported': str(self.root / 'hair.gltf'), 'appearanceLinkVerified': True}}
        (self.root / 'manifest.json').write_text(json.dumps({'model': 'character.gltf'}))

    def audit(self):
        (self.root / 'character.gltf').write_text(json.dumps(self.doc))
        return audit_prepared(self.root, self.plan)

    def test_selected_hair_geometry_and_head_attachment_pass(self):
        self.assertEqual(self.audit()['status'], 'passed')

    def test_body_geometry_does_not_hide_missing_selected_hair(self):
        self.doc['meshes'].pop()
        result = self.audit()
        self.assertEqual(result['status'], 'failed')
        self.assertIn('HAIR_MISSING', [i['code'] for i in result['issues']])

    def test_detached_hair_is_rejected_even_with_valid_vertices(self):
        self.doc['nodes'][0]['children'] = []
        self.assertIn('HAIR_ATTACHMENT_UNRESOLVED', [i['code'] for i in self.audit()['issues']])

    def test_unknown_hair_composition_never_becomes_complete(self):
        self.plan['hair'] = None
        self.assertEqual(self.audit()['status'], 'warning')

    def test_shared_hair_cannot_certify_original_style(self):
        self.plan['hair']['appearanceLinkVerified'] = False
        result = self.audit()
        self.assertEqual(result['status'], 'warning')
        self.assertTrue(result['items'][1]['headAttached'])

    def test_black_opacity_texture_is_detected(self):
        from PIL import Image
        Image.new('RGB', (4, 4), (0, 0, 0)).save(self.root / 'mask.png')
        self.doc['images'] = [{'uri': 'mask.png'}]
        self.doc['textures'] = [{'source': 0}]
        self.doc['materials'][0].update({'alphaMode': 'MASK', 'alphaCutoff': .4, 'extras': {'studioAlphaTexture': 0}})
        self.assertIn('HAIR_FULLY_TRANSPARENT', [i['code'] for i in self.audit()['issues']])

    def test_source_renderer_missing_cannot_pass(self):
        self.plan = {'sourceAudit': {'status': 'incomplete', 'missing': ['actor/body/hair']}}
        self.assertEqual(self.audit()['status'], 'failed')

    def test_custom_runtime_attachment_never_claims_complete_behavior(self):
        self.plan = {'sourceAudit': {'status': 'pass', 'runtimeDependencies': [{'verifiedSource': True, 'behaviorReproduced': False}]}}
        result = self.audit()
        self.assertEqual(result['status'], 'warning')
        self.assertIn('CUSTOM_ATTACHMENT_RUNTIME_UNIMPLEMENTED', [i['code'] for i in result['issues']])

    def test_unverified_source_alias_is_not_a_verified_component_pass(self):
        self.plan = {'sourceAudit': {'status': 'pass', 'referenceResolution': {'unverifiedAliases': [{'renderer': 'shared'}]}}}
        result = self.audit()
        self.assertEqual(result['status'], 'warning')
        self.assertIn('MESH_REFERENCE_ALIAS_UNVERIFIED', [i['code'] for i in result['issues']])


if __name__ == '__main__':
    unittest.main()
