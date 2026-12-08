"""Decode bounded serialized shader evidence from the ordinary Unity worker."""
import argparse
import base64
import gc
import json
import pathlib
from types import SimpleNamespace
import unity_shader_snapshot as decoder
from unity_vertex_snapshot import vertex_snapshot
from bounded_process import limit_memory


def convert(value, name=None):
    if name in ('m_NameIndices', 'tags') and isinstance(value, dict):
        return [SimpleNamespace(Key=k, Value=v) for k, v in value.items()]
    if isinstance(value, dict):
        return SimpleNamespace(**{k: convert(v, k) for k, v in value.items()})
    if isinstance(value, list):
        return [convert(v) for v in value]
    return value


def plain(value):
    if isinstance(value, SimpleNamespace):
        return {k: plain(v) for k, v in vars(value).items()}
    if isinstance(value, list):
        return [plain(v) for v in value]
    return value


def main():
    limit_memory()
    parser = argparse.ArgumentParser()
    parser.add_argument('directory', type=pathlib.Path)
    args = parser.parse_args()
    root = args.directory.resolve()
    source_file = root / 'unity-material-source.json'
    source = json.loads(source_file.read_text(encoding='utf8'))
    decoder.MAX_DECODED = 96 * 1024 * 1024
    results = {}
    for material in source['materials']:
        shader = material.get('shader') or {}
        ref = shader.get('compiledInput') or {}
        if ref.get('status') != 'available':
            continue
        key = ref['file']
        if key not in results:
            print(json.dumps({'stage': 'decode-unity-shader', 'source': shader.get('source')}), flush=True)
            file = (root / key).resolve()
            if not file.is_relative_to(root) or file.stat().st_size > 128 * 1024 * 1024:
                raise ValueError('Shader evidence input exceeds path/size budget')
            document = json.loads(file.read_text(encoding='utf8'))
            raw = base64.b64decode(document['raw'], validate=True)
            if len(raw) > 64 * 1024 * 1024:
                raise ValueError('Raw shader budget exceeded')
            import hashlib
            if hashlib.sha256(raw).hexdigest() != ref['sha256']:
                raise ValueError('Raw shader identity mismatch')
            model = SimpleNamespace(m_ParsedForm=convert(document['parsed']), compressedBlob=base64.b64decode(document['compressedBlob'] or ''), platformInfos={} if document['unsupported'] else None,
                                    platforms=document['platforms'], offsets=document['offsets'], compressedLengths=document['compressedLengths'], decompressedLengths=document['decompressedLengths'],
                                    GetRawData=lambda: raw, assetsFile=SimpleNamespace(fileName=document['source']['cab']), m_PathID=document['source']['pathId'])
            try:
                results[key] = decoder.shader_snapshot(model, root, serialize=plain)
                try:
                    results[key]['vertex'] = vertex_snapshot(model, root, serialize=plain)
                except Exception as error:
                    results[key]['vertex'] = {'status': 'unavailable', 'reason': type(error).__name__ + ': ' + str(error)}
            except Exception as error:
                results[key] = {'status': 'unavailable', 'reason': type(error).__name__ + ': ' + str(error)}
            del model, document, raw
            gc.collect()
        shader['compiled'] = results[key]
    pending = source_file.with_suffix('.json.pending')
    pending.write_text(json.dumps(source, separators=(',', ':')), encoding='utf8')
    pending.replace(source_file)
    print(json.dumps({'stage': 'unity-shader-evidence', 'shaders': len(results), 'available': sum(v.get('status') == 'available' for v in results.values()), 'results': {k: {name: value for name, value in v.items() if name in ('status', 'reason', 'file', 'sha256')} for k, v in results.items()}}), flush=True)


if __name__ == '__main__':
    main()
