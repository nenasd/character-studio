# Odin texture-reference investigation and shared import implementation

This is a stage-1 texture-reference result. Original shader code, scalar material settings and game appearance are not reproduced.

The saved Rogue body/face/hair selection was freshly exported from the installed resources through the same native worker, prepareCue, part assembly and packaging code used by the app. The generated materials were not hand edited. Exact references and per-channel evidence are retained in the package's material-textures-audit.json and reports/odin-texture-stage1.json.

## Required reference chain

1. SkeletalMesh material slot -> material instance object.
2. TextureParameterValues and parameter identity (name, association, layer index).
3. Parent material chain; the nearest child override wins, including explicit nulls. Cooked cached expression parameters and retained texture-sample parameter expressions can supply defaults.
4. Texture object -> decoded highest available PNG, source sRGB flag, normal-map metadata, dimensions and address modes.
5. Common parameter-role resolver -> glTF material texture slot and viewer texture metadata.

The body and face reference Basic_Master_Mat. The eye overlay references Basic_Master_eyeline_Mat. Hair uses Basic_Master_Hair_Hi_Mat / Basic_Master_Hair_Low_Mat. These paths are evidence in the report; no such game paths were added to the generic resolver.

## Result

Six rendered materials have six base-color connections, five normal-map connections, and three emissive connections. All fourteen were checked against the actual loaded viewer material, source image dimensions and color space. Material inheritance supplies at least one connected default. The original idle animation continues to play.

The old converter missed base_col / col parameters and did not bind normal or glow inputs. It has been replaced with tools/material-textures.mjs. File basenames and character IDs do not determine texture roles. Source color metadata and Unreal's normal convention are applied by src/core/source-textures.js. Actual material object references and their role interpretation are separate evidence claims.

Twenty-three extra shader inputs remain unassigned, including packed masks, reflection/decal/dirt inputs and optional inherited defaults. This is not twenty-three missing texture files. Decoded source PNGs are retained in the package. Mask channel order is not inferred from mask_roug_metal or a similar filename. Default UV0 is recorded as an assumption when no graph-level UV reference is available.

Generic PBR scalar defaults, neutral emissive intensity, original hair/skin tint and alpha/blend behavior remain for stage 2. Source glow textures can therefore appear different from the game until scalar and shader handling is implemented. Environment lighting and postprocessing remain unchanged.

## Validation boundary

reports/harness/material-textures.json checks the real pipeline package in GLTFLoader and the viewer; TEXTURES_PACKAGED=1 additionally opens that unchanged package in the current executable. The harness takes TEXTURE_PACKAGE and has no installation path or per-game material recipe embedded in it.

The next cross-game validation should use HIT2 via the application's folder importer and the same backend, without manually editing material outputs. Existing HIT2 library packages do not establish that the new importer works for HIT2. That validation has not been performed in this stage.

Coordinate/color references consulted:
- https://archive.threejs.org/docs/api/en/materials/MeshNormalMaterial.html
- https://dev.epicgames.com/documentation/fortnite/fortniteready-assets-best-practices-in-fortnite
