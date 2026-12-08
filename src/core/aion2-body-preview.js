import * as THREE from 'three';
import { computeAion2BodyIntermediate, computeAion2BodyOutputs } from './aion2-body-formulas.js';
import { AION2_BODY_RIG_DEFAULTS as RIG, AION2_BODY_RIG_BONES } from './aion2-body-rig-data.js';

// AION2 KR female body customization, applied the way CR_GF_CstmBody_Native
// writes AionBodyCstmModifyBoneValues onto the pose (Forwards Solve 23-449).
// Evidence: reports/unified-import/aion2-body/body-rig-application-20261116.md
// and body-rig-graph-and-transforms-20261116.md.
//
// Axes: the imported glTF stores UE values as (x, z, y) / 100, so a UE local
// scale (x, y, z) is (x, z, y) here, a UE local offset t is (tx, tz, ty) / 100
// and a UE quaternion (x, y, z, w) is (-x, -z, -y, w).
//
// Not applied (documented, not approximated):
// - BMI branch 557-586 (Stomach_Jiggle spring): only its rest state is used,
//   which leaves Stomach unchanged; frame-to-frame jiggle is not simulated.
// - Curves FatAlpha/CstmBMIFloat written by the BMI branch (no bone consumer).
// - Weapon sockets, FX_Root, LookAtBone, Cstm_HeadOffset (attachments only).
// - Curves LR_Interp and PelvisHeightAlpha are taken as 0 (no curve source).

// PcCustomizeFeatureTable_Bone, row Female (patch 128). Min/Mid/Max as stored.
// The UI position -> raw value call is unconfirmed; the raw range is used.
export const AION2_FEMALE_BODY_RANGES = Object.freeze({
  Length_Waist: [-0.5, 0, 0.7], Length_Spine: [0.9, 1, 1.1], Length_Thigh: [0.9, 0.95, 1],
  Length_Calf: [0.85, 0.95, 1.05], Length_UpperArm: [0.9, 1, 1.1], Length_LowerArm: [0.9, 1, 1.1],
  Thick_AllBody: [0.9, 1, 1.1], Size_Head: [0.92, 1, 1.08], Thick_Neck: [0.8, 1, 1.2],
  Length_Neck: [0.9, 1, 1.05], Size_Spine: [0.9, 1, 1.2], Size_Breast: [0.6, 1, 1.6],
  Pos_LR_Breast: [-0.8, 0, 1], Pos_UpDown_Breast: [-1.5, 0, 0.5], UpVolume_Breast: [20, 0, -30],
  Width_Waist: [0.75, 1, 1.5], Size_Abdominal: [0.2, 1, 1.8], Width_Shoulder: [0.9, 1, 1.1],
  Size_Trapezius: [0.35, 1, 1.8], Size_Lat: [0.2, 1, 2], Width_Pelvis: [0.3, 1, 1.75],
  UpDown_Butt: [-10, 0, 10], Size_Butt: [0.2, 1, 2.5], Thick_Leg: [0.9, 1, 1.2],
  Thick_Quadriceps: [0.5, 1, 2], Thick_CalfMuscle: [0.2, 1, 2], Width_Foot: [0.8, 1, 1.2],
  Size_Deltoid: [0.2, 1, 2], Size_Triceps: [0.8, 1, 1.2], Size_Biceps: [0.8, 1, 1.2],
  Thick_Upperarm: [0.2, 1, 2], Thick_Forearm: [0.8, 1, 1.2], Thick_Arm: [0.8, 1, 1.2],
  Size_Hand: [0.8, 1, 1.2], Thick_Finger: [0.8, 1, 1.2], Length_Finger: [0.8, 1, 1.2],
  Height: [0.68, 1, 1.14], Vein: [-0.5, 0, 1], Velly_Intensity: [0.1, 1, 1.7],
  Arm_Intensity: [0.1, 1, 3], Leg_Intensity: [0.1, 1, 1.7], BMI: [0, 0, 1]
});
// Inputs that never varied in the saved game captures.
export const AION2_BODY_UNCOMPARED = Object.freeze(['Size_Biceps', 'Size_Triceps', 'Thick_Upperarm', 'Width_Shoulder', 'BMI']);
// Body material sliders: not bones. They feed GetBodyMaterialParamMap, whose outputs are live parameters of the body's
// compiled normal program (when the package has one).
export const AION2_BODY_NON_BONE = Object.freeze(['Vein', 'Velly_Intensity', 'Arm_Intensity', 'Leg_Intensity']);

