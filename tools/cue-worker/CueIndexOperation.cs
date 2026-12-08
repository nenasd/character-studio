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
    public void Index(string resultFile, bool catalogOnly, string? catalogVersion, ArchiveDiagnosticReport? archiveDiagnostics) {
        var registryCatalog=new RegistryClassCatalog();var classes=registryCatalog.Classes; var registryFailures = new List<string>();
        var packagePaths = new RegistryPackagePaths(packages);var registryDiagnostics=new List<object>();
        foreach (var file in provider.Files.Keys.Where(p => !catalogOnly && p.EndsWith("AssetRegistry.bin", StringComparison.OrdinalIgnoreCase)).Distinct(StringComparer.OrdinalIgnoreCase)) {
          if(!provider.Files.TryGetValues(file,out var copies))continue;
          foreach(var (copy,priority) in copies.Select((copy,priority)=>(copy,priority))) {
            var container=copy is CUE4Parse.UE4.VirtualFileSystem.VfsEntry vfs?Path.GetRelativePath(req.Root,vfs.Vfs.Path).Replace('\\','/'):(string?)null;
            try {
                using var reader = copy.CreateReader();
                var copyClasses=new Dictionary<string,HashSet<string>>(StringComparer.OrdinalIgnoreCase);
                var assets=0; var matched=0;
                foreach (var asset in RegistryReader.Assets(reader)) {
                    assets++;
                    var source = packagePaths.Resolve(asset.PackageName.Text,file,provider.FixPath(asset.PackageName.Text + ".uasset")); if (source==null) continue;
                    matched++;
                    if (!copyClasses.ContainsKey(source)) copyClasses[source] = new(); copyClasses[source].Add(asset.AssetClass.Text);
                }
                var added=registryCatalog.Merge(copyClasses);
                registryDiagnostics.Add(new{source=file,container,priority,assets,matched,unmatched=assets-matched,addedPackages=added});
                Emit(new{stage="registry-classification",source=file,container,priority,assets,matched,unmatched=assets-matched,addedPackages=added});
            } catch (Exception failure) when(!WorkerMemoryPolicy.IsPressure(failure)) { registryFailures.Add(file+" @ "+container); }
          }
        }
        string Kind(string p) => classes.TryGetValue(p, out var types) ? types.Contains("SkeletalMesh") ? "SkeletalMesh" : types.Contains("StaticMesh") ? "StaticMesh" : types.First() : "unclassified";
        var appearances=catalogOnly?(Entries:Array.Empty<SourceAppearance>(),Failures:Array.Empty<object>()):SourceAppearances.Collect(provider,packages,Kind,Emit);
        // Additive: construction-script recipes only for Blueprints the table path did not cover.
        var recipes=catalogOnly?(Entries:Array.Empty<SourceAppearance>(),Failures:Array.Empty<object>()):SourceRecipes.Collect(provider,packages,Kind,appearances.Entries.Select(e=>e.Source).ToHashSet(StringComparer.OrdinalIgnoreCase),Emit);
        // Additive: table row -> row-name foreign keys -> rows of other mesh tables.
        var tableLinks=catalogOnly?(Entries:Array.Empty<SourceAppearance>(),Failures:Array.Empty<object>()):SourceTableLinks.Collect(provider,packages,Kind,Emit);
        File.WriteAllText(resultFile, JsonSerializer.Serialize(new { appearanceEntries=appearances.Entries.Concat(recipes.Entries).Concat(tableLinks.Entries).ToArray(),appearanceFailures=appearances.Failures,recipeFailures=recipes.Failures,tableLinkFailures=tableLinks.Failures, backend = "cue4parse", archiveDiagnostics, catalogOnly, catalogProfile = catalogVersion, versionVerified = false, versionPolicy = catalogOnly ? "container-directory-only; baseline parser is not engine version detection" : "selected-engine-version", unloadedArchives = provider.UnloadedVfs.Count, classifiedPackages = classes.Count, registryFailures,registryDiagnostics, entries = packages.Select(p => new { id = p, name = Path.GetFileNameWithoutExtension(p), source = p, type = "Package", kind = Kind(p), stage = "indexed" }), warnings = new[] { "Package entries require inspection; character identity and assembly are not verified.", $"Unread archives: {provider.UnloadedVfs.Count}" } }, json));

    }
}
