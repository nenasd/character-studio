import test from 'node:test';
import assert from 'node:assert/strict';
import { sm6AlphaMaskProgram, SM6_LAYOUT } from '../tools/compiled-material-sm6.mjs';
import { runtimeSurfaceGlsl } from '../src/core/runtime-surface-program.js';

// Depth-only pass: discard when (Mask.g - 0.83333 + 0.83 * engine noise) < 0.
const depth = (noise = true) => `;
; Name                                 Type  Format         Dim      ID      HLSL Bind  Count
; ------------------------------ ---------- ------- ----------- ------- -------------- ------
; Material_Texture2D_0Sampler       sampler      NA          NA      S0             s0     1
; Material_Texture2D_0              texture     f32          2d      T0             t0     1
; View_BlueNoiseScalarTexture       texture     f32          2d      T1             t1     1
;
define void @MainPS() {
  %1 = call %dx.types.Handle @dx.op.createHandleFromBinding(i32 217, %dx.types.ResBind zeroinitializer, i32 0, i1 false)
  %2 = call %dx.types.Handle @dx.op.createHandleFromBinding(i32 217, %dx.types.ResBind { i32 0, i32 0, i32 0, i8 3 }, i32 0, i1 false)
  %3 = call %dx.types.Handle @dx.op.createHandleFromBinding(i32 217, %dx.types.ResBind { i32 1, i32 1, i32 0, i8 0 }, i32 1, i1 false)
  %4 = call float @dx.op.loadInput.f32(i32 4, i32 1, i32 0, i8 0, i32 undef)
  %5 = call float @dx.op.loadInput.f32(i32 4, i32 1, i32 0, i8 1, i32 undef)
  %6 = call %dx.types.ResRet.f32 @dx.op.sample.f32(i32 60, %dx.types.Handle %1, %dx.types.Handle %2, float %4, float %5, float undef, float undef, i32 0, i32 0, i32 undef, float undef)
  %7 = extractvalue %dx.types.ResRet.f32 %6, 1
  %8 = call %dx.types.ResRet.f32 @dx.op.textureLoad.f32(i32 66, %dx.types.Handle %3, i32 0, i32 1, i32 2, i32 undef, i32 undef, i32 undef, i32 undef)
  %9 = extractvalue %dx.types.ResRet.f32 %8, 0
  %10 = fadd fast float %7, -8.333300e-01
  %11 = fmul fast float %9, 8.300000e-01
  %12 = fadd fast float %10, ${noise ? '%11' : '5.000000e-01'}
  %13 = fcmp fast olt float %12, 0.000000e+00
  call void @dx.op.discard(i32 82, i1 %13)
  ret void
}
!20 = !{i32 0}
!21 = !{i32 0, i32 1}
!30 = !{i32 0, !"SV_Position", i8 9, i8 3, !20, i8 4, i32 1, i8 4, i32 0, i8 0, null}
!31 = !{i32 1, !"TEXCOORD", i8 9, i8 0, !21, i8 2, i32 2, i8 4, i32 1, i8 0, null}
!32 = !{i32 0, !"SV_Target", i8 9, i8 16, !20, i8 0, i32 1, i8 4, i32 0, i8 0, null}
`;
const snapshot = assembly => ({ layout: SM6_LAYOUT, schemaVersion: 2, engineVersion: '5.3', candidateFailures: 0, source: '/Game/M',
  uniforms: { preshaderData: '', preshaders: [], fields: [], numeric: [], textures: [[{ ParameterInfo: { Name: 'Mask' } }]] },
  shaders: [{ type: 'FDepthOnlyPS', vertexFactory: 'TGPUSkinVertexFactoryDefault', sha256: 'a', assembly }, { type: 'FDepthOnlyPS', vertexFactory: 'Nanite::FVertexFactory', sha256: 'n', assembly: 'ignored' }] });
