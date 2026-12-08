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


static class CueMetadataOperations {
    public static void ReadTables(Request req, DiagnosticFileProvider provider, JsonSerializerOptions json, Action<object> Emit) {
        if (req.TablePackages is not { Count: > 0 } || req.TablePackages.Any(pair => string.IsNullOrWhiteSpace(pair.Key) || string.IsNullOrWhiteSpace(pair.Value)))
            throw new Exception("DATA_TABLE_REQUEST_REQUIRED");
        var tables = new Dictionary<string, object>();
        foreach (var (name, packagePath) in req.TablePackages) {
            if (!provider.TryLoadPackage(packagePath, out var package)) throw new Exception("DATA_TABLE_NOT_FOUND");
            var matches = package.GetExports().OfType<UDataTable>().Take(2).ToArray();
            if (matches.Length == 0) throw new Exception("DATA_TABLE_NOT_FOUND");
            if (matches.Length != 1) throw new Exception("DATA_TABLE_AMBIGUOUS");
            tables.Add(name, matches[0].RowMap.ToDictionary(row => row.Key.Text, row => row.Value.Properties));
        }
        var tableResultFile = Path.Combine(req.Output, "result.json");
        using (var output = File.CreateText(tableResultFile))
            Newtonsoft.Json.JsonSerializer.CreateDefault().Serialize(output, tables);
        Emit(new { status = "completed", resultFile = tableResultFile });
        return;
    }
    public static void MappingNeed(Request req, DiagnosticFileProvider provider, bool catalogOnly, string? catalogVersion, ArchiveDiagnosticReport? archiveDiagnostics, JsonSerializerOptions json, Action<object> Emit) {
        // Evidence for "does this install need a type mapping": the package summary flag PKG_UnversionedProperties.
        // Summaries are read without a mapping; exports are never deserialized here.
        var packagePaths = provider.Files.Keys.Where(p => (p.EndsWith(".uasset", StringComparison.OrdinalIgnoreCase) || p.EndsWith(".umap", StringComparison.OrdinalIgnoreCase)) && !p.StartsWith("Engine/", StringComparison.OrdinalIgnoreCase)).Distinct(StringComparer.OrdinalIgnoreCase).OrderBy(p => p, StringComparer.Ordinal).ToArray();
        var limit = Math.Clamp(req.SampleLimit ?? 64, 1, 512);
        var sample = packagePaths.Length <= limit ? packagePaths : Enumerable.Range(0, limit).Select(i => packagePaths[(int)((long)i * packagePaths.Length / limit)]).ToArray();
        int unversioned = 0, versioned = 0, failed = 0; var failures = new List<object>(); var unversionedExamples = new List<string>(); var versionedExamples = new List<string>();
        foreach (var packagePath in sample) {
            try {
                if (provider.LoadPackage(packagePath) is not CUE4Parse.UE4.Assets.AbstractUePackage package) throw new InvalidDataException("unknown package type");
                if (package.HasFlags(CUE4Parse.UE4.Objects.UObject.EPackageFlags.PKG_UnversionedProperties)) { unversioned++; if (unversionedExamples.Count < 5) unversionedExamples.Add(packagePath); }
                else { versioned++; if (versionedExamples.Count < 5) versionedExamples.Add(packagePath); }
            } catch (CUE4Parse.UE4.Exceptions.MappingException) {
                // Single upstream throw site (AbstractUePackage.CanDeserialize): PKG_UnversionedProperties is set and no mapping was supplied.
                unversioned++; if (unversionedExamples.Count < 5) unversionedExamples.Add(packagePath);
            } catch (Exception failure) when (!WorkerMemoryPolicy.IsPressure(failure)) { failed++; if (failures.Count < 20) failures.Add(new { source = packagePath, errorType = failure.GetType().Name }); }
        }
        // required: at least one package uses unversioned properties. not-required: every sampled package read and none uses them.
        var need = unversioned > 0 ? "required" : versioned > 0 && failed == 0 ? "not-required" : "unknown";
        var needResultFile = Path.Combine(req.Output, "result.json");
        File.WriteAllText(needResultFile, JsonSerializer.Serialize(new { entries = Array.Empty<object>(), mappingNeed = new { need, profile = catalogVersion ?? req.Version, versionVerified = !catalogOnly, mappingSupplied = req.MappingFile != null, packageCandidates = packagePaths.Length, sampled = sample.Length, unversioned, versioned, failed, failures, unversionedExamples, versionedExamples }, archiveDiagnostics }, json));
        Emit(new { stage = "mapping-need", need, sampled = sample.Length, unversioned, versioned, failed });
        Emit(new { status = "completed", resultFile = needResultFile }); return;
    }
}
