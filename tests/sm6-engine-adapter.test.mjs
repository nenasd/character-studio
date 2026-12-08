import test from 'node:test';
import assert from 'node:assert/strict';
import { engineAdapter } from '../tools/sm6-engine-adapter.mjs';
import { runtimeSurfaceGlsl } from '../src/core/runtime-surface-program.js';

// Tiny DAG builder with the node shapes of tools/dxil-program.mjs.
function dag() {
  const nodes = [], memo = new Map();
  const add = n => { const k = JSON.stringify(n); if (memo.has(k)) return memo.get(k); nodes.push(n); memo.set(k, nodes.length - 1); return nodes.length - 1; };
  const c = value => add({ op: 'constant', value });
  const view = (member, at) => add({ op: 'engine', buffer: 'View', member: 'View_' + member, at });
  const input = (semantic, index, component) => add({ op: 'input', semantic, index, component });
  const op = (name, a, b) => add(b === undefined ? { op: name, a } : { op: name, a, b });
  const sel = (condition, a, b) => add({ op: 'select', condition, a, b });
  const cmp = (operator, a, b) => add({ op: 'compare', operator, a, b });
  return { nodes, c, view, input, op, sel, cmp };
}
// The engine's camera vector: unproject SV_Position with a row-major matrix, negate, normalise; orthographic fallback.
function cameraVector(d, { negate = true } = {}) {
  const sv = [0, 1, 2].map(k => d.input('SV_Position', 0, k)), M = (i, j) => d.view('SVPositionToTranslatedWorld', i * 16 + j * 4);
  const P = [0, 1, 2, 3].map(j => d.op('add', d.op('add', d.op('add', d.op('multiply', sv[0], M(0, j)), d.op('multiply', sv[1], M(1, j))), d.op('multiply', sv[2], M(2, j))), M(3, j)));
  const p = [0, 1, 2].map(k => negate ? d.op('subtract', d.c(0), d.op('divide', P[k], P[3])) : d.op('divide', P[k], P[3]));
  const inv = d.op('rsqrt', d.op('add', d.op('add', d.op('multiply', p[0], p[0]), d.op('multiply', p[1], p[1])), d.op('multiply', p[2], p[2])));
  const persp = d.cmp('lt', d.view('ViewToClip', 60), d.c(1));
  return [0, 1, 2].map(k => d.sel(persp, d.op('multiply', inv, p[k]), d.op('subtract', d.c(0), d.view('ViewForward', k * 4))));
}

test('camera vector idiom is matched lane by lane and rejected when the formula differs', () => {
  const d = dag(); const v = cameraVector(d); const a = engineAdapter({ nodes: d.nodes });
  assert.deepEqual(v.map(i => a.match(i)), [0, 1, 2].map(component => ({ op: 'camera-vector', component })));
  const w = dag(); const u = cameraVector(w, { negate: false }); const b = engineAdapter({ nodes: w.nodes });
  assert.deepEqual(u.map(i => b.match(i)), [null, null, null]);
});

