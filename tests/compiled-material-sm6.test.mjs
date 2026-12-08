import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluatePreshaders, collectionValues, PRESHADER_OPCODES } from '../tools/compiled-material-sm6.mjs';
import { runtimeSurfaceGlsl } from '../src/core/runtime-surface-program.js';

const op = name => PRESHADER_OPCODES['5.3'].indexOf(name);
const f32 = v => { const b = Buffer.alloc(4); b.writeFloatLE(v); return [...b]; };
function uniforms(programs) {
  const bytes = [], preshaders = [], fields = [];
  programs.forEach((p, i) => { preshaders.push({ FieldIndex: i, NumFields: 1, OpcodeOffset: bytes.length, OpcodeSize: p.code.length }); bytes.push(...p.code); fields.push({ BufferOffset: i * 4, ComponentIndex: 0, Type: p.type }); });
  return { preshaderData: Buffer.from(bytes).toString('base64'), preshaders, fields, numeric: [
    { ParameterInfo: { Name: 'S', Association: 'GlobalParameter' }, ParameterType: 'Scalar', Value: 2 },
    { ParameterInfo: { Name: 'V', Association: 'GlobalParameter' }, ParameterType: 'Vector', Value: { R: .1, G: .2, B: .3, A: 1 } }] };
}

test('UE 5.3 opcode table matches the cooked encodings and evaluates with operand widths', () => {
  assert.equal(op('Min'), 9); assert.equal(op('Max'), 10); assert.equal(op('Saturate'), 25); assert.equal(op('ComponentSwizzle'), 36); assert.equal(op('AppendVector'), 37);
  const u = uniforms([
    { type: 'Float1', code: [op('Parameter'), 0, 0, op('Saturate')] },                                         // saturate(S) = 1
    { type: 'Float3', code: [op('Parameter'), 1, 0, op('ComponentSwizzle'), 3, 0, 1, 2, 255] },                  // V.rgb
    { type: 'Float2', code: [op('Parameter'), 0, 0, op('Parameter'), 1, 0, op('ComponentSwizzle'), 1, 2, 255, 255, 255, op('AppendVector')] }, // (S, V.b)
    { type: 'Float1', code: [op('Parameter'), 0, 0, op('Constant'), 1, ...f32(.5), op('Min')] },                // min(S, .5)
    { type: 'Float1', code: [op('Parameter'), 0, 0, op('GetField')] }]);                                          // unsupported -> unresolved
  const { buffer, unresolved, direct } = evaluatePreshaders(u, { materialState: { parameters: [] } }, '5.3', ['V']);
  assert.equal(buffer.get(0), 1);
  assert.deepEqual([16, 20, 24].map(o => +buffer.get(o).toFixed(3)), [.1, .2, .3]);
  assert.deepEqual([32, 36].map(o => +buffer.get(o).toFixed(3)), [2, .3]);
  assert.equal(buffer.get(48), .5);
  assert.deepEqual([...direct], [[16, 'V_R'], [20, 'V_G'], [24, 'V_B'], [32, 'S'], [36, 'V_B']]);
  assert.deepEqual(unresolved.map(x => [x.field, x.code]), [[4, 'preshader-opcode-unsupported:GetField']]);
  assert.throws(() => evaluatePreshaders(u, {}, '5.9'), /engine-table-unknown/);
});

test('collection values: StateId match, scalars packed four per vector, then vectors', () => {
  const u = { parameterCollections: ['0F88B324-4B6C8AD9-79D26392-2395BB6D'], collections: [{ collection: { path: '/Game/C', properties: [
    { Name: 'StateId', Tag: '0F88B324-4B6C8AD9-79D26392-2395BB6D' },
    { Name: 'ScalarParameters', Tag: [1, 2, 3, 4, 5].map((v, i) => ({ ParameterName: 's' + i, DefaultValue: v })) },
    { Name: 'VectorParameters', Tag: [{ ParameterName: 'v0', DefaultValue: { R: 6, G: 7, B: 8, A: 9 } }] }] } }] };
  const c = collectionValues(u, 0);
  assert.deepEqual([0, 4, 16].map(o => c.values.get(o)), [1, 2, 5]);
  assert.deepEqual([32, 36, 40, 44].map(o => c.values.get(o)), [6, 7, 8, 9]);
  assert.throws(() => collectionValues({ ...u, parameterCollections: ['00000000-0000-0000-0000-000000000000'] }, 0), /state-id-unmatched/);
});

test('runtime surface v2: UV origin, vertex colour and new operations; v1 unchanged', () => {
  const program = { version: 2, uvOrigin: 'top-left', nodes: [{ op: 'uv', channel: 1, component: 1 }, { op: 'vertex-color', component: 0 }, { op: 'frac', a: 0 }, { op: 'saturate', a: 1 }, { op: 'compare', operator: 'le', a: 2, b: 3 }, { op: 'sample', sampler: 5, component: 2, u: 2, v: 0 }], outputs: [3, 4, 5] };
  const plan = runtimeSurfaceGlsl(program, { prefix: 'b', samplerPrefix: 'm' });
  assert.match(plan.code, /float b0=studioRuntimeUv1\.y;/); assert.match(plan.code, /float b1=studioRuntimeColor\.x;/); assert.match(plan.code, /fract\(b0\)/);
  assert.match(plan.code, /texture2D\(m5,vec2\(b2,b0\)\)\.b/); assert.equal(plan.vertexColor, true);
  assert.throws(() => runtimeSurfaceGlsl({ ...program, uvOrigin: undefined }), /UV origin/);
  assert.throws(() => runtimeSurfaceGlsl({ ...program, version: 1 }), /Invalid runtime/);
});

