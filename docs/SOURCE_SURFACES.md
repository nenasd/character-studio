# Source skin and strand surfaces — 0.1.27

The normal import pipeline now produces viewer approximations for supported
source skin profiles and shader-derived strand coverage. No game asset names,
character IDs or installation paths select the production conversion.

## Skin

The native material-state reader follows the original SubsurfaceProfile reference,
respecting the instance override flag and explicit null. It retains the referenced
serialized Settings and source identity; omitted engine defaults are not assumed
to be a complete recovered profile. The compiled scalar reader recovers the profile
weight from the actual GBuffer custom-data alpha, including pixel-dependent if/else
merges. A constant skin effect is never applied to every pixel merely because the
parent material uses a subsurface shading model.

The weight is baked to a linear texture; a glTF extras record carries that texture
index, original profile values and provenance through part assembly. The viewer
uses the original mean-free-path color and distance in a light-dependent wrapped
diffuse approximation. It changes direct lighting on the masked regions, rather
than adding an emissive tint. The distance-to-strength mapping and wrapped-diffuse
model are viewer heuristics. SurfaceAlbedo and other original settings are retained
without being silently repurposed as base-color tint.

This is not the source engine's Burley/screen-space diffusion, physical thickness
transport, or dual-lobe skin specular. Those remain distinct future shader stages.

## Strand cards

Original material-instance shader resources are now inspected directly, instead
of substituting a parent shader when static switches differ. Base-pass and coverage
passes are separate consensus groups. Every shader in the selected group must
decode and produce the same expression, with at least two distinct code hashes.
Commutative operand order is normalized; arithmetic is not reassociated and
different constants, UVs or processing stages are not treated as equal.

The supported coverage core includes the original alpha-channel binding,
piecewise color conversion, angle/contrast/minimum/exponent arithmetic and known
pixel-UV offsets. A bounded scalar instruction graph is passed to the renderer;
asset-supplied GLSL is never executed. Reference TEXCOORD11 dot expressions are
mapped to the viewer's interpolated normal/view-facing term as an explicit
approximation. Upstream vertex UV and vector semantics are not fully reconstructed.

Only a separately recognized Euclidean camera-distance fade, anchored to the
named View buffer's reference ABI, is removed. Arbitrary unknown multipliers are
not replaced by one. Coverage-pass interpretation can end after the last discard
when the core is unambiguous and outside control flow; later color/UAV output is
irrelevant to that declared coverage scope. Original coverage/noise thresholds are
approximated with the serialized stable viewer cutoff. No temporal dither or game
LOD/streaming system is introduced.

Directional reflection uses KHR_materials_anisotropy when the compiled strand
core is accompanied by dual specular-power parameter features. The exponent-to-
anisotropy mapping and UV-V tangent direction are declared heuristics; they do not
reconstruct a game's original Kajiya–Kay/Marschner/custom specular implementation.
Unrecognized surfaces remain on their existing PBR path.

## Runtime and evidence

Skin/strand texture indexes in extras are remapped when parts are merged. The
loader resolves those references and installs the surface shaders after material
loading. Additional textures are direct material properties so the existing model
disposal path releases them. Source texture color-space/normal handling is retained.

Original input expressions, profile settings, selected shader hashes, excluded
operations and approximate mappings are preserved in material-settings-audit.json.
The quality note counts applied skin and strand approximations separately.

The Odin validation input contains three skin-profile materials and two strand
materials. The strand expressions agree across eight forward-base-pass shaders
and twenty-five instance-specific coverage shaders respectively. This is evidence
for that input and supported format subset, not universal UE/Unity compatibility.

`tests/source-surface.test.mjs` checks known branch masks, bounded runtime programs,
coverage cores and camera-fade rejection. `harness/material-textures.mjs` checks
actual texture links and runnable WebGL programs. With SURFACE_PACKAGE set to a
prepared fixture containing visible skin and strand approximations,
`node harness/source-surfaces.mjs` compares actual rendered pixels with each effect
enabled and disabled. Normal packaged windows expose none of that harness API.