// BP_GF_BodyMatParam.GetBodyMaterialParamMap (female), recovered from blueprint bytecode:
// reports/unified-import/aion2-body/customization-evidence-20261110.md (H4). R = MapRangeClamped, results stored as float32.
// VellyNormal_Type is the class default 1.
const mapRangeClamped = (v, a, b, c, d) => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return c + (d - c) * t; };
export function computeAion2FemaleBodyMaterial(u) {
  const f32 = Math.fround, R = mapRangeClamped, vellyType = 1;
  const bmiBase = R(u.BMI, 0, 0.3, 0, 1);
  const vellyIndex = R(u.Size_Abdominal, 1.0, 0.5, 1, 0) * vellyType;
  const vellyFactor = u.Size_Abdominal > 0.5 ? R(u.Size_Abdominal, 1.0, 1.5, 1, 0.2) : R(u.Size_Abdominal, 0.5, 0.0, 1, 2);
  return {
    NormalVein_Multipy: f32(u.Vein),
    NormalArm_Intensity: f32(u.Arm_Intensity),
    NormalLeg_Intensity: f32(u.Leg_Intensity),
    NormalChest_NUMBER: f32(R(u.Size_Breast, 0.5, 1.0, 0, 1)),
    NormalVelly_NUMBER: f32(R(vellyIndex, 0, 1, bmiBase, 1)),
    NormalVelly_Intensity: f32(vellyFactor * u.Velly_Intensity * (1 - u.BMI))
  };
}
const FEMALE_VARIANT = 2; // EGender Female=2; 42/42 female capture rows fit and keep Pelvis.X = Height.

const midValues = () => Object.fromEntries(Object.entries(AION2_FEMALE_BODY_RANGES).map(([k, [, mid]]) => [k, Math.fround(mid)]));
const clampSlider = ([a, , b], value) => Math.fround(Math.max(Math.min(a, b), Math.min(Math.max(a, b), value)));
function copySliderValues(target, source) {
  for (const [name, range] of Object.entries(AION2_FEMALE_BODY_RANGES)) {
    if (Number.isFinite(source?.[name])) target[name] = clampSlider(range, source[name]);
  }
  return target;
}
const ueScale = ([x, y, z]) => new THREE.Vector3(x, z, y);
const ueOffset = ([x, y, z]) => new THREE.Vector3(x ?? 0, z ?? 0, y ?? 0).multiplyScalar(0.01);
const ueQuat = ([x, y, z, w]) => new THREE.Quaternion(-x, -z, -y, w);
const ueFTransform = ({ rotation, translation, scale }) => ({ q: ueQuat(rotation), t: ueOffset(translation), s: ueScale(scale) });
const ueRigEntry = ([, q, t, s]) => ({ q: ueQuat(q), t: ueOffset(t), s: ueScale(s) });
const RIG_BONES = new Set(AION2_BODY_RIG_BONES.map(name => name.toLowerCase()));
const SMALL = 1e-8;
// MathDoubleRemap: lerp(target range, (v - s0) / (s1 - s0)), ratio clamped only when asked.
const remap = (v, s0, s1, t0, t1, clampRatio) => {
  let r = (v - s0) / (s1 - s0);
  if (clampRatio) r = Math.min(1, Math.max(0, r));
  return t0 + (t1 - t0) * r;
};

