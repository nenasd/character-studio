import pathlib
import struct
import sys
import types
import unittest
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1] / 'tools'))
from unity_shader_snapshot import lz4_block, material_keywords, program_data, program_parameters, shader_pass_states


class UnityShaderBoundsTests(unittest.TestCase):
    def test_pass_tags_come_from_render_state_and_duplicate_names_keep_stable_ids(self):
        obj = types.SimpleNamespace
        def render_pass(mode):
            state = obj(m_Name='Repeated', m_Tags=obj(tags=[obj(Key='LightMode', Value=mode)]),
                        culling=2, zWrite=1, rtBlend=[], alphaToMask=0)
            return obj(m_State=state, m_Tags=obj(tags=[]))
        parsed = obj(m_SubShaders=[obj(m_Passes=[render_pass('ForwardBase')]),
                                   obj(m_Passes=[render_pass('ShadowCaster')])])
        states = shader_pass_states(parsed, lambda value: value)
        self.assertEqual([p['id'] for p in states], ['0/0', '1/0'])
        self.assertEqual([p['tags']['LightMode'] for p in states], ['ForwardBase', 'ShadowCaster'])

    def test_literal_and_overlapping_match(self):
        self.assertEqual(lz4_block(b'\x30abc', 3), b'abc')
        self.assertEqual(lz4_block(b'\x14a\x01\x00', 9), b'a' * 9)
        self.assertEqual(lz4_block(b'\xf0\x05' + b'x' * 20, 20), b'x' * 20)

    def test_malformed_lz4_ranges_are_rejected(self):
        for data, length in [(b'\x30a', 3), (b'\x00\x00\x00', 4), (b'\x30abc', 4), (b'\xf0', 16)]:
            with self.assertRaises((ValueError, struct.error)):
                lz4_block(data, length)

    def test_material_header_requires_matching_name_shader_pointer_and_version(self):
        name = 'Surface'.encode(); raw = struct.pack('<i', len(name)) + name
        raw += b'\0' * ((-len(raw)) % 4) + struct.pack('<iq', 2, 123)
        keywords = b'FEATURE SECOND'; raw += struct.pack('<i', len(keywords)) + keywords
        material = types.SimpleNamespace(version=[2019, 4, 40], platform='StandaloneWindows64', Name='Surface', m_Shader=types.SimpleNamespace(m_FileID=2, m_PathID=123), GetRawData=lambda: raw)
        self.assertEqual(material_keywords(material)['values'], ['FEATURE', 'SECOND'])
        material.m_Shader.m_PathID = 124
        self.assertEqual(material_keywords(material)['status'], 'unavailable')
        material.version = [2022, 3, 0]
        self.assertEqual(material_keywords(material)['status'], 'unavailable')

    def test_program_code_length_must_stay_inside_original_entry(self):
        header = struct.pack('<ii', 201806140, 17) + b'\0' * 16 + struct.pack('<ii', 0, 0)
        with self.assertRaises(ValueError):
            program_data(header + struct.pack('<i', 100) + b'DXBC')

    def _program(self, tail):
        code = b'DXBC' + b'\0' * 20 + struct.pack('<I', 32) + b'\0' * 4
        header = struct.pack('<ii', 201806140, 17) + b'\0' * 12 + b'\0' * 4 + struct.pack('<i', 0) + struct.pack('<i', 0)
        return header + struct.pack('<i', len(code)) + code + tail

    @staticmethod
    def _name(text):
        raw = text.encode()
        return struct.pack('<i', len(raw)) + raw + b'\0' * ((-len(raw)) % 4)

    def test_trailer_bindings_fill_empty_parameters_only_when_matching_dxbc_declarations(self):
        assembly = ('dcl_sampler s0, mode_default\n'
                    'dcl_resource_texture2d (float,float,float,float) t0\n'
                    'dcl_resource_texture2d (float,float,float,float) t5\n'
                    'dcl_constantbuffer CB2[1], immediateIndexed')
        tail = b'\0' * 6 + self._name('_BaseTex') + struct.pack('<iiii', 0, 0, 0, 4) + self._name('PerMaterial') + struct.pack('<iii', 1, 2, 0)
        empty = {'m_ConstantBuffers': [], 'm_ConstantBufferBindings': [], 'm_TextureParams': []}
        common = {'m_ConstantBuffers': [{'m_NameIndex': 5, 'm_VectorParams': []}], 'm_ConstantBufferBindings': [], 'm_TextureParams': []}
        params = program_parameters(self._program(tail), assembly, empty, common, {5: 'PerMaterial'}, {'_BaseTex'})
        self.assertEqual(params['m_TextureParams'], [{'m_Name': '_BaseTex', 'm_NameIndex': -1, 'm_Index': 0, 'm_SamplerIndex': 0, 'm_MultiSampled': False, 'm_Dim': 2}])
        self.assertEqual(params['m_ConstantBufferBindings'], [{'m_NameIndex': 5, 'm_Index': 2, 'm_ArraySize': 1}])
        self.assertIn('program-trailer-matched-to-dxbc-declarations', params['origin'])
        # An entry naming an undeclared slot is rejected; nothing is guessed.
        bad = b'\0' * 6 + self._name('_BaseTex') + struct.pack('<iiii', 0, 3, 0, 4)
        self.assertEqual(program_parameters(self._program(bad), assembly, empty, common, {5: 'PerMaterial'}, {'_BaseTex'})['m_TextureParams'], [])
        # Programs that declare nothing, or already carry serialized bindings, are returned unchanged.
        self.assertIs(program_parameters(self._program(tail), 'ret', empty, common, {5: 'PerMaterial'}, {'_BaseTex'})['m_TextureParams'], empty['m_TextureParams'])
        own = {'m_ConstantBuffers': [], 'm_ConstantBufferBindings': [{'m_NameIndex': 5, 'm_Index': 2}], 'm_TextureParams': [{'m_NameIndex': 9, 'm_Index': 0, 'm_Dim': 2}]}
        self.assertEqual(program_parameters(self._program(tail), assembly, own, common, {5: 'PerMaterial'}, {'_BaseTex'}), own)


if __name__ == '__main__':
    unittest.main()
