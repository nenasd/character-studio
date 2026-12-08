"""Read selected actor renderer flags; never modify game assets."""
import json
import pathlib
import sys
import unity_bridge as bridge
import runpy
native_host = runpy.run_path(str(pathlib.Path(__file__).with_name('export-unity.py')))['native_host']
from unity_components import resolve

native_host()
clr, native_directory = bridge.load_runtime()
config = json.loads(pathlib.Path(sys.argv[1]).read_text(encoding='utf8'))
manager = bridge.load_assets(config['files'], config.get('cabMap'))
actors = [o for o in bridge.all_objects(manager) if str(o.GetType().Name) == 'Animator' and str(o.Name) == config['animatorName'] and str(o.m_PathID) == str(config['animatorPathID'])]
actor = actors[0]
root = resolve(actor.m_GameObject)
rows = []

def inspect(obj):
    if obj is None:
        return None
    fields = [str(f.Name) for f in obj.GetType().GetFields()]
    flags = {f: str(getattr(obj, f)) for f in fields if any(s in f.lower() for s in ['active', 'enabled', 'visible'])}
    if str(obj.GetType().Name) == 'GameObject':
        from AnimeStudio import GameObject
        reader = obj.reader
        position = reader.Position
        try:
            reader.Reset()
            parsed = GameObject(reader)
            tag = reader.ReadUInt16()
            value = reader.ReadByte()
            flags['serializedActive'] = bool(value) if value in (0, 1) else None
        except Exception as error:
            flags['activeReadError'] = str(error)
        finally:
            reader.Position = position
    return {'type': str(obj.GetType().Name), 'flags': flags, 'fields': fields if not rows else []}

def walk(t, inherited=True):
    go = resolve(t.m_GameObject)
    if go is None:
        return
    for renderer in [go.m_SkinnedMeshRenderer, go.m_MeshRenderer]:
        if renderer is not None:
            rows.append({'name': str(go.Name), 'gameObject': inspect(go), 'renderer': inspect(renderer)})
    for ptr in t.m_Children:
        child = resolve(ptr)
        if child is not None:
            walk(child)

walk(root.m_Transform)
clips = []
for obj in bridge.all_objects(manager):
    if str(obj.GetType().Name) != 'AnimationClip' or str(obj.Name) not in config.get('clipNames', []):
        continue
    events = []
    for event in getattr(obj, 'm_Events', []) or []:
        events.append({str(f.Name): str(f.GetValue(event)) for f in event.GetType().GetFields()})
    constant = getattr(obj, 'm_ClipBindingConstant', None)
    bindings = getattr(constant, 'genericBindings', []) if constant is not None else []
    non_transform = [{'type': str(b.typeID), 'attribute': str(b.attribute), 'path': str(b.path)} for b in bindings if str(b.typeID) != 'Transform']
    clips.append({'name': str(obj.Name), 'events': events, 'nonTransformBindings': non_transform})
out = pathlib.Path(sys.argv[2]); out.parent.mkdir(parents=True, exist_ok=True)
out.write_text(json.dumps({'actor': str(actor.Name), 'renderers': rows, 'animations': clips}, indent=2), encoding='utf8')
print('Visibility report:', out)
