import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { runtimeSurfaceGlsl } from '../src/core/runtime-surface-program.js';
import { computeAion2FemaleBodyMaterial, AION2_FEMALE_BODY_RANGES } from '../src/core/aion2-body-preview.js';
import { AION2_BODY_MATERIAL_PARAMETERS, aion2BodyNormalPrograms } from '../tools/aion2-body-preview.mjs';

const program = (nodes, outputs) => ({ version: 2, uvOrigin: 'top-left', engineAxes: 'xzy', nodes, outputs });

test('runtime parameters become one uniform each with their cooked default', () => {
  const plan = runtimeSurfaceGlsl(program([
    { op: 'parameter', name: 'NormalVein_Multipy', value: 0 },
    { op: 'parameter', name: 'NormalVein_Multipy', value: 0 },
    { op: 'add', a: 0, b: 1 }
  ], [2, 2, 2]), { scope: 'normal', prefix: 'rsn' });
  assert.deepEqual(plan.parameters, [{ name: 'NormalVein_Multipy', uniform: 'studioRuntimeParam_NormalVein_Multipy', value: 0 }]);
  assert.match(plan.declarations, /uniform float studioRuntimeParam_NormalVein_Multipy;/);
  assert.equal(plan.axes, 'xzy');
  assert.throws(() => runtimeSurfaceGlsl(program([{ op: 'parameter', name: 'bad name', value: 1 }], [0, 0, 0]), { scope: 'normal' }), /Invalid runtime parameter/);
  assert.throws(() => runtimeSurfaceGlsl(program([{ op: 'parameter', name: 'A', value: 1 }, { op: 'parameter', name: 'A', value: 2 }], [0, 1, 1]), { scope: 'normal' }), /default disagrees/);
  assert.throws(() => runtimeSurfaceGlsl({ version: 1, nodes: [{ op: 'parameter', name: 'A', value: 1 }], outputs: [0, 0, 0] }), /Invalid runtime parameter/);
});

test('the normal scope may read the shading frame', () => {
  const plan = runtimeSurfaceGlsl(program([{ op: 'world-normal', component: 0 }, { op: 'world-normal', component: 1 }, { op: 'world-normal', component: 2 }], [0, 1, 2]), { scope: 'normal', prefix: 'rsn' });
  assert.equal(plan.frame, true);
  assert.match(plan.code, /studioRuntimeWorldNormal\.x/);
  assert.match(plan.code, /studioRuntimeWorldNormal\.z/);
});

test('female body material map at the table mid values equals the cooked material defaults', () => {
  const mid = Object.fromEntries(Object.entries(AION2_FEMALE_BODY_RANGES).map(([k, [, m]]) => [k, m]));
  assert.deepEqual(computeAion2FemaleBodyMaterial(mid), {
    NormalVein_Multipy: 0, NormalArm_Intensity: 1, NormalLeg_Intensity: 1,
    NormalChest_NUMBER: 1, NormalVelly_NUMBER: 1, NormalVelly_Intensity: 1
  });
  const flat = computeAion2FemaleBodyMaterial({ ...mid, Size_Abdominal: 0.5, Size_Breast: 0.6, BMI: 0.15, Velly_Intensity: 1.5, Vein: 1 });
  assert.equal(flat.NormalVein_Multipy, 1);
  assert.equal(flat.NormalChest_NUMBER, Math.fround(0.2));
  // VellyIndex 0 -> NUMBER = BMIBase = R(0.15, 0, 0.3, 0, 1) = 0.5; VellyFactor(0.5) = R(0.5, 0.5, 0, 1, 2) = 1.
  assert.equal(flat.NormalVelly_NUMBER, Math.fround(0.5));
  assert.equal(flat.NormalVelly_Intensity, Math.fround(1 * 1.5 * (1 - 0.15)));
});

test('only AION2 slots under the body master request a normal program', () => {
  const pick = aion2BodyNormalPrograms({ version: 'GAME_Aion2' });
  assert.deepEqual(pick({ parentChain: ['/Game/X.X', '/Game/Material/Chr/MM/Cstm/CMM_Body.CMM_Body'] }), [...AION2_BODY_MATERIAL_PARAMETERS]);
  assert.equal(pick({ parentChain: ['/Game/Material/Chr/MM/Armor/CMM_Armor.CMM_Armor'] }), null);
  assert.equal(aion2BodyNormalPrograms({ version: 'GAME_UE5_3' })({ parentChain: ['/Game/Material/Chr/MM/Cstm/CMM_Body.CMM_Body'] }), null);
});
