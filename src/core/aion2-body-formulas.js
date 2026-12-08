// AION2 KR patch 128 native body customization formulas.
// Port of reports/unified-import/aion2-body/verify-native-body-128.py.
// Intermediate: 0x9E5A4E0 (inputs 42 -> AionBodyCstmBoneData, 16 vectors).
// Final:        0x9E5A9B0 (-> AionBodyCstmModifyBoneValues, 68 fields).
// float32 operations round right after each step (Math.fround); values the
// game widens to double stay float64. Vector divisions run per axis.
// Constants are the float32 literals the two functions load, keyed by the
// verified previous-build RVA (patch128-native-body-verification-20261112.json).

const f32 = Math.fround;
const fadd = (x, y) => f32(x + y);
const fsub = (x, y) => f32(x - y);
const fmul = (x, y) => f32(x * y);
const clamp = (value, lower = 0, upper = 1) => Math.min(upper, Math.max(lower, value));
const add = (a, b) => a.map((x, i) => x + b[i]);
const repeated = value => [value, value, value];
const F32_1E8 = f32(1e-8);
const F32_0001 = f32(0.001);
const safe64 = value => (Math.abs(value) > 1e-8 ? value : F32_0001);
const safe32 = value => (Math.abs(value) > F32_1E8 ? value : F32_0001);
const divide = (a, b) => a.map((x, i) => x / safe64(b[i]));
const twiceOffset = (value, base) => fsub(fadd(fsub(value, base), value), base);
const DEG_HALF = 0.008726646259971648;

// A missing literal must fail loudly instead of producing NaN bone scales.
const strict = table => new Proxy(table, {
  get(target, key) {
    if (!(key in target)) throw new Error(`AION2 body constant 0x${Number(key).toString(16).toUpperCase()} missing`);
    return target[key];
  }
});

export const AION2_BODY_UPSTREAM_CONSTANTS = Object.freeze({
  0xE9BE2C0: 0.1499999761581421,
  0xE9BE340: 0.19999998807907104,
  0xE9BE348: 0.20000004768371582,
  0xE9BE6F0: 0.800000011920929,
  0xE9BF31C: 2.499999761581421,
  0xE9BF7F8: 4.999999046325684,
  0xE9BF800: 5.000000476837158,
  0xE9C01C4: -0.03999999910593033,
  0xE9C01F0: -0.1599999964237213,
  0xE9C020C: -0.2199999988079071
});

export const AION2_BODY_CONSTANTS = Object.freeze({
  0xE9BE1A4: 0.06999999284744263,
  0xE9BE220: 0.10000002384185791,
  0xE9BE340: 0.19999998807907104,
  0xE9BE348: 0.20000004768371582,
  0xE9BE370: 0.2200000286102295,
  0xE9BE3EC: 0.2900000214576721,
  0xE9BE3F0: 0.30000001192092896,
  0xE9BE4A8: 0.3999999761581421,
  0xE9BE4AC: 0.4000000059604645,
  0xE9BE608: 0.6000000238418579,
  0xE9BE668: 0.6666666865348816,
  0xE9BE670: 0.6700000166893005,
  0xE9BE698: 0.699999988079071,
  0xE9BE69C: 0.7000000476837158,
  0xE9BE6F0: 0.800000011920929,
  0xE9BEA60: 1.399999976158142,
  0xE9BEAC0: 1.499999761581421,
  0xE9BEC58: 1.7000000476837158,
  0xE9BF31C: 2.499999761581421,
  0xE9BF4BC: 3.0303032398223877,
  0xE9BF9EC: 10.000001907348633,
  0xE9C04B0: -3.0,
  0xE9C05EC: -10.000001907348633
});