const slot = { textures: [{ parameter: 'Mask', file: 'mask.png' }], materialState: { parameters: [] } };
const attributes = ['TEXCOORD_0', 'TEXCOORD_1', 'TEXCOORD_2', 'TEXCOORD_3'];

test('literal discard in the entry block yields zero coverage without a texture or a material cutoff', () => {
  const shader = condition => `define void @MainPS() {
  call void @dx.op.discard(i32 82, i1 ${condition})
  ret void
}`;
  const all = snapshot(shader('true'));
  const result = sm6AlphaMaskProgram(all, {}, [], .333);
  assert.deepEqual(result.program.nodes, [{ op: 'constant', value: 0 }]);
  assert.deepEqual(result.textures, []);
  assert.equal(result.cutoff, 1);
  assert.equal(result.proof.cutoffEvidence, 'constant-discard-viewer-encoding');
  const conditional = shader('true').replace('  call', '  br i1 false, label %1, label %2\n; <label>:2\n  ret void\n; <label>:1\n  call');
  assert.throws(() => sm6AlphaMaskProgram(snapshot(conditional), slot, attributes, .333), /mask-discard-condition-unsupported/);
  assert.throws(() => sm6AlphaMaskProgram(snapshot(shader('false')), slot, attributes, .333), /mask-discard-condition-unsupported/);
  all.shaders.push({ ...all.shaders[0], sha256: 'b', assembly: depth(false) });
  assert.throws(() => sm6AlphaMaskProgram(all, slot, attributes, .33333), /sm6-depth-pass-permutations-disagree/);
});

test('dithered depth-pass discard: render-state cutoff, dither excluded, residual recorded', () => {
  const r = sm6AlphaMaskProgram(snapshot(depth()), slot, attributes, .33333);
  assert.equal(r.cutoff, .33333); assert.equal(r.proof.cutoffEvidence, 'render-state-cutoff'); assert.deepEqual(r.proof.excludedStages, ['engine-dithered-opacity-mask']);
  assert.equal(r.proof.ditherResidual, .5); assert.equal(r.program.outputs.length, 1);
  const out = r.program.nodes[r.program.outputs[0]]; assert.equal(out.op, 'sample'); assert.equal(out.component, 1);
  assert.throws(() => sm6AlphaMaskProgram(snapshot(depth()), slot, attributes, undefined), /cutoff-only-dithered/);
});

test('plain depth-pass discard: literal clip value must agree with the render state', () => {
  const r = sm6AlphaMaskProgram(snapshot(depth(false)), slot, attributes, .33333);
  assert.ok(Math.abs(r.cutoff - .33333) < 1e-5); assert.equal(r.proof.cutoffEvidence, 'compiled-clip-literal'); assert.deepEqual(r.proof.excludedStages, []);
  assert.throws(() => sm6AlphaMaskProgram(snapshot(depth(false)), slot, attributes, .5), /render-state-mismatch/);
  // The mask UV is TEXCOORD0.xy (UV set 0): without that set (e.g. writer padding removed) the program is not built.
  assert.throws(() => sm6AlphaMaskProgram(snapshot(depth()), slot, ['TEXCOORD_1'], .33333), /mesh-uv-set-missing:0/);
});

test('runtime surface v2 mask scope: one output, shading frame allowed', () => {
  const program = { version: 2, uvOrigin: 'top-left', engineAxes: 'xzy', engineScale: 100, nodes: [{ op: 'object-offset', component: 0 }, { op: 'saturate', a: 0 }], outputs: [1] };
  const plan = runtimeSurfaceGlsl(program, { scope: 'mask', prefix: 'm' });
  assert.equal(plan.result, 'm1'); assert.equal(plan.frame, true);
  assert.throws(() => runtimeSurfaceGlsl({ ...program, outputs: [0, 1, 1] }, { scope: 'mask' }), /Invalid runtime surface program/);
});

