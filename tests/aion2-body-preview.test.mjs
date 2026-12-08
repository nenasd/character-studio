import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { Bone, Group, Quaternion, Vector3 } from 'three';
import { prepareAion2BodyPreview } from '../tools/aion2-body-preview.mjs';
import { createAion2BodyPreview, computeAion2FemaleBody } from '../src/core/aion2-body-preview.js';
import { RigController } from '../src/core/rig.js';

const path = '/Game/Character/Player/GF';
const request = {
  version: 'GAME_Aion2',
  composition: { reference: 'tablelink:default', table: 'AION2/Content/UnrealData/PcResourceTable.uasset', row: 'LF' }
};
const report = {
  source: path + '/GF_RootMesh.GF_RootMesh',
  parts: ['GF_BaseBody', 'GF_BasePants', 'GF_BaseBoots'].map(name => ({ source: `${path}/Basebody/${name}.${name}` })),
  materialSlots: [
    { slot: 'M_Hide' },
    { slot: 'GF_BaseBody_Naked', source: path + '/Basebody/Materials/GF_BaseBody_Naked.GF_BaseBody_Naked' }
  ]
};
const sourceDoc = () => ({
  materials: [{ name: 'M_Hide' }, { name: 'GF_BaseBody_Naked' }],
  meshes: [{ primitives: [{ material: 0 }, { material: 1, extras: { original: true } }] }]
});

test('only the source Body primitive of a table-linked player root is hidden', () => {
  const doc = sourceDoc();
  assert.equal(prepareAion2BodyPreview(doc, request, report)?.hiddenSlot, 'Body');
  assert.deepEqual(doc.meshes[0].primitives, [
    { material: 0 },
    { material: 1, extras: { original: true, studioSourceSectionHidden: true } }
  ]);
  for (const [candidate, input] of [
    [{ ...request, composition: undefined }, report],
    [{ ...request, composition: { ...request.composition, row: 'GF_RVR_Red' } }, report],
    [{ ...request, version: 'GAME_UE5_3' }, report],
    [request, { ...report, source: path + '/Other.GF_RootMesh' }]
  ]) {
    const untouched = sourceDoc();
    assert.equal(prepareAion2BodyPreview(untouched, candidate, input), null);
    assert.deepEqual(untouched, sourceDoc());
  }
  assert.equal(prepareAion2BodyPreview(sourceDoc(), { ...request, composition: { ...request.composition, row: 'LM' } }, report), null, 'female root under a male row');
  const ambiguous = sourceDoc();
  ambiguous.meshes[0].primitives.push({ material: 1 });
  assert.equal(prepareAion2BodyPreview(ambiguous, request, report), null);
});

// Synthetic skeleton in the imported glTF axes (UE (x, y, z) -> (x, z, y) / 100).
// World heights: Bip001 1.0, calves 0.5, feet 0.1. One outfit part follows the legs.
function skeleton() {
  const bone = (name, position = [0, 0, 0]) => { const b = new Bone(); b.name = name; b.position.set(...position); return b; };
  const component = new Group();
  const root = bone('Root'), bip = bone('Bip001', [0, 1, 0]), pelvis = bone('Bip001-Pelvis');
  const spine = bone('Bip001-Spine', [0, 0.05, 0]);
  spine.quaternion.setFromAxisAngle(new Vector3(0, 0, 1), Math.PI / 2);
  component.add(root); root.add(bip); bip.add(pelvis); pelvis.add(spine);
  const legs = {};
  for (const [side, x] of [['L', 0.1], ['R', -0.1]]) {
    const thigh = bone(`Bip001-${side}-Thigh`, [x, 0, 0]), calf = bone(`Bip001-${side}-Calf`, [0, -0.5, 0]), foot = bone(`Bip001-${side}-Foot`, [0, -0.4, 0]);
    pelvis.add(thigh); thigh.add(calf); calf.add(foot);
    const partThigh = bone(`part-${side}-thigh`, [x, 0.5, 0]), partCalf = bone(`part-${side}-calf`, [0, -0.5, 0]);
    partThigh.userData.characterStudioPoseSource = thigh.name;
    partCalf.userData.characterStudioPoseSource = calf.name;
    root.add(partThigh); partThigh.add(partCalf);
    legs[side] = { thigh, calf, foot, partThigh, partCalf };
  }
  return { component, root, bip, pelvis, spine, legs, rig: new RigController(component) };
}
const verified = { profile: 'aion2-kr-female', formulaGuard: { status: 'verified', launcherIndex: 128 } };