// UE FTransform global (no shear) relative to the rig root's parent:
// child = local * parent -> T = Rp (Sp * Tl) + Tp, R = Rp Rl, S = Sl * Sp.
const isRigRoot = n => n.isBone && n.name === 'Root';
export function ueGlobalTransform(node) {
  const chain = [];
  for (let n = node; n; n = n.parent) { chain.push(n); if (isRigRoot(n)) break; }
  const g = { q: new THREE.Quaternion(), t: new THREE.Vector3(), s: new THREE.Vector3(1, 1, 1) };
  for (let i = chain.length - 1; i >= 0; i--) {
    const l = chain[i];
    g.t.add(l.position.clone().multiply(g.s).applyQuaternion(g.q));
    g.q.multiply(l.quaternion);
    g.s.multiply(l.scale);
  }
  return g;
}
// FTransform::GetRelativeTransform against the parent's global.
function setUeGlobalTransform(node, g) {
  const p = !node.parent || isRigRoot(node) ? { q: new THREE.Quaternion(), t: new THREE.Vector3(), s: new THREE.Vector3(1, 1, 1) } : ueGlobalTransform(node.parent);
  const inv = p.q.clone().invert();
  node.quaternion.copy(inv).multiply(g.q);
  node.scale.copy(g.s).divide(p.s);
  node.position.copy(g.t).sub(p.t).applyQuaternion(inv).divide(p.s);
}
// RigUnit_OffsetTransformForItem with a weight: target = Offset * Global,
// blended from the current global (lerp T/S, slerp R; weight below 1e-8 skips,
// above 1 uses the full target). Without propagation, children that keepChild accepts
// (rig hierarchy bones) keep their global transform.
export function ueOffsetTransformForItem(node, { q, t, s }, weight, propagate, keepChild = () => true) {
  if (!(weight >= SMALL)) return;
  const w = Math.min(1, weight);
  const g = ueGlobalTransform(node);
  const target = {
    q: q ? g.q.clone().multiply(q) : g.q.clone(),
    s: s ? s.clone().multiply(g.s) : g.s.clone(),
    t: t ? t.clone().multiply(g.s).applyQuaternion(g.q).add(g.t) : g.t.clone()
  };
  if (w < 1 - SMALL) {
    target.t = g.t.clone().lerp(target.t, w);
    target.q = g.q.clone().slerp(target.q, w);
    target.s = g.s.clone().lerp(target.s, w);
  }
  const kept = propagate ? [] : node.children.filter(keepChild).map(child => [child, ueGlobalTransform(child)]);
  setUeGlobalTransform(node, target);
  for (const [child, global] of kept) setUeGlobalTransform(child, global);
}

export function computeAion2FemaleBody(values) {
  const sliders = { ...midValues(), ...values };
  const mid = computeAion2BodyIntermediate(sliders, FEMALE_VARIANT, sliders.Height);
  return { sliders, intermediate: mid, outputs: computeAion2BodyOutputs(sliders, mid, FEMALE_VARIANT) };
}

const REQUIRED = ['Root', 'Bip001', 'Bip001-Pelvis', 'Bip001-L-Thigh', 'Bip001-L-Calf', 'Bip001-L-Foot'];