// ---- interpolants computed by the vertex shader --------------------------------------------------------------
import { PRESHADER_OPCODES } from '../tools/compiled-material-sm6.mjs';
const SIG = `!20 = !{i32 0}
!21 = !{i32 0, i32 1}
!22 = !{i32 13}
!23 = !{i32 5}
`;
// Pixel: discard when min(Mask.g, TEXCOORD1.w) - 0.5 < 0.  Vertex: TEXCOORD1.w = M[72] * (ceil(colour.x) - 1) + 1.
const pixelHide = `;
; Material_Texture2D_0Sampler       sampler      NA          NA      S0             s0     1
; Material_Texture2D_0              texture     f32          2d      T0             t0     1
;
define void @MainPS() {
  %1 = call %dx.types.Handle @dx.op.createHandleFromBinding(i32 217, %dx.types.ResBind zeroinitializer, i32 0, i1 false)
  %2 = call %dx.types.Handle @dx.op.createHandleFromBinding(i32 217, %dx.types.ResBind { i32 0, i32 0, i32 0, i8 3 }, i32 0, i1 false)
  %4 = call float @dx.op.loadInput.f32(i32 4, i32 1, i32 0, i8 0, i32 undef)
  %5 = call float @dx.op.loadInput.f32(i32 4, i32 1, i32 0, i8 1, i32 undef)
  %6 = call %dx.types.ResRet.f32 @dx.op.sample.f32(i32 60, %dx.types.Handle %1, %dx.types.Handle %2, float %4, float %5, float undef, float undef, i32 0, i32 0, i32 undef, float undef)
  %7 = extractvalue %dx.types.ResRet.f32 %6, 1
  %8 = call float @dx.op.loadInput.f32(i32 4, i32 1, i32 1, i8 3, i32 undef)
  %9 = call float @dx.op.binary.f32(i32 36, float %7, float %8)
  %10 = fadd fast float %9, -5.000000e-01
  %13 = fcmp fast olt float %10, 0.000000e+00
  call void @dx.op.discard(i32 82, i1 %13)
  ret void
}
${SIG}!30 = !{i32 0, !"SV_Position", i8 9, i8 3, !20, i8 4, i32 1, i8 4, i32 0, i8 0, null}
!31 = !{i32 1, !"TEXCOORD", i8 9, i8 0, !21, i8 2, i32 2, i8 4, i32 1, i8 0, null}
!32 = !{i32 0, !"SV_Target", i8 9, i8 16, !20, i8 0, i32 1, i8 4, i32 0, i8 0, null}
`;
const vertexHide = `;
; UniformBufferConstants_Material   cbuffer      NA          NA     CB1            cb1     1
;
define void @Main() {
  %1 = call %dx.types.Handle @dx.op.createHandleFromBinding(i32 217, %dx.types.ResBind { i32 1, i32 1, i32 0, i8 2 }, i32 1, i1 false)
  %2 = call float @dx.op.loadInput.f32(i32 4, i32 0, i32 0, i8 0, i32 undef)
  %3 = call float @dx.op.loadInput.f32(i32 4, i32 1, i32 0, i8 0, i32 undef)
  %4 = call float @dx.op.loadInput.f32(i32 4, i32 1, i32 0, i8 1, i32 undef)
  %5 = call %dx.types.CBufRet.f32 @dx.op.cbufferLoadLegacy.f32(i32 59, %dx.types.Handle %1, i32 4)
  %6 = extractvalue %dx.types.CBufRet.f32 %5, 2
  %7 = call float @dx.op.unary.f32(i32 28, float %2)
  %8 = fadd fast float %7, -1.000000e+00
  %9 = fmul fast float %6, %8
  %10 = fadd fast float %9, 1.000000e+00
  call void @dx.op.storeOutput.f32(i32 5, i32 0, i32 0, i8 0, float %2)
  call void @dx.op.storeOutput.f32(i32 5, i32 1, i32 0, i8 0, float %3)
  call void @dx.op.storeOutput.f32(i32 5, i32 1, i32 0, i8 1, float %4)
  call void @dx.op.storeOutput.f32(i32 5, i32 1, i32 1, i8 3, float %10)
  ret void
}
${SIG}!30 = !{i32 0, !"ATTRIBUTE", i8 9, i8 0, !22, i8 0, i32 1, i8 4, i32 0, i8 0, null}
!31 = !{i32 1, !"ATTRIBUTE", i8 9, i8 0, !23, i8 0, i32 1, i8 4, i32 1, i8 0, null}
!32 = !{i32 0, !"COLOR", i8 9, i8 0, !20, i8 2, i32 1, i8 4, i32 0, i8 0, null}
!33 = !{i32 1, !"TEXCOORD", i8 9, i8 0, !21, i8 2, i32 2, i8 4, i32 1, i8 0, null}
`;
const f32 = v => { const b = Buffer.alloc(4); b.writeFloatLE(v); return [...b]; };
const hideSnapshot = hide => { const s = snapshot(pixelHide); const code = [PRESHADER_OPCODES['5.3'].indexOf('Constant'), 1, ...f32(hide)];
  s.uniforms = { ...s.uniforms, preshaderData: Buffer.from(code).toString('base64'), preshaders: [{ FieldIndex: 0, NumFields: 1, OpcodeOffset: 0, OpcodeSize: code.length }], fields: [{ BufferOffset: 18, ComponentIndex: 0, Type: 'Float1' }] };
  s.vertexShaders = [{ type: 'TDepthOnlyVS<false>', vertexFactory: 'TGPUSkinVertexFactoryDefault', sha256: 'v', assembly: vertexHide }]; return s; };

