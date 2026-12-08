using System.Text.Json;
using CUE4Parse.Encryption.Aes;
using CUE4Parse.MappingsProvider.Usmap;
using CUE4Parse.UE4.Assets;
using CUE4Parse.UE4.Assets.Exports.SkeletalMesh;
using CUE4Parse.UE4.Assets.Exports.StaticMesh;
using CUE4Parse.UE4.Objects.Core.Misc;
using CUE4Parse.UE4.Versions;

// Operation 'version-trial': reads the same mesh sample under each candidate engine version and reports
// whether the decoded geometry is self-consistent. A wrong version usually decodes without an exception
// but yields empty or out-of-range geometry, so exceptions alone are not evidence of the right version.
// The main process decides; this worker only measures. No game code runs; installation files are read only.
static class VersionTrial {
    sealed record Sample(string Path, string Kind, int Export);

    public static void Run(Request req, Action<object> emit, JsonSerializerOptions json) {
        var candidates = req.Candidates ?? Array.Empty<string>();
        if (candidates.Length == 0) throw new Exception("VERSION_CANDIDATES_REQUIRED");
        var perKind = Math.Clamp(req.SampleLimit ?? 8, 1, 64);
        var scanLimit = Math.Clamp(req.ScanLimit ?? 4000, 50, 50000);
        var keys = new List<(FGuid Guid, FAesKey Key)>();
        if (req.KeyFile != null) {
            using var keyDoc = JsonDocument.Parse(File.ReadAllText(req.KeyFile));
            foreach (var key in keyDoc.RootElement.EnumerateArray()) keys.Add((new FGuid(key.GetProperty("guid").GetString()!), new FAesKey(key.GetProperty("key").GetString()!)));
        }
        Directory.CreateDirectory(req.Output);
        List<Sample>? sample = null; var scanned = 0; var results = new List<object>();
        foreach (var candidate in candidates) {
            var started = DateTime.UtcNow;
            if (!Enum.TryParse<EGame>(candidate, out var game)) { results.Add(new { version = candidate, state = "invalid-version" }); continue; }
            try {
                using var provider = new DiagnosticFileProvider(req.Root, new VersionContainer(game));
                provider.Initialize(); provider.Mount();
                if (req.MappingFile != null) provider.MappingsContainer = new FileUsmapTypeMappingsProvider(req.MappingFile);
                foreach (var (guid, key) in keys) provider.SubmitKey(guid, key);
                provider.PostMount();
                // The sample is chosen once by export class (never by file name) and reused for every candidate.
                if (sample == null) (sample, scanned) = Select(provider, perKind, scanLimit, req.SamplePackages);
                int skSampled = 0, skOk = 0, smSampled = 0, smOk = 0; var failures = new Dictionary<string, int>();
                foreach (var item in sample) {
                    if (item.Kind == "SkeletalMesh") skSampled++; else smSampled++;
                    try {
                        var package = provider.LoadPackage(item.Path);
                        var obj = package.ExportsLazy[item.Export].Value;
                        var ok = obj switch { USkeletalMesh sk => SkeletalConsistent(sk), UStaticMesh sm => StaticConsistent(sm), _ => false };
                        if (ok) { if (item.Kind == "SkeletalMesh") skOk++; else smOk++; }
                        else failures["inconsistent-geometry"] = failures.GetValueOrDefault("inconsistent-geometry") + 1;
                    } catch (Exception failure) when (!WorkerMemoryPolicy.IsPressure(failure)) {
                        var type = failure.GetType().Name; failures[type] = failures.GetValueOrDefault(type) + 1;
                    }
                }
                var ms = (int)(DateTime.UtcNow - started).TotalMilliseconds;
                results.Add(new { version = candidate, state = "measured", skeletal = new { sampled = skSampled, consistent = skOk }, @static = new { sampled = smSampled, consistent = smOk }, failures, ms });
                emit(new { stage = "version-trial", version = candidate, skeletal = skOk + "/" + skSampled, @static = smOk + "/" + smSampled, ms });
            } catch (Exception failure) when (!WorkerMemoryPolicy.IsPressure(failure)) {
                results.Add(new { version = candidate, state = "unreadable", error = failure.GetType().Name, ms = (int)(DateTime.UtcNow - started).TotalMilliseconds });
                emit(new { stage = "version-trial", version = candidate, state = "unreadable", error = failure.GetType().Name });
            } finally {
                // Each candidate mounts the whole install; release it before the next one so memory does not accumulate.
                GC.Collect(); GC.WaitForPendingFinalizers(); GC.Collect();
            }
        }
        var resultFile = Path.Combine(req.Output, "result.json");
        File.WriteAllText(resultFile, JsonSerializer.Serialize(new { entries = Array.Empty<object>(), versionTrial = new { perKind, scanned, sample = (sample ?? new()).Select(s => new { path = s.Path, kind = s.Kind }), candidates = results } }, json));
        emit(new { status = "completed", resultFile });
    }