test('preshader table detection follows the cooked byte structure', async () => {
  const { detectPreshaderTable, PRESHADER_TABLES } = await import('../tools/preshader-tables.mjs');
  const code = (table, ...names) => names.flatMap(n => typeof n === 'number' ? [n] : [PRESHADER_TABLES[table].indexOf(n)]);
  const program = bytes => ({ preshaderData: Buffer.from(bytes).toString('base64'), preshaders: [{ FieldIndex: 0, NumFields: 1, OpcodeOffset: 0, OpcodeSize: bytes.length }], numeric: [{}, {}] });
  // Parameter 1 then a three-lane swizzle: only the table whose swizzle opcode is that byte reads the payload correctly.
  assert.equal(detectPreshaderTable(program(code('5.3', 'Parameter', 1, 0, 'ComponentSwizzle', 3, 0, 1, 2, 255))).table, '5.3');
  assert.equal(detectPreshaderTable(program(code('modulo', 'Parameter', 1, 0, 'ComponentSwizzle', 3, 0, 1, 2, 255))).table, 'modulo');
  // A program that both tables read consistently does not decide anything.
  assert.equal(detectPreshaderTable(program(code('5.3', 'Parameter', 1, 0))).table, null);
});

test('preshader Length and Normalize use the value components', () => {
  const op = n => PRESHADER_OPCODES['5.3'].indexOf(n), f = [];
  const constant3 = v => { const b = Buffer.alloc(14); b[0] = op('Constant'); b[1] = 3; v.forEach((x, i) => b.writeFloatLE(x, 2 + 4 * i)); return b; };
  const program = Buffer.concat([constant3([3, 0, 4]), Buffer.from([op('Normalize')]), constant3([3, 0, 4]), Buffer.from([op('Length')]), constant3([0, 0, 0]), Buffer.from([op('Normalize')])]);
  const uniforms = { preshaderData: program.toString('base64'), numeric: [],
    preshaders: [{ OpcodeOffset: 0, OpcodeSize: 15, FieldIndex: 0, NumFields: 1 }, { OpcodeOffset: 15, OpcodeSize: 15, FieldIndex: 1, NumFields: 1 }, { OpcodeOffset: 30, OpcodeSize: 15, FieldIndex: 2, NumFields: 1 }],
    fields: [{ Type: 'Float3', BufferOffset: 0, ComponentIndex: 0 }, { Type: 'Float1', BufferOffset: 4, ComponentIndex: 0 }, { Type: 'Float3', BufferOffset: 8, ComponentIndex: 0 }] };
  const { buffer, unresolved } = evaluatePreshaders(uniforms, null, '5.3');
  assert.deepEqual([0, 4, 8].map(o => +buffer.get(o).toFixed(6)), [0.6, 0, 0.8]);
  assert.equal(buffer.get(16), 5);
  assert.deepEqual(unresolved.map(u => u.field), [2]);
});

test('a computed array slice is used only when its unknown terms cancel', async () => {
  const { constantPolynomial } = await import('../tools/compiled-material-sm6.mjs');
  // r = round(uv.x) (unknown); s0 = M700 * r + M692 * (1 - r); slice = (M700 - s0) * M708 + s0.
  const nodes = [{ op: 'input', semantic: 'TEXCOORD', index: 0, component: 0 }, { op: 'round', a: 0 }, { op: 'material', offset: 700 }, { op: 'material', offset: 692 },
    { op: 'constant', value: 1 }, { op: 'subtract', a: 4, b: 1 }, { op: 'multiply', a: 2, b: 1 }, { op: 'multiply', a: 3, b: 5 }, { op: 'add', a: 6, b: 7 },
    { op: 'subtract', a: 2, b: 8 }, { op: 'material', offset: 708 }, { op: 'multiply', a: 9, b: 10 }, { op: 'add', a: 11, b: 8 }];
  const material = blend => new Map([[700, 12], [692, 0], [708, blend]]);
  assert.equal(constantPolynomial(nodes, 12, material(1), new Map()), 12);
  assert.equal(constantPolynomial(nodes, 12, material(0.5), new Map()), null);
  assert.equal(constantPolynomial(nodes, 12, material(1), new Map([[708, 'Blend']])), null);
  assert.equal(constantPolynomial(nodes, 12, new Map([[700, 12], [692, 0]]), new Map()), null);
});

test('a UV set the mesh lacks reads the last mesh UV set, as the engine vertex factory repeats its last stream', async () => {
  const { meshUvSet } = await import('../tools/compiled-material-sm6.mjs');
  const fallbacks = new Set();
  assert.equal(meshUvSet(0, ['TEXCOORD_0']), 0);
  assert.equal(meshUvSet(1, ['TEXCOORD_0'], fallbacks), 0);
  assert.equal(meshUvSet(2, ['TEXCOORD_0', 'TEXCOORD_1'], fallbacks), 1);
  assert.deepEqual([...fallbacks], ['1->0', '2->1']);
  assert.throws(() => meshUvSet(1, ['TEXCOORD_0', 'TEXCOORD_2']), /mesh-uv-set-missing:1/);
  assert.throws(() => meshUvSet(0, ['NORMAL']), /mesh-uv-set-missing:0/);
});
