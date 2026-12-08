# ZZZ character / outfit discovery evidence

Discovery date: 2026-10-27. Installation: `F:/ZenlessZoneZero Game`, version 3.3.0. Game files were read only. No game execution or full-install export was used.

## Deliverables and scope

- `catalog/zzz-discovery.json`: original internal labels, explicit source references and conservative model grouping.
- `extraction/zzz/catalog-discover.py`: reproducible offline map analysis.
- `tools/extract-zzz-entry.mjs`: source-selection / export / manifest / package CLI.
- `tools/prepare-zzz.mjs`: optional metadata JSON supports other identities; no metadata keeps the existing Anbi defaults.
- `tools/export-unity.py`: accepts decimal-string `animatorPathID` without losing signed 64-bit precision; export report also emits its PathID as a string.

The catalog has **69 identity groups / 109 model variants**, including **27 outfit candidates**, **14 story or internal forms**, and **one previously verified variant, Anbi/default**. There are 80 further strong map-level chains, six unresolved unsuffixed actor aliases, and 26 excluded accessory/body-part model names. These are not counts of playable characters or purchasable skins. Player availability and localized display names have not been recovered from game tables.

## Source evidence

The two existing generated maps contain 305,631 base and 3,481 patch entries (309,112 total). Their SHA-256 hashes are stored in the catalog. The four indexed asset types are Animator, Avatar, Mesh and AnimationClip. A total of 1,007 distinct Animator names start with `Avatar_`, but only 96 match an unsuffixed `Avatar_(Female|Male)_SizeNN_Name` shape. Even the latter include props, aliases and story forms; a root name alone is insufficient evidence of a playable identity.

Each reference preserves `name`, `type`, `source`, decimal-string `pathId`, `offset`, opaque `container`, `hash` and originating `map`. `cab` is null when not directly established. `Container` is not a CAB identifier. Never merge records merely because their Name or PathID matches. PathID is local to its serialized CAB; source block and offset plus CAB dependency resolution are necessary. The patch map is retained separately and does not silently overwrite base references.

Grouping starts from exact full-model Animator names. `MainCity`, `NPC`, `UI`, `Transform`, LoD and child model Animators are retained as presentation evidence instead of new skins. Weapon, FX, body-part and companion helper models are excluded. `Pheony_Youth`, `Pheony_Illness`, `Seed_Cockpit`, `AriaRobot` and other ambiguous forms are not represented as confirmed user-selectable skins. `SilverAnby` and `SPBilly` retain separate internal identities rather than being silently merged into Anbi or Billy.

Examples of real distinct model chains include `EllenOnCampus`, `Alice_Swimwear`, `Astra_Chandelier`, `Lucy_Princess`, `Yuzuha_Swimwear`, `JaneDoe_Nocturne`, and `YiXuan_TrailsofInk`. Their internal labels are intentionally preserved. Asset presence alone does not establish their in-game acquisition or selection rules.

## Why mesh and animation matching needs preflight

For Anbi and EllenOnCampus, the loader can repair null runtime LoD mesh pointers after explicitly loading matching `SeparateMesh_Avatar_..._Model_*` blocks. CAB closure alone need not include those blocks. Newer model chains such as Alice_Swimwear use plain names such as `Alice_Swimwear_Body_1`, not SeparateMesh names. A name-based plain-mesh assignment could bind the wrong skeleton, LOD or renderer. The CLI currently rejects these with `PLAIN_MESH_PREFLIGHT_REQUIRED` until actual SkinnedMeshRenderer pointers and shared-model dependencies are inspected.

Some outfits share base face, hair, bones or combat clips. `baseVariantCandidate` records that possibility without asserting inheritance. For example Alice/Swimwear has 51 exact-family animation names but no exact-family Walk/Run/normal-attack names. This does not prove absence of those actions; they may be inherited through the base controller.

Animation lists are discovery candidates, not controller membership. Anbi has 134 matching family clip names in the maps but the existing tested native actor controller has 67 clips; seven were packaged. Category counts overlap and do not form disjoint totals. Selected clips must be resolved through actual loaded assets; requested missing clips fail extraction rather than being replaced with generated motion.

## Existing Anbi proof

`extraction/zzz/local/anbi-gltf.json` pins:

| Role | Source block | PathID |
| --- | --- | --- |
| Root `Avatar_Female_Size02_Anbi` | 399591996.blk | -5190961823965403357 |
| Body / face / hair SeparateMesh | 747952525.blk | per mesh in catalog |
| `Avatar_Female_Size02_Anbi_ModelAvatar` | 4191483993.blk | -7864362143512889392 |

