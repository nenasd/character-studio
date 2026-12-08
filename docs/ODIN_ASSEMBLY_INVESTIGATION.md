# Odin original assembly investigation

2026-10-29. Read-only inspection of the authorized local installation. Original files were not modified and the game was not launched.

## Findings

- 129 Unreal archives mounted with the existing saved key settings. The other 58 `.pak` files are under the Chromium/CEF binaries directory and have DataPack version 5 headers; they are not evidence of 58 missing Unreal content archives.
- `BP_ResourceData_Customizing` contains explicit per-class face and hair options, base body references, preview equipment and pose references. These original properties are stronger slot-membership evidence than filename prefixes.
- `Face_Rogue` explicitly lists `R_9003_FC`; `Hair_Rogue` explicitly lists `R_9007_HR` as a normal hair mesh. Each hair option can also reference a separate Kawaii hair mesh, animation instance and high-quality material. These references must not be counted as extra hairstyles.
- `BP_CharacterCustomizingViewer` uses the native component class `LHSkeletalMeshMergeComponent`. Its name is evidence of a custom assembly component, not evidence of how it resolves reference-pose conflicts.
- `PC_Rogue`, `R_4037_BD`, `R_9003_FC`, and `R_9007_HR` reference the exact same original skeleton and each contains 211 bones.
- The four cheek/lip reference-pose differences are present in the original resources. At those bones the face closely matches `PC_Rogue`, while the body differs by approximately 0.05–1.215 degrees. Therefore conversion alone did not create this difference.

## What remains unverified

The exact body/face/hair trio is neither confirmed nor rejected by the data decoded so far. `R_4037_BD` is absent from the five-item customization preview equipment list, but that list is not an exhaustive equipment compatibility table.

`CommonData/TBL` contains `AvatarTable.tbl`, `CostumeTable.tbl`, `CustomizingTable.tbl`, and `ResourceTable.tbl`. Their extracted payloads are binary/encoded. Their schema and any additional encryption have not been determined. Reading these mappings or the native mesh merge implementation is the next evidence step. Do not treat a small pose delta, a shared skeleton, or successful manual retargeting as proof that the game allows a combination.

## Application implications

Use original class-slot references as first-class candidate evidence, while retaining skeleton/hierarchy/weighted-joint validation. Keep exact-recipe evidence distinct from class-slot membership. Do not silently discard pose errors, add character-ID exceptions, or force arbitrary face meshes onto body bones. No application compatibility relaxation was shipped in this investigation.

## Evidence

- Machine-readable report: `reports/odin-original-assembly-investigation.json`.
- Local raw inventory and property exports: `.cache/odin-research/resources/`.
- Read-only research utility: `tools/cue-research/`.
- Parsing used local CUE4Parse. REA now starts using the existing bundled Node 24 runtime. Static analysis of ProjectLH.exe returned `provider_unavailable`: Ghidra/IDA are not configured, and configured Java is JRE8. No analysis engine was installed and no REA configuration was changed. The resource findings remain CUE4Parse evidence; the native provider failure is retained in `.cache/odin-research/rea-native.json`.

The saved `GAME_UE4_24` profile is a parser configuration, not independent proof of the actual engine version. No keys are included in the report.


## Follow-up: exact-combination decision

**Verdict: unresolved, not approved or rejected.** The exact R_4037_BD + R_9003_FC + R_9007_HR recipe cannot be established from the decoded resources alone. Leave the app compatibility behavior unchanged.

Player, remote-player and lobby Rogue blueprints all select `PC_Rogue` as their default skeletal mesh on `LHSkeletalMeshMergeComponent`. Their defaults do not encode the selected modular recipe. `AnimBP_Rogue` includes serialized bindings for a conditional `CopyPoseFromMesh` branch (`bUseMasterCopyPose`, `MasterCopyPose`). This establishes a pose-copy capability in the original animation graph, not that this branch assembles or corrects these particular parts.

Four game INI files did not expose this recipe. Limited existing-key format probes of the four TBL files produced no recognized plaintext/compression result. The TBL format is still unknown; do not label it definitively as a particular cipher.

Before an implementation decision, recover either the exact recipe/exclusion table or the native component's slot-selection and reference-pose policy, and validate the chosen assembly against an original-game reference. Static code or data alone must not be presented as runtime visual verification.

## Conditional component strategy (not implementation approval)

The standalone viewer should consume an explicit assembly description rather than attempt to load Unreal game C++ components. A game adapter may decode the original recipe into slot membership, mesh references, canonical skeleton, bone/pose policy, material overrides, hidden sections and optional dynamics. The common viewer then executes only supported operations.

Keep three evidence layers separate: original family/slot membership; exact recipe or exclusion rules; structural/skin compatibility. Unknown recipe evidence must remain unknown even if geometry can be rendered. Do not elevate a UI preview equipment list to a universal whitelist.

Only after the native policy is established should we choose between: original mesh-merge semantics; separate skinned components driven by a shared pose; or an explicitly defined correction/retarget stage. Pose-copy bindings and the merge component name do not prove which policy applies to a particular slot.

Acceptance requires an allowed and a rejected combination where original evidence is available, rest and animation comparisons, and checks for face/neck seams and weighted joint transforms. No R_4037-specific bypass and no universal automatic bind-offset path should be introduced as a substitute for these findings.


## 0.1.22 preview implementation

Following the separate-mesh preview approach, the app now preserves each selected part's original joint nodes, reference transforms, inverse bind matrices and skin. Matching compatible joint hierarchies connect animation channels rather than replacing the part skeleton. Manual offsets and in-place playback reach corresponding part joints. Animation samples are shared between target tracks to avoid multiplying keyframe memory. Missing channels retain each part's reference transforms. Invalid influence buffers and incompatible required joint hierarchies still fail.

The existing mixer evaluator was also corrected: restoring the bind pose every frame conflicted with Three.js skipping unchanged constant-channel writes. The evaluator now restores the last unmodified sampled pose before applying manual offsets and secondary motion, preventing those channels from reverting to the bind pose.

Verified using the saved R_4037_BD + R_9003_FC + R_9007_HR exports and original Rogue idle_00 clip. Face/hair display, animated part joints, manual controls, finite skin bounds, and normal packaged-app loading passed. A second saved M_5001_BD + M_9001_FC + M_5002_HD + M_9000_R_HR assembly also passed loading and manual-control checks, without source motion validation for that second case.

This replaces the previous preview limitation without certifying the original game's allowed recipe. The exact recipe verdict and native merge policy remain unresolved. No game-specific bind-offset exception was added and Ghidra was not installed.

Reports: reports/harness/modular-preview.json and reports/harness/odin-shield-modular-preview.json. The generic reproduction command is documented in HARNESS.md.
