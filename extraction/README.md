# HIT2 extraction evidence and reproduction

This directory is a development-side asset extraction workflow. The standalone application does not scan a game installation. Original game files were read only; the game executable was never launched.

## Observed results

- 4,733 original PAK files, 33,766,818,329 bytes. All sampled through a complete footer inventory: PAK v9, encrypted indexes.
- A key candidate was validated by decrypting a real Unreal FString mount point. All 4,733 mount points subsequently decoded. Key material stays in ignored `local/` files; do not distribute it.
- UModel fork `djhaled/UEViewer`, GitHub release `release-addi`, exported one human female bow class body, a separate hair mesh, 38 PNG textures and 29 PSA motion files.
- Body glTF has 149 nodes and one skin. Hair has its own skeleton. glTF material colors are placeholders; exported PNGs need material reconstruction. Original Unreal skin/hair shaders and KawaiiPhysics behavior have not been reproduced.
- Motion files include native `Run`, `Run_Fast`, `Stand`, `Greet`, `Clap`, `Laugh`, and three `Bow_NormalAtk1_*` attack phases. No native walking clip was found in the bounded HF animation search. Do not label Run as walking.
- UModel does not export glTF animation through its CLI; its log explicitly requests the mesh viewer. PSA output is valid source material for subsequent glTF conversion. Merely extracting PSA does not verify playback in the standalone application.

## Reproduction

Requirements: Node.js and the locally acquired `tools/umodel_addi/umodel_64.exe`. No game process or account is required.

```
node extraction/probe-keys.cjs
node extraction/list-mounts.cjs
node extraction/probe-umodel.cjs -export -gltf -png -out=F:/HIT2/character-studio/extraction/exports "*PC/HF/Class/Bow/002/*"
node extraction/probe-umodel.cjs -export -out=F:/HIT2/character-studio/extraction/exports "*PC/HF/AnimSequence/NonBattle/*"
node extraction/probe-umodel.cjs -export -out=F:/HIT2/character-studio/extraction/exports "*PC/HF/AnimSequence/Bow/Bow_NormalAtk1*"
```

`probe-keys.cjs` checks static hex strings plus optional ignored `local/candidate-keys.json` or previously validated `local/keys.json`. The `-aes=@...` option keeps the key out of UModel command lines and logs. Logs are saved under `reports/extraction`. Paths are deliberately explicit to this supplied installation.

## Upstream and acquisition

- Source repository: https://github.com/djhaled/UEViewer
- Versioned binary release: https://github.com/djhaled/UEViewer/releases/tag/release-addi
- Archive: https://github.com/djhaled/UEViewer/releases/download/release-addi/umodel_addi.rar
- Archive SHA-256: `dc17dfb094d8c0c4ace6918aa7b9367559f81957d1b2664ee7699b427670586c`.
- Executed `umodel_64.exe` SHA-256: `0a2957e92d19c2acb36598d16f7efe15e7305efd82280f7a6f4584f6b09da890`. The included `LICENSE.txt` states MIT, copyright 2022 Konstantin Nosov.
- Official Gildor download URL returned HTTP 404; that failure was not treated as successful acquisition.
- Maintainer's historical HIT2 compatibility report: https://www.gildor.org/smf/index.php?topic=8302.0 (UE4.25, meshes/textures/animations). Current installation compatibility is established separately by the actual exports recorded here.

The extractor binaries and proprietary game outputs are local development artifacts and excluded by this directory's `.gitignore`. Their presence is not authorization to redistribute game assets.

## REA

Used the user's existing REA 6.4.0 at `D:/OVER/tools/rea/rea.cmd`, with its existing bundled Node 24.22.1. No REA or native analysis engines were installed.

- `reports/extraction/rea-doctor.json`: CLI runs; Codex MCP registration absent; Ghidra/IDA/Hopper native analysis engines unavailable/unconfigured. Native decompilation did not occur.
- `reports/extraction/rea-pe-resources.json`: execution-free static PE resource inspection succeeded against the exact supplied Shipping executable, SHA-256 `cabda5470b62d6833e73a12fac6636ec8b58d9eecb53278ccd3759f8e88dc9ea`.
- REA Evidence ID: `ev_e036ae1cc806a7cad750a3765ad70b211c0ba42c78b3e4043b453d25b8d65575`.
- That Evidence establishes static PE resource structure, not encryption keys or runtime physics. AES validation and UModel exports are ordinary tool observations, not REA Evidence.

## Search limits

The HF `AnimSequence` package listing returned 354 paths (including two mount-character paths). Inspection found `Run`, `Run_Fast`, and weapon-specific `*_BattleRun*`, but no `Walk`, directional walk or strafe path. A second UModel `*PC/HF/*Walk*` query matched no package. This is a bounded negative result for this installation and skeleton family, not a claim that HIT2 has no walking animation anywhere.