// variant: native branch byte. 1 matched two capture rows, 0/2 the rest.
// retainedPelvisX: Pelvis.X already in the struct (only variant 2 writes it).
export function computeAion2BodyIntermediate(u, variant, retainedPelvisX, constants = AION2_BODY_UPSTREAM_CONSTANTS) {
  const c = strict(constants);
  const height = u.Height;
  const thickness = u.Thick_AllBody;
  const armThickness = fmul(thickness, u.Thick_Arm);
  const legThickness = fmul(u.Thick_Leg, thickness);
  let trunkThickness = fmul(thickness, u.Size_Spine);

  const headMin = c[0xE9BE6F0];
  const lowHeight = clamp(fmul(fsub(height, headMin), c[0xE9BF800]));
  const highHeight = clamp(fmul(fsub(height, 1), c[0xE9BF7F8]));
  const headMax = fadd(fmul(lowHeight, c[0xE9BE348]), 1);
  const headOffset = fmul(highHeight, c[0xE9BE340]);
  const headSpan = fsub(headMax, fadd(headOffset, headMin));
  const headScaled = fmul(fmul(headSpan, fsub(u.Size_Head, headMin)), c[0xE9BF31C]);
  const head = fadd(fadd(headScaled, headOffset), headMin);

  let waist, waistMiddle, shoulder, upperArm;
  if (variant === 1) {
    waist = fmul(u.Width_Waist, thickness);
    waistMiddle = waist;
    shoulder = u.Width_Shoulder;
    upperArm = armThickness;
  } else {
    waist = u.Width_Waist;
    waistMiddle = fadd(fmul(clamp(fsub(waist, 1)), c[0xE9BE348]), 1);
    trunkThickness = fmul(trunkThickness, u.Length_Spine);
    const shoulderFactor = fadd(fmul(clamp(fsub(u.Thick_Arm, 1)), c[0xE9BE348]), 1);
    shoulder = fmul(shoulderFactor, u.Width_Shoulder);
    const upperFactor = fadd(fmul(clamp(fsub(u.Thick_Upperarm, 1)), c[0xE9BE2C0]), 1);
    upperArm = fmul(fmul(upperFactor, thickness), u.Thick_Arm);
  }

  const bmi = clamp(u.BMI);
  const legBmiFactor = variant === 1 ? c[0xE9C01F0] : c[0xE9C020C];
  const hand = fmul(u.Size_Hand, thickness) * height;
  const finger = fmul(u.Thick_Finger, thickness) * height;
  return {
    Pelvis: [variant === 2 ? height : retainedPelvisX, thickness * height, thickness * height],
    Thigh: [u.Length_Thigh * height, legThickness * height, legThickness * height],
    Calf: [u.Length_Calf * height, legThickness * height, legThickness * height],
    Foot: [height, legThickness * height, fmul(legThickness, u.Width_Foot) * height],
    Spine: [height, thickness * height, waist * height],
    Spine_01: [height, thickness * height, waistMiddle * height],
    Spine_02: [u.Length_Spine * height, trunkThickness * height, trunkThickness * height],
    Neck: [u.Length_Neck * height, u.Thick_Neck * height, u.Thick_Neck * height],
    Head: repeated(head * height),
    Shoulder: [shoulder * height, height, height],
    Upperarm: [u.Length_UpperArm * height, upperArm * height, upperArm * height],
    Lowarm: [u.Length_LowerArm * height, armThickness * height, armThickness * height],
    Hand: [height, hand, hand],
    Finger: [u.Length_Finger * height, finger, finger],
    LowerBodyLength: [fmul(bmi, legBmiFactor), 0, 0],
    ArmLength: [fmul(bmi, c[0xE9C01C4]), 0, 0]
  };
}

function pelvisBmiRate(bmi, height, variant, c) {
  if (variant !== 1) return fsub(1, fmul(bmi, c[0xE9BE3EC]));
  if (height > 1) return fsub(1, fmul(bmi, c[0xE9BE370]));
  const heightFactor = clamp(fmul(fsub(height, c[0xE9BE670]), c[0xE9BF4BC]));
  const factor = fsub(fmul(heightFactor, c[0xE9BE1A4]), c[0xE9BE3EC]);
  return fadd(fmul(factor, bmi), 1);
}

