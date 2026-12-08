import test from 'node:test';
import assert from 'node:assert/strict';
import { parseDxil, dxilProgram } from '../tools/dxil-program.mjs';
import { evaluate } from '../tools/sm6-engine-adapter.mjs';
import { unpackUnorm6 } from '../tools/compiled-material-sm6.mjs';

// Pixel parity from SV_Position, a three-way phi under nested branches, and GBuffer-style 6-bit packing.
const SHADER = `;
define void @MainPS() {
  %1 = call float @dx.op.loadInput.f32(i32 4, i32 0, i32 0, i8 0, i32 undef)
  %2 = call float @dx.op.loadInput.f32(i32 4, i32 0, i32 0, i8 1, i32 undef)
  %3 = call float @dx.op.loadInput.f32(i32 4, i32 1, i32 1, i8 0, i32 undef)
  %4 = fptoui float %1 to i32
  %5 = fptoui float %2 to i32
  %6 = add i32 %4, %5
  %7 = and i32 %6, 1
  %8 = icmp ne i32 %7, 0
  %9 = fcmp fast olt float %3, 5.000000e-01
  br i1 %9, label %10, label %12
; <label>:10
  %11 = fcmp fast olt float %3, 2.500000e-01
  br i1 %11, label %13, label %14
; <label>:12
  br label %15
; <label>:13
  br label %15
; <label>:14
  br label %15
; <label>:15
  %16 = phi float [ 1.000000e+00, %12 ], [ 2.000000e+00, %13 ], [ 3.000000e+00, %14 ]
  %17 = uitofp i1 %8 to float
  %18 = fadd fast float %16, %17
  %19 = call float @dx.op.binary.f32(i32 35, float %3, float 0.000000e+00)
  %20 = call float @dx.op.binary.f32(i32 36, float %19, float 1.000000e+00)
  %21 = fmul fast float %20, 6.300000e+01
  %22 = call float @dx.op.unary.f32(i32 26, float %21)
  %23 = fptoui float %22 to i32
  %24 = shl i32 %23, 2
  %25 = or i32 %24, 1
  %26 = uitofp i32 %25 to float
  %27 = fmul fast float %26, 0x3F70101020000000
  %28 = icmp eq i32 %7, 0
  %29 = uitofp i1 %28 to float
  call void @dx.op.storeOutput.f32(i32 5, i32 0, i32 0, i8 0, float %18)
  call void @dx.op.storeOutput.f32(i32 5, i32 0, i32 0, i8 1, float %27)
  call void @dx.op.storeOutput.f32(i32 5, i32 0, i32 0, i8 2, float %29)
  ret void
}
!20 = !{i32 0}
!21 = !{i32 0, i32 1}
!30 = !{i32 0, !"SV_Position", i8 9, i8 3, !20, i8 4, i32 1, i8 4, i32 0, i8 0, null}
!31 = !{i32 1, !"TEXCOORD", i8 9, i8 0, !21, i8 2, i32 2, i8 4, i32 1, i8 0, null}
!32 = !{i32 0, !"SV_Target", i8 9, i8 16, !20, i8 0, i32 1, i8 4, i32 0, i8 0, null}
`;

test('integer parity, multi-way phi and 6-bit packing translate exactly', () => {
  const p = dxilProgram(parseDxil(SHADER), { outputs: ['SV_Target0.x', 'SV_Target0.y', 'SV_Target0.z'] });
  const run = (root, x, y, t) => evaluate(p.nodes, root, k => ({ 'SV_Position0.x': x, 'SV_Position0.y': y, 'TEXCOORD1.x': t })[k]);
  for (const [t, arm] of [[.1, 2], [.4, 3], [.7, 1]]) for (const [x, y] of [[3.2, 4.9], [3.2, 5.1], [0, 0]]) {
    const odd = (Math.trunc(x) + Math.trunc(y)) % 2;
    assert.equal(run(p.roots['SV_Target0.x'], x, y, t), arm + odd);
    assert.equal(run(p.roots['SV_Target0.z'], x, y, t), 1 - odd);
    const q = Math.round(Math.min(1, Math.max(0, t)) * 63);
    assert.ok(Math.abs(run(p.roots['SV_Target0.y'], x, y, t) - (q * 4 + 1) / 255) < 1e-6);
  }
  // The packed store unpacks to the clamped value node.
  const q = unpackUnorm6(p, p.roots['SV_Target0.y']);
  assert.equal(p.nodes[q].op, 'minimum');
  assert.equal(run(q, 0, 0, .4), .4);
  assert.throws(() => unpackUnorm6(p, p.roots['SV_Target0.x']), /packing-unrecognised/);
});

test('or with overlapping bits and loops are rejected', () => {
  const overlap = SHADER.replace('%25 = or i32 %24, 1', '%25 = or i32 %24, 5');
  assert.throws(() => dxilProgram(parseDxil(overlap), { outputs: ['SV_Target0.y'] }), /or-bits-overlap/);
  const loop = SHADER.replace('; <label>:14\n  br label %15', '; <label>:14\n  br label %10');
  assert.throws(() => dxilProgram(parseDxil(loop), { outputs: ['SV_Target0.x'] }), /dxil-(cfg|phi)/);
});
