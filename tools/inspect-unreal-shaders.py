"""Bounded, offline UE 4.24 uniform/D3D11 diagnostics; never executes shaders.

This is an explicit-layout research reader, not an engine/version detector or
an automatic material converter. The caller must establish the name table and
uniform-set offset. Definitions were checked against UE 4.24 serialization:
MaterialUniformExpressions.{h,cpp}, ShaderCore.h, D3D11ShaderResources.h,
RHIDefinitions.h. Unknown expressions/layouts fail without inferred bindings.
"""
import argparse
import hashlib
import json
import math
from pathlib import Path
import struct
import zlib


class FormatError(ValueError):
    pass


class Reader:
    def __init__(self, data, names=(), offset=0):
        self.data, self.names, self.pos = data, names, offset
        self.nodes = 0
        if not 0 <= offset <= len(data):
            raise FormatError('offset outside input')

    def get(self, fmt):
        size = struct.calcsize('<' + fmt)
        if self.pos + size > len(self.data):
            raise FormatError(f'truncated input at {self.pos}')
        values = struct.unpack_from('<' + fmt, self.data, self.pos)
        self.pos += size
        return values[0] if len(values) == 1 else list(values)

    def count(self, maximum=4096):
        value = self.get('i')
        if not 0 <= value <= maximum:
            raise FormatError(f'invalid count {value} at {self.pos - 4}')
        return value

    def fname(self):
        index, number = self.get('ii')
        if not 0 <= index < len(self.names) or number != 0:
            raise FormatError(f'unsupported FName at {self.pos - 8}')
        return self.names[index]

    def parameter(self):
        name, association, index = self.fname(), self.get('B'), self.get('i')
        if association not in (0, 1, 2) or index < -1:
            raise FormatError('invalid material parameter identity')
        return dict(name=name, association=association, index=index)

    def floats(self, fmt):
        values = self.get(fmt)
        if not all(math.isfinite(v) for v in (values if isinstance(values, list) else [values])):
            raise FormatError('nonfinite uniform value')
        return values

    def expression(self, depth=0):
        self.nodes += 1
        if depth >= 64 or self.nodes > 16384:
            raise FormatError('expression budget exceeded')
        start = self.pos
        kind = self.fname()
        prefix = 'FMaterialUniformExpression'
        if not kind.startswith(prefix):
            raise FormatError(f'not a uniform expression: {kind}')
        kind = kind[len(prefix):]
        result = dict(op=kind, offset=start)
        if kind in ('VectorParameter', 'ScalarParameter'):
            result.update(self.parameter())
            result['default'] = self.floats('4f' if kind == 'VectorParameter' else 'f')
        elif kind == 'Constant':
            result.update(value=self.floats('4f'), valueType=self.get('B'))
        elif kind in ('Texture', 'TextureParameter'):
            if kind == 'TextureParameter':
                result.update(self.parameter())
            result.update(textureIndex=self.get('i'), textureLayerIndex=self.get('h'),
                          pageTableLayerIndex=self.get('h'), samplerSource=self.get('i'),
                          virtual=self.get('i'))
            if result['textureIndex'] < 0 or result['virtual'] not in (0, 1):
                raise FormatError('invalid texture expression')
        elif kind in ('FoldedMath', 'AppendVector'):
            result.update(a=self.expression(depth + 1), b=self.expression(depth + 1))
            if kind == 'FoldedMath':
                result.update(operator=self.get('B'), valueType=self.get('I'))
                if result['operator'] > 5:
                    raise FormatError('unsupported folded operator')
            else:
                result['componentsA'] = self.get('I')
        elif kind == 'ComponentSwizzle':
            result.update(input=self.expression(depth + 1), indices=self.get('4b'), elements=self.get('b'))
            if not 1 <= result['elements'] <= 4 or any(
                    not 0 <= v <= 3 for v in result['indices'][:result['elements']]):
                raise FormatError('invalid component swizzle')
        elif kind == 'Clamp':
            result.update(input=self.expression(depth + 1), min=self.expression(depth + 1),
                          max=self.expression(depth + 1))
        else:
            raise FormatError(f'unsupported expression {kind} at {start}')
        result['end'] = self.pos
        return result

    def expressions(self):
        return [self.expression() for _ in range(self.count())]


