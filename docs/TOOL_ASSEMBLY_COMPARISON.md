# Existing tool comparison: modular character assembly

Reviewed 2026-10-29 from public upstream source. This is source analysis, not a reproduced Odin import test. Ghidra was not installed.

## UE Viewer / UModel

Revision: a0bfb468d42be831b126632fd8a0ae6b3614f981.

- The official FAQ documents Ctrl+T tagging of head/torso/etc, including animation of the combined display.
- `CSkelMeshViewer::TagMesh` creates a separate `CSkelMeshInstance`, calls `SetMesh` with that part, and attaches an animation. This inspected path does not collapse all parts onto one body's bind skeleton.
- `CSkelMeshInstance::SetMesh` derives each mesh's reference coordinates from its own bone reference pose and stores inverse reference coordinates. This provides a concrete alternative to rejecting every cross-part reference-pose difference.
- This viewer operation does not establish original-game recipe legality.

Sources:
- https://www.gildor.org/projects/umodel/faq
- https://github.com/gildor2/UEViewer/blob/a0bfb468d42be831b126632fd8a0ae6b3614f981/Viewers/SkelMeshViewer.cpp
- https://github.com/gildor2/UEViewer/blob/a0bfb468d42be831b126632fd8a0ae6b3614f981/MeshInstance/SkelMeshInstance.cpp

## FModel

Revision: 05cfbdd1648afe2928109b70ab63880a4bc8f7b4.

- `SkeletalModel` constructs `Skeleton` from the individual mesh's `ReferenceSkeleton`.
- `Skeleton.Animate` maps animation bones by case-insensitive name; the reference pose supplies initial/default transform values before tracks are sampled.
- In the inspected path there is no cross-part bind-pose equality gate corresponding to Character Studio's current merge gate. This observation concerns these classes, not every FModel import path.
- `Skeleton.Merge` also exists and appends previously unknown names, but the `SkeletalModel` call to merge the USkeleton reference skeleton is commented out. Do not present that method as the active universal assembly solution.

Sources:
- https://github.com/4sval/FModel/blob/05cfbdd1648afe2928109b70ab63880a4bc8f7b4/FModel/Views/Snooper/Models/SkeletalModel.cs
- https://github.com/4sval/FModel/blob/05cfbdd1648afe2928109b70ab63880a4bc8f7b4/FModel/Views/Snooper/Animations/Skeleton.cs

## FortnitePorting

Revision: bd5db27a02cbefb8c401b417bb7ecc1d55db2029.

`ExportContext.CharacterPart` reads actual game properties including SkeletalMesh, CharacterPartType, GenderPermitted, MaterialOverrides and AdditionalData. Type-specific branches export head pose/morph metadata, hat/charm sockets and master skeletal mesh references. This is explicit game-schema support rather than a universal bone-name-only character assembler. The source also contains specific fallbacks; its existence is not evidence that every game needs a new binary decompilation step.

Source:
- https://github.com/h4lfheart/FortnitePorting/blob/bd5db27a02cbefb8c401b417bb7ecc1d55db2029/src/FortnitePorting.Exporting/Context/ExportContext.Fortnite.cs

## Engine reference

UE4.27 documents Master Pose, Copy Pose From Mesh, and Skeletal Mesh Merge as different approaches. Master Pose requires a matching subset hierarchy and restricts child animation/physics. Copy Pose matches bones while retaining reference poses for unmatched bones and can support additional animation. These methods have different semantics. No generic method name proves Odin's custom merge component uses one of them unchanged.

https://dev.epicgames.com/documentation/en-us/unreal-engine/working-with-modular-characters?application_version=4.27

## Implication for Character Studio

Keep preview capability, safe structural mapping and original-game recipe validation as separate results. A single merged-skeleton import path creates a bind-pose conflict that a per-mesh-skin viewer path need not share. Before native decompilation, compare an Odin per-part preview against UModel/FModel's applicable rendering approach, preserving each part's bind data and mapping animation in a defined way. This may improve preview without proving the original recipe or exact game appearance.

Unknown game legality must remain visible and must not be converted into verified compatibility simply because rendering succeeds. Automatic original appearance selection still requires original references or a game adapter. Native component analysis remains useful for unresolved selection restrictions, merge precedence, customization offsets and dynamics; it is not a prerequisite for every basic modular preview.
