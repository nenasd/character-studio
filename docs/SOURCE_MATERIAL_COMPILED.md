# Compiled material investigation

This investigation extends stage 2. Version 0.1.25 integrates a limited static
scalar converter into normal imports; the original offline findings remain below.
Full shader graphs are not automatically reconstructed.

Version 0.1.27 additionally reads original instance shader resources and supplies
skin-profile/strand approximations; see [SOURCE_SURFACES.md](SOURCE_SURFACES.md).
The following versioned observations describe the earlier static-output stages.

## Version 0.1.26 material roughness inputs

Normal imports now recover a supported static material-roughness input before
engine view-development overrides and later shading-model adjustments. This is
recorded as `compiled-material-input`, not as a fully reproduced final GBuffer.
The three inspected body/clothing/face materials agree across three distinct
base-pass shaders and now receive both metallic and roughness maps.

The converter identifies the named View buffer from original metadata, computes
member locations from the versioned standard-engine ABI declaration prefix in
`tools/unreal-view-layout.mjs`, and requires both the matching normal-override
operation and the roughness affine operation. The captured static expression must
remain a dependency of the actual roughness semantic target. Unknown View fields
are not assigned arbitrary constants. Unmatched layouts/anchors and different
shader expressions or provenance are deferred. This validates the reference ABI
against compiled operation patterns; it does not independently prove that every
game's full View struct is unmodified.

Log2/exp2, absolute values, float comparisons and conditional selection support
the retained compiled arithmetic, including channel-specific color conversion.
DXBC vector instructions read all lanes before applying writes, including swaps
and scalar broadcasts. The image baker caches shared expression nodes per pixel
and combines different image sizes at the largest available source dimensions,
using bilinear sampling in linear light and original wrap modes. This sampling is
an explicit approximation; runtime mip bias/derivatives and unspecified source
filter settings are not reproduced.

The engine's development roughness override is excluded from the viewer input.
Later subsurface-profile roughness averaging is appearance-related, not a LOD or
loading optimization: it remains a deferred skin-shader stage. Game LOD changes,
distance visibility fades and streaming visibility are outside the viewer's
reconstruction goal. Preserve opacity that defines the actual shape of hair.

`harness/odin-material-roughness.mjs` verifies this known shader fixture against
an independent formula and sampling implementation. It requires a previously
completed import through `ROUGHNESS_JOB` and does not scan the installation.
Shader hashes gate the fixture formula. It checks 1,542 roughness/metallic byte
values, map dimensions and provenance; it is not used by production conversion.
Run `node --test tests/compiled-material.test.mjs tests/material-sampling.test.mjs`
for game-independent format/arithmetic tests. The existing material-texture
harness verifies the actual loaded roughness maps in the viewer and release app.

## Version 0.1.25 normal-import integration

The native worker attaches a cooked material snapshot automatically for the
supported Windows UE4.24/D3D11 layout. It follows the material parent chain,
deduplicates original shader containers and uses Windows D3DDisassemble. Instances
with their own static shader permutation were deferred in 0.1.25; 0.1.27 reads
their own resources when supported and never substitutes a different parent's
shader. Other version/platform
layouts continue through the existing retained-graph path.

`tools/compiled-material.mjs` derives the uniform-set offset from tagged property
boundaries and the original resource header. It verifies each tag against the
native property metadata, identifies the resource-local names and buffer bindings,
then tracks supported scalar instructions into the versioned engine's GBuffer
metallic/roughness outputs. Unsupported writes poison their destination lanes;
branch/loop writes, unstructured control flow and expression growth are guarded.
Register numbers and parameter names are read from the original data.

An output is accepted only when every candidate decodes and resolves, at least
two distinct shader hashes agree, and the output expressions are identical.
Retained active graphs take precedence. Accepted compiled outputs enter the same
shared material IR and image baker, with `compiled-shader-output` evidence and
shader hashes retained in `material-settings-audit.json`. Pixel-shader UV0 input
is identified, but upstream vertex UV transforms remain explicitly unverified.

