"""Observe exact upstream Texture2D -> PNG mappings without resizing assets."""
import struct
import hashlib
import json
import pathlib


def evaluate_texture_policy(textures):
    downscaled = [t['name'] for t in textures if t.get('source') and t['exported'].get('width') is not None and (t['exported']['width'] < t['width'] or t['exported']['height'] < t['height'])]
    return {'allSelectedTexturesKeepSourceDimensions': bool(textures) and all(t['dimensionsMatch'] for t in textures),
            'downscaledTextures': downscaled, 'downscaleDetected': bool(downscaled),
            'unresolvedSourceMappings': sum(t.get('source') is None for t in textures),
            'pixelPrecisionConvertedTextures': [t['name'] for t in textures if t.get('pixelPrecisionConverted')]}


def inspect_texture_quality(model, output=None):
    from System.Reflection import BindingFlags
    # Pinned upstream converter owns the exact mapping, including duplicate
    # texture names with numbered suffixes. Do not guess source identity by name.
    field = model.GetType().GetField('textureNameDictionary', BindingFlags.NonPublic | BindingFlags.Instance)
    mapping = {} if field is None else {str(pair.Value): pair.Key for pair in field.GetValue(model)}
    textures = []
    for texture in model.TextureList:
        name = str(texture.Name)
        data = bytes(texture.Data)
        png = len(data) >= 26 and data[:8] == b'\x89PNG\r\n\x1a\n'
        width, height = struct.unpack('>II', data[16:24]) if png else (None, None)
        source = mapping.get(name)
        original = None if source is None else {
            'name': str(source.Name), 'pathId': str(source.m_PathID),
            'cab': str(source.assetsFile.fileName), 'file': str(source.assetsFile.originalPath),
            'width': int(source.m_Width), 'height': int(source.m_Height),
            'format': str(source.m_TextureFormat), 'mipCount': int(source.m_MipCount)}
        preserved_original = {'preserved': False, 'reason': 'source_mapping_or_output_unavailable'}
        if source is not None and output is not None:
            try:
                raw = bytes(source.image_data.GetData())
                if len(raw) != int(source.image_data.Size):
                    raise ValueError('Source image_data payload was truncated')
                identity = original['cab'] + ':' + original['pathId'] + ':' + original['file']
                asset_id = hashlib.sha256(identity.encode()).hexdigest()[:24]
                raw_dir = pathlib.Path(output) / 'source-textures'
                raw_dir.mkdir(exist_ok=True)
                raw_path = raw_dir / (asset_id + '.bin')
                raw_path.write_bytes(raw)
                preserved_original = {'preserved': True, 'file': 'source-textures/' + asset_id + '.bin', 'metadata': 'source-textures/' + asset_id + '.json', 'sha256': hashlib.sha256(raw).hexdigest(), 'bytes': len(raw), 'payload': 'exact-source-Texture2D-image_data-including-provided-mips'}
                (raw_dir / (asset_id + '.json')).write_text(json.dumps({'source': original, 'preservedOriginal': preserved_original, 'unavailableStrippedMipsKnown': False, 'viewerPreview': name}, ensure_ascii=False, indent=2), encoding='utf8')
            except Exception as error:
                preserved_original = {'preserved': False, 'reason': str(error)}
        floating_source = bool(original and any(x in original['format'] for x in ['Half','Float','BC6H']))
        same_size = original is not None and original['width'] == width and original['height'] == height
        textures.append({'name': name, 'source': original,
                         'width': original['width'] if original else None,
                         'height': original['height'] if original else None,
                         'exported': {'width': width, 'height': height, 'format': 'png' if png else 'unknown',
                                      'bitDepth': data[24] if png else None,
                                      'colorType': data[25] if png else None},
                         'dimensionsMatch': same_size,
                         'mip': {'decodedLevelInSelectedAsset': 0 if same_size else None,
                                 'sourceMipCount': original['mipCount'] if original else None,
                                 'strippedMipCountKnown': False,
                                 'higherResolutionSiblingAssetsVerified': False},
                         'lod': {'textureVariantOrQualityTierKnown': False},
                         'sourceMapping': 'upstream-converter-textureNameDictionary' if original else 'unresolved',
                         'pixelPrecisionConverted': floating_source,
                         'preservedOriginal': preserved_original,
                         'previewPrecision': {'format': 'png' if png else 'unknown', 'bitsPerChannel': data[24] if png else None, 'sourceFloatingPoint': floating_source, 'sourcePrecisionPreservedInPreview': False if floating_source else None}})
    matched = sum(t['dimensionsMatch'] for t in textures)
    return {'status': 'selected-source-resolution-preserved' if textures and matched == len(textures) else 'unverified-or-mismatched',
            'textures': textures,
            'checks': evaluate_texture_policy(textures),
            'summary': {'exportedTextures': len(textures), 'exactSourceDimensionMatches': matched,
                        'resizedByBridge': False, 'highestAvailableGameTextureTierVerified': False,
                        'originalToonShadersReproduced': False, 'originalPayloadsPreserved': sum(t['preservedOriginal']['preserved'] for t in textures), 'originalPayloadBytes': sum(t['preservedOriginal'].get('bytes', 0) for t in textures)},
            'warnings': ['Floating-point source precision is reduced in viewer PNG previews: ' + t['name'] for t in textures if t['pixelPrecisionConverted']] + ['Original texture payload could not be preserved: ' + t['name'] for t in textures if not t['preservedOriginal']['preserved']],
            'limitations': ['Level zero means the largest image declared in the selected Texture2D asset, not proof of the globally highest installed texture variant.',
                            'The pinned upstream parser does not retain m_MipsStripped; unavailable stripped or external higher mips cannot be certified.',
                            'PNG conversion and dimension preservation do not establish original pixel precision, material/shader fidelity or game lighting.']}
