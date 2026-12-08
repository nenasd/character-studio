import test from 'node:test';
import assert from 'node:assert/strict';
import { parseDxil, dxilProgram } from '../tools/dxil-program.mjs';

// Synthetic dxc -dumpbin text: reflection tables, signature metadata, a diamond with a phi, a discard.
const SAMPLE = `;
; Resource Bindings:
;
; Name                                 Type  Format         Dim      ID      HLSL Bind  Count
; ------------------------------ ---------- ------- ----------- ------- -------------- ------
; UniformBufferConstants_View       cbuffer      NA          NA     CB0            cb0     1
; UniformBufferConstants_Material   cbuffer      NA          NA     CB1            cb1     1
; Material_Texture2D_0Sampler       sampler      NA          NA      S0             s0     1
; Material_Texture2D_0              texture     f32          2d      T0             t0     1
;
; cbuffer UniformBufferConstants_View
; {
;   struct hostlayout.UniformBufferConstants_View
;   {
;       float3 View_ViewForward;                      ; Offset:    0
;       float View_CullingSign;                       ; Offset:   12
;   } UniformBufferConstants_View;                    ; Offset:    0 Size:    16
; }
;
define void @MainPS() {
  %1 = call %dx.types.Handle @dx.op.createHandleFromBinding(i32 217, %dx.types.ResBind zeroinitializer, i32 0, i1 false)
  %2 = call %dx.types.Handle @dx.op.createHandleFromBinding(i32 217, %dx.types.ResBind { i32 0, i32 0, i32 0, i8 3 }, i32 0, i1 false)
  %3 = call %dx.types.Handle @dx.op.createHandleFromBinding(i32 217, %dx.types.ResBind { i32 1, i32 1, i32 0, i8 2 }, i32 1, i1 false)
  %4 = call %dx.types.Handle @dx.op.createHandleFromBinding(i32 217, %dx.types.ResBind { i32 0, i32 0, i32 0, i8 2 }, i32 0, i1 false)
  %5 = call %dx.types.Handle @dx.op.annotateHandle(i32 216, %dx.types.Handle %4, %dx.types.ResourceProperties { i32 13, i32 16 })
  %6 = call float @dx.op.loadInput.f32(i32 4, i32 1, i32 1, i8 0, i32 undef)
  %7 = call float @dx.op.loadInput.f32(i32 4, i32 1, i32 1, i8 1, i32 undef)
  %8 = call %dx.types.ResRet.f32 @dx.op.sample.f32(i32 60, %dx.types.Handle %1, %dx.types.Handle %2, float %6, float %7, float undef, float undef, i32 0, i32 0, i32 undef, float undef)
  %9 = extractvalue %dx.types.ResRet.f32 %8, 1
  %10 = call %dx.types.CBufRet.f32 @dx.op.cbufferLoadLegacy.f32(i32 59, %dx.types.Handle %3, i32 2)
  %11 = extractvalue %dx.types.CBufRet.f32 %10, 3
  %12 = fmul fast float %9, %11
  %13 = call %dx.types.CBufRet.f32 @dx.op.cbufferLoadLegacy.f32(i32 59, %dx.types.Handle %5, i32 0)
  %14 = extractvalue %dx.types.CBufRet.f32 %13, 3
  %15 = fcmp fast olt float %12, 5.000000e-01
  br i1 %15, label %16, label %18
; <label>:16
  %17 = fadd fast float %12, %14, !dx.precise !7
  br label %20
; <label>:18
  %19 = call float @dx.op.unary.f32(i32 7, float %12)
  br label %20
; <label>:20
  %21 = phi float [ %17, %16 ], [ %19, %18 ]
  call void @dx.op.storeOutput.f32(i32 5, i32 0, i32 0, i8 0, float %21)
  %22 = fcmp fast olt float %9, 3.000000e-01
  call void @dx.op.discard(i32 82, i1 %22)
  ret void
}
!7 = !{}
!20 = !{i32 0}
!21 = !{i32 0, i32 1}
!30 = !{i32 0, !"SV_Position", i8 9, i8 3, !20, i8 4, i32 1, i8 4, i32 0, i8 0, null}
!31 = !{i32 1, !"TEXCOORD", i8 9, i8 0, !21, i8 2, i32 2, i8 4, i32 1, i8 0, null}
!32 = !{i32 0, !"SV_Target", i8 9, i8 16, !20, i8 0, i32 1, i8 4, i32 0, i8 0, null}
`;

test('translates samples, cbuffer leaves, a phi diamond and discards', () => {
  const parsed = parseDxil(SAMPLE);
  assert.deepEqual(parsed.inputs.map(x => [x.semantic, x.indices]), [['SV_Position', [0]], ['TEXCOORD', [0, 1]]]);
  const p = dxilProgram(parsed, { outputs: ['SV_Target0.x'], discard: true });
  assert.deepEqual(p.leaves, { material: [44], textures: ['Material_Texture2D_0'], inputs: ['TEXCOORD1.x', 'TEXCOORD1.y'], engine: ['View.View_CullingSign+0'] });
  const root = p.nodes[p.roots['SV_Target0.x']];
  assert.equal(root.op, 'select');
  assert.equal(p.nodes[root.condition].op, 'compare');
  assert.equal(p.nodes[root.a].op, 'add');
  assert.equal(p.nodes[root.b].op, 'saturate');
  const sample = p.nodes.find(n => n.op === 'sample');
  assert.equal(sample.channel, 1);
  assert.deepEqual([p.nodes[sample.u], p.nodes[sample.v]].map(n => [n.semantic, n.index, n.component]), [['TEXCOORD', 1, 0], ['TEXCOORD', 1, 1]]);
  assert.equal(p.roots.discard.length, 1);
  assert.equal(p.nodes[p.roots.discard[0].condition].operator, 'lt');
});

test('unsupported forms fail instead of being guessed', () => {
  const bad = SAMPLE.replace('%19 = call float @dx.op.unary.f32(i32 7, float %12)', '%19 = call float @dx.op.unary.f32(i32 99, float %12)');
  assert.throws(() => dxilProgram(parseDxil(bad), { outputs: ['SV_Target0.x'] }), /dxil-unary-unsupported:99/);
  assert.throws(() => dxilProgram(parseDxil(SAMPLE), { outputs: ['SV_Target1.x'] }), /dxil-output-store-count/);
  const dynamic = SAMPLE.replace('@dx.op.cbufferLoadLegacy.f32(i32 59, %dx.types.Handle %3, i32 2)', '@dx.op.cbufferLoadLegacy.f32(i32 59, %dx.types.Handle %3, i32 %6)');
  assert.throws(() => dxilProgram(parseDxil(dynamic), { outputs: ['SV_Target0.x'] }), /dxil-cbuffer-dynamic-index/);
});

test('a loop-carried phi reports an SSA cycle before recursive translation exhausts the stack', () => {
  const shader = parseDxil(`; Output signature:\n; SV_Target 0 x 0 TARGET float x\n;\n;\ndefine void @MainPS() {
  br label %1
; <label>:1
  %2 = phi float [ 0.000000e+00, %0 ], [ %3, %1 ]
  %3 = fadd fast float %2, 1.000000e+00
  %4 = fcmp fast olt float %3, 3.000000e+00
  br i1 %4, label %1, label %5
; <label>:5
  call void @dx.op.storeOutput.f32(i32 5, i32 0, i32 0, i8 0, float %3)
  ret void
}`);
  assert.throws(() => dxilProgram(shader, { outputs: ['SV_Target0.x'] }), /dxil-ssa-cycle:%3/);
});