    // Uniform stride over the sorted game package list; keeps packages whose export class is SkeletalMesh/StaticMesh.
    static (List<Sample>, int) Select(DiagnosticFileProvider provider, int perKind, int scanLimit, string[]? explicitPackages) {
        var packages = explicitPackages ?? provider.Files.Keys.Where(p => p.EndsWith(".uasset", StringComparison.OrdinalIgnoreCase) && !p.StartsWith("Engine/", StringComparison.OrdinalIgnoreCase)).Distinct(StringComparer.OrdinalIgnoreCase).OrderBy(p => p, StringComparer.Ordinal).ToArray();
        var order = packages.Length <= scanLimit ? packages : Enumerable.Range(0, scanLimit).Select(i => packages[(int)((long)i * packages.Length / scanLimit)]).ToArray();
        var picked = new List<Sample>(); int sk = 0, sm = 0, scanned = 0;
        foreach (var path in order) {
            if (sk >= perKind && sm >= perKind) break;
            scanned++;
            try {
                var package = provider.LoadPackage(path);
                var classes = ExportClasses(package);
                for (var i = 0; i < classes.Length; i++) {
                    if (classes[i] == "SkeletalMesh" && sk < perKind) { picked.Add(new Sample(path, "SkeletalMesh", i)); sk++; break; }
                    if (classes[i] == "StaticMesh" && sm < perKind) { picked.Add(new Sample(path, "StaticMesh", i)); sm++; break; }
                }
            } catch (Exception failure) when (!WorkerMemoryPolicy.IsPressure(failure)) { }
        }
        return (picked, scanned);
    }

    static string?[] ExportClasses(IPackage package) => package switch {
        IoPackage io => io.ExportMap.Select(e => io.ResolveObjectIndex(e.ClassIndex)?.Name.Text).ToArray(),
        Package legacy => legacy.ExportMap.Select(e => legacy.ResolvePackageIndex(e.ClassIndex)?.Name.Text).ToArray(),
        _ => Array.Empty<string?>()
    };

    static bool SkeletalConsistent(USkeletalMesh mesh) {
        var lod = mesh.LODModels?.FirstOrDefault();
        return lod != null && lod.NumVertices > 0 && lod.NumVertices == lod.Sections.Sum(s => (long)s.NumVertices);
    }

    static bool StaticConsistent(UStaticMesh mesh) {
        var lod = mesh.RenderData?.LODs?.FirstOrDefault();
        var verts = lod?.PositionVertexBuffer?.Verts?.Length ?? 0; var indices = lod?.IndexBuffer?.Buffer;
        if (lod == null || verts <= 0 || indices is not { Length: > 0 }) return false;
        if (indices.Max() >= verts) return false;
        return lod.Sections.All(s => s.FirstIndex >= 0 && (long)s.FirstIndex + (long)s.NumTriangles * 3 <= indices.Length && s.MaxVertexIndex < verts);
    }
}
