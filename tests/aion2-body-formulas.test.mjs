import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  computeAion2BodyIntermediate,
  computeAion2BodyOutputs
} from '../src/core/aion2-body-formulas.js';
import { AION2_BODY_UNCOMPARED } from '../src/core/aion2-body-preview.js';

// 44 AionCharAnimInstance rows captured from patch 128 (launcher index 128).
// pythonFittingBranches is what verify-native-body-128.py chose for each row.
const fixture = JSON.parse(readFileSync(new URL('./fixtures/aion2-body-patch128-captures.json', import.meta.url), 'utf8'));

const f64 = new Float64Array(1);
const u64 = new BigUint64Array(f64.buffer);
const bits64 = value => { f64[0] = value; return u64[0]; };
const sameBits64 = (a, b) => bits64(a) === bits64(b);
const sameBits32 = (a, b) => Object.is(Math.fround(a), Math.fround(b));
const AXES = ['rotation', 'translation', 'scale'];

// Same classification as verify-native-body-128.py compare().
function compare(expected, actual) {
  const result = {};
  for (const [key, values] of Object.entries(expected)) {
    let observed = actual[key];
    if (observed === undefined || observed === null) continue;
    let target, same;
    if (values && !Array.isArray(values) && typeof values === 'object') {
      target = AXES.flatMap(axis => values[axis]);
      observed = AXES.flatMap(axis => observed[axis]);
      same = sameBits64;
    } else if (Array.isArray(values)) {
      target = values;
      same = sameBits64;
    } else {
      target = [values];
      observed = [observed];
      same = sameBits32;
    }
    if (observed.length !== target.length) { result[key] = 'different'; continue; }
    const checks = target.map((a, i) => [a, observed[i]]).filter(([a, b]) => a !== null && b !== null);
    if (!checks.length || checks.length !== target.filter(v => v !== null).length) continue;
    if (checks.every(([a, b]) => same(a, b))) result[key] = checks.length === target.length ? 'bits' : 'partialBits';
    else if (checks.every(([a, b]) => a === b)) result[key] = 'zeroSign';
    else if (checks.every(([a, b]) => Math.abs(a - b) <= 1e-15)) result[key] = 'near';
    else result[key] = 'different';
  }
  return result;
}

function evaluateRow(row) {
  const candidates = [0, 1, 2].map(variant => {
    const mid = computeAion2BodyIntermediate(row.sliders, variant, row.intermediate.Pelvis[0]);
    return {
      variant,
      intermediate: compare(mid, row.intermediate),
      outputs: compare(computeAion2BodyOutputs(row.sliders, mid, variant), row.outputs)
    };
  });
  const rank = c => ['intermediate', 'outputs'].map(stage =>
    Object.values(c[stage]).filter(state => state === 'different').length);
  const ranks = candidates.map(rank);
  const best = ranks.reduce((a, b) => (b[0] < a[0] || (b[0] === a[0] && b[1] < a[1]) ? b : a));
  const fitting = candidates.filter((_, i) => ranks[i][0] === best[0] && ranks[i][1] === best[1]);
  return { fitting, first: fitting[0] };
}

const PARTIAL_OK = new Set(['Translation_Spine', 'Translation_L_Shoulder_Bone001', 'Translation_R_Shoulder_Bone001']);
const NEAR_OK = new Set(['Rotation_Breast001', 'Rotation_Butt']);

test('fixture holds the 44 verified capture rows', () => {
  assert.equal(fixture.launcherIndex, 128);
  assert.equal(fixture.rows.length, 44);
});

test('the unmeasured UI badges match inputs held constant across the capture fixture', () => {
  const inputNames = Object.keys(fixture.rows[0].sliders);
  const constantInputs = inputNames.filter(name =>
    new Set(fixture.rows.map(row => row.sliders[name])).size === 1);
  assert.deepEqual([...AION2_BODY_UNCOMPARED].sort(), constantInputs.sort());
});

test('JS body formulas match the 44 native capture rows like the Python verifier', () => {
  const outputFields = new Set();
  for (const row of fixture.rows) {
    const label = `${row.capture}#${row.index}`;
    const { fitting, first } = evaluateRow(row);
    assert.deepEqual(fitting.map(c => c.variant), row.pythonFittingBranches, `${label} branches`);

    assert.equal(Object.keys(first.intermediate).length, 16, `${label} intermediate count`);
    for (const [field, state] of Object.entries(first.intermediate)) {
      assert.equal(state, 'bits', `${label} intermediate ${field}`);
    }
    for (const [field, state] of Object.entries(first.outputs)) {
      outputFields.add(field);
      if (state === 'bits') continue;
      if (state === 'partialBits' && PARTIAL_OK.has(field)) continue;
      if (state === 'near' && NEAR_OK.has(field)) continue;
      assert.fail(`${label} output ${field}: ${state}`);
    }
  }
  assert.equal(outputFields.size, 68);
});