test('light, facing and tangent frame idioms; neutral affine override; unrelated engine leaves stay unresolved', () => {
  const d = dag();
  const L = o => d.view('AtmosphereLightDirection', o), inv = (a, b, c) => d.op('rsqrt', d.op('add', d.op('add', d.op('multiply', a, a), d.op('multiply', b, b)), d.op('multiply', c, c)));
  const i0 = inv(L(0), L(4), L(8)), i1 = inv(L(16), L(20), L(24)), below = d.cmp('lt', d.op('multiply', i0, L(8)), d.c(0));
  const light = [0, 4, 8].map(o => d.sel(below, d.op('multiply', i1, L(16 + o)), d.op('multiply', i0, L(o))));
  const ff = d.sel(d.input('SV_IsFrontFace', 0, 0), d.c(1), d.c(-1)), flagLeaf = d.nodes.push({ op: 'engineFlag', buffer: 'GPUScene', member: 'float4[0]', at: 0, mask: 64 }) - 1, flag = d.sel(flagLeaf, d.c(-1), d.c(1));
  const facing = d.op('multiply', d.op('multiply', d.view('CullingSign', 0), ff), flag);
  const T = k => d.input('TEXCOORD10_centroid', 0, k), N = k => d.input('TEXCOORD11_centroid', 0, k), w = N(3);
  const B = [[1, 2], [2, 0], [0, 1]].map(([p, q]) => d.op('multiply', d.op('subtract', d.op('multiply', N(p), T(q)), d.op('multiply', N(q), T(p))), w));
  const O = at => d.view('NormalOverrideParameter', at); const over = d.op('add', d.op('multiply', B[0], O(12)), O(0));
  const other = d.view('SomethingElse', 0);
  const a = engineAdapter({ nodes: d.nodes });
  assert.deepEqual(light.map(i => a.match(i)), [0, 1, 2].map(component => ({ op: 'light-vector', component })));
  assert.deepEqual(a.match(facing), { op: 'facing-sign' });
  assert.deepEqual(a.frame, { tangent: 'TEXCOORD10_centroid', normal: 'TEXCOORD11_centroid' });
  assert.deepEqual(a.leaf(d.nodes[N(3)]), { op: 'tangent-sign' }); assert.deepEqual(a.leaf(d.nodes[N(1)]), { op: 'world-normal', component: 1 }); assert.deepEqual(a.leaf(d.nodes[T(2)]), { op: 'world-tangent', component: 2 });
  assert.deepEqual([12, 0].map(at => a.leaf(d.nodes[O(at)])), [{ op: 'constant', value: 1 }, { op: 'constant', value: 0 }]);
  assert.equal(a.leaf(d.nodes[other]), null); assert.equal(a.match(other), null); assert.ok(over >= 0);
  // Without the bitangent cross product the interpolants are not accepted as a tangent frame.
  const e = dag(); const t = e.input('TEXCOORD10_centroid', 0, 0); e.op('add', t, e.c(1)); const b = engineAdapter({ nodes: e.nodes });
  assert.throws(() => b.leaf(e.nodes[t]), /tangent-frame-unverified/);
});

test('runtime surface v2 shading frame: engine axes, base scope only, 12 samplers', () => {
  const nodes = [{ op: 'camera-vector', component: 1 }, { op: 'world-normal', component: 2 }, { op: 'tangent-sign' }, { op: 'facing-sign' }, { op: 'light-vector', component: 0 }, { op: 'sample', sampler: 11, component: 0, u: 0, v: 1 }];
  const program = { version: 2, uvOrigin: 'top-left', engineAxes: 'xzy', nodes, outputs: [0, 1, 5] };
  const plan = runtimeSurfaceGlsl(program, { scope: 'base', prefix: 'b', samplerPrefix: 'm' });
  assert.equal(plan.frame, true);
  assert.match(plan.code, /b0=studioRuntimeCameraVector\.z;/); assert.match(plan.code, /b1=studioRuntimeWorldNormal\.y;/); assert.match(plan.code, /b2=studioRuntimeWorldTangent\.w;/);
  assert.match(plan.code, /b3=\(gl_FrontFacing\?1\.0:-1\.0\);/); assert.match(plan.code, /b4=studioRuntimeLightVector\.x;/);
  assert.throws(() => runtimeSurfaceGlsl(program, { scope: 'diffuse' }), /outside base colour/);
  assert.throws(() => runtimeSurfaceGlsl({ ...program, engineAxes: 'xxy' }, { scope: 'base' }), /engine axes/);
  assert.throws(() => runtimeSurfaceGlsl({ ...program, nodes: [...nodes.slice(0, 5), { ...nodes[5], sampler: 12 }] }, { scope: 'base' }), /Invalid runtime surface sample/);
});