The existing `reports/zzz/status.json` records full body plus original motion playback; `reports/zzz/gltf-independent-validation.json` separately records static buffer, skin, clip and archive checks. The static report explicitly does not claim visual QA. Original game physics were not reconstructed; app secondary motion is separate.

## Second actual extraction: Ellen / OnCampus

The new CLI successfully exported and packaged `local-assets/ZZZ-Ellen-OnCampus.charpack` on 2026-10-27. This is an actual source extraction, not a map-only plan. It remains `extracted-needs-viewer-verification` until inspected in the viewer. The discovery catalog therefore conservatively leaves its readiness `source-indexed`.

- Actor: `Avatar_Female_Size02_EllenOnCampus`, PathID **7571759922581903940**, source **3881906726.blk**, offset **544417**.
- Avatar: `Avatar_Female_Size02_EllenOnCampus_ModelAvatar`, PathID **8578534294737160388**, same block, offset **784692**.
- Mesh blocks selected by minimal name cover: **631061089.blk** and **438083931.blk**. The face appears in a duplicate CAB copy in 3013212030.blk, so that extra block was unnecessary.
- Clip blocks explicitly added: **1059685252.blk**, **2572963241.blk**, **422558101.blk**. Six total explicit blocks, **30,233,269 bytes**, plus CAB dependency closure.
- Converted **six meshes**, **23 textures**, **eight materials**, **seven original clips**, each with 230 or 231 tracks. The HairShadow and LoD3 proxy were excluded.
- Clips: `Idle_Loop`, `Walk_Loop`, `Run_Loop`, `Attack_Normal_01_01`, `Attack_Normal_01_01_End`, `Taunt`, `Idle_AFK`, all with prefix `Avatar_Female_Size02_EllenOnCampus_Ani_`.
- Package SHA-256: `adce2f24d716b98a54cb2f48cd52b8ac4196747710be092b6844c9fa79186e1e`.
- Full recipe, report, glTF and log: `.cache/extraction-jobs/zzz-Ellen-OnCampus-608f2297-4c10-4cba-901f-24accc497746/`.

This is the best second validation target because it exercises an outfit and the same proven SeparateMesh restoration path, while having one consistent exact root actor identity across its source copies.

## CLI contract

From the project root:

```powershell
node tools/extract-zzz-entry.mjs --character Ellen --variant OnCampus --output local-assets/ZZZ-Ellen-OnCampus.charpack
node tools/extract-zzz-entry.mjs --character Anbi --variant default --dry-run
```

An optional `--request request.json` accepts `characterId`, `variantId`, `output`, `actorSource`, `actorPathID`, `clipNames`, `dryRun`. `actorPathID` must be a decimal **string**. Actor overrides are checked against indexed exact root references; unsupported aliases are not chosen automatically. Outputs must be inside the Character Studio workspace and end in `.charpack`.

The CLI writes one machine-readable JSON object to stdout. stderr emits progress-stage JSON. `status=planned` is a read-only source-selection plan. Success is `status=extracted-needs-viewer-verification`, with output, SHA-256, job directory, log, mesh and animation counts. Failure is `status=failed`, with stage, stable error code, message and retained job/log paths when available; exit code is nonzero.

A new job directory is created for every extraction. Config, selection evidence, converted files and full child-process logs remain there. All extraction and pack validation occurs before publication. A sibling `.pending` file is renamed to the final `.charpack` only after the package and result report are complete. Failed conversion does not create a final package. Child processes inherit `ELECTRON_RUN_AS_NODE=1` when launched through Electron; no shell command interpolation is used.

The CLI prefers an actor co-located with its Avatar, uses a greedy exact-name cover for high-detail SeparateMesh blocks, and selects up to seven original motion names from indexed Idle/Walk/Run/normal attack/Taunt/AFK candidates. It caps explicit selection at 24 blocks and custom clips at 16; it does not scan or export all installation assets.

## Validation performed

- Regenerated the catalog from both maps and checked unique character / variant IDs and decimal-string PathIDs across 17,727 emitted principal asset references.
- Actual Ellen/OnCampus export, glTF structural preflight, manifest preparation and charpack validation completed successfully.
- Anbi dry-run retained exact PathID `-5190961823965403357` and the existing three-block recipe.
- Alice/Swimwear failed explicitly with `PLAIN_MESH_PREFLIGHT_REQUIRED` before job creation or package publication.
- No other source-indexed variant is claimed to have passed conversion or playback. Future game updates must invalidate or rebuild the source index and preflight recipes.

