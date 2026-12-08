import sys, unittest
from pathlib import Path
from types import SimpleNamespace as S
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'tools'))
from anime_controller_refs import controller_clip_targets, partition_by_controller

def ptr(cab, path_id): return S(m_FileID=0 if cab is None else 1, m_PathID=path_id, cab=cab)
def target(file, p):
    return {'cab': (file.fileName if p.m_FileID == 0 else p.cab), 'pathId': str(p.m_PathID)}
def found(obj): return S(TryGet=lambda: (obj is not None, obj))
class Type:
    def __init__(self, name): self.Name = name
def obj(kind, **fields):
    o = S(**fields); o.GetType = lambda: Type(kind); return o

FILE = S(fileName='archive:/CAB-aaa/CAB-aaa')
def controller(clips): return obj('AnimatorController', m_Name='Own', assetsFile=FILE, m_AnimationClips=clips)
def actor(c): return S(m_Controller=found(c))
def clip(cab, pid): return {'cab': cab, 'pathId': pid, 'source': f'{cab}:{pid}', 'name': f'{cab}-{pid}'}

class ControllerRefs(unittest.TestCase):
    def test_referenced_clips_are_never_excluded_even_if_shared(self):
        ev = controller_clip_targets(actor(controller([ptr(None, 1), ptr('CAB-BBB', 7), ptr(None, 0)])), target)
        self.assertEqual(ev['targets'], {('cab-aaa', '1'), ('cab-bbb', '7')})
        kept, excluded, summary = partition_by_controller([clip('CAB-aaa', '1'), clip('CAB-bbb', '7'), clip('CAB-bbb', '8')], ev)
        self.assertEqual([c['pathId'] for c in kept], ['1', '7'])
        self.assertEqual([(c['pathId'], c['exclusionReason']) for c in excluded], [('8', 'not-referenced-by-selected-controller')])
        self.assertTrue(summary['applied']); self.assertEqual(summary['excluded'], 1)

    def test_physical_copies_of_a_referenced_clip_are_all_kept(self):
        ev = controller_clip_targets(actor(controller([ptr('CAB-ccc', 5)])), target)
        kept, excluded, _ = partition_by_controller([dict(clip('CAB-ccc', '5'), source='copy1'), dict(clip('CAB-ccc', '5'), source='copy2')], ev)
        self.assertEqual(len(kept), 2); self.assertEqual(excluded, [])

    def test_override_controller_keeps_override_and_non_overridden_base_clips(self):
        base = obj('AnimatorController', m_Name='Base', assetsFile=FILE, m_AnimationClips=[ptr('CAB-base', 1), ptr('CAB-base', 2)])
        over = obj('AnimatorOverrideController', m_Name='Over', assetsFile=FILE, m_Controller=found(base),
                   m_Clips=[S(m_OriginalClip=ptr('CAB-base', 1), m_OverrideClip=ptr('CAB-own', 9)), S(m_OriginalClip=ptr('CAB-base', 2), m_OverrideClip=ptr(None, 0))])
        ev = controller_clip_targets(actor(over), target)
        self.assertEqual(ev['targets'], {('cab-own', '9'), ('cab-base', '2')})

    def test_weak_evidence_never_excludes(self):
        clips = [clip('CAB-x', '1'), clip('CAB-y', '2')]
        for ev in [{'status': 'unresolved', 'reason': 'controller-pointer-unresolved'}, {'status': 'error', 'reason': 'boom'},
                   {'status': 'resolved', 'targets': {('cab-z', '9')}}]:
            kept, excluded, summary = partition_by_controller(clips, ev)
            self.assertEqual(kept, clips); self.assertEqual(excluded, []); self.assertFalse(summary['applied'])
        self.assertEqual(controller_clip_targets(S(m_Controller=found(None)), target)['status'], 'unresolved')
        self.assertEqual(controller_clip_targets(actor(obj('Other', m_Name='x', assetsFile=FILE)), target)['reason'], 'unsupported-controller-type')

if __name__ == '__main__':
    unittest.main()