test('the verified body preset initializes its controls and reset restores those values', () => {
  const { rig } = skeleton();
  rig.bodyPreview = createAion2BodyPreview(rig, { ...verified, preset: '2005', presetValues: { Height: 0.7472, Size_Head: 1.032 } });
  assert.equal(rig.bodyPreview.preset, '2005');
  assert.equal(rig.bodyPreview.values.Height, Math.fround(0.7472));
  rig.bodyPreview.set('Height', 1.14);
  rig.bodyPreview.reset();
  assert.equal(rig.bodyPreview.values.Height, Math.fround(0.7472));
});

test('body sliders stay off without a verified executable', () => {
  const { rig, legs } = skeleton();
  assert.equal(createAion2BodyPreview(rig, 'unrelated'), null);
  assert.equal(createAion2BodyPreview(new RigController(new Group()), verified), null);
  for (const profile of ['aion2-kr-female', { profile: 'aion2-kr-female', formulaGuard: { status: 'unverified', reason: 'x' } }]) {
    rig.bodyPreview = createAion2BodyPreview(rig, profile);
    assert.equal(rig.bodyPreview.enabled, false);
    rig.bodyPreview.setEnabled(true);
    rig.bodyPreview.set('Height', 0.8);
    assert.equal(rig.bodyPreview.enabled, false);
    assert.deepEqual(legs.L.thigh.scale.toArray(), [1, 1, 1]);
  }
  rig.dispose();
});

test('verified body values overwrite local scales on body and outfit joints without accumulating', () => {
  const { rig, legs, pelvis } = skeleton();
  rig.bodyPreview = createAion2BodyPreview(rig, verified);
  assert.equal(rig.bodyPreview.enabled, true);
  for (let i = 0; i < 5; i++) rig.update(0.016);
  const { outputs } = computeAion2FemaleBody({});
  const ue = ([x, y, z]) => [x, z, y];
  assert.deepEqual(pelvis.scale.toArray(), ue(outputs.Scale_Pelvis));
  for (const { thigh, calf, partThigh, partCalf } of Object.values(legs)) {
    assert.deepEqual(thigh.scale.toArray(), ue(outputs.Scale_Thigh));
    assert.deepEqual(calf.scale.toArray(), ue(outputs.Scale_Calf));
    assert.deepEqual(partThigh.scale.toArray(), thigh.scale.toArray());
    assert.deepEqual(partCalf.scale.toArray(), calf.scale.toArray());
  }
  // The game writes Mid (0.95) as an absolute scale, unlike the old delta preview.
  assert.equal(legs.L.thigh.scale.x, Math.fround(0.95));
  rig.bodyPreview.setEnabled(false);
  assert.deepEqual(legs.L.thigh.scale.toArray(), [1, 1, 1]);
  rig.dispose();
});

test('thigh length changes keep the old preview ratios between two settings', () => {
  const { rig, legs } = skeleton();
  rig.bodyPreview = createAion2BodyPreview(rig, verified);
  rig.update(0);
  const thighMid = legs.L.thigh.scale.x, calfMid = legs.L.calf.scale.x;
  rig.bodyPreview.set('Length_Thigh', 1);
  assert.ok(Math.abs(legs.L.thigh.scale.x / thighMid - 1 / Math.fround(0.95)) < 1e-12);
  assert.ok(Math.abs(legs.L.calf.scale.x / calfMid - Math.fround(0.95)) < 1e-12);
  rig.dispose();
});

test('pelvis height follows the weighted leg span so the feet stay grounded', () => {
  const { rig, bip } = skeleton();
  rig.bodyPreview = createAion2BodyPreview(rig, verified);
  rig.bodyPreview.set('Height', 0.9);
  const { intermediate: m, outputs } = computeAion2FemaleBody({ Height: Math.fround(0.9) });
  const f32 = Math.fround;
  const span = f32(f32(f32(m.Thigh[0] * 0.5) + f32(m.Calf[0] * 0.4)) + f32(m.Foot[0] * 0.1));
  assert.ok(Math.abs(bip.position.y - f32(span * outputs.RemapBMIForPelvisRate)) < 1e-12);
  rig.dispose();
});

test('offset translations use the bone rotation and the UE global-scale rule', () => {
  const { rig, spine } = skeleton();
  rig.bodyPreview = createAion2BodyPreview(rig, verified);
  const before = spine.position.clone();
  rig.bodyPreview.set('Length_Waist', 0.5);
  const { outputs } = computeAion2FemaleBody({ Length_Waist: 0.5 });
  // UE X offset 2*Length_Waist cm in the spine frame, rotated 90 degrees about Z.
  const expected = new Vector3(outputs.Translation_Spine[0] * 0.01, 0, 0)
    .applyQuaternion(new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), Math.PI / 2));
  assert.ok(spine.position.clone().sub(before).sub(expected).length() < 1e-9);
  rig.dispose();
});