def read_uniforms(data, names, offset):
    reader = Reader(data, names, offset)
    result = {'layout': 'UE4.24', 'offset': offset}
    for group in ('vectors', 'scalars', 'texture2D', 'textureCube', 'textureVolume',
                  'textureVirtual', 'textureExternal'):
        result[group] = reader.expressions()
    if reader.count() != 0:
        raise FormatError('virtual texture stacks are not supported')
    result['texture2DArray'] = reader.expressions()
    collections = reader.count()
    result['parameterCollections'] = [reader.get('4I') for _ in range(collections)]
    result['end'] = reader.pos
    # Buffer prefix changes with virtual textures. Never label registers then.
    if result['textureVirtual'] or result['textureExternal']:
        result['registerLayout'] = 'unresolved-resource-prefix'
    else:
        result['registerLayout'] = 'vectors-followed-by-packed-scalars'
        for index, expr in enumerate(result['vectors']):
            expr['materialRegister'] = f'[{index}].xyzw'
        for index, expr in enumerate(result['scalars']):
            expr['materialRegister'] = f'[{len(result["vectors"]) + index // 4}].{"xyzw"[index % 4]}'
    return result


def read_d3d11_table(data):
    reader = Reader(data)
    result = {'resourceTableBits': reader.get('I')}
    for key in ('srv', 'samplers', 'uav', 'layoutHashes', 'textures'):
        result[key] = [reader.get('I') for _ in range(reader.count())]
    if data[reader.pos:reader.pos + 4] != b'DXBC':
        raise FormatError('resource table does not end at DXBC')
    result['dxbcOffset'] = reader.pos
    return result


def token_bindings(table, key):
    """Follow table offsets; offset words are not resource tokens."""
    words = table[key]
    bindings = []
    for buffer in range(32):
        if not table['resourceTableBits'] & (1 << buffer):
            continue
        if buffer >= len(words):
            raise FormatError('missing resource stream offset')
        pos = words[buffer]
        if pos == 0:
            continue
        if pos <= buffer or pos >= len(words):
            raise FormatError('invalid resource stream offset')
        while pos < len(words) and words[pos] != 0xffffffff and words[pos] >> 24 == buffer:
            token = words[pos]
            bindings.append(dict(buffer=buffer, resource=(token >> 8) & 0xffff, bind=token & 255))
            pos += 1
        if pos == len(words):
            raise FormatError('unterminated resource stream')
    return bindings


def read_optional_names(data, dxbc_end):
    if len(data) < dxbc_end + 4:
        return []
    optional_size = struct.unpack_from('<I', data, len(data) - 4)[0]
    start = len(data) - optional_size
    if start != dxbc_end:
        raise FormatError('DXBC/optional-data boundary mismatch')
    pos, end, names = start, len(data) - 4, []
    while pos < end:
        if pos + 5 > end:
            raise FormatError('truncated optional entry')
        key, size = data[pos], struct.unpack_from('<I', data, pos + 1)[0]
        pos += 5
        if pos + size > end:
            raise FormatError('optional entry exceeds input')
        if key == ord('u'):
            r = Reader(data[pos:pos + size])
            for _ in range(r.count(32)):
                length = r.count(4096)
                if length == 0:
                    names.append('')
                    continue
                if r.pos + length > len(r.data) or r.data[r.pos + length - 1] != 0:
                    raise FormatError('invalid uniform buffer name')
                names.append(r.data[r.pos:r.pos + length - 1].decode('ascii'))
                r.pos += length
            if r.pos != size:
                raise FormatError('uniform names have trailing bytes')
        pos += size
    return names