In the selected Odin sample this adds metallic maps to three active body/clothing/
face materials. Each agrees across three distinct base-pass pixel shaders. The
earlier two hair metallic maps remain graph-derived. At version 0.1.25, roughness
and runtime hair alpha remained deferred. This is a tested layout/output subset, not general support
for every UE4, UE5, Unity or custom game shader.

Tests: `node --test tests/compiled-material.test.mjs`. Real pipeline and renderer
results are recorded separately in `reports/odin-compiled-material-conversion.json`.

## Shared diagnostic reader

`tools/inspect-unreal-shaders.py` reads an explicitly identified UE 4.24 uniform
expression set and scans bounded zlib streams for D3D11 shader containers. Its
inputs are already extracted bytes, a verified resource-local name table, and
the verified start of the uniform expression set. It does not execute a game,
shader, or extracted program. It contains no game names or material identifiers.

The reader preserves parameter association/index, source byte offsets, vector
and scalar expression order, nested arithmetic, texture reference indexes,
and texture/sampler resource-table bindings. The optional buffer-name table
identifies which constant buffer is actually `Material`; its number varies by
shader pass. A texture register such as `t0` is never assumed to mean a mask.
Unknown expressions, virtual texture stacks, invalid boundaries and unsupported
layouts are rejected or reported. This is not an automatic version detector.

Example with previously verified inputs:

```
py tools/inspect-unreal-shaders.py extracted-material.uexp --names resource-names.json --uniform-offset 1234 --output compiled-material.json
```

`1234` is only an example. Establish the actual offset from the archive layout;
do not search for a plausible-looking value and treat successful parsing alone
as proof of version or output semantics. Register labels refer to the material
buffer's internal layout; its actual CB number comes from each shader's metadata.

The independent format tests use non-executable synthetic containers and arbitrary
parameter names. They cover binding resolution, empty buffer slots, corruption,
unknown operations and input budgets:

```
py -m unittest discover -s tests -p unreal_shader_inspection_test.py -v
```

## Odin validation evidence

The inspected original parent packages have `PKG_FilterEditorOnly`. Their actual
export tables lack the body's referenced `MaterialExpressionLinearInterpolate_17`
object. This is more specific than a missing field in our graph export. Equivalent
compiled calculations are nevertheless present in compressed shader resources.
The current CUE4Parse reader skips inline shader decoding for the selected
pre-4.25 layout; enabling `ReadShaderMaps` alone therefore produced empty resources.
The selected `GAME_UE4_24` parser profile is not independent proof of the game's
precise engine version.

Four parent packages contain 456 compressed DXBC occurrences, representing 275
unique DXBC containers. Microsoft D3DDisassemble decoded those containers offline.
The shared reader subsequently validated their resource-table boundaries and
buffer-name metadata. The per-material expression counts and hashes are recorded
in `reports/odin-compiled-materials.json`. Occurrences include different passes,
vertex factories and duplicates; they are not 456 distinct material effects.

### Hair alpha: recovered binding and arithmetic

For the low-hair pixel shader with SHA-256 beginning `f33be44c26497a82448c`:

- The original optional name table identifies CB1 as `Material`.
- Its texture token maps `t0` to resource member 2, which is uniform 2D texture
  expression 1: global parameter `base_col`, not `mask`.
- The sample's W channel is used. UV.y is offset by scalar expression 0, `uv_v`.
- Fifteen vector expressions precede the packed scalars. CB1[22].z and .w resolve
  to the actual nested expressions `EdgeMaskContrast + 1` and
  `0 - EdgeMaskContrast`; CB1[23].x is `EdgeMaskMin`, and .y is `OP_int`.
- The shader applies an sRGB-to-linear-like piecewise conversion to the sampled
  alpha, combines it with a factor from input vectors and the contrast/minimum
  expressions, raises the nonnegative result to `OP_int`, then discards values
  below approximately 0.3333. It does not merely multiply alpha by `OP_int`.