test('the executable guard verifies only the recorded build', async () => {
  const { mkdtemp, mkdir, writeFile, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { createHash } = await import('node:crypto');
  const { checkAion2BodyFormulaGuard } = await import('../tools/aion2-body-preview.mjs');
  const root = await mkdtemp(join(tmpdir(), 'aion2-guard-'));
  try {
    assert.equal((await checkAion2BodyFormulaGuard(root)).status, 'unverified');
    const dir = join(root, 'Aion2', 'Binaries', 'Win64');
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, 'Aion2.exe'), 'not the verified build');
    const other = await checkAion2BodyFormulaGuard(root);
    assert.equal(other.status, 'unverified');
    const sha256 = createHash('sha256').update('not the verified build').digest('hex');
    assert.equal(other.executableSha256, sha256);
    const same = await checkAion2BodyFormulaGuard(root, { verified: { launcherIndex: 128, sha256 } });
    assert.deepEqual(same, { status: 'verified', launcherIndex: 128, executableSha256: sha256 });
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('rig bone names resolve case-insensitively like Unreal FName', () => {
  const s = skeleton();
  const cape = new Bone(); cape.name = 'Cape_L_root_Parent'; s.spine.add(cape);
  const rig = new RigController(s.component);
  rig.bodyPreview = createAion2BodyPreview(rig, verified);
  rig.bodyPreview.set('Length_Spine', 1.1);
  const { outputs } = computeAion2FemaleBody({ Length_Spine: Math.fround(1.1) });
  assert.equal(cape.scale.x, outputs.Cape_LMR_Root_Parent_Scale_X);
  assert.ok(!rig.bodyPreview.missingBones.includes('Cape_L_root_parent'));
  rig.dispose();
});

test('weighted offsets follow FTransform composition, blending and non-propagation', async () => {
  const { ueOffsetTransformForItem, ueGlobalTransform } = await import('../src/core/aion2-body-preview.js');
  const close = (a, b, eps = 1e-12) => a.every((v, i) => Math.abs(v - b[i]) < eps);
  const build = () => {
    const root = new Bone(); root.name = 'Root';
    const parent = new Bone(); parent.scale.set(2, 1, 3); parent.quaternion.setFromAxisAngle(new Vector3(0, 1, 0), 0.4);
    const node = new Bone(); node.position.set(0.1, 0.2, 0.3); node.scale.set(1.5, 0.5, 1); node.quaternion.setFromAxisAngle(new Vector3(1, 0, 0), 0.7);
    const child = new Bone(); child.position.set(0, 0.4, 0);
    root.add(parent); parent.add(node); node.add(child);
    root.updateMatrixWorld(true);
    return { root, parent, node, child };
  };
  const offset = { t: new Vector3(0.03, -0.02, 0.01), q: new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), 0.3), s: new Vector3(1.1, 1.2, 0.9) };
  // Weight 1 matches the closed form used by the base offsets: T' = T + R(S*Sp*t)/Sp, R' = R*Ro, S' = So*S.
  const a = build();
  const T = a.node.position.clone(), R = a.node.quaternion.clone(), S = a.node.scale.clone(), Sp = a.parent.scale.clone();
  ueOffsetTransformForItem(a.node, offset, 1, true);
  assert.ok(close(a.node.position.toArray(), T.clone().add(offset.t.clone().multiply(S).multiply(Sp).applyQuaternion(R).divide(Sp)).toArray()));
  assert.ok(close(a.node.quaternion.toArray(), R.clone().multiply(offset.q).toArray()));
  assert.ok(close(a.node.scale.toArray(), offset.s.clone().multiply(S).toArray()));
  // Half weight lerps translation and scale and slerps rotation in global space.
  const b = build(), before = ueGlobalTransform(b.node);
  const full = build(); ueOffsetTransformForItem(full.node, offset, 1, true);
  const after = ueGlobalTransform(full.node);
  ueOffsetTransformForItem(b.node, offset, 0.5, true);
  const half = ueGlobalTransform(b.node);
  assert.ok(close(half.t.toArray(), before.t.clone().lerp(after.t, 0.5).toArray()));
  assert.ok(close(half.s.toArray(), before.s.clone().lerp(after.s, 0.5).toArray()));
  assert.ok(close(half.q.toArray(), before.q.clone().slerp(after.q, 0.5).toArray()));
  // Weight above 1 clamps, at or below 0 skips.
  const c = build(); ueOffsetTransformForItem(c.node, offset, 3, true);
  assert.ok(close(c.node.position.toArray(), a.node.position.toArray()));
  const d = build(); ueOffsetTransformForItem(d.node, offset, 0, true); ueOffsetTransformForItem(d.node, offset, -1, true);
  assert.ok(close(d.node.position.toArray(), T.toArray()));
  // Without propagation the child keeps its global transform; with it, the child moves.
  const e = build(), childBefore = ueGlobalTransform(e.child);
  ueOffsetTransformForItem(e.node, offset, 1, false);
  const childAfter = ueGlobalTransform(e.child);
  assert.ok(close(childAfter.t.toArray(), childBefore.t.toArray()) && close(childAfter.s.toArray(), childBefore.s.toArray()));
  assert.ok(close(childAfter.q.toArray(), childBefore.q.toArray()));
  assert.ok(!close(ueGlobalTransform(full.child).t.toArray(), childBefore.t.toArray()));
});

