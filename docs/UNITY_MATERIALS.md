# Unity source materials

The ordinary AssetStudioMod worker and the specialized container loader emit
the same `unity-material-source.json` schema. Material and texture identities use
serialized CAB/path IDs. Texture filenames come from the converter's object
dictionary, including duplicate-name suffixes. Unresolved references are retained.
No game or character ID is used to choose a surface conversion.

Since 0.1.52 the ordinary Unity worker also supplies bounded serialized shader
inputs to the shared decoder. Supported evidence is emitted as schema 3 with
pass state, keyword and Toggle ownership metadata. See
[unity-packed-material-inputs.md](unity-packed-material-inputs.md) for static
viewer pass selection, packed inputs, resource limits and remaining gaps.
Other loaders must supply that same evidence schema before custom input recovery
can be enabled for them. This is not universal custom-shader support.

`tools/unity-materials.mjs` produces `unity-material-audit.json`. The glTF bridge
receives converted materials directly. FBX imports receive a companion
`unity-materials.gltf`; the viewer reads its materials and transfers them by the
original unique material slot name. Ambiguous slot identities are not merged.
Converter changes invalidate both ordinary import and specialized library caches.
Existing packages require extraction again to acquire the source snapshot.

| Stage | Implemented scope | Remaining limits |
| --- | --- | --- |
| 1 | Original material/shader IDs, textures, dimensions, UV scale/offset, colors and saved numbers | Missing dependency blocks and stripped source information stay unresolved |
| 2 | Standard/URP Lit contracts, compiled metallic/roughness/normal boundaries, static source-discard coverage and proven single-target alpha | Runtime-selected alpha, unmatched shader equations, unsupported keyword layouts and specular workflow remain partial |
| 3 | Source per-region palettes and skin-ID masks drive a viewer toon approximation with softer skin-region lighting; explicit hair evidence enables a directional highlight approximation | Band thresholds, skin response and hair-lobe parameters remain viewer choices; original scattering, face SDF and full specular ramps are not reproduced |
| 4 | Source region/mask and saved 2D MatCap slots support an opt-in reflection approximation; uncertain alpha branches can be compared | Original runtime texture arrays, layer remaps, selected alpha branch, custom outlines/stencil, fog, grading/LUT state and post-processing remain unresolved |
| 5 | Viewer lights remain adjustable | Original scene lights/environment/camera/runtime state are not inferred from a character alone |

Custom shaders often expose `_Metallic` and `_Glossiness` but combine them with
packed material IDs. These globals are not applied to the entire mesh as if the
shader were Standard. `unity_shader_snapshot.py` retains complete D3D11 fragment
candidate evidence and serialized binding layouts for the supported format.
`unity-shader-inputs.mjs` traces bounded scalar data flow, using the original
texture/uniform bindings and verified source material keywords. Active keyword
sets are checked per render pass. Front-culling auxiliary passes are excluded
using serialized culling state, never an asset/pass-name exception.

Metallic requires the original dielectric energy-conservation and F0 boundary;
roughness requires its pre-BRDF complement/square boundary. Skin requires the
actual comparison against a skin material ID. Normal XY requires the following
positive-Z reconstruction sequence. Palette selections retain original region
comparisons and color components even when registers are rearranged. Every
relevant active variant must resolve to the same expression; an unresolved or
conflicting variant prevents application. No majority formula is chosen.

Thus `_LightTex` can become a normal source when the code proves that use; its
name alone is insufficient. Likewise `_RenderType` values do not establish an
opacity function; unverified alpha retains the existing preview mode.

Type-tree-free material keywords are currently read only from a verified Unity
2019 header, checking the original name and shader pointer before accepting the
keyword string. Other layouts remain unavailable. Shader LZ4 streams, program
tables, ranges and evidence digests are bounded and checked. Budget/decode
failures are recorded; candidate lists are never silently truncated. These are
static results from the shipped Unity loader and Windows D3DDisassemble, not
REA native-provider output or observed game execution.

The current input interpretation follows the front-facing branch and UV0.
Vertex UV transforms, exact texture import color-space flags and custom sampler
states are not independently verified: linear data, bilinear repeat sampling and
the viewer tangent basis are explicit approximations. Back-facing UV variants
and original dynamic lighting are not claimed reproduced. Region palette maps
use 8-bit linear preview values; source floats and images remain preserved.

Source shader palette values are converted to the viewer's linear color space.
The toon approximation uses those colors but does not reproduce the original
lighting equation. Nonempty source skin regions receive a softer viewer light
transition; empty masks are recorded separately and do not mark weapons as skin.
This is not Burley scattering or the game's skin model. Test palettes and skin
regions using independent GPU A/B switches, not metadata assertions alone.

Unity exported vertex V is flipped, so source scale/offset becomes
`scale=(sx,sy), offset=(ox,1-sy-oy)` in glTF. Packed masks are baked with the same
source transform and retain the highest provided image resolution. Source pixels
are not inferred from file suffixes or upgraded by upscaling.

