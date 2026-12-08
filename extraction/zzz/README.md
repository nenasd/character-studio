# ZZZ 3.3 extraction investigation

Source: the user-supplied `F:/ZenlessZoneZero Game`. Game installation files are read only. No game executable, anti-cheat, account storage or private gameplay logs were accessed or executed. The standalone viewer does not scan the game directory.

## Reused upstream

The old ZZZStudio and RazTools projects were investigated, then the maintained ZZZ ACL decoder fork was selected:

- Repository: https://github.com/LegionInstaller/AnimeStudioUltimate
- Binary release: https://github.com/LegionInstaller/AnimeStudioUltimate/releases/tag/v1.7.0
- Artifact: `AnimeStudioUltimate-1.7.0-net9.zip`
- Artifact SHA-256: `549cbce6ab483e4c10a99289ec0185f5677f92643d00251781d44e2675b84565`
- Inspected source HEAD: `5bfee0067c31a9286ab0ae25806771bee4f70e65`. The artifact digest identifies the executed binary independently of this source snapshot.
- Existing .NET 9.0.11 and WindowsDesktop 9.0.11 runtimes were used; no SDK or runtime was installed.
- Set `TEMP` and `TMP` to `extraction/zzz/local/tmp` on F: before running tools. Downloaded dependencies and generated data remain on F:.

## Actual format verification

The smallest base block `3660096591.blk` was successfully parsed with `--game ZZZ`; its one MonoBehaviour asset produced `probe/zzz_probe.json`. This established actual decoding against the supplied installation rather than only relying on upstream compatibility claims.

Lightweight CAB/asset maps were generated for these container folders only:

| Folder | Files | Bytes | Filtered entries |
| --- | ---: | ---: | ---: |
| StreamingAssets/Blocks | 10,446 | 59,756,715,900 | 305,631 |
| Persistent/Blocks | 102 | 547,967,266 | 3,481 |

The asset map includes Animator, Mesh, Avatar and AnimationClip locations, not full exported geometry. The CAB map preserves ambiguous duplicate names; the base scan reports 104,702 collisions. That value does not by itself mean failed decryption or corrupt files.

Run from `tools/AnimeStudioUltimate`:

```powershell
./AnimeStudio.CLI.exe 'F:/ZenlessZoneZero Game/ZenlessZoneZero_Data/StreamingAssets/Blocks' 'F:/HIT2/character-studio/extraction/zzz/maps' --game ZZZ --map_op Both --map_type JSON --map_name zzz --types Animator Mesh Avatar AnimationClip --logger_flags Info Warning Error
./AnimeStudio.CLI.exe 'F:/ZenlessZoneZero Game/ZenlessZoneZero_Data/Persistent/Blocks' 'F:/HIT2/character-studio/extraction/zzz/maps' --game ZZZ --map_op Both --map_type JSON --map_name zzz_patch --types Animator Mesh Avatar AnimationClip --logger_flags Info Warning Error
```

## Selected character: Anby (internal name `Anbi`)

These explicit base blocks are important:

- `399591996.blk`: combat Animator/controller and native motion clips.
- `747952525.blk`: dynamically selected SeparateMesh LOD0 body, face, hair, hair shadow and weapon meshes. This file was not reached by the initial serialized dependency closure.
- `4191483993.blk`: full model Avatar identified during the parent bridge investigation.
- `1577882247.blk`: lower LOD2 meshes; not the first-choice body.

`reports/zzz/anbi-candidates.json` preserves actual PathID, source block and offset metadata. The LOD0 body PathID is `6257557361031075141`, face `151464532536747268`, hair `-4563646088891709914`.

## Final local package

The working package is `F:/HIT2/character-studio/local-assets/ZZZ-Character.charpack`, backed by `local-assets/zzz-anbi-gltf/character.gltf`, `character.bin`, the textures, `manifest.json` and `export-report.json`.

