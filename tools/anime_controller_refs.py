"""Candidate elimination by the selected actor's own controller references.

Rule (agreed 2026-11-05): clips referenced by the selected actor's controller
are never excluded, even when other characters reference them too. Clips that
the controller does not reference are moved to an "excluded" list before any
clip body is decoded; nothing is deleted. When reference evidence is missing or
abnormal, no clip is excluded. Engine-level Unity structures only (Animator
controller / override controller); no game, character or clip-name rules.
"""
import re

_CAB = re.compile(r'(CAB-[0-9A-Za-z]+)')


def _cab_name(name):
    match = _CAB.search(str(name))
    return match.group(1).lower() if match else str(name).lower()


def _target(owner, pointer, pointer_target):
    target = pointer_target(owner.assetsFile, pointer)
    return (_cab_name(target['cab']), str(target['pathId']))


def controller_clip_targets(actor, pointer_target):
    """Return reference evidence for the actor's controller.

    AnimatorController: every clip pointer. AnimatorOverrideController: override
    clips plus base-controller clips that are not overridden.
    """
    ok, controller = actor.m_Controller.TryGet()
    if not ok:
        return {'status': 'unresolved', 'reason': 'controller-pointer-unresolved'}
    kind = str(controller.GetType().Name)
    if kind == 'AnimatorController':
        targets = {_target(controller, p, pointer_target) for p in controller.m_AnimationClips if int(p.m_PathID) != 0}
        return {'status': 'resolved', 'controllerType': kind, 'controller': str(controller.m_Name), 'targets': targets}
    if kind == 'AnimatorOverrideController':
        found, base = controller.m_Controller.TryGet()
        if not found or str(base.GetType().Name) != 'AnimatorController':
            return {'status': 'unresolved', 'reason': 'override-base-controller-unresolved', 'controllerType': kind}
        targets, overridden = set(), set()
        for pair in controller.m_Clips:
            if int(pair.m_OverrideClip.m_PathID) != 0:
                targets.add(_target(controller, pair.m_OverrideClip, pointer_target))
                if int(pair.m_OriginalClip.m_PathID) != 0:
                    overridden.add(_target(controller, pair.m_OriginalClip, pointer_target))
        for pointer in base.m_AnimationClips:
            if int(pointer.m_PathID) == 0:
                continue
            target = _target(base, pointer, pointer_target)
            if target not in overridden:
                targets.add(target)
        return {'status': 'resolved', 'controllerType': kind, 'controller': str(controller.m_Name),
                'baseController': str(base.m_Name), 'targets': targets}
    return {'status': 'unresolved', 'reason': 'unsupported-controller-type', 'controllerType': kind}


def partition_by_controller(clips, evidence):
    """Split planned clips into (kept, excluded, summary). Never excludes on weak evidence."""
    summary = {'version': 1, 'rule': 'selected-controller-references-kept-unreferenced-excluded-before-decoding',
               'status': evidence.get('status'), 'candidates': len(clips)}
    for key in ['reason', 'controllerType', 'controller', 'baseController']:
        if evidence.get(key) is not None:
            summary[key] = evidence[key]
    if evidence.get('status') != 'resolved':
        summary.update(applied=False, excluded=0)
        return list(clips), [], summary
    targets = evidence['targets']
    kept = [c for c in clips if (_cab_name(c['cab']), str(c['pathId'])) in targets]
    if not kept:
        summary.update(status='no-referenced-candidates', applied=False, excluded=0, references=len(targets))
        return list(clips), [], summary
    excluded = [c for c in clips if (_cab_name(c['cab']), str(c['pathId'])) not in targets]
    candidate_targets = {(_cab_name(c['cab']), str(c['pathId'])) for c in clips}
    summary.update(applied=True, references=len(targets), kept=len(kept), excluded=len(excluded),
                   referencesNotInCandidates=len(targets - candidate_targets))
    return kept, [{**c, 'exclusionReason': 'not-referenced-by-selected-controller'} for c in excluded], summary