For the high-hair base-pass pixel shader beginning `6265eb5c772412153ba4`, the
resource table instead identifies CB4 as `Material` and `t10` as `base_col`.
The same family of alpha/contrast/exponent operations is present. Its output also
contains a factor dependent on position and view-buffer data before writing alpha.
The low-hair cutoff must not be applied to this translucent variant by assumption.
Precise input-vector semantics and all pass variants remain to be reconciled.

These findings explain why copying a color image's unprocessed alpha was
insufficient. The calculation includes coordinate and runtime inputs. A static
bake cannot reproduce every camera-dependent operation.

### Body mask: recovered compiled path

The body base-pass pixel shader beginning `f8341436f6c0970accec` identifies CB2 as
`Material`. Its resource table maps `t3` to global `mask_roug_metal`; the sample is
stored in r6.xyzw. Scalar expression 39 (`metal_int`) occupies CB2[48].w.
The instruction sequence feeding r3.x is:

```
mad     r2.w, r6.z, cb2[48].w, -r6.z
mad_sat r3.x, r6.z, r2.w, r6.z
...
mov     o2.xyzw, r3.xyzw
```

That compiled output component is
`saturate(B + B * (B * metal_int - B))`, equivalently
`saturate(lerp(B, B * metal_int, B))`. The reference engine's GBufferB R channel
is metallic; the game's instruction path is consistent with the retained Metallic
input referring to a lerp. This establishes the compiled component, not a universal
rule that every B channel or material with a similar parameter name has that role.
Game modifications and additional permutations still require comparison before
promoting this into an automatic converter.

The same shader's roughness path combines mask G/B, `Roughness_power`,
`Roughness_metal`, `skin_Roughness_power`, a clamped base-color alpha, decal data,
and later view/subsurface adjustments. It is not a direct copy of mask G. Version
0.1.26 recovers the static material input described above; subsequent skin output
and full shader recovery remain incomplete.

## Remaining implementation boundary

The supported normal-import subset now reconstructs static scalar operations into
the shared material IR. Additional layouts, static instance shader permutations,
texture kinds, more output/pass semantics and runtime dependencies remain to be
implemented and validated. Runtime-dependent outputs need a suitable viewer shader,
not a forced static bake. Do not add rules for these material asset names, fixed
CB/t registers, or an entire game based on this sample.

## Serialization references

The implementation was checked against source definitions, rather than inferred
only from parameter spelling:

- [UE 4.24 uniform expression serialization and buffer layout](https://github.com/HenryZheng1/UnrealEngine-4.24.3-release/blob/master/Engine/Source/Runtime/Engine/Private/Materials/MaterialUniformExpressions.cpp)
- [UE 4.24 expression field definitions](https://github.com/HenryZheng1/UnrealEngine-4.24.3-release/blob/master/Engine/Source/Runtime/Engine/Private/Materials/MaterialUniformExpressions.h)
- [UE 4.24 resource token layout](https://github.com/HenryZheng1/UnrealEngine-4.24.3-release/blob/master/Engine/Source/Runtime/RHI/Public/RHIDefinitions.h)
- [UE 4.24 D3D11 shader metadata loading](https://github.com/HenryZheng1/UnrealEngine-4.24.3-release/blob/master/Engine/Source/Runtime/Windows/D3D11RHI/Private/D3D11Shaders.cpp)
- [UE 4.24 GBuffer encoding](https://github.com/HenryZheng1/UnrealEngine-4.24.3-release/blob/master/Engine/Shaders/Private/DeferredShadingCommon.ush)
- [UE 4.24 View uniform declaration prefix](https://github.com/HenryZheng1/UnrealEngine-4.24.3-release/blob/master/Engine/Source/Runtime/Engine/Public/SceneView.h)
- [UE 4.24 material roughness input and development override](https://github.com/HenryZheng1/UnrealEngine-4.24.3-release/blob/master/Engine/Shaders/Private/MaterialTemplate.ush)
- [UE 4.24 shading-model roughness adjustments](https://github.com/HenryZheng1/UnrealEngine-4.24.3-release/blob/master/Engine/Shaders/Private/ShadingModelsMaterial.ush)

These versioned reference definitions are comparison evidence, not proof that
every inspected game uses an unmodified engine shader or the same archive layout.
