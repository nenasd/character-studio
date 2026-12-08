"""Inspect explicitly selected game blocks using unmodified AnimeStudio DLLs."""
import argparse
import collections
import json
import pathlib
import re
import unity_bridge as bridge

parser = argparse.ArgumentParser()
parser.add_argument('--file', action='append', required=True)
parser.add_argument('--cab-map')
parser.add_argument('--name', default='.*')
parser.add_argument('--out', required=True, type=pathlib.Path)
args = parser.parse_args()
clr, native_directory = bridge.load_runtime()
manager = bridge.load_assets(args.file, args.cab_map)
objects = bridge.all_objects(manager)
entries = []
for obj in objects:
    kind = str(obj.GetType().Name)
    if kind not in ['Animator', 'Avatar', 'GameObject', 'Mesh', 'SkinnedMeshRenderer', 'AnimationClip', 'Material', 'MonoBehaviour']:
        continue
    try:
        name = str(obj.Name)
    except Exception:
        name = ''
    if not re.search(args.name, name, re.I) and kind not in ['SkinnedMeshRenderer']:
        continue
    entry = {'type': kind, 'name': name, 'pathID': int(obj.m_PathID), 'cab': str(obj.assetsFile.fileName), 'source': str(obj.assetsFile.originalPath)}
    if kind == 'Animator':
        entry.update(avatar={'file': int(obj.m_Avatar.m_FileID), 'pathID': int(obj.m_Avatar.m_PathID)}, hasHierarchy=bool(obj.m_HasTransformHierarchy))
    if kind == 'SkinnedMeshRenderer':
        entry.update(rendererName=str(obj.m_GameObject.Name),mesh={'file': int(obj.m_Mesh.m_FileID), 'pathID': int(obj.m_Mesh.m_PathID)}, bones=int(obj.m_Bones.Count))
    if kind == 'Mesh':
        entry.update(vertices=int(obj.m_VertexCount), bindPoses=len(obj.m_BindPose))
    if kind == 'AnimationClip':
        entry['sampleRate'] = float(obj.m_SampleRate)
    entries.append(entry)
report = {'inputs': args.file, 'cabMap': args.cab_map, 'files': len(manager.assetsFileList), 'objects': len(objects), 'types': dict(collections.Counter(str(obj.GetType().Name) for obj in objects)), 'entries': entries}
args.out.parent.mkdir(parents=True, exist_ok=True)
args.out.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding='utf8')
print(json.dumps({'files': report['files'], 'objects': report['objects'], 'types': report['types'], 'matched': len(entries), 'out': str(args.out)}, ensure_ascii=True))
manager.Clear()