It contains the real LOD0 `Anbi_Body`, `Anbi_Face` and `Anbi_Hair` meshes, three skins, 156 nodes, eight materials and 19 images. Seven original motions were selected: Idle, Idle_AFK, Walk, Run, Taunt, Attack_Normal_01 and Attack_Normal_01_End. The proxy-shadow LOD3 mesh, HairShadow and weapon fire helper meshes are deliberately excluded from this first character package.

The extraction uses the unchanged AnimeStudio managed loader and `ModelConverter` through `tools/export-unity.py` and `tools/unity_bridge.py`. `tools/unity_gltf.py` writes the converter's `IImported` data directly as glTF. A private host layout on F: supplies the native dependencies without changing the installed tool or game. The exact extraction configuration is `extraction/zzz/local/anbi-gltf.json`.

The FBX import route had skin deformation problems. The final glTF path preserves source quaternions directly, transposes the row-vector inverse-bind matrices into glTF's column-vector representation, and converts absolute morph target positions into glTF deltas. Independent structural QA confirms finite in-bounds accessors, affine inverse-bind matrices, valid skin joint indices and normalized weights. This is not a claim of visual QA or original shader/physics fidelity.

## Historical initial export and diagnosed limitation

The CLI successfully exported `exports-anbi/Animator/Avatar_Female_Size02_Anbi.fbx` (146,876,608 bytes) and the native controller `.animator.json`. The FBX contains 67 animation stacks, including native Walk, Run, Taunt and normal attacks. However its only geometry is `Avatar_Female_Size02_Anbi_LOD3` using the proxy-shadow material. **That output alone is not a successful full-character extraction.**

Enabling `exportMaterials=True` in the local CLI config and repeating into `exports-anbi-materials/` confirmed the same proxy-only geometry. It did not solve the missing runtime mesh references. The successful bridge subsequently loaded the actor block and `747952525.blk` together before `ProcessAssets`, and included `4191483993.blk`'s matching Avatar for deoptimisation. This fixed the missing real body geometry. The final format is direct glTF as described above; the initial proxy FBX is preserved only as diagnostic evidence.

The initial `--logger_flags 'Info|Warning|Error'` attempt was rejected by CLI parsing; correct syntax is separate enum arguments, as above. CLI catches exceptions and can return exit code zero, so inspect output files and logs rather than trusting the exit status.

## Independent structure check

```powershell
py -3 extraction/zzz/inspect-fbx.py extraction/zzz/exports-anbi/Animator/Avatar_Female_Size02_Anbi.fbx --out reports/zzz/fbx-anbi.json
```

This execution-free binary parser counts actual Geometry and AnimationStack objects. It does not certify animation visual quality, texture fidelity, runtime physics or the standalone application's playback. The parent Electron/Three.js harness performs those separate checks.

The final direct-glTF package has an additional independent standard-library check:

```powershell
py -3 extraction/zzz/inspect-gltf.py local-assets/zzz-anbi-gltf/character.gltf --charpack local-assets/ZZZ-Character.charpack --out reports/zzz/gltf-independent-validation.json
```

On the inspected package this passed: all 6,045 accessors were in bounds with finite values; all 127 inverse-bind matrices across the three skins had an affine last row (maximum error zero); skin weight sums differed from one by less than `5e-8`; all seven clip names matched the originally extracted 67-motion FBX inventory; the manifest motion set matched the glTF exactly; and the charpack's glTF/buffer matched the folder byte for byte. These are static checks. Viewer visual QA and interactive motion verification subsequently passed in the parent harness. See reports/harness/report.json, reports/visual-qa.json and reports/harness/packaged-smoke.json for the exact package SHA and actual packaged EXE startup evidence. Walk, Run, normal attack, Taunt, speed, pose restore and app secondary springs were verified. Original game shaders and physics remain approximations.

Generated maps, tools, game exports and local files are ignored. Preserve upstream license files if redistributing any upstream code; proprietary game exports are local artifacts, not part of the app source license.