test('a vertex-computed interpolant folds to a constant when its material switch is off', () => {
  const r = sm6AlphaMaskProgram(hideSnapshot(0), slot, ['TEXCOORD_0'], .5);
  assert.equal(r.program.vertex, undefined); assert.deepEqual(r.proof.engine.computedInterpolants, ['TEXCOORD1.w=1']);
  assert.ok(r.program.nodes.some(n => n.op === 'constant' && n.value === 1)); assert.ok(!r.program.nodes.some(n => n.op === 'uv' && n.channel === 3));
  assert.equal(r.proof.engine.vertexShader.type, 'TDepthOnlyVS<false>');
});

test('a live vertex-computed interpolant becomes a vertex-stage program tied to vertex colour', () => {
  const r = sm6AlphaMaskProgram(hideSnapshot(1), slot, ['TEXCOORD_0'], .5);
  assert.equal(r.program.vertex.length, 1); assert.ok(r.program.nodes.some(n => n.op === 'vertex-value' && n.index === 0));
  assert.deepEqual(r.program.vertex[0].nodes.find(n => n.op === 'vertex-color'), { op: 'vertex-color', component: 0 });
  assert.deepEqual(r.proof.engine.vertexShader.tiedInputs, ['ATTRIBUTE13.x']);
  const plan = runtimeSurfaceGlsl({ ...r.program, uvOrigin: 'top-left' }, { scope: 'mask', prefix: 'm' });
  assert.equal(plan.vertexStage.length, 1); assert.match(plan.vertexStage[0].code, /ceil\(mv0_\d+\)/); assert.match(plan.vertexStage[0].code, /color\.x/);
  assert.match(plan.code, /studioRuntimeVtx_m_0/); assert.equal(plan.vertexColor, true);
  // Without the colour pass-through the vertex input cannot be tied and the mask is not built.
  const untied = hideSnapshot(1); untied.vertexShaders[0].assembly = vertexHide.replace('call void @dx.op.storeOutput.f32(i32 5, i32 0, i32 0, i8 0, float %2)\n', '');
  assert.throws(() => sm6AlphaMaskProgram(untied, slot, ['TEXCOORD_0'], .5), /vertex-input-untied:ATTRIBUTE13\.x/);
});