function bmiTransforms(u, variant, stomach, c) {
  const waist = clamp(twiceOffset(u.Width_Waist, 1));
  let spine, stomachBase, stomachOffset, waistFactor;
  if (variant === 1) {
    spine = {
      rotation: [0, 0, 0, 1],
      translation: [9.03499984741211, -1.1130000352859497, 0],
      scale: [1, 1.2599999904632568, 1.1699999570846558 - fmul(waist, c[0xE9BE608])]
    };
    stomachBase = [3.9000000953674316, 4.389999866485596, 3.740000009536743];
    stomachOffset = [-13, 4.77, 0];
    waistFactor = c[0xE9BE608];
  } else {
    // Fixed -10-degree roll quaternion stored in patch 128 samples.
    spine = {
      rotation: [0.08715574274765817, 0, 0, 0.9961946980917454],
      translation: [0, 12, 0],
      scale: [1, 2, 1.399999976158142 - fmul(waist, c[0xE9BE6F0])]
    };
    stomachBase = [5.5, 5.5, 7];
    stomachOffset = [0, 12, 0];
    waistFactor = c[0xE9BEA60];
  }
  return [spine, {
    rotation: [0, 0, 0, 1],
    translation: stomachOffset,
    scale: [
      stomachBase[0] - stomach,
      stomachBase[1] - stomach,
      (stomachBase[2] - stomach) - fmul(waist, waistFactor)
    ]
  }];
}

