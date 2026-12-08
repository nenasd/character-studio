"""Offline format/binding tests, without game files or D3D execution."""
import importlib.util
from pathlib import Path
import struct
import unittest
import zlib

spec = importlib.util.spec_from_file_location('shader_inspection', Path(__file__).resolve().parents[1] / 'tools/inspect-unreal-shaders.py')
shader = importlib.util.module_from_spec(spec)
spec.loader.exec_module(shader)


def pack(fmt, *values):
    return struct.pack('<' + fmt, *values)


def array(values):
    return pack('i', len(values)) + b''.join(pack('I', value) for value in values)


def fixture():
    # Numeric scalar at Material[0].x; one texture, plus its sampler.
    names = ['FMaterialUniformExpressionScalarParameter', 'ArbitraryExponent',
             'FMaterialUniformExpressionTextureParameter', 'ArbitraryTexture']
    scalar = pack('iiiiBif', 0, 0, 1, 0, 2, -1, 2.5)
    texture = pack('iiiiBiihhii', 2, 0, 3, 0, 2, -1, 7, -1, -1, 0, 0)
    uniforms = pack('ii', 0, 1) + scalar + pack('i', 1) + texture + pack('i', 0) * 7
    # Synthetic structural container, deliberately not executable shader code.
    dxbc = b'DXBC' + bytes(16) + pack('III', 1, 48, 1) + pack('I', 36) + b'SHEX' + pack('II', 4, 0x50)
    table = pack('I', 2) + array([0, 0, 0xffffffff]) * 3 + array([0, 123]) + array([0, 2, 0x01000003, 0xffffffff])
    name_data = pack('i', 2) + pack('i', 0) + pack('i', 9) + b'Material\0'
    optional = b'u' + pack('I', len(name_data)) + name_data
    decoded = table + dxbc + optional + pack('I', len(optional) + 4)
    return names, uniforms, decoded


class InspectionTests(unittest.TestCase):
    def test_parameter_identity_and_register_layout(self):
        names, data, _ = fixture()
        result = shader.read_uniforms(data, names, 0)
        self.assertEqual(result['end'], len(data))
        self.assertEqual(result['scalars'][0]['name'], 'ArbitraryExponent')
        self.assertEqual(result['scalars'][0]['materialRegister'], '[0].x')
        self.assertEqual(result['texture2D'][0]['textureIndex'], 7)

    def test_real_table_token_instead_of_slot_guess(self):
        names, data, decoded = fixture()
        result = shader.inspect_shader(decoded, shader.read_uniforms(data, names, 0))
        self.assertEqual(result['uniformBufferNames'], ['', 'Material'])
        binding = result['textureBindings'][0]
        self.assertEqual(binding['bind'], 3)
        self.assertEqual(binding['textureExpression']['name'], 'ArbitraryTexture')

    def test_truncation_and_unknown_expression_fail(self):
        names, data, _ = fixture()
        with self.assertRaises(shader.FormatError):
            shader.read_uniforms(data[:-1], names, 0)
        names[0] = 'FMaterialUniformExpressionUnimplemented'
        with self.assertRaises(shader.FormatError):
            shader.read_uniforms(data, names, 0)

    def test_budget_and_invalid_offsets_fail(self):
        with self.assertRaises(shader.FormatError):
            shader.read_uniforms(pack('i', 1000000), [], 0)
        with self.assertRaises(shader.FormatError):
            shader.Reader(b'', offset=-1)
        with self.assertRaises(shader.FormatError):
            shader.token_bindings({'resourceTableBits': 2, 'textures': [0, 200]}, 'textures')

    def test_unknown_buffer_is_not_material(self):
        names, data, decoded = fixture()
        decoded = decoded.replace(b'Material', b'OtherBuf')
        result = shader.inspect_shader(decoded, shader.read_uniforms(data, names, 0))
        self.assertNotIn('textureExpression', result['textureBindings'][0])

    def test_compressed_scan_and_boundary_validation(self):
        _, _, decoded = fixture()
        found = shader.scan_shaders(b'prefix' + zlib.compress(decoded) + b'suffix')
        self.assertEqual(len(found), 1)
        self.assertEqual(found[0]['sourceOffset'], 6)
        broken = decoded[:-4] + pack('I', 0)
        with self.assertRaises(shader.FormatError):
            shader.inspect_shader(broken)


if __name__ == '__main__':
    unittest.main()
