# Shared source-material interpretation: stage 2

Version 0.1.24 adds a shared material-input and parameter layer. Odin is the inspected validation input, not an application preset. The new source readers and converters contain no Odin installation paths, character identifiers, or material asset identifiers.

## Data path

The native reader exports material instance overrides, parent parameter defaults, original material inputs, retained expression nodes, source render flags and texture-streaming UV metadata. FScriptStruct input wrappers are unwrapped before reading links. Global and layered parameter identities remain distinct. A material using Material Attributes does not silently use inactive individual pins.

The shared resolver supports available constants/parameters, texture samples, channel masks and a limited set of arithmetic nodes. UseConstant=false means a serialized Constant is a fallback field, not the active source value. Missing nodes remain unresolved. A parameter named Roughness_power is not assigned directly to roughness.

Resolved scalar texture expressions are converted into glTF metallic/roughness channels (B/G). RGB vectors are not allowed to define opacity through their unused A component. Source linear colors and HDR emissive intensity are preserved within the supported generic PBR approximation. These parameter aliases are recorded as approximations, distinct from recovered graph edges.

Opacity expressions can be baked into a color texture's alpha only when the alpha input is resolved. A translucent/masked source flag alone is insufficient: applying the color image's unrelated alpha made the inspected hair disappear during visual review. That behavior was removed. Unresolved alpha functions retain the existing preview mode and are recorded as deferred. Original double-sided state is applied independently.

## Odin observations

The two hair material Metallic inputs directly select the B output of the mask sample parameter. The actual instance texture overrides are resolved automatically. Their baked metallic bytes are checked against the original B-channel bytes in the integration harness.

The corresponding sampling-coordinate expression is only partially retained. Original streaming metadata identifies channel 0 for the default sample at sampling scale 1; complete coordinate transforms remain unverified. The audit records uvTransformVerified=false.

The body Metallic input instead names MaterialExpressionLinearInterpolate_17, for which the inspected material package exports did not expose an operation body. The investigation does not establish that the game contains no equivalent compiled code elsewhere. It establishes a current reader/interpretation gap. The body mask channels are therefore not guessed.

The inspected package applies 16 setting/map-construction entries across six materials, including two graph-derived metallic maps, original glow color/strength approximations, normal strength and source double-sided/opaque state. This is not 16 fully reconstructed shader parameters, and stage 2 is not universally complete.

## Validation and artifacts

- reports/odin-material-stage2.json: source inputs, applied values, deferred alpha functions and missing-node reasons.
- Each new package contains material-settings-audit.json and material-textures-audit.json.
- tests/source-material.test.mjs covers arbitrary parameter names, channel arithmetic, incomplete/cyclic graphs, HDR values, tint alpha independence, Material Attributes and unknown alpha.
- harness/material-textures.mjs checks actual viewer materials and compares directly selected source-channel pixels with generated maps; TEXTURES_PACKAGED=1 opens the same package in the current executable.
- local-assets/Odin-Rogue-source-materials.charpack is a freshly generated native-pipeline sample, with no hand-edited material values.

Version 0.1.25 additionally integrates a limited compiled scalar-output path into normal imports; version 0.1.26 adds static material-roughness inputs for the three validated body/clothing/face materials. Version 0.1.27 adds profile-masked skin and strand-coverage approximations; see [SOURCE_SURFACES.md](SOURCE_SURFACES.md). The anchored engine boundary is documented in [SOURCE_MATERIAL_COMPILED.md](SOURCE_MATERIAL_COMPILED.md). Full skin/hair shader reproduction and scene postprocessing remain later stages. Fresh HIT2 extraction through the app remains a separate future validation; loading existing HIT2/ZZZ packages is a regression check only.