// Returns the 68 AionBodyCstmModifyBoneValues fields. Axes the game leaves
// untouched (keeps the struct's previous value) are null.
export function computeAion2BodyOutputs(u, b, variant, constants = AION2_BODY_CONSTANTS) {
  const c = strict(constants);
  const arm = b.ArmLength;
  const leg = b.LowerBodyLength;
  const spine = b.Spine_02;
  const bmi = clamp(u.BMI);
  const height = u.Height;
  const size = u.Size_Breast;
  let stomach = u.Size_Abdominal;
  if (stomach > 1) {
    const k = variant === 1 ? c[0xE9BE4AC] : c[0xE9BE3F0];
    stomach = (stomach - 1) * fadd(fmul(fsub(k, 1), bmi), 1) + 1;
  }
  let butt = u.Size_Butt;
  if (butt > 1) butt = (butt - 1) * fsub(1, fmul(bmi, c[0xE9BE698])) + 1;

  const breast = clamp(size, 0, 3);
  const breastXY = breast >= 1
    ? fadd(fmul(clamp(fmul(fsub(breast, 1), 0.5)), 2), 1)
    : fmul(fadd(breast, 1), 0.5);
  const breastX = fmul(clamp(fsub(size, 1)), c[0xE9C04B0]) + u.Pos_UpDown_Breast;
  const breastBase = [
    (spine[0] / 2) * 0.20000004768371582 + 0.8999999761581421,
    ((spine[1] / 2) * 0.40000003576278687 + 0.800000011920929) * u.Size_Spine,
    (spine[2] / 2) * 0.20000004768371582 + 0.8999999761581421
  ];

  const delt = u.Size_Deltoid;
  const clavicle = divide(b.Shoulder, spine);
  let clavicleInput = u.Size_Spine;
  let clavicleZ;
  let shoulderX = 0, shoulderLeftZ = 0, shoulderRightZ = 0, shoulderScale = 1;
  if (variant === 1) {
    clavicleInput = clamp(fmul(fsub(fmul(clavicleInput, u.Thick_AllBody), c[0xE9BE6F0]), c[0xE9BF31C]));
    clavicleZ = fsub(fmul(clavicleInput, 4), 2);
    shoulderX = clamp(fadd(fmul(clamp(fsub(u.Size_Trapezius, 1)), -1.5), fmul(clamp(fsub(delt, 1)), -3)), -1.5, 0);
    shoulderLeftZ = fmul(clamp(fsub(delt, 1)), 3);
    shoulderRightZ = fmul(clamp(fsub(delt, 1)), -3);
    shoulderScale = fadd(fmul(clamp(fsub(u.Width_Shoulder, 1)), c[0xE9BE220]), 1);
  } else {
    clavicleZ = fmul(fsub(clavicleInput, 1), 4);
  }

  const upperArm = divide(b.Upperarm, b.Shoulder);
  const forearmInput = u.Thick_Forearm;
  const forearmYZ = f32((b.Lowarm[1] / safe64(b.Upperarm[1])) * forearmInput);
  const forearm = [b.Lowarm[0] / safe64(b.Upperarm[0]), forearmYZ, forearmYZ];
  const forearmAbsolute = [b.Lowarm[0], b.Lowarm[1] * forearmInput, b.Lowarm[2] * forearmInput];
  const shield = divide(repeated(1), forearmAbsolute);
  const noBendY = f32(shield[1]);
  let noBendFactor, elbow, twist2Y, twist2Z, triceps, biceps;
  if (variant === 1) {
    noBendFactor = shield[1] > 1
      ? fsub(1, fmul(clamp(twiceOffset(noBendY, 1)), c[0xE9BE4A8]))
      : fsub(2, clamp(twiceOffset(noBendY, 0.5)));
    elbow = f32(1 / safe32(forearmYZ));
    twist2Y = f32(1 / safe32(forearmInput));
    twist2Z = Math.abs(forearmInput) > F32_1E8 ? twist2Y : 999.9999389648438;
    triceps = repeated(u.Size_Triceps);
    biceps = repeated(u.Size_Biceps);
  } else {
    noBendFactor = shield[1] > 1
      ? fsub(1, fmul(clamp(fmul(fsub(noBendY, 1), c[0xE9BE668])), c[0xE9BE608]))
      : fsub(c[0xE9BEC58], fmul(clamp(twiceOffset(noBendY, 0.5)), c[0xE9BE69C]));
    const elbowDivisor = f32((b.Lowarm[1] / safe64(b.Upperarm[1])) * forearmInput * u.Thick_Arm);
    elbow = clamp(f32(1 / safe32(elbowDivisor)), 1, 2);
    twist2Y = f32(fadd(fmul(clamp(fmul(fsub(u.Size_Abdominal, 1), 0.5)), c[0xE9BE348]), 1) / safe32(forearmInput));
    twist2Z = twist2Y;
    triceps = repeated(u.Size_Biceps);
    biceps = [fmul(u.Size_Biceps, c[0xE9BE608]), u.Size_Biceps, u.Size_Biceps];
  }

  const twist1 = fadd(fmul(twiceOffset(forearmYZ, 0.5), c[0xE9BE340]), c[0xE9BE6F0]);
  const knee = f32(1 / safe32(fadd(fmul(fsub(u.Thick_Leg, c[0xE9BE6F0]), c[0xE9BEAC0]), c[0xE9BE698])));
  const kneeX = variant === 1 ? f32(1 / safe32(f32(b.Calf[0]))) : 1;
  const hand = add(divide(b.Hand, forearmAbsolute), arm);
  const translationShield = add(forearm, arm);
  const [spineBmi, stomachBmi] = bmiTransforms(u, variant, stomach, c);
  const breastAngle = u.UpVolume_Breast * DEG_HALF;
  const buttAngle = u.UpDown_Butt * DEG_HALF;
  const breastSin = Math.sin(breastAngle);

  return {
    Scale_Pelvis: b.Pelvis,
    RemapBMIForPelvisRate: pelvisBmiRate(bmi, height, variant, c),
    Scale_Width_Pelvis: repeated(u.Width_Pelvis),
    Translation_Spine: [fadd(u.Length_Waist, u.Length_Waist), null, null],
    Scale_Spine: divide(b.Spine, b.Pelvis),
    Scale_Stomach: repeated(stomach),
    Scale_Spine1: divide(b.Spine_01, b.Spine),
    Scale_Spine2: divide(spine, b.Spine_01),
    Cape_M_Pivot_Offset_Y: fmul(clamp(fsub(u.Size_Trapezius, 1)), -3),
    Cape_M_Pivot_Offset_Y_2: fmul(clamp(fsub(u.Size_Trapezius, 1)), -2),
    Cape_L_Pivot_Offset_X: fmul(fsub(u.Width_Shoulder, 1), c[0xE9BF9EC]),
    Cape_R_Pivot_Offset_X: fmul(fsub(u.Width_Shoulder, 1), c[0xE9C05EC]),
    Cape_LMR_Root_Parent_Scale_X: f32(1 / safe32(u.Length_Spine)),
    Scale_LR_Breast: divide([breastXY, breastXY, size], spine),
    Translation_L_BreastBase: [breastX, 0, u.Pos_LR_Breast],
    Translation_R_BreastBase: [breastX, 0, -u.Pos_LR_Breast],
    Scale_BreastBase: divide([clamp(size, 1, 3), size, clamp(size, 1, 3)], breastBase),
    Rotation_Breast001: [0, breastSin, -(breastSin * 0), Math.cos(breastAngle)],
    Scale_LR_Lat: [u.Size_Lat, 1, u.Size_Lat],
    Scale_LR_Trapezius: repeated(u.Size_Trapezius),
    Scale_Spine_Weapon: divide(repeated(1), spine),
    Scale_Neck: divide(b.Neck, spine),
    Scale_Head: b.Head.map((x, i) => x / (safe64(b.Neck[i]) * safe32(height))),
    Translation_L_Clavicle_Z: clavicleZ,
    Translation_R_Clavicle_Z: variant === 1 ? -clavicleZ : fmul(fsub(clavicleInput, 1), -4),
    Scale_L_Clavicle: add(clavicle, arm),
    Scale_R_Clavicle: add(clavicle, arm),
    Translation_L_Shoulder_Bone001: variant === 1 ? [shoulderX, null, shoulderLeftZ] : [null, null, null],
    Translation_R_Shoulder_Bone001: variant === 1 ? [shoulderX, null, shoulderRightZ] : [null, null, null],
    Scale_L_Shoulder_Bone001: add(clavicle.map(x => clamp(shoulderScale / safe64(x), 1, 1.5)), arm),
    Scale_R_Shoulder_Bone001: add(clavicle.map(x => clamp(1 / safe64(x), 1, 1.5)), arm),
    Scale_L_UpperArm: add(upperArm, arm),
    Scale_R_UpperArm: add(upperArm, arm),
    Scale_L_Deltoid: add(repeated(delt), arm),
    Scale_R_Deltoid: add(repeated(delt), arm),
    Scale_L_Triceps: add(triceps, arm),
    Scale_R_Triceps: add(triceps, arm),
    Scale_L_Biceps: add(biceps, arm),
    Scale_R_Biceps: add(biceps, arm),
    Scale_L_Forearm: add(forearm, arm),
    Scale_R_Forearm: add(forearm, arm),
    Scale_NB_Forearm: [
      shield[0] + arm[0],
      (shield[1] + arm[1]) * noBendFactor,
      (shield[2] + arm[2]) * noBendFactor
    ],
    Scale_ShieldWeapon: shield,
    TranslationMultiplier_ShieldWeapon: [translationShield[0], translationShield[1], clamp(translationShield[2], 1, 1.5)],
    Scale_L_Elbow: add(repeated(elbow), arm),
    Scale_R_Elbow: add(repeated(elbow), arm),
    Scale_L_ForearmTwist_01: add([1, twist1, twist1], arm),
    Scale_R_ForearmTwist_01: add([1, twist1, twist1], arm),
    Scale_L_ForearmTwist_02: add([1, twist2Y, twist2Z], arm),
    Scale_R_ForearmTwist_02: add([1, twist2Y, twist2Z], arm),
    Scale_L_Hand: hand,
    Scale_R_Hand: hand,
    Scale_Weapons: divide(repeated(1), b.Hand),
    Scale_Fingers: add(divide(b.Finger, b.Hand), arm),
    Scale_Thigh: add(divide(b.Thigh, b.Pelvis), leg),
    Scale_ThighTwist: add(repeated(u.Thick_AllBody), leg),
    Scale_Quadriceps: add(repeated(f32(u.Thick_Quadriceps / safe32(u.Thick_Leg))), leg),
    Scale_Calf: add(divide(b.Calf, b.Thigh), leg),
    Scale_Knee: add([kneeX, knee, knee], leg),
    Scale_CalfMuscle: add(repeated(f32(u.Thick_CalfMuscle / safe32(u.Thick_Leg))), leg),
    Scale_Foot: add(divide(b.Foot, b.Calf), leg),
    Scale_Butt: repeated(butt),
    Rotation_Butt: [0, 0, Math.sin(buttAngle), Math.cos(buttAngle)],
    Translation_Butt_X: -u.UpDown_Butt,
    Scale_Width_Pelvis_Offset: repeated(-(1 - u.Width_Pelvis)),
    ShieldWeapon_OffsetTransform_Y: fsub(3, fmul(clamp(twiceOffset(fmul(forearmInput, u.Thick_Arm), 0.5)), 3)),
    BMI_SpineTransform: spineBmi,
    BMI_StomachOffsetTransform: stomachBmi
  };
}