## Actor component completeness audit (2026-10-27)

`tools/unity_components.py` now walks the **selected actor's actual Transform child graph**, using GameObject MeshRenderer / SkinnedMeshRenderer references and resolved Mesh PPtrs. It mirrors upstream `AnimeStudio.Utility/ModelConverter.cs` traversal (`InitWithGameObject`, `ConvertMeshRenderer(Transform)`, `GetMesh`). Upstream `GetMesh` returns null for an unresolved Mesh pointer and its renderer conversion then silently returns; the new audit catches that omission before package publication.

`export-report.json.componentAudit` always has `status`, `expected`, `exported`, `missing`, `warnings`. Expected entries preserve exact renderer path, source renderer and Mesh CAB/PathID/source, pointer FileID/PathID, vertex/submesh counts, material references, unresolved slots and explicit configuration exclusions. Exported entries preserve exact renderer path, vertex/submesh/bone counts, actual material names and bone paths with **positive vertex influence**. An empty expected list can never pass. Any nonexcluded unresolved renderer/hierarchy reference or resolved renderer missing from converted output produces `status=incomplete`, a saved failure report and a nonzero exit. LoD/proxy/shadow/effect omissions are visible as explicit exclusions rather than silently forgotten components.

A matching **Body / Face / Hair string is not a universal requirement**. The audit tests real assembly references. Two actual source examples:

| Actor | Source assembly evidence | Audit result |
| --- | --- | --- |
| Anbi | Separate renderers `Anbi_Body` (15,425 vertices, MAT_Anbi_Body / MAT_Anbi_Body_PlasticPack), `Anbi_Face` (2,214, MAT_Anbi_Face / MAT_Anbi_Eye), `Anbi_Hair` (3,698, MAT_Anbi_Hair). Hair vertices have positive weights on 13 Hair bone paths. | Seven expected renderer components: three exported, four explicitly excluded helpers; missing zero. |
| EllenOnCampus | Six real renderers: Ellen_Face, two weapon components, Body_1 (2,756 vertices), Body_2 (4,673), Body_3 (2,599). No separate Hair renderer exists in this selected serialized actor. Body_2 uses MAT_EllenOnCampus_Body_2 and positive vertex weights on **24 Hair bone paths**, including Ctr_L_HairA_01–03, Ctr_R_HairD_01–03, Ctr_B_HairA/B/C. This is direct source/conversion evidence for hair-related geometry within Body_2, not an assumption from its name. | Eight expected: six exported, HairShadow and LoD3 explicitly excluded; missing zero. |

Actual positive runs:

- Anbi: `.cache/extraction-jobs/zzz-Anbi-default-df98e9e2-9f48-4b05-a91c-a736e56f643f/prepared/export-report.json`.
- Ellen including the common manifest audit: `.cache/extraction-jobs/zzz-Ellen-OnCampus-7d10e458-a78c-4add-8f57-d4a10d8757f1/prepared/`. New package `local-assets/ZZZ-Ellen-OnCampus-components.charpack`, SHA-256 `2f8596bb5b7432c901e4f669572774fb1d6478a650381d71e288775b4fd7df58`.

A real negative run omitted Anbi's SeparateMesh block 747952525.blk while retaining actor, Avatar and CAB map. The audit rejected exactly **Anbi_Body, Anbi_Face and Anbi_Hair** with `renderer_mesh_pointer_unresolved`, saved `.cache/component-audit-negative/anbi-missing-separate/export-report.json`, and did not serialize or package a misleading proxy-only character.

The ZZZ CLI now runs the shared `tools/component_audit.py --input <prepared>` after manifest preparation and before packing. Its source-assembly result is carried into manifest/component-audit.json for the parent UI. Source audit success establishes serialized assembly coverage, not complete runtime attachments, visual shader fidelity or original game physics. Optimized Avatar hierarchy and scope limitations remain recorded as warnings.

## Concurrent native runtime initialization fix

A user Burnice attempt exposed `WinError32` while `native_host()` copied Python into the same host directory that another extraction had loaded. `tools/export-unity.py` now derives a content address from the Python executable, Python DLLs and every copied managed/native vendor file. Hosts live in `.cache/unity-host-v2/<content-hash>/`. Each first initializer copies into its own staging directory, writes a completion manifest, and atomically renames it into place. A competing initializer reuses the winning complete host. Completed hosts are immutable: no loaded executable or DLL is overwritten. Changed runtime bytes produce another host directory. Any staging cleanup is checked to remain inside this specific cache.