test('object offset (LWC tile idiom), screen-pass switches held off, periodic scalars held at 0', () => {
  const d = dag(); const G = (slot, at) => d.nodes.push({ op: 'engine', buffer: 'GPUScene', member: `float4[${slot}]`, at, stride: 41 }) - 1;
  const lane = at => d.op('add', d.op('add', d.op('multiply', d.op('subtract', G(1, at), d.view('ViewTilePosition', at)), d.c(2097152)), d.view('RelativePreViewTranslation', at)), G(19, at));
  const lanes = [0, 4, 8].map(lane);
  const partial = d.op('add', G(19, 0), d.c(1));
  // Switch: when on, the surface value is replaced by a constant 1 (deferred to a screen pass).
  const surface = d.op('multiply', d.input('TEXCOORD', 0, 0), d.c(2)); d.nodes.push({ op: 'material', offset: 16 }); const mat = d.nodes.length - 1;
  const sw = d.view('bSwitch', 0), on = d.cmp('ne', sw, d.c(0)), chosen = d.sel(on, d.c(1), d.op('multiply', surface, mat));
  // Not a switch: its on arm still carries material values.
  const other = d.view('bOther', 0), mixed = d.sel(d.cmp('gt', other, d.c(0)), d.op('add', mat, d.c(1)), mat);
  const time = d.view('GameTime', 0), pulse = d.op('sin', d.op('frac', time)), notPeriodic = d.view('Exposure', 0), plain = d.op('multiply', notPeriodic, d.c(2));
  const a = engineAdapter({ nodes: d.nodes });
  assert.deepEqual(lanes.map(i => a.match(i)), [0, 1, 2].map(component => ({ op: 'object-offset', component })));
  assert.equal(a.match(partial), null);
  assert.equal(a.fold(on), 0); assert.equal(a.fold(chosen), null); assert.equal(a.fold(d.nodes[chosen].condition), 0);
  assert.equal(a.fold(d.nodes[mixed].condition), null);
  assert.deepEqual(a.leaf(d.nodes[time]), { op: 'constant', value: 0 }); assert.equal(a.leaf(d.nodes[notPeriodic]), null);
  assert.deepEqual(a.proof().screenPassSwitchesOff, ['View.View_bSwitch+0']); assert.ok(pulse >= 0 && plain >= 0);
});

test('runtime surface v2: fourth base output is occlusion; object offset carries the engine scale', () => {
  const nodes = [{ op: 'object-offset', component: 2 }, { op: 'constant', value: .5 }];
  const program = { version: 2, uvOrigin: 'top-left', engineAxes: 'xzy', engineScale: 100, nodes, outputs: [0, 0, 0, 1] };
  const plan = runtimeSurfaceGlsl(program, { scope: 'base', prefix: 'b', samplerPrefix: 'm' });
  assert.equal(plan.occlusion, 'b1'); assert.equal(plan.result, 'vec3(b0,b0,b0)'); assert.match(plan.code, /b0=\(studioRuntimeObjectOffset\.y\*100\.\);/);
  assert.throws(() => runtimeSurfaceGlsl(program, { scope: 'diffuse' }), /Invalid runtime surface program|outside base/);
  assert.throws(() => runtimeSurfaceGlsl({ ...program, engineScale: undefined }, { scope: 'base' }), /engine scale/);
});

test('game time outside the periodic still-frame form becomes the viewer time node', () => {
  const time = { op: 'engine', buffer: 'View', member: 'View_GameTime', at: 0 };
  // fmod-like phase: x = t * rate; frac(|x|) signed by x >= 0, then cos(phase * 2pi).
  const nodes = [time, { op: 'material', offset: 424 }, { op: 'multiply', a: 0, b: 1 }, { op: 'absolute', a: 2 }, { op: 'frac', a: 3 },
    { op: 'constant', value: 0 }, { op: 'compare', operator: 'ge', a: 2, b: 5 }, { op: 'subtract', a: 5, b: 4 }, { op: 'select', condition: 6, a: 4, b: 7 }, { op: 'cos', a: 8 }];
  const adapter = engineAdapter({ nodes, roots: {} });
  assert.deepEqual(adapter.leaf(time), { op: 'time' });
  assert.deepEqual(adapter.proof().viewerTime, ['View.View_GameTime+0']);
  // frac(t * c) only: the existing still frame (0) is kept.
  const periodic = [time, { op: 'constant', value: 2 }, { op: 'multiply', a: 0, b: 1 }, { op: 'frac', a: 2 }];
  assert.deepEqual(engineAdapter({ nodes: periodic, roots: {} }).leaf(time), { op: 'constant', value: 0 });
  // Other View scalars stay unsupported.
  assert.equal(engineAdapter({ nodes, roots: {} }).leaf({ op: 'engine', buffer: 'View', member: 'View_RealTime', at: 0 }), null);
});

