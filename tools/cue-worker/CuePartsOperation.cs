using System.Text.Json;
using CUE4Parse.FileProvider;
using CUE4Parse.Encryption.Aes;
using CUE4Parse.UE4.Objects.Core.Misc;
using CUE4Parse.UE4.Objects.Core.Math;
using CUE4Parse.UE4.Assets.Exports;
using CUE4Parse.UE4.Assets.Exports.Engine;
using CUE4Parse.UE4.Assets.Exports.StaticMesh;
using CUE4Parse.UE4.Assets.Exports.Animation;
using CUE4Parse.UE4.Assets.Exports.Material;
using CUE4Parse.UE4.Assets.Exports.Texture;
using CUE4Parse.UE4.Assets.Exports.SkeletalMesh;
using CUE4Parse_Conversion.Dto;
using CUE4Parse.UE4.Versions;
using CUE4Parse.MappingsProvider;
using CUE4Parse.MappingsProvider.Usmap;
using CUE4Parse_Conversion;
using CUE4Parse_Conversion.Options;
using CUE4Parse_Conversion.Animations;
using CUE4Parse_Conversion.Writers.Gltf;


sealed partial class CueOperations {
    void Parts(UObject[] exports,string resultFile) {
            var primary = exports.OfType<USkinnedAsset>().Single(o => o.GetPathName() == req.Object);
            var skeleton = primary.Skeleton?.Load<USkeleton>()?.GetPathName();
            var skeletonObject = primary.Skeleton?.Load<USkeleton>();
            var names = primary.ReferenceSkeleton.FinalRefBoneInfo.Select(b => b.Name.Text).ToHashSet();
            var defaultScope = req.Asset[..(req.Asset.LastIndexOf('/') + 1)].TrimEnd('/');
            defaultScope = defaultScope.Contains('/') ? defaultScope[..(defaultScope.LastIndexOf('/') + 1)] : defaultScope + '/';
            var scope = req.PartScope ?? defaultScope;
            var candidates = new List<object>(); var failures = new List<string>();
            if (req.PartSources?.Any(p => !packages.Contains(p)) == true) throw new Exception("PART_SOURCE_NOT_IN_INDEX");
            var partPackages = req.PartSources?.Length > 0 ? req.PartSources.Distinct() : packages.Where(p => p.StartsWith(scope, StringComparison.OrdinalIgnoreCase));
            foreach (var package in partPackages) {
                try {
                    foreach (var part in provider.LoadPackage(package).GetExports().Where(o => o is USkinnedAsset or UStaticMesh)) {
                        if (part.GetPathName() == primary.GetPathName()) continue;
                        var shared = part is USkinnedAsset skin ? skin.ReferenceSkeleton.FinalRefBoneInfo.Count(b => names.Contains(b.Name.Text)) : 0;
                        candidates.Add(new { id = part.GetPathName(), name = part.Name, source = package, type = part.ExportType, sharedBones = shared, sameSkeleton = skeleton != null && part is USkinnedAsset sk && sk.Skeleton?.Load<USkeleton>()?.GetPathName() == skeleton, assemblyVerified = false });
                    }
                } catch (Exception failure) when(!WorkerMemoryPolicy.IsPressure(failure)) { failures.Add(package); }
            }
            var sockets = primary.Sockets.Concat(skeletonObject?.Sockets ?? []).Select(p => p.Load<USkeletalMeshSocket>()).Where(s => s != null).DistinctBy(s => s!.GetPathName()).Select(s => {
                var t = Gltf.SwapYZ(s!.RelativeLocation * 0.01f); var q = Gltf.SwapYZ(s.RelativeRotation.Quaternion()); var scale = Gltf.SwapYZ(s.RelativeScale);
                return new { id = s.GetPathName(), name = s.SocketName.Text, bone = s.BoneName.Text, translation = new[] { t.X, t.Y, t.Z }, rotation = new[] { q.X, q.Y, q.Z, q.W }, scale = new[] { scale.X, scale.Y, scale.Z } };
            }).ToArray();
            File.WriteAllText(resultFile, JsonSerializer.Serialize(new { entries = candidates, scope, failures, bones = names.Order().ToArray(), sockets, automaticSelection = false }, json));
    }
}