export function createAion2BodyPreview(rig, profile) {
  const info = typeof profile === 'string' ? { profile } : profile;
  if (info?.profile !== 'aion2-kr-female') return null;
  // Rig items resolve bones by FName, which ignores case (Cape_L_root_parent
  // in the rig is Cape_L_root_Parent in GF_RootMesh). A case-only collision is
  // ambiguous and left unresolved.
  const folded = new Map();
  for (const bone of rig.bones) {
    const key = bone.name.toLowerCase();
    folded.set(key, folded.has(key) && folded.get(key) !== bone ? null : bone);
  }
  const byName = { get: name => folded.get(name.toLowerCase()) ?? undefined, has: name => !!folded.get(name.toLowerCase()) };
  if (REQUIRED.some(name => !byName.has(name))) return null;
  const guard = info.formulaGuard ?? { status: 'unverified', reason: '실행 파일 체형 함수 지문 확인 기록이 없습니다.' };
  const verified = guard.status === 'verified';
  const missing = new Set();
  const nodes = name => {
    const bone = byName.get(name);
    if (!bone) { missing.add(name); return []; }
    return rig.poseGroup(bone);
  };
  const rootBone = byName.get('Root');
  // Stop the UE global-scale product at the rig root; uniform wrapper scale cancels.
  const ueGlobalScale = node => {
    const scale = new THREE.Vector3(1, 1, 1);
    for (let n = node; n; n = n.parent) {
      scale.multiply(n.scale);
      if (n.name === 'Root' && n.isBone) break;
    }
    return scale;
  };
  // OffsetTransformForItem: target = offset * currentGlobal (FTransform), then
  // relative to the parent. With parent global scale Sp:
  // T' = T + (R (S * Sp * t)) / Sp, R' = R * Ro, S' = So * S.
  const offset = (name, { t, q, s }) => {
    for (const node of nodes(name)) {
      if (t) {
        const parentScale = node.parent ? ueGlobalScale(node.parent) : new THREE.Vector3(1, 1, 1);
        const move = t.clone().multiply(node.scale).multiply(parentScale).applyQuaternion(node.quaternion).divide(parentScale);
        node.position.add(move);
      }
      if (q) node.quaternion.multiply(q);
      if (s) node.scale.multiply(s);
    }
  };
  const setScale = (name, value) => { for (const node of nodes(name)) node.scale.copy(value); };

  const rigBone = node => node.isBone && RIG_BONES.has(String(node.userData?.characterStudioPoseSource ?? node.name).toLowerCase());
  const ftGlobal = ueGlobalTransform;
  const offsetWeighted = (name, value, weight, propagate) => {
    for (const node of nodes(name)) ueOffsetTransformForItem(node, value, weight, propagate, rigBone);
  };

  // Materials whose compiled normal program exposes body material parameters (shared uniform objects).
  const bodyMaterials = [];
  rig.root?.traverse?.(node => { for (const m of [].concat(node.material ?? [])) { const p = m?.userData?.studioRuntimeParameters; if (p && 'NormalVein_Multipy' in p && !bodyMaterials.includes(m)) bodyMaterials.push(m); } });
  function updateMaterials() {
    const target = enabled ? computeAion2FemaleBodyMaterial(values) : null;
    for (const m of bodyMaterials) for (const [name, uniform] of Object.entries(m.userData.studioRuntimeParameters)) {
      if (target && name in target) uniform.value = target[name]; else uniform.value = uniform.defaultValue;
    }
  }

  const initial = copySliderValues(midValues(), verified ? info.presetValues : null);
  let values = { ...initial };
  let enabled = verified;
  let solved = computeAion2FemaleBody(values);
  if (verified && info.presetValues) updateMaterials();

  function pelvisHeight(mid, out) {
    // CalculatePelvisHeight 54-204, left leg (LR_Interp 0), weight 1 (PelvisHeightAlpha 0).
    rig.root.updateMatrixWorld(true);
    const component = rootBone.parent;
    const local = node => {
      const p = node.getWorldPosition(new THREE.Vector3());
      return component ? component.worldToLocal(p) : p;
    };
    const root = local(rootBone);
    const height = name => local(byName.get(name)).sub(root).y;
    const P = height('Bip001'), C = height('Bip001-L-Calf'), F = height('Bip001-L-Foot');
    if (!(Math.abs(P) > 1e-8)) return;
    const f32 = Math.fround;
    const span = f32(f32(f32(mid.Thigh[0] * ((P - C) / P)) + f32(mid.Calf[0] * ((C - F) / P))) + f32(mid.Foot[0] * (F / P)));
    const scale = f32(span * out.RemapBMIForPelvisRate);
    const rootWorld = rootBone.getWorldPosition(new THREE.Vector3());
    for (const node of nodes('Bip001')) {
      const world = node.getWorldPosition(new THREE.Vector3()).sub(rootWorld).multiplyScalar(scale).add(rootWorld);
      node.position.copy(node.parent ? node.parent.worldToLocal(world) : world);
    }
  }

  // VB Bip001_Bip001-{L,R}-Hand: virtual bones under Bip001 that hold the
  // incoming (pre-rig) hand pose and follow only Bip001 changes in the rig.
  function virtualHands() {
    const bip = byName.get('Bip001');
    const hands = {};
    for (const side of ['L', 'R']) {
      const hand = byName.get(`Bip001-${side}-Hand`);
      if (!bip || !hand) continue;
      const b = ftGlobal(bip), h = ftGlobal(hand);
      const local = h.t.sub(b.t).applyQuaternion(b.q.clone().invert()).divide(b.s);
      hands[side] = () => { const now = ftGlobal(bip); return local.clone().multiply(now.s).applyQuaternion(now.q).add(now.t); };
    }
    return hands;
  }

  // BMI branch 452-598, entered only when the raw BMI is above 0.
  function applyBmi(o, sliders, hands) {
    if (!(sliders.BMI > 0)) return;
    const w = Math.fround(Math.min(1, Math.max(0, sliders.BMI))); // WeightByBMI is a float
    const each = (list, propagate) => { for (const entry of list) offsetWeighted(entry[0], ueRigEntry(entry), w, propagate); };
    each([RIG.BMI_Pelvis_OffsetTransform], false); // 465-467
    offsetWeighted(RIG.BMI_Spine_OffsetTransform[0], ueFTransform(o.BMI_SpineTransform), w, false); // 468-470
    each(RIG.BMI_UpperBody_OffsetTramsforms, false); // 472-481
    each(RIG.BMI_Inherited_OffsetTransforms, true); // 483-492
    each(RIG.BMI_Thigh_Knee_OffsetTransforms, false); // 494-503
    each(RIG.BMI_Lat_OffsetTransforms, false); // 505-514
    const [width, wq, wt, ws] = RIG.BMI_PelvisWidth_OffsetTransform; // 515-523
    offsetWeighted(width, { q: ueQuat(wq), t: ueOffset(wt), s: ueScale(ws.map((v, i) => v - o.Scale_Width_Pelvis_Offset[i])) }, w, false);
    offsetWeighted('Stomach', ueFTransform(o.BMI_StomachOffsetTransform), w, false); // 524-525
    // 527-554: upper arms roll -/+12 deg about UE Y, weighted by the thigh-hand distance.
    for (const [side, degrees] of [['L', -12], ['R', 12]]) {
      const thigh = byName.get(`Bip001-${side}-Thigh`);
      if (!thigh || !hands[side]) { missing.add(`Bip001-${side}-Hand`); continue; }
      const distance = ftGlobal(thigh).t.distanceTo(hands[side]()) * 100;
      const half = degrees * Math.PI / 360;
      offsetWeighted(`Bip001-${side}-UpperArm`, { q: ueQuat([0, Math.sin(half), 0, Math.cos(half)]) }, remap(distance, 10, 30, 1, 0, false) * w, true);
    }
    // 557-586 Stomach_Jiggle: at rest the spring sits on Stomach and the BMI
    // stomach offset has no rotation, so the blend returns Stomach unchanged.
    offsetWeighted('L_Shoulder_Bone001', { t: ueOffset([-3, -2, 0]), s: ueScale([1.2, 1.5, 1.2]) }, w, true); // 589
    offsetWeighted('R_Shoulder_Bone001', { t: ueOffset([-3, -2, 0]), s: ueScale([1.2, 1.4, 1.2]) }, w, true); // 590
    for (const side of ['L', 'R']) offsetWeighted(`Cape_${side}_Pivot`, { t: ueOffset([0, -2, -2]) }, w, true); // 591-592
    offsetWeighted('Cape_M_Pivot', { t: ueOffset([0, remap(sliders.Size_Trapezius, 1, 2, -7, -10, true), 0]) }, w, true); // 593-597
  }

  function apply() {
    if (!enabled) return;
    const { sliders, intermediate: mid, outputs: o } = solved;
    const hands = sliders.BMI > 0 ? virtualHands() : {};
    pelvisHeight(mid, o);
    setScale('Bip001-Pelvis', ueScale(o.Scale_Pelvis));
    offset('Bip001-Spine', { t: ueOffset([o.Translation_Spine[0], 0, 0]), s: ueScale(o.Scale_Spine) });
    setScale('Stomach', ueScale(o.Scale_Stomach));
    offset('Bip001-Spine1', { t: ueOffset([o.Translation_Spine[0], 0, 0]), s: ueScale(o.Scale_Spine1) });
    setScale('Bip001-Spine2', ueScale(o.Scale_Spine2));
    // Wing_Root: global uniform scale = mean of Spine2 global scale.
    const spine2 = byName.get('Bip001-Spine2');
    if (spine2) {
      const g = ueGlobalScale(spine2), mean = (g.x + g.y + g.z) / 3;
      for (const node of nodes('Wing_Root')) node.scale.setScalar(mean).divide(ueGlobalScale(node.parent));
    }
    for (const side of ['L', 'R']) {
      offset(`b_${side}_Breast_Base`, { t: ueOffset(o[`Translation_${side}_BreastBase`]), s: ueScale(o.Scale_BreastBase) });
      offset(`b_${side}_Breast_001`, { q: ueQuat(o.Rotation_Breast001) });
      setScale(`${side}_Trapezius`, ueScale(o.Scale_LR_Trapezius));
      setScale(`${side}_Lat`, ueScale(o.Scale_LR_Lat));
    }
    for (const part of ['L', 'M', 'R']) {
      offset(`Cape_${part}_root_parent`, { s: ueScale([o.Cape_LMR_Root_Parent_Scale_X, 1, 1]) });
    }
    setScale('Bip001-Neck', ueScale(o.Scale_Neck));
    setScale('Bip001-Head', ueScale(o.Scale_Head));
    for (const side of ['L', 'R']) {
      for (const node of nodes(`Bip001-${side}-Clavicle`)) {
        node.position.y += o[`Translation_${side}_Clavicle_Z`] * 0.01;
        node.scale.copy(ueScale(o[`Scale_${side}_Clavicle`]));
      }
      offset(`${side}_Shoulder_Bone001`, { s: ueScale(o[`Scale_${side}_Shoulder_Bone001`]) });
      const clavicle = byName.get(`Bip001-${side}-Clavicle`);
      if (clavicle && spine2) {
        const ratio = ueGlobalScale(clavicle).x / ueGlobalScale(spine2).x;
        offset(`Cape_${side}_Pivot`, { t: ueOffset([side === 'L' ? -ratio : ratio, 0, 0]) });
      }
      setScale(`Bip001-${side}-UpperArm`, ueScale(o[`Scale_${side}_UpperArm`]));
      setScale(`${side}_Deltoid`, ueScale([o[`Scale_${side}_Deltoid`][0], 1, o[`Scale_${side}_Deltoid`][2]]));
      setScale(`${side}_Triceps`, ueScale(o[`Scale_${side}_Triceps`]));
      setScale(`${side}_Bipceps`, ueScale(o[`Scale_${side}_Biceps`]));
      setScale(`Bip001-${side}-Forearm`, ueScale(o[`Scale_${side}_Forearm`]));
      if (side === 'L') offset('ShieldWeapon', { t: ueOffset([0, o.ShieldWeapon_OffsetTransform_Y, 0]) });
      setScale(`${side}_Elbow`, ueScale(o[`Scale_${side}_Elbow`]));
      setScale(`${side}_ForearmTwist_01`, ueScale(o[`Scale_${side}_ForearmTwist_01`]));
      setScale(`${side}_ForearmTwist_02`, ueScale(o[`Scale_${side}_ForearmTwist_02`]));
      setScale(`Bip001-${side}-Hand`, ueScale(o[`Scale_${side}_Hand`]));
      for (const finger of RIG[`${side}Finger`]) setScale(finger, ueScale(o.Scale_Fingers)); // 344-353, 398-407
    }
    for (const side of ['L', 'R']) {
      setScale(`Bip001-${side}-Thigh`, ueScale(o.Scale_Thigh));
      setScale(`${side}_Quadriceps`, ueScale(o.Scale_Quadriceps));
      setScale(`Bip001-${side}-Calf`, ueScale(o.Scale_Calf));
      setScale(`${side}_Knee`, ueScale(o.Scale_Knee));
      setScale(`${side}_CalfMuscle`, ueScale(o.Scale_CalfMuscle));
      setScale(`Bip001-${side}-Foot`, ueScale(o.Scale_Foot));
    }
    setScale('Pelvis_Width', ueScale(o.Scale_Width_Pelvis));
    for (const side of ['L', 'R']) {
      offset(`${side}_Butt`, { q: ueQuat(o.Rotation_Butt), t: ueOffset([o.Translation_Butt_X, 0, 0]), s: ueScale(o.Scale_Butt) });
    }
    applyBmi(o, sliders, hands);
  }

  function updatePreview() {
    solved = computeAion2FemaleBody(values);
    updateMaterials();
    rig.evaluate(0);
  }

  return {
    guard,
    preset: verified ? info.preset : null,
    get enabled() { return enabled; },
    get values() { return { ...values }; },
    get missingBones() { return [...missing]; },
    get solved() { return solved; },
    get materialCount() { return bodyMaterials.length; },
    setEnabled(next) { enabled = verified && !!next; updateMaterials(); rig.evaluate(0); },
    set(name, value) {
      const range = AION2_FEMALE_BODY_RANGES[name];
      if (!range || !Number.isFinite(value)) return;
      values = { ...values, [name]: clampSlider(range, value) };
      updatePreview();
    },
    restore(snapshot) {
      if (!verified) return;
      copySliderValues(values, snapshot.values);
      enabled = !!snapshot.enabled;
      updatePreview();
    },
    reset() { values = { ...initial }; updatePreview(); },
    apply
  };
}