Reference contracts: [Unity Standard material parameters](https://docs.unity.com/en-us/engine/6000.3/manual/materials-and-shaders/built-in/shader-built-in-birp/shader-standard-shader/standard-shader-material-parameters),
[URP Lit shader](https://github.com/Unity-Technologies/Graphics/blob/master/Packages/com.unity.render-pipelines.universal/Shaders/Lit.shader),
[Unity Standard material inspector](https://github.com/Unity-Technologies/UnityCsReference/blob/master/Editor/Mono/Inspector/StandardShaderGUI.cs).

Tests: `node --test tests/unity-materials.test.mjs`; real package rendering:
`UNITY_MATERIAL_PACKAGE=<charpack> node harness/unity-materials.mjs`.
`UNITY_MATERIAL_PACKAGED=1` also opens the current packaged build.

Additional tests: `tests/unity-shader-inputs.test.mjs` covers poisoning, moved
registers, complete variant agreement and normal reconstruction. The installed
fixture harness `harness/zzz-material-inputs.mjs` checks independently calculated
mask/normal/palette pixels against a pinned source shader digest. Its game-specific
fixture equations must never be imported into production conversion code.

### Directional hair and opacity

An explicitly active HAIR keyword, verified compiled normal inputs and verified
region specular colors enable a **viewer approximation** using the UV-V direction
and a fixed conservative anisotropy strength of 0.35. This does not apply an
unused `_Anisotropy` source property and does not reproduce the game's MatCap
array, hair axis or original hair BRDF. Original region specular colors are
transferred using the standard glTF specular extension. Materials without the
explicit source role/evidence retain their existing reflection model.

`unity-opacity.mjs` resolves serialized blend coefficients using actual instance
overrides. Missing runtime blend variables are not replaced with their serialized
fallback values. Output alpha is accepted only for a single color target, without
uninterpreted coverage discards, and only when relevant variants agree. GBuffer
alpha is never interpreted as opacity. Opaque state without coverage can be
confirmed directly; verified straight/premultiplied/additive/transmittance cases
can transfer coverage into a viewer material. Original color shading is still an
approximation. Runtime-dependent ZZZ effects currently remain deferred.

### Source coverage and pass identity

Snapshot decoder 2 retains subshader/pass indices and the actual render-state
LightMode tags. Duplicate display names never select another pass's blend state.
Skin-ID properties are no longer a prerequisite for retaining a compiled shader.
Recognized Unity forward/unlit/GBuffer tags can identify color passes without
requiring PBR or skin input boundaries; unrecognized custom passes still need
the existing source input evidence. This does not imply every retained pass is
a visible color pass.

Static `discard_nz` / `discard_z` predicates can produce binary coverage. Nested
branches are included only when their conditions resolve, including UV-dependent
conditions. Unknown runtime/loop conditions, unsupported flow, missing UVs or
disagreeing variants prevent conversion. An opaque source with proven coverage
becomes glTF MASK with cutoff 0.5 over the baked binary result; GBuffer alpha is
not used. A transparent source requires both proven coverage and output alpha.
Single-target alpha alternatives controlled by unknown uniforms remain
unresolved. When every relevant distinct program agrees on both branches, two
effective-coverage previews can be baked from the original base RGB and source
alpha expressions. The original material remains the default. The viewer's
alpha comparison controls explicitly select a candidate temporarily and restore
the entire original state with Preserve; candidate textures load lazily. This
does not recover the runtime selector or original source RGB shader. Modes are
normalized to viewer blending using the actual serialized source blend state,
including transmittance inversion. Disagreeing branches, MRT data, unknown
coverage or unsupported UVs cannot produce a candidate preview.

### Bounded ZZZ runtime investigation

The Summer source fixture's FX shader selects output alpha using the unresolved
global `_AlphaBlendAlphaParams`. With its saved `_Surface=0`, the alternatives
are `a` and `1-a`, where `a` is the clamped original mask's red channel. The
retained appearance pass uses transmittance blending, so choosing the wrong
global sign reverses coverage. Unused saved conventional blend properties are
not proof that a conventional rendering path is active.

Its MatCap path samples a global texture array, not the saved standalone 2D
texture. Sampling is guarded by a global enable and an array layer index. Saved
texture IDs are sentinel 100, outside the sampled range; runtime array packing
and sentinel replacement were not recovered. Hair also retains an unused 2D
MatCap texture. Texture presence alone must not enable this effect.

The explicit 22-block CAB closure inspection found no parsed Texture2DArray and
no ResourceManager. Its inspected MonoBehaviours have stripped TypeTrees, and
bounded literal searches did not recover the initialization. The loader itself
has no specialized Texture2DArray parser, so this is not proof that the game's
resources never contain arrays or binary mappings. The installed metadata has a
custom MHY header; exact literal searches in that file and GameAssembly did not
establish code flow or global assignments. Full reproduction still needs source
renderer initialization/array mappings or separately authorized draw-state
evidence. Scene lighting, fog, grading/LUT state and post-processing cannot be
reconstructed from a character material alone.

The retained FX program also samples `_InternalLut_Char` twice and references
global `_Lut_Params_Char`, `_CharacterLightTonemapParams` and
`_is_apply_lut_character_on`. The inspected material supplies no saved LUT
texture reference or values for these globals. This is concrete missing input,
not a reason to treat the viewer's ACES exposure as original game grading.
`.cache/unity-material-research/postprocessing-evidence.json` records the exact
shader/program digests, sample instructions and saved-input checks. It does not
prove those effects are active in a particular scene or absent elsewhere.

Research evidence: `reports/material-goal-progress.md`,
`.cache/unity-material-research/matcap-investigation/findings.json`, and
`.cache/unity-material-research/runtime-literals.json`. These names and fixture
equations are research evidence, not game-specific production rules.

### Saved 2D reflection preview

`unity-matcap.mjs` accepts explicit saved MatCap enable/keyword evidence, actual
compiled array sampling and matching named packed-array layouts. Every relevant
distinct shader must agree on the material-region index and guarded mask input.
Buffer slots, register offsets, texture channels, character names and source
hashes are not production mappings. Source-only values inside an unknown global
branch can be traced as guarded preview inputs; this never establishes that the
original branch is active. Float bit masks from DXBC comparison results are
handled as predicates, including known predicates and vector literal lanes.

The local preview pairs saved numbered 2D slots with those material regions,
retaining each original texture identity, tint, gain, blend mode, refraction and
scroll values. The original runtime layer ID is retained as diagnostic data,
including sentinel 100; it never becomes a local sampler index. This pairing is
a documented reconstruction choice, not recovered global-array initialization.
Regions with no saved reference keep their original color. The selector/mask
uses the original input resolution, with nearest region IDs and linear mask
sampling. PNG previews quantize data to 8 bits; original inputs remain retained.

The viewer's material panel exposes the approximation per material, disabled by
default. Textures load on first use. The effect modifies base color using a
view-normal coordinate approximation before PBR lighting; replacement, addition
and overlay retain saved gains. Scrolling follows viewer motion time, including
pause/seek/speed, rather than inventing the game's global time. Turning it off
restores the original shader hooks and defines. Cached shader variants all keep
receiving time after toggles or alpha comparisons. Original sampler/import flags,
view-camera convention, runtime atlas/remapping, outline/stencil behavior and
post-processing are still not established by this preview.

The optional preview is bounded to eight source regions/layers by its shader
contract. Larger arrays remain explicit unsupported preview inputs; this does
not limit model, texture or animation extraction.

## Source outline approximation (phase21)

When a material's own shader serializes a non-auxiliary pass with front-face
culling and the material stores `_OutlineWidth` (>0), `_MaxOutlineZOffset` and
`_OutlineColor`..`_OutlineColor5`, `tools/unity-outline.mjs` writes
`extras.studioOutline`. Selection uses serialized pass state and material
values, never game, character or asset names. The viewer (`src/core/source-outline.js`)
adds a back-face child mesh sharing geometry, skeleton and morph weights:

- direction: tangent-space normal stored in original UV1, rebuilt with the
  original tangent frame (`_SOURCE_TANGENT`, bitangent `-cross(N,T)*w` after the
  converter's X mirror) and skinned like a normal;
- width: original piecewise view-depth constants × `COLOR.r` × `_OutlineWidth`,
  in source metres (the viewer's model normalization scale is compensated);
- depth: `(COLOR.g − 0.502) × _MaxOutlineZOffset` along the view ray;
- color: base texture value-darkened `0.8 − 0.2·(V − S + 1)` × region color
  chosen by `_OtherDataTex.r` (≥0.8 → color 1 … <0.2 → color 5).

The formula was read from disassembled outline-pass programs of one analyzed
shader hash (`formulaVerified`); other hashes reuse it and record
`source-outline-formula-reused-from-analyzed-shader`. Global runtime values
(`_CharStyleParams`, `_PostOutlineTint`, the depth-scale global), deferred
lighting of the outline and `_VERTEX_STRETCH` variants are not recovered and are
fixed viewer choices. Requires the original auxiliary vertex channels kept by the
AnimeStudio glTF bridge; meshes without them get no outline. The option is on by
default and can be turned off in the material panel; it is not saved state.

The toon palette approximation replaces only the diffuse irradiance. Direct
specular (and sheen) keep three.js's cosine-weighted `dotNL * light`; the BRDF
visibility term assumes that factor, and dropping it produced finite values
above 10,000 at terminator/silhouette pixels (phase21, measured with the
harness-only `hdrDiagnostics`).
