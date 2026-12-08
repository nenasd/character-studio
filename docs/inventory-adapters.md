# Inventory adapters and source confidence

`desktop/inventory.cjs` is a pure normalization layer. It reads no files, modifies no game installation, runs no extractor, and imports no game engine. The desktop backend supplies an already indexed catalog and retains responsibility for catalog lookup, extraction, caching, assembly and viewer validation.

```js
const { normalizeInventory } = require('./desktop/inventory.cjs');
const inventory = normalizeInventory(rawCatalog, 'hit2'); // or 'zzz'
```

## Common result

The result has `schemaVersion: 1`, `game`, `actors`, `items`, `grades` and `counts`.

| Field | Meaning |
| --- | --- |
| `items[].id` | Stable selection identifier. HIT2 preserves the original appearance/weapon ID; ZZZ uses existing `zzz:character:variant` identity. |
| `items[].category` | `equipment`, `costume`, `class-appearance`, or `skin`. This is a UI inventory category, not proof of an in-game item table classification. |
| `items[].grade` | `{ id, label, verified, source }`. Unknown source mapping remains `{ id: 'unknown', label: '미확인', verified: false }`. |
| `items[].slots` | Candidate semantic slots plus explicit verification/attachment flags. A weapon model is not proof of a working equipment socket. |
| `items[].classification` | Raw class/family/weapon identifiers, original classification confidence, preserved class ordinal and unmapped grade evidence. |
| `items[].actorIds` | Candidate class/body associations for browsing. These do not certify wear conditions or rig compatibility. |
| `items[].sourceBindings` | Source asset references and authoritative raw-catalog locator. |
| `items[].recipe` | Existing backend recipe identity. HIT2 has `game/entry`; ZZZ has `game/character/variant`. |
| `items[].availability` | Separate source-index, preparation and attachment support flags. `preparationSupported` permits an inspection/extraction attempt; it is not a successful-export claim. |
| `items[].availability.readiness` | Current evidence stage, user-facing label, independent resolved/exported/viewer flags and candidate evidence counts. |
| `actors[].baseClassChoice` | Original class/avatar selection with its source confidence. |
| `actors[].skinChoices` | IDs of associated costume/skin candidates. Shared family costumes retain their required base-class choice. |
| `counts` | Total and category/grade/original-kind counts; unverified grade, game classification, slot and in-game selection counts. |

The normalization does not mutate the source catalog. Heavy ZZZ clip/mesh lists and duplicate composition evidence are not copied into the UI inventory. `sourceBindings.bindingRef` for ZZZ, or `sourceBindings.entryId` for HIT2, resolves the full authoritative record. Essential exact actor/Avatar source paths, decimal-string PathIDs, model names, default body/hair and extraction recipe identity remain available. The original catalogs remain unchanged.

## Preparation evidence stages

These stages describe one selected variant and extraction result, not blanket compatibility of an engine or game. A source index cannot skip directly to a successful extraction or viewer claim.

| Stage | Required evidence | What may be shown |
| --- | --- | --- |
| `candidate` | Indexed source references that could describe a model/rig/material/clip assembly. ZZZ attempt support requires actor candidates, Avatar candidates and at least one named Mesh candidate. | `검사 후 추출 시도 가능` when an implemented adapter can attempt resolution; otherwise `추출 후보 정보 또는 지원 부족`. No mesh-prefix requirement. |
| `resolved` | Resolver has read the selected source packages and linked exact actor/Avatar, concrete meshes, bone palette/bind poses and required dependency locators. Log ambiguity or missing components instead of guessing. | Source composition resolved, with its evidence/report. No successful export implied. |
| `exported` | Exporter produced validated output containing actual body meshes, skins/bones, materials/textures and requested original clips. Structural, bind and quality checks reference this output. | Export completed, with artifact/report paths and known limitations. No successful viewer rendering implied. |
| `viewer-verified` | That exact output has been loaded in the viewer; body/face/hair, rest and animated skinning, textures and requested motions were checked with recorded evidence. | Viewer verification for this artifact and tested functions only. Original game shader, physical simulation or in-game selectability still require separate evidence. |

`desktop/inventory.cjs` emits **candidate stage only**. Its `readiness.resolved`, `readiness.exported`, `readiness.viewerVerified` and `availability.inGameCompatibleVerified` are all `false`, including records with a historical `verifiedRecipe`. Downstream resolver/exporter/viewer reports own later stages and must not promote them solely because a filename matched. A missing actor, Avatar or Mesh keeps ZZZ `preparationSupported=false`; a historical recipe alone cannot supply the missing source evidence.

`inGameSelectableVerified` concerns the original game's selection rules; it is independent from exported/viewer compatibility. Likewise, locating a weapon mesh does not validate an attachment socket. These facts must remain separate even if a future adapter reports a verified viewer artifact.

