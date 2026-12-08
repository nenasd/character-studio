"""Bounded Windows DXBC evidence from serialized Unity shader programs.

Uses the installed loader for structural metadata, standard LZ4 blocks and the
Windows D3D disassembler. Does not execute a game or compiled shader.
"""
import ctypes
import hashlib
import json
import pathlib
import re
import struct
import zlib

VERSION = 4
MAX_DECODED = 256 * 1024 * 1024


def shader_pass_states(parsed, serialize):
    result = []
    for si, sub in enumerate(parsed.m_SubShaders):
        for pi, render_pass in enumerate(sub.m_Passes):
            state = render_pass.m_State
            row = {'id': f'{si}/{pi}', 'name': str(state.m_Name),
                   'tags': {str(t.Key): str(t.Value) for t in state.m_Tags.tags}}
            for name, field in [('culling', 'culling'), ('zWrite', 'zWrite'),
                                ('blend', 'rtBlend'), ('alphaToMask', 'alphaToMask')]:
                row[name] = serialize(getattr(state, field))
            result.append(row)
    return result


def lz4_block(data, size):
    if not 0 <= size <= MAX_DECODED:
        raise ValueError('Shader segment decode budget exceeded')
    out = bytearray()
    pos = 0
    def extra(length):
        nonlocal pos
        if length == 15:
            while True:
                if pos >= len(data):
                    raise ValueError('Truncated LZ4 length')
                n = data[pos]; pos += 1; length += n
                if n != 255:
                    break
        return length
    while pos < len(data):
        token = data[pos]; pos += 1
        literal = extra(token >> 4)
        if pos + literal > len(data) or len(out) + literal > size:
            raise ValueError('Invalid shader LZ4 literal')
        out.extend(data[pos:pos + literal]); pos += literal
        if pos == len(data):
            break
        if pos + 2 > len(data):
            raise ValueError('Truncated LZ4 offset')
        distance = struct.unpack_from('<H', data, pos)[0]; pos += 2
        length = extra(token & 15) + 4
        if not 0 < distance <= len(out) or len(out) + length > size:
            raise ValueError('Invalid shader LZ4 match')
        pattern = out[-distance:]
        out.extend((pattern * ((length + distance - 1) // distance))[:length])
    if len(out) != size:
        raise ValueError('Shader LZ4 size mismatch')
    return out


def material_keywords(material):
    # This reader is intentionally limited to the verified 2019 layout. Other
    # versions remain unknown rather than guessing an offset into source data.
    if int(material.version[0]) != 2019 or str(material.platform) == 'NoTarget':
        return {'status': 'unavailable', 'reason': 'material-header-layout-unverified'}
    try:
        data = bytes(material.GetRawData())
        name_length = struct.unpack_from('<i', data, 0)[0]
        if not 0 <= name_length <= 4096:
            raise ValueError('Invalid material name length')
        name = data[4:4 + name_length].decode('utf8')
        pos = (4 + name_length + 3) & ~3
        file_id, path_id = struct.unpack_from('<iq', data, pos); pos += 12
        if name != str(material.Name) or file_id != int(material.m_Shader.m_FileID) or path_id != int(material.m_Shader.m_PathID):
            raise ValueError('Material header identity mismatch')
        length = struct.unpack_from('<i', data, pos)[0]; pos += 4
        if not 0 <= length <= 65536 or pos + length > len(data):
            raise ValueError('Invalid keyword string length')
        return {'status': 'verified', 'values': data[pos:pos + length].decode('utf8').split(), 'evidence': 'serialized-header-name-and-shader-pointer-checked'}
    except Exception as error:
        return {'status': 'unavailable', 'reason': str(error)}


def program_data(raw):
    code, keywords, local, _ = program_layout(raw)
    return code, keywords, local


def _aligned_name(tail, p, limit=128):
    """Length-prefixed ASCII identifier at p: (name, position after 4-byte padding)."""
    if p + 4 > len(tail):
        return None, None
    n = struct.unpack_from('<i', tail, p)[0]
    if not 1 <= n <= limit or p + 4 + n > len(tail):
        return None, None
    text = tail[p + 4:p + 4 + n]
    if not all(48 <= b <= 57 or 65 <= b <= 90 or 97 <= b <= 122 or b in (36, 95) for b in text):
        return None, None
    return text.decode('ascii'), p + 4 + ((n + 3) & ~3)


def program_parameters(raw, assembly, serialized, common, names, texture_names):
    """Binding parameters for one subprogram.

    Serialized per-program parameters win. A subprogram that declares DXBC
    resources or constant buffers but whose serialized lists are all empty uses
    the pass stage common parameters. Texture slots and missing constant-buffer
    slots stored only after the program code are accepted only when each entry
    matches a distinct DXBC-declared slot; otherwise they stay empty (fail
    closed), as before. Programs needing nothing are returned unchanged.
    """
    keys = ['m_ConstantBuffers', 'm_ConstantBufferBindings', 'm_TextureParams']
    original = {k: serialized.get(k) for k in keys}
    params = {k: list(serialized.get(k) or []) for k in keys}
    origin = 'serialized-subprogram'
    declared_textures = {int(m.group(2)): m.group(1) for m in re.finditer(r'^dcl_resource_(\w+)[^\n]*\bt(\d+)\s*$', assembly, re.M)}
    declared_samplers = {int(m.group(1)) for m in re.finditer(r'^dcl_sampler s(\d+),', assembly, re.M)}
    declared_buffers = {int(m.group(1)) for m in re.finditer(r'^dcl_constantbuffer\s+CB(\d+)\[', assembly, re.M | re.I)}
    if not declared_textures and not declared_buffers:
        return original
    if not any(serialized.get(k) for k in serialized) and common and any(common.get(k) for k in keys):
        params = {k: list(common.get(k) or []) for k in keys}
        origin = 'serialized-stage-common'
    tail = program_layout(raw)[3]
    reverse = {}
    for index, name in names.items():
        reverse.setdefault(name, set()).add(index)
    found_textures, found_buffers = {}, {}
    buffer_names = {names.get(int(b.get('m_NameIndex', -1))) for b in params['m_ConstantBuffers']} - {None}
    for p in range(0, max(0, len(tail) - 8)):
        name, q = _aligned_name(tail, p)
        if name is None:
            continue
        if name in texture_names and q + 16 <= len(tail):
            _, slot, sampler, dim = struct.unpack_from('<iiii', tail, q)
            found_textures.setdefault(name, set()).add((slot, sampler, dim))
        if name in buffer_names and q + 8 <= len(tail):
            # Binding entry: name, array size (1), register slot.
            size, slot = struct.unpack_from('<ii', tail, q)
            if slot in declared_buffers and size == 1:
                found_buffers.setdefault(name, set()).add(slot)
    added = []
    if not params['m_TextureParams'] and declared_textures and found_textures:
        rows = []
        for name, values in found_textures.items():
            if len(values) != 1:
                rows = None; break
            slot, sampler, dim = next(iter(values))
            # D3D_SRV_DIMENSION_TEXTURE2D == 4; Unity's TextureDimension.Tex2D == 2.
            if declared_textures.get(slot) != 'texture2d' or dim != 4 or sampler not in declared_samplers:
                rows = None; break
            rows.append({'m_Name': name, 'm_NameIndex': -1, 'm_Index': slot, 'm_SamplerIndex': sampler, 'm_MultiSampled': False, 'm_Dim': 2})
        # Every material texture entry must name a distinct declared 2D slot.
        # Remaining declared slots (pipeline globals such as shadow maps) stay unnamed.
        if rows and len({r['m_Index'] for r in rows}) == len(rows):
            params['m_TextureParams'] = rows; added.append('textures')
    bound = {int(b.get('m_Index', -1)) for b in params['m_ConstantBufferBindings']}
    for name, slots in found_buffers.items():
        indices = reverse.get(name, set())
        if len(slots) != 1 or len(indices) != 1:
            continue
        slot = next(iter(slots))
        if slot in bound:
            continue
        params['m_ConstantBufferBindings'].append({'m_NameIndex': next(iter(indices)), 'm_Index': slot, 'm_ArraySize': 1}); bound.add(slot)
        added.append('constant-buffer:' + name)
    if not added and origin == 'serialized-subprogram':
        return original
    if added:
        origin += '+program-trailer-matched-to-dxbc-declarations'
    params['origin'] = origin
    return params


def program_layout(raw):
    pos = 0
    def integer():
        nonlocal pos
        value = struct.unpack_from('<i', raw, pos)[0]; pos += 4
        return value
    def strings():
        nonlocal pos
        count = integer()
        if not 0 <= count <= 512:
            raise ValueError('Shader keyword count exceeded')
        result = []
        for _ in range(count):
            n = integer()
            if not 0 <= n <= 4096 or pos + n > len(raw):
                raise ValueError('Invalid shader keyword')
            result.append(raw[pos:pos + n].decode('utf8')); pos = (pos + n + 3) & ~3
        return result
    version, kind = integer(), integer()
    pos += 12
    if version >= 201608170:
        pos += 4
    keywords = strings()
    local = strings() if 201806140 <= version < 202012090 else None
    length = integer()
    if not 0 <= length <= 1024 * 1024 or pos + length > len(raw):
        raise ValueError('Invalid shader bytecode range')
    code = raw[pos:pos + length]
    start = code.find(b'DXBC')
    if start < 0 or start > 64 or start + 32 > len(code):
        raise ValueError('DXBC header is unavailable')
    size = struct.unpack_from('<I', code, start + 24)[0]
    if size < 32 or start + size > len(code):
        raise ValueError('Invalid DXBC container size')
    return code[start:start + size], keywords, local, raw[pos + length:]


def disassemble(code):
    fn = ctypes.WinDLL('d3dcompiler_47.dll').D3DDisassemble
    fn.argtypes = [ctypes.c_void_p, ctypes.c_size_t, ctypes.c_uint, ctypes.c_char_p, ctypes.POINTER(ctypes.c_void_p)]
    fn.restype = ctypes.c_long
    blob = ctypes.c_void_p(); data = ctypes.create_string_buffer(code)
    if fn(data, len(code), 0, None, ctypes.byref(blob)) < 0:
        raise ValueError('D3DDisassemble failed')
    table = ctypes.cast(blob, ctypes.POINTER(ctypes.POINTER(ctypes.c_void_p))).contents
    try:
        pointer = ctypes.WINFUNCTYPE(ctypes.c_void_p, ctypes.c_void_p)(table[3])(blob)
        size = ctypes.WINFUNCTYPE(ctypes.c_size_t, ctypes.c_void_p)(table[4])(blob)
        return ctypes.string_at(pointer, size).decode('utf8').rstrip('\0')
    finally:
        ctypes.WINFUNCTYPE(ctypes.c_ulong, ctypes.c_void_p)(table[2])(blob)


def shader_snapshot(shader, output, serialize=None):
    """All D3D11 fragment candidates, with stable serialized pass identities.

    No candidate count is silently truncated. Budget or decode failures are
    explicit and prevent consumers from treating an incomplete set as proof.
    """
    if serialize is None:
        from Newtonsoft.Json import JsonConvert
        serialize = lambda value: json.loads(str(JsonConvert.SerializeObject(value)))
    parsed = shader.m_ParsedForm
    pass_states = shader_pass_states(parsed, serialize)
    properties = {str(p.m_Name): {'type': str(p.m_Type), 'default': [float(v) for v in p.m_DefValue], 'attributes': [str(a) for a in (getattr(p, 'm_Attributes', []) or [])]} for p in parsed.m_PropInfo.m_Props}
    if shader.compressedBlob is None or shader.platformInfos is not None:
        return {'status': 'unavailable', 'reason': 'shader-container-unsupported'}
    packed = bytes(shader.compressedBlob)
    # Binding layouts and pass states are serialized outside compressed code.
    # Equal bytecode blobs must never alias a different binding layout in cache.
    raw_shader = bytes(shader.GetRawData())
    if len(raw_shader) > MAX_DECODED:
        raise ValueError('Serialized shader evidence budget exceeded')
    digest = hashlib.sha256(raw_shader).hexdigest()
    target = pathlib.Path(output, 'unity-shaders', digest + '.json')
    cache = pathlib.Path(__file__).resolve().parents[1] / '.cache/unity-shader-evidence' / (str(VERSION) + '-' + digest + '.json')
    if cache.is_file():
        cached = json.loads(cache.read_text(encoding='utf8'))
        if cached.get('decodedBytes', MAX_DECODED + 1) > MAX_DECODED:
            raise ValueError('Cached shader evidence exceeds decoder budget')
        target.parent.mkdir(parents=True, exist_ok=True); target.write_bytes(cache.read_bytes())
        return {'status': 'available', 'file': 'unity-shaders/' + target.name, 'sha256': digest, 'decoderVersion': VERSION, 'passStates': pass_states}
    programs, bindings, failures, local_universe, assemblies = {}, {}, [], set(), {}
    texture_names = {name for name, p in properties.items() if 'tex' in p['type'].lower()}
    candidate_count = 0
    for platform in range(len(shader.platforms)):
        if 'D3D11' not in str(shader.platforms[platform]).upper():
            continue
        sizes = [int(n) for n in shader.decompressedLengths[platform]]
        if sum(sizes) > MAX_DECODED:
            raise ValueError('Shader decode budget exceeded')
        segments = []
        for segment, size in enumerate(sizes):
            start = int(shader.offsets[platform][segment]); length = int(shader.compressedLengths[platform][segment])
            segments.append(lz4_block(packed[start:start + length], size))
        count = struct.unpack_from('<i', segments[0], 0)[0]
        if not 0 <= count <= 100000 or 4 + count * 12 > len(segments[0]):
            raise ValueError('Invalid shader program entry table')
        entries = [struct.unpack_from('<iii', segments[0], 4 + i * 12) for i in range(count)]
        for si, sub in enumerate(parsed.m_SubShaders):
            for pi, render_pass in enumerate(sub.m_Passes):
                names = {int(p.Value): str(p.Key) for p in render_pass.m_NameIndices}
                for candidate in render_pass.progFragment.m_SubPrograms:
                    if 'DX11Pixel' not in str(candidate.m_GpuProgramType) and 'D3D11Pixel' not in str(candidate.m_GpuProgramType):
                        continue
                    candidate_count += 1
                    try:
                        offset, length, segment = entries[int(candidate.m_BlobIndex)]
                        if not 0 <= segment < len(segments) or offset < 0 or length < 0 or offset + length > len(segments[segment]):
                            raise ValueError('Invalid shader program range')
                        raw_program = bytes(segments[segment][offset:offset + length])
                        code, keywords, local = program_data(raw_program)
                        local_universe.update(local or [])
                        sha = hashlib.sha256(code).hexdigest()
                        if sha not in assemblies:
                            assemblies[sha] = disassemble(code)
                        common = render_pass.progFragment.m_CommonParameters
                        parameters = program_parameters(raw_program, assemblies[sha], serialize(candidate.m_Parameters or common or candidate), serialize(common) if common else {}, names, texture_names)
                        bind = {'names': names, 'parameters': parameters}
                        binding_id = hashlib.sha256(json.dumps(bind, sort_keys=True).encode()).hexdigest()
                        bindings[binding_id] = bind
                        key = sha + ':' + binding_id
                        if key not in programs:
                            programs[key] = {'sha256': sha, 'binding': binding_id, 'assembly': assemblies[sha], 'variants': []}
                        programs[key]['variants'].append({'pass': str(render_pass.m_State.m_Name), 'passId': f'{si}/{pi}', 'keywords': keywords, 'localKeywords': local, 'blobIndex': int(candidate.m_BlobIndex)})
                    except Exception as error:
                        failures.append({'pass': str(render_pass.m_State.m_Name), 'blobIndex': int(candidate.m_BlobIndex), 'reason': str(error)})
    evidence = {'schemaVersion': VERSION, 'shaderSource': {'cab': str(shader.assetsFile.fileName), 'pathId': str(shader.m_PathID)}, 'sha256': digest, 'properties': properties, 'bindings': bindings, 'programs': list(programs.values()), 'candidateCount': candidate_count, 'failures': failures, 'localKeywordUniverse': sorted(local_universe), 'allCandidatesVisited': True}
    data = json.dumps(evidence, separators=(',', ':')).encode()
    if len(data) > MAX_DECODED:
        raise ValueError('Shader evidence budget exceeded')
    wrapper = {'encoding': 'zlib-base64', 'decodedBytes': len(data), 'sha256': hashlib.sha256(data).hexdigest(), 'payload': __import__('base64').b64encode(zlib.compress(data)).decode()}
    payload = json.dumps(wrapper).encode(); cache.parent.mkdir(parents=True, exist_ok=True)
    # Atomic publication, safe for concurrent extraction jobs.
    pending = cache.with_name(cache.name + '.' + __import__('uuid').uuid4().hex + '.pending')
    pending.write_bytes(payload); pending.replace(cache)
    target.parent.mkdir(parents=True, exist_ok=True); target.write_bytes(payload)
    return {'status': 'available', 'file': 'unity-shaders/' + target.name, 'sha256': digest, 'decoderVersion': VERSION, 'passStates': pass_states}