test('time nodes declare one viewer time uniform', () => {
  const plan = runtimeSurfaceGlsl({ version: 2, uvOrigin: 'top-left', nodes: [{ op: 'time' }, { op: 'sin', a: 0 }], outputs: [1, 1, 1] }, { scope: 'base', prefix: 'rsb' });
  assert.equal(plan.time, true);
  assert.match(plan.declarations, /uniform float studioRuntimeTime;/);
  assert.match(plan.code, /studioRuntimeTime/);
  assert.throws(() => runtimeSurfaceGlsl({ version: 1, uvOrigin: 'top-left', nodes: [{ op: 'time' }], outputs: [0, 0, 0] }), /Invalid runtime time/);
});

test('primitive position minus the camera origin (GPUScene float4[18]) becomes the object-centre offset lane by lane', () => {
  const d = dag();
  const P = (row, at) => { d.nodes.push({ op: 'engine', buffer: 'Scene_GPUScene_GPUScenePrimitiveSceneData', member: `float4[${row}]`, at }); return d.nodes.length - 1; };
  const lane = (o, centreRow = 18, camera = 'RelativeWorldCameraOrigin') => d.op('add', d.op('subtract', P(centreRow, o), d.view(camera, o)), d.op('multiply', d.op('subtract', P(1, o), d.view('ViewTilePosition', o)), d.c(2097152)));
  const lanes = [0, 4, 8].map(o => lane(o)), a = engineAdapter({ nodes: d.nodes });
  assert.deepEqual(lanes.map(i => a.match(i)), [0, 1, 2].map(component => ({ op: 'object-center-offset', component })));
  // The origin row (19) with the camera origin is neither idiom; a wrong sign is rejected.
  const e = dag(); const Q = (row, at) => { e.nodes.push({ op: 'engine', buffer: 'Scene_GPUScene_GPUScenePrimitiveSceneData', member: `float4[${row}]`, at }); return e.nodes.length - 1; };
  const wrongRow = e.op('add', e.op('subtract', Q(19, 0), e.view('RelativeWorldCameraOrigin', 0)), e.op('multiply', e.op('subtract', Q(1, 0), e.view('ViewTilePosition', 0)), e.c(2097152)));
  const wrongSign = e.op('add', e.op('add', Q(18, 4), e.view('RelativeWorldCameraOrigin', 4)), e.op('multiply', e.op('subtract', Q(1, 4), e.view('ViewTilePosition', 4)), e.c(2097152)));
  const b = engineAdapter({ nodes: e.nodes });
  assert.equal(b.match(wrongRow), null); assert.equal(b.match(wrongSign), null);
  const plan = runtimeSurfaceGlsl({ version: 2, uvOrigin: 'top-left', engineAxes: 'xzy', engineScale: 100, nodes: [{ op: 'object-center-offset', component: 0 }], outputs: [0, 0, 0] }, { scope: 'base', prefix: 'rsb' });
  assert.equal(plan.objectCenter, true); assert.match(plan.declarations, /uniform vec3 studioRuntimeObjectCenter;/);
  assert.match(plan.code, /\(studioRuntimeObjectOffset\+studioRuntimeObjectCenter\)\.x\*100\./);
});
