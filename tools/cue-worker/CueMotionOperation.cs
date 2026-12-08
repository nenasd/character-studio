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
    MotionExport ExportMotions(USkinnedAsset? mesh) {
            var motions = new List<string>();
            var failures = new List<object>();
            var additive = new List<string>();
            var skeleton = mesh?.Skeleton?.Load<USkeleton>();
            var skeletonPath = skeleton?.GetPathName();
            if (skeleton != null && req.IncludeMotions != false) {
                using var packageReads=provider.BeginIndexedReads();
                Emit(new {stage="motion-file-index",files=provider.IndexedReadCount,policy="existing-priority-and-same-archive-payloads"});
                var allowed = req.AnimationPackages?.ToHashSet(StringComparer.OrdinalIgnoreCase);
                var candidates = packages.Where(p => (allowed == null || allowed.Contains(p)) && p.StartsWith(req.AnimationScope ?? "", StringComparison.OrdinalIgnoreCase)).Distinct(StringComparer.OrdinalIgnoreCase).ToArray();
                Emit(new { stage="motion-search-plan", mode=req.MotionSearchMode??"full", candidates=candidates.Length, totalPackages=packages.Length, motionLimit=(int?)null });
                var exportAudit=new MotionPackageExports.Audit();
                int count = 0;
                foreach (var package in candidates) {
                    if (++count % 100 == 0) Emit(new { stage = "resolve-motions", completed = count, total = candidates.Length });
                    try {
                        foreach (var anim in MotionPackageExports.Sequences(provider,package,exportAudit)) {
                            if ((anim.Skeleton?.ResolvedObject?.GetPathName()??anim.Skeleton?.Load<USkeleton>()?.GetPathName()) != skeletonPath) continue;
                            var set = anim.ConvertAnims();
                            foreach (var sequence in set.Sequences) {
                                if (sequence.IsAdditive) { additive.Add(anim.GetPathName()); continue; }
                                if (sequence.NumFrames < 1 || !float.IsFinite(sequence.FramesPerSecond) || sequence.FramesPerSecond <= 0) throw new Exception("INVALID_CLIP_TIMING");
                                IEnumerable<object> Tracks(){
                                for (int b = 0; b < set.Skeleton.BoneCount; b++) {
                                    var bind = set.Skeleton.ReferenceSkeleton.FinalRefBonePose[b];
                                    var translations = new List<float[]>(); var rotations = new List<float[]>(); var scales = new List<float[]>();
                                    for (int f = 0; f < sequence.NumFrames; f++) {
                                        FQuat q = bind.Rotation; FVector p = bind.Translation; FVector s = bind.Scale3D;
                                        sequence.Tracks[b].GetBoneTransform(f, sequence.NumFrames, ref q, ref p, ref s);
                                        var gp = Gltf.SwapYZ(p * 0.01f); var gq = Gltf.SwapYZ(q); var gs = Gltf.SwapYZ(s);
                                        translations.Add([gp.X, gp.Y, gp.Z]); rotations.Add([gq.X, gq.Y, gq.Z, gq.W]); scales.Add([gs.X, gs.Y, gs.Z]);
                                    }
                                    yield return new { bone = set.Skeleton.ReferenceSkeleton.FinalRefBoneInfo[b].Name.Text, translations, rotations, scales };
                                }
                                }
                                var file = Path.Combine(req.Output, $"motion-{motions.Count:D6}.json");
                                MotionSequenceWriter.Write(file,new { name = sequence.Name, source = anim.GetPathName(), skeleton = skeletonPath, frames = sequence.NumFrames, fps = sequence.FramesPerSecond },Tracks(),json);
                                motions.Add(file);
                            }
                        }
                    } catch (Exception failure) when(!WorkerMemoryPolicy.IsPressure(failure)) { failures.Add(new { source = package, code = "PACKAGE_OR_MOTION_DECODE_FAILED" }); }
                }
                Emit(new {stage="motion-export-selection",exportAudit.Packages,exportAudit.Exports,exportAudit.SkippedNonSequence,exportAudit.SequenceCandidates,exportAudit.UnknownFallbacks,exportAudit.MetadataFallbacks,exportAudit.HeaderSkippedPackages,exportAudit.HeaderExaminedExports,exportAudit.HeaderProbeFallbacks});
            }
            return new MotionExport(motions,failures,additive,skeletonPath);
    }
}

sealed partial class CueOperations {
    void Motions(UObject[] exports,string resultFile) {
            var mesh=exports.Single(o=>o.GetPathName()==req.Object&&o is USkinnedAsset) as USkinnedAsset;
            var motionExport=ExportMotions(mesh);
            File.WriteAllText(resultFile,JsonSerializer.Serialize(new{backend="cue4parse",motions=motionExport.Motions,failures=motionExport.Failures,additiveUnsupported=motionExport.Additive,skeleton=motionExport.Skeleton,source=mesh!.GetPathName(),binding="same-source-skeleton",ownershipVerified=false},json));
    }
}
