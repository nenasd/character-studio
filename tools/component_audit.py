"""Source-aware assembly checks. Unknown source composition is never a pass.

Geometry and texture checks cannot certify the intended hairstyle or game shader.
"""
import argparse
import json
import pathlib


def audit_prepared(directory, plan=None):
    directory = pathlib.Path(directory)
    plan = plan or {}
    manifest = json.loads((directory / 'manifest.json').read_text(encoding='utf8'))
    doc = json.loads((directory / manifest['model']).read_text(encoding='utf8'))
    issues, items = [], []
    meshes = doc.get('meshes', [])
    accessors = doc.get('accessors', [])
    materials = doc.get('materials', [])

    def issue(code, message, severity='error'):
        issues.append({'code': code, 'message': message, 'severity': severity})

    def indices_for(source, start):
        if not source or not source.get('exported'):
            return []
        original = json.loads(pathlib.Path(source['exported']).read_text(encoding='utf8'))
        return list(range(start, start + len(original.get('meshes', []))))

    def inspect_meshes(indices):
        vertices = 0
        for index in indices:
            if index >= len(meshes):
                issue('MESH_NOT_IMPORTED', f'선택한 원본 메시 {index}가 결과에 없습니다.')
                continue
            for p in meshes[index].get('primitives', []):
                position = p.get('attributes', {}).get('POSITION')
                if position is None or position >= len(accessors) or accessors[position].get('count', 0) <= 0:
                    issue('EMPTY_GEOMETRY', f'메시 {index}의 정점이 없습니다.')
                else:
                    vertices += accessors[position]['count']
                if 'material' in p and p['material'] >= len(materials):
                    issue('MATERIAL_UNRESOLVED', f'메시 {index}의 재질 참조가 없습니다.')
        return vertices

    inspect_meshes(range(len(meshes)))
    if not meshes:
        issue('NO_GEOMETRY', '출력 메시가 없습니다.')
    body = plan.get('body')
    hair = plan.get('hair')
    if body:
        body_indices = indices_for(body, 0)
        count = inspect_meshes(body_indices)
        items.append({'role': 'body', 'status': 'passed' if count else 'failed', 'source': body['asset'], 'meshes': body_indices, 'vertices': count})
        if not count:
            issue('BODY_MISSING', '선택한 몸체의 메시가 없습니다.')
        if hair and hair.get('asset'):
            hair_indices = indices_for(hair, len(body_indices))
            hair_vertices = inspect_meshes(hair_indices)
            if not hair_vertices:
                issue('HAIR_MISSING', '선택한 별도 머리카락 메시가 누락됐습니다.')
            nodes = doc.get('nodes', [])
            expected = pathlib.Path(hair.get('exported', '')).stem
            child = next((i for i, n in enumerate(nodes) if n.get('name') == expected), None)
            head = next((i for i, n in enumerate(nodes) if n.get('name') in ('Bip001-Head', 'Bip001_Head')), None)
            descendants, stack = set(), [head] if head is not None else []
            while stack:
                index = stack.pop()
                if index in descendants:
                    continue
                descendants.add(index)
                stack.extend(nodes[index].get('children', []))
            attached = child is not None and child in descendants
            if not attached:
                issue('HAIR_ATTACHMENT_UNRESOLVED', '머리카락이 머리 관절 아래에 연결되지 않았습니다.')
            visible_materials = []
            for index in hair_indices:
                if index >= len(meshes):
                    continue
                for p in meshes[index].get('primitives', []):
                    m = materials[p['material']] if 'material' in p and p['material'] < len(materials) else {}
                    alpha = m.get('pbrMetallicRoughness', {}).get('baseColorFactor', [1, 1, 1, 1])[3]
                    cutoff = m.get('alphaCutoff', .5) if m.get('alphaMode') == 'MASK' else 0
                    visible = alpha > cutoff
                    texture_index = m.get('extras', {}).get('studioAlphaTexture')
                    if texture_index is not None:
                        try:
                            from PIL import Image
                            image_index = doc['textures'][texture_index]['source']
                            uri = doc['images'][image_index]['uri']
                            with Image.open(directory / uri) as image:
                                # Three.js alphaMap samples the green channel.
                                extrema = image.convert('RGB').getchannel('G').getextrema()
                            visible = visible and extrema[1] / 255 * alpha > cutoff
                        except Exception as exc:
                            issue('HAIR_ALPHA_UNRESOLVED', '머리카락 투명도 텍스처 검사 실패: ' + str(exc))
                            visible = False
                    visible_materials.append(visible)
            if visible_materials and not any(visible_materials):
                issue('HAIR_FULLY_TRANSPARENT', '머리카락 재질이 완전히 투명합니다.')
            hair_errors = any(i['severity'] == 'error' and i['code'].startswith(('HAIR', 'MESH')) for i in issues)
            items.append({'role': 'hair', 'status': 'failed' if hair_errors else 'passed', 'source': hair['asset'], 'meshes': hair_indices, 'vertices': hair_vertices, 'headAttached': attached, 'selection': hair.get('selection', 'dedicated'), 'appearanceLinkVerified': hair.get('appearanceLinkVerified', False)})
            if not hair.get('appearanceLinkVerified', False):
                issue('SHARED_HAIR_STYLE_UNVERIFIED', '공용 머리카락을 연결했습니다. 이 외형의 원래 헤어스타일인지는 미확인입니다.', 'warning')
        else:
            candidates = plan.get('hairCandidates', [])
            items.append({'role': 'hair', 'status': 'unresolved', 'candidates': candidates, 'source': None})
            issue('HAIR_SELECTION_UNRESOLVED' if candidates else 'HAIR_COMPOSITION_UNKNOWN', '별도 머리카락 후보가 있지만 연결하지 않았습니다.' if candidates else '머리카락의 본체 포함 여부와 별도 부품 구성이 확인되지 않았습니다.', 'warning')
    upstream = plan.get('sourceAudit')
    if upstream:
        items.append({'role': 'actor-assembly', 'status': 'passed' if upstream.get('status') in ('pass', 'passed') else 'failed', 'sourceAudit': upstream})
        if upstream.get('status') not in ('pass', 'passed'):
            issue('SOURCE_COMPONENTS_UNRESOLVED', '원본 액터의 부품 참조 중 누락 또는 미해결 항목이 있습니다.')
        dependencies = upstream.get('runtimeDependencies', [])
        aliases = upstream.get('referenceResolution', {}).get('unverifiedAliases', [])
        if aliases:
            issue('MESH_REFERENCE_ALIAS_UNVERIFIED', '메시 별칭 중 원본 LOD 컨테이너 경로와 대조되지 않은 연결이 있습니다.', 'warning')
        pending = [d for d in dependencies if d.get('behaviorReproduced') is False]
        if pending:
            issue('CUSTOM_ATTACHMENT_RUNTIME_UNIMPLEMENTED', '원본에 게임 전용 부착·본 보정 컴포넌트가 있습니다. 해당 런타임 동작은 재현하지 못했으며 무기 위치를 완성 상태로 보증하지 않습니다.', 'warning')
    elif not body:
        issue('SOURCE_COMPOSITION_UNKNOWN', '원본 부품 목록과의 대조 기록이 없습니다.', 'warning')
    for image in doc.get('images', []):
        if image.get('uri') and not (directory / image['uri']).is_file():
            issue('TEXTURE_MISSING', '텍스처 누락: ' + image['uri'])
    result = {'version': 1, 'status': 'failed' if any(i['severity'] == 'error' for i in issues) else 'warning' if issues else 'passed', 'scope': '선택·참조된 메시/부착/텍스처 검사. 원본 스타일·셰이더·화면상 완전성은 별도 검토.', 'items': items, 'issues': issues}
    return result


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--input', required=True, type=pathlib.Path)
    parser.add_argument('--plan', type=pathlib.Path)
    args = parser.parse_args()
    plan = json.loads(args.plan.read_text(encoding='utf8')) if args.plan else {}
    if not plan.get('sourceAudit') and (args.input / 'export-report.json').is_file():
        plan['sourceAudit'] = json.loads((args.input / 'export-report.json').read_text(encoding='utf8')).get('componentAudit')
    audit = audit_prepared(args.input, plan)
    manifest_path = args.input / 'manifest.json'
    manifest = json.loads(manifest_path.read_text(encoding='utf8'))
    manifest['componentAudit'] = audit
    manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding='utf8')
    (args.input / 'component-audit.json').write_text(json.dumps(audit, ensure_ascii=False, indent=2), encoding='utf8')
    print(json.dumps({'componentAudit': audit}, ensure_ascii=True))
    if audit['status'] == 'failed':
        raise SystemExit(1)


if __name__ == '__main__':
    main()