def inspect_shader(data, uniforms=None):
    table = read_d3d11_table(data)
    start = table['dxbcOffset']
    if start + 32 > len(data):
        raise FormatError('truncated DXBC header')
    size, chunks = struct.unpack_from('<II', data, start + 24)
    if size < 32 + chunks * 4 or chunks > 64 or start + size > len(data):
        raise FormatError('invalid DXBC size')
    code = data[start:start + size]
    stage = 'unknown'
    for index in range(chunks):
        offset = struct.unpack_from('<I', code, 32 + index * 4)[0]
        if offset + 8 > size:
            raise FormatError('invalid DXBC chunk')
        length = struct.unpack_from('<I', code, offset + 4)[0]
        if offset + 8 + length > size:
            raise FormatError('DXBC chunk exceeds container')
        if code[offset:offset + 4] in (b'SHEX', b'SHDR') and length >= 4:
            stage = {0: 'pixel', 1: 'vertex', 2: 'geometry', 3: 'hull',
                     4: 'domain', 5: 'compute'}.get(struct.unpack_from('<I', code, offset + 8)[0] >> 16, 'unknown')
    names = read_optional_names(data, start + size)
    bindings = token_bindings(table, 'textures')
    for binding in bindings:
        buffer, resource = binding['buffer'], binding['resource']
        binding['bufferName'] = names[buffer] if buffer < len(names) else None
        # Resource members alternate Texture2D_N and its sampler; uniforms are
        # numeric members, not resource entries. Reject odd/unknown mappings.
        if uniforms and binding['bufferName'] == 'Material' and resource % 2 == 0:
            index = resource // 2
            if index < len(uniforms['texture2D']):
                binding['textureExpression'] = uniforms['texture2D'][index]
    return dict(sha256=hashlib.sha256(code).hexdigest(), stage=stage, dxbcOffset=start,
                dxbcBytes=size, uniformBufferNames=names, textureBindings=bindings)


def scan_shaders(data, uniforms=None):
    found = []
    for pos in range(len(data) - 1):
        if data[pos] != 0x78 or int.from_bytes(data[pos:pos + 2], 'big') % 31:
            continue
        try:
            decoder = zlib.decompressobj()
            decoded = decoder.decompress(data[pos:], 16 * 1024 * 1024)
            if not decoder.eof or b'DXBC' not in decoded:
                continue
            found.append(dict(sourceOffset=pos, compressedBytes=len(data) - pos - len(decoder.unused_data),
                              decodedBytes=len(decoded), **inspect_shader(decoded, uniforms)))
        except zlib.error:
            continue
        except (FormatError, UnicodeError, struct.error) as error:
            found.append(dict(sourceOffset=pos, status='unsupported-layout', reason=str(error)))
    return found


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('input', type=Path)
    parser.add_argument('--names', type=Path, required=True, help='verified resource-local name table JSON')
    parser.add_argument('--uniform-offset', type=int, required=True, help='verified UE4.24 uniform-set offset')
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    if args.input.stat().st_size > 32 * 1024 * 1024:
        parser.error('input exceeds 32 MiB research budget')
    data = args.input.read_bytes()
    uniforms = read_uniforms(data, json.loads(args.names.read_text(encoding='utf-8-sig')), args.uniform_offset)
    result = dict(inputSha256=hashlib.sha256(data).hexdigest(), uniforms=uniforms,
                  shaders=scan_shaders(data, uniforms), automaticMaterialConversion=False)
    args.output.write_text(json.dumps(result, indent=2), encoding='utf-8')
    print(json.dumps(dict(shaders=len(result['shaders']), unsupported=sum('reason' in s for s in result['shaders']), vectors=len(uniforms['vectors']),
                          scalars=len(uniforms['scalars']), texture2D=len(uniforms['texture2D']))))


if __name__ == '__main__':
    main()