## Current adapters

### HIT2

- 383 ordinary plus six special class appearances remain **389 `class-appearance` items**. They are never renamed as equipment.
- 64 source `skin-appearance` entries become `costume` candidates.
- 407 source `weapon-model` entries become `equipment` candidates with the original IDs. Their class code uses `canonicalClassCode`, retaining raw `weaponCode` too.
- Weapon preparation/attachment remains unsupported in this inventory layer until the backend implements and validates its model/socket assembly. Indexed does not mean equippable.
- All **860** current source items have grade `unknown`, because no verified source rarity mapping has been supplied.

The requested HIT2 folder skeleton contains **일반 / 고급 / 희귀 / 영웅 / 신성 / 미확인**. These display folders are explicitly marked `user-requested-display-folder`, not official rank mappings. Missing intermediate grades are not invented. A future verified game profile can supply its own labels/order. This skeleton is not applied to ZZZ, Odin or another MMO.

Blueprint names such as `HF_Bow_Grade3_...` establish a literal internal **class ordinal** only. `classification.separateClassGrade` preserves raw values, source Blueprint paths and `rarityMappingVerified: false`. A model variant `001`, `003`, or an internal `Grade3` must never be interpreted as 일반/희귀/영웅 without a separate authoritative mapping.

A HIT2 costume has one original item ID and candidate actor associations for its family. `recipe.requiresClassChoice` and `baseClassChoices` preserve the need to choose a class before selecting class animation families. The backend may create a derived selection ID for the class/motion option, while retaining the original `recipe.entry`.

### ZZZ

The 69 indexed internal identity groups and 109 variants use the same common inventory with category `skin`. `originalKind` and `classification.internalForm/defaultAppearance` preserve whether a record is a default model, outfit candidate or story/internal form. The category does not certify a purchasable/user-selectable skin. Source and variant IDs, original actor/Avatar references and exact preparation recipe are preserved. In-game skin selectability remains unverified for the current source map.

Both `SeparateMesh_*` and ordinary names such as `NangongYu_Body` can be candidates. A `SeparateMesh` prefix is preserved as a source naming hint, never used as a mandatory preparation gate. The candidate check does not prove that a plain Mesh belongs to the selected actor, that its rig/bind palette resolves, or that the exporter handles its serialized layout; the resolver must establish those facts during the attempt.

ZZZ receives only the `unknown` grade folder unless a separate verified ZZZ grade profile is supplied. HIT2 rarity vocabulary is not copied across engines or games.

## Adding verified rarity evidence

The adapter accepts either an explicitly verified per-item `grade` with a source reference, or a verified catalog-level profile:

```json
{
  "gradeProfile": {
    "verified": true,
    "source": { "table": "ActualLocalItemGradeTable", "evidence": "verified row mapping" },
    "grades": [ { "id": "source-rank-id", "label": "Original game label" } ],
    "mapping": { "actual-raw-value": "source-rank-id" }
  }
}
```

An unverified profile, raw numeric rarity code, guessed name or missing evidence leaves the item in `unknown`; the raw value is retained in source/classification fields. Different games can use different identifiers, labels and ordering. The UI should use the returned `grades` array rather than a global rarity enumeration.

## Future Odin or other MMO adapter contract

**Odin extraction and inventory normalization are not implemented.** Calling `normalizeInventory(catalog, 'odin')` returns `UNSUPPORTED_INVENTORY_ADAPTER`. No installed-folder detector, model converter, costume mapper or equipment socket support is implied by this document.

A new adapter should produce this same contract using its own read-only source index. It must supply:

1. Stable original actor/item IDs and exact source locators, retaining safe string representations of large IDs.
2. Separate base-class, equipment slot, costume and skin classifications with explicit evidence/confidence.
3. Its own verified rarity profile if available; otherwise `unknown`, with original raw values retained.
4. A backend preparation recipe and honest independent availability flags for indexing, model conversion and attachment.
5. Component-reference audit and visual/motion verification at extraction time. Inventory normalization is not a substitute for assembly/visual QA.

`validateInventoryContract()` permits a contract-only test fixture with `game.adapterImplemented: false`. This validates the shared data shape without registering a real adapter. The test uses the neutral ID `fixture-mmo`; it does not report Odin support.

## Validation

Run `node --test tests/inventory.test.cjs`.

Seven tests cover structural class-versus-equipment separation, preserving numeric model/class ordinals without rarity guessing, verified versus unverified grade mappings, ZZZ string PathID preservation and unsafe numeric rejection, plain Mesh candidate preparation without false viewer verification, future-adapter fixture validation with unsupported Odin behavior, and complete normalization of both actual source catalogs. The current source indices normalize to 860 HIT2 items and 109 ZZZ variants with every unmapped grade still in `unknown`.