Regression evidence:

- Two simultaneous `py -3 tools/export-unity.py --native-probe` processes both returned `nativeFBXLoaded=true`, exit zero, empty stderr, in 649 ms total.
- Burnice and Anbi extractions were launched with overlapping work; both source audit and common manifest audit passed and both packages completed.
- Burnice actual first successful package: `local-assets/ZZZ-Burnice-components.charpack`, SHA-256 `adc3b7120422b3472ff812498a810289311e14d2d5198e949d2baab4c8922aa6`; four actual converted components and seven original animations. Full recipe/log/audit at `.cache/extraction-jobs/zzz-Burnice-default-b14364ef-4ace-4245-8bc1-fcfbf196e213/`.
- Concurrent Anbi package: `local-assets/ZZZ-Anbi-concurrent.charpack`, SHA-256 `9689255ff632fda5d6728be289b24713029294fa4d48bf4914a7b8f749765b2f`; three components and seven original animations; job `.cache/extraction-jobs/zzz-Anbi-default-3b4ac66a-290e-4d00-bc77-80ad79c7a1ac/`.

## Burnice visual corruption: corrected submesh index contract

**The earlier successful Burnice conversion/package hashes above do not establish visual correctness.** Subsequent viewer QA found severe stretched triangles in the face and hair/body. The component audit correctly established that expected components existed, but could not establish that the glTF bridge used their triangle indices correctly. Treat the earlier Burnice component package as visually invalid.

The root cause was in `tools/unity_gltf.py`: upstream `ModelConverter.cs` stores each face index relative to its submesh `firstVertex` and records that offset as `ImportedSubmesh.BaseVertex`. The FBX reference writer (`AnimeStudio.FBXWrapper/FbxExporterContext.cs`, lines 358–360) and upstream GUI both add `BaseVertex` back when addressing a complete mesh vertex buffer. The custom glTF bridge shared the complete position/skin buffers across primitives but omitted that addition. All indices could still be in bounds, so buffer bounds and component-presence checks alone did not catch the semantic error.

The bridge now writes `BaseVertex + localFaceIndex` and rejects any resulting index outside the mesh vertex count. Source expected submesh firstVertex/vertexCount/indexCount and converted BaseVertex/local index ranges are retained in componentAudit for comparison.

Actual Burnice source evidence:

| Mesh | Original submesh bases | Incorrect old ranges | Corrected glTF ranges |
| --- | --- | --- | --- |
| Body_2, 5,796 vertices | 0, 28, 1326 | 0–27 / 0–1297 / 0–4469 | 0–27 / 28–1325 / 1326–5795 |
| Face, 2,443 vertices | 0, 1473, 1959 | 0–1472 / 0–485 / 0–483 | 0–1472 / 1473–1958 / 1959–2442 |

`py -3 tools/test-unity-gltf.py` verifies a nonzero-base primitive selects the correct vertex range and rejects an invalid range. Actual corrected Burnice, Anbi and Ellen source exports also completed with source and common assembly audits passing. These remain separate from viewer approval:

- Burnice: `local-assets/ZZZ-Burnice-topology-fixed.charpack`, SHA-256 `d07a0b706304baf3e5137083de95e051e94b2e21bff751a61a4e624862f28192`; job `zzz-Burnice-default-4b144169-b74b-4b02-803b-d186a93706e3`.
- Anbi regression: `local-assets/ZZZ-Anbi-topology-regression.charpack`, SHA-256 `c087d0b4830671b648e2dda511796db1985451c6e2d42a84cfe7d940398550f5`; job `zzz-Anbi-default-83d49ce9-8acb-47c3-92b8-57c4180e29fa`.
- Ellen regression: `local-assets/ZZZ-Ellen-topology-regression.charpack`, SHA-256 `280250540259758d695e4cce618b7fe397aca25bea429d2de7caac55511e3f9f`; job `zzz-Ellen-OnCampus-ac4b5229-f53c-4fad-be00-dddfb2c68e29`.

Old extraction caches must be invalidated for this bridge change. The parent pipeline is adding an explicit topology preparation version and performing fresh cache extraction plus viewer QA. No original game files or upstream managed loader were modified for this fix.