test('finger lengths scale the rig finger arrays', () => {
  const s = skeleton();
  const hand = new Bone(); hand.name = 'Bip001-L-Hand'; s.spine.add(hand);
  const fingers = [0, 1, 2, 3, 4].map(i => { const b = new Bone(); b.name = `Bip001-L-Finger${i}`; hand.add(b); return b; });
  const rig = new RigController(s.component);
  rig.bodyPreview = createAion2BodyPreview(rig, verified);
  rig.bodyPreview.set('Length_Finger', 1.2);
  rig.bodyPreview.set('Thick_Finger', 0.8);
  const { outputs } = computeAion2FemaleBody({ Length_Finger: Math.fround(1.2), Thick_Finger: Math.fround(0.8) });
  const [x, y, z] = outputs.Scale_Fingers;
  for (const finger of fingers) assert.deepEqual(finger.scale.toArray(), [x, z, y]);
  assert.notDeepEqual([x, y, z], [1, 1, 1]);
  rig.dispose();
});

test('BMI offsets apply only above zero and scale the pelvis by the rig default', () => {
  const { rig, pelvis, legs } = skeleton();
  rig.bodyPreview = createAion2BodyPreview(rig, verified);
  rig.update(0);
  const base = pelvis.scale.toArray();
  rig.bodyPreview.set('BMI', 0);
  assert.deepEqual(pelvis.scale.toArray(), base);
  rig.bodyPreview.set('BMI', 1);
  const { outputs } = computeAion2FemaleBody({ BMI: 1 });
  const [px, py, pz] = outputs.Scale_Pelvis;
  // BMI_Pelvis_OffsetTransform scale (1.17, 1.44, 1.3) on top of the overwritten local scale.
  assert.ok([px * 1.17, pz * 1.3, py * 1.44].every((v, i) => Math.abs(v - pelvis.scale.toArray()[i]) < 1e-6));
  for (const { thigh, calf } of Object.values(legs)) {
    for (const v of [...thigh.position.toArray(), ...thigh.scale.toArray(), ...calf.quaternion.toArray()]) assert.ok(Number.isFinite(v));
  }
  rig.bodyPreview.reset();
  assert.deepEqual(pelvis.scale.toArray(), base);
  rig.dispose();
});

test('other costumes still hide the root Body but only the default assembly gets the body slider profile', () => {
  const costume = { ...report, parts: [{ source: path + '/Armor/GF_Sweet_02/GF_Sweet_02_Body.GF_Sweet_02_Body' }] };
  const doc = sourceDoc();
  const result = prepareAion2BodyPreview(doc, request, costume);
  assert.equal(result.hiddenSlot, 'Body');
  assert.equal(result.profile, null);
  assert.equal(result.observed, true);
  assert.equal(doc.meshes[0].primitives[1].extras.studioSourceSectionHidden, true);
  assert.equal(prepareAion2BodyPreview(sourceDoc(), request, report).profile, 'aion2-kr-female');
});

test('male player root hides Body with an unobserved basis and no slider profile', () => {
  const gm = '/Game/Character/Player/GM';
  const male = { source: gm + '/GM_RootMesh.GM_RootMesh', parts: [], materialSlots: [{ slot: 'M_Hide' }, { slot: 'MI_GM_BaseBody', source: gm + '/Basebody/Materials/MI_GM_BaseBody.MI_GM_BaseBody' }] };
  const doc = () => ({ materials: [{ name: 'M_Hide' }, { name: 'MI_GM_BaseBody' }], meshes: [{ primitives: [{ material: 0 }, { material: 1 }] }] });
  const d = doc();
  const result = prepareAion2BodyPreview(d, { ...request, composition: { ...request.composition, row: 'LM' } }, male);
  assert.equal(result.gender, 'male');
  assert.equal(result.observed, false);
  assert.equal(result.profile, null);
  assert.match(result.basis, /unobserved/);
  assert.equal(d.meshes[0].primitives[1].extras.studioSourceSectionHidden, true);
  assert.equal(prepareAion2BodyPreview(doc(), request, male), null, 'male root under a female row');
});
