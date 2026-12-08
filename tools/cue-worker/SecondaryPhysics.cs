using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using CUE4Parse.FileProvider;
using CUE4Parse.UE4.Assets.Exports;
using CUE4Parse.UE4.Assets.Exports.Engine;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

// Runtime secondary-bone physics evidence (optional, never fails an export).
// Structural rules only: AnimBlueprint packages come from the index's class
// classification, a blueprint applies to a mesh when its TargetSkeleton equals the
// mesh skeleton, and a KawaiiPhysics-family node is accepted only when its settings
// (a referenced settings asset, or the node's own serialized settings) have the
// expected chain structure. No game, character or bone-name rules.
// Usage evidence (which blueprint the game binds) comes only from engine-standard
// references: the mesh's PostProcessAnimBlueprint, and a Character blueprint's
// default CharacterMesh0.AnimClass found through the cooked asset-registry referencers.
static class SecondaryPhysics {
    static string PackageOf(string? path) {
        if (string.IsNullOrEmpty(path)) return "";
        var p = path.Replace('\\', '/');
        var dot = p.LastIndexOf('.'); var slash = p.LastIndexOf('/');
        if (dot > slash) p = p[..dot];
        return p.EndsWith(".uasset", StringComparison.OrdinalIgnoreCase) ? p[..^7] : p;
    }

    static string[] AnimBlueprintPackages(string indexFile) {
        using var stream = File.OpenRead(indexFile);
        using var doc = JsonDocument.Parse(stream);
        if (!doc.RootElement.TryGetProperty("entries", out var entries)) return [];
        return entries.EnumerateArray()
            .Where(e => e.TryGetProperty("kind", out var k) && k.GetString() == "AnimBlueprint" && e.TryGetProperty("source", out _))
            .Select(e => e.GetProperty("source").GetString()!).Distinct(StringComparer.OrdinalIgnoreCase).ToArray();
    }

    static readonly string[] InlineCurveFields = ["DampingCurve", "WorldDampingLocationCurve", "WorldDampingRotationCurve", "StiffnessCurve", "RadiusCurve", "LimitAngleCurve"];

    // Older KawaiiPhysics nodes serialize one chain's settings on the node itself.
    // Map them onto the settings-asset chain shape the viewer already reads; anything
    // the viewer cannot represent (distance curves) rejects the node instead of being dropped.
    public static (JObject? Chain, string? Reason) InlineChain(JObject node) {
        if (node["RootBone"]?["BoneName"]?.Type != JTokenType.String || node["PhysicsSettings"] is not JObject s || s["Damping"] == null || s["Stiffness"] == null) return (null, "inline-structure-mismatch");
        if (InlineCurveFields.Any(f => node[f] != null && node[f]!.Type != JTokenType.Null)) return (null, "inline-curves-not-supported");
        var general = new JObject();
        foreach (var key in new[] { "Damping", "Stiffness", "Radius", "LimitAngle", "WorldDampingLocation", "WorldDampingRotation" }) if (s[key] != null) general[key] = s[key]!.DeepClone();
        var advanced = new JObject();
        foreach (var key in new[] { "DummyBoneLength", "SphericalLimits", "CapsuleLimits", "PlanarLimits", "PlanarConstraint", "Gravity", "bEnableWind", "WindScale" }) if (node[key] != null) advanced[key] = node[key]!.DeepClone();
        if (node["OverrideTargetFramerate"]?.Type == JTokenType.Boolean && node["OverrideTargetFramerate"]!.Value<bool>() && node["TargetFramerate"] != null) advanced["TargetFramerate"] = node["TargetFramerate"]!.DeepClone();
        // No BoneForwardAxis is serialized on these nodes; the viewer's default (X_Positive) is
        // recorded as an unserialized default, not as a source value.
        return (new JObject { ["ModifyTarget"] = new JObject { ["RootBone"] = node["RootBone"]!.DeepClone(), ["ExcludeBones"] = node["ExcludeBones"]?.DeepClone() ?? new JArray() }, ["General"] = general, ["Advanced"] = advanced }, null);
    }

    static string Hash(string text) => Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(text))).ToLowerInvariant();

    // assignedAnimClasses (optional): mesh object path -> the anim class the source data assigns to that mesh (e.g. a
    // costume table's per-part AnimClass). The game runs that class on the mesh even when it was authored for another
    // skeleton (bones are matched by name), so its package is read too and applied to that mesh only; a chain whose root
    // bone the mesh does not have is skipped as a skeleton mismatch.
    public static object Collect(IFileProvider provider, string? indexFile, string[]? animBlueprintPackages, IEnumerable<(UObject Mesh, string Source)> meshes, Action<object> emit, string[]? blueprintPackages = null, IReadOnlyDictionary<string, string>? assignedAnimClasses = null) {
        var skipped = new List<object>(); var physics = new List<object>();
        try {
            // Candidates come from the app's index classification (explicit list) or an index result file.
            if (animBlueprintPackages is null && (string.IsNullOrEmpty(indexFile) || !File.Exists(indexFile))) return new { version = 1, status = "index-unavailable", physics, skipped };
            var bySkeleton = new Dictionary<string, List<string>>(StringComparer.OrdinalIgnoreCase);
            var postProcess = new List<object>();
            var meshBones = new Dictionary<string, HashSet<string>>(StringComparer.Ordinal); var meshSkeleton = new Dictionary<string, string>(StringComparer.Ordinal);
            foreach (var (mesh, source) in meshes) {
                if (mesh is not USkinnedAsset skinned) continue;
                var skeleton = PackageOf(skinned.Skeleton.ResolvedObject?.GetPathName());
                meshBones[source] = skinned.ReferenceSkeleton.FinalRefBoneInfo.Select(b => b.Name.Text).ToHashSet(StringComparer.OrdinalIgnoreCase); meshSkeleton[source] = skeleton;
                if (skeleton.Length == 0) continue;
                if (!bySkeleton.TryGetValue(skeleton, out var list)) bySkeleton[skeleton] = list = new();
                list.Add(source);
                var post = mesh.Properties.FirstOrDefault(p => p.Name.Text == "PostProcessAnimBlueprint")?.Tag;
                var postPath = post == null ? null : JToken.Parse(JsonConvert.SerializeObject(post))?["ObjectPath"]?.ToString();
                if (!string.IsNullOrEmpty(postPath)) postProcess.Add(new { meshSource = source, animBlueprint = PackageOf(postPath) });
            }
            if (bySkeleton.Count == 0) return new { version = 1, status = "no-skinned-meshes", physics, skipped };
            var candidates = animBlueprintPackages ?? AnimBlueprintPackages(indexFile!); var examined = 0;
            // Assigned classes: package -> meshes it is assigned to (only meshes of this export).
            var assigned = new Dictionary<string, List<string>>(StringComparer.OrdinalIgnoreCase);
            foreach (var (meshSource, animClass) in assignedAnimClasses ?? new Dictionary<string, string>()) {
                if (!meshBones.ContainsKey(meshSource) || string.IsNullOrEmpty(animClass)) continue;
                var package = PackageOf(animClass); if (!assigned.TryGetValue(package, out var list)) assigned[package] = list = new(); list.Add(meshSource);
            }
            var assignedFiles = assigned.Keys.Where(p => !candidates.Any(c => string.Equals(PackageOf(c), p, StringComparison.OrdinalIgnoreCase) || PackageOf(c).EndsWith(p.Replace("/Game/", "/Content/"), StringComparison.OrdinalIgnoreCase))).Select(p => p + ".uasset").ToArray();
            candidates = candidates.Concat(assignedFiles).ToArray();
            var matched = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase); // package file -> generated class name
            var rootSettings = new Dictionary<string, HashSet<string>>(StringComparer.Ordinal); // skeleton|root -> distinct chain settings
            void Track(string skeleton, JToken chain) { var key = skeleton + "|" + chain["ModifyTarget"]?["RootBone"]?["BoneName"]; if (!rootSettings.TryGetValue(key, out var set)) rootSettings[key] = set = new(StringComparer.Ordinal); set.Add(chain.ToString(Formatting.None)); }
            foreach (var package in candidates) {
                examined++;
                try {
                    if (!provider.TryLoadPackage(package, out var pkg)) { skipped.Add(new { package, reason = "package-unreadable" }); continue; }
                    var exports = pkg.GetExports().ToArray();
                    var cls = exports.FirstOrDefault(o => o.ExportType == "AnimBlueprintGeneratedClass");
                    if (cls is null) continue;
                    var target = cls.Properties.FirstOrDefault(p => p.Name.Text == "TargetSkeleton");
                    if (target?.Tag is null) continue;
                    var targetPath = JObject.Parse(JsonConvert.SerializeObject(target.Tag))?["ObjectPath"]?.ToString();
                    var skeleton = PackageOf(targetPath);
                    // An assigned class for a mesh of another skeleton applies to that mesh only.
                    var classPackage = PackageOf(cls.GetPathName());
                    var otherSkeleton = false;
                    if (!bySkeleton.TryGetValue(skeleton, out var meshSources)) {
                        if (!assigned.TryGetValue(classPackage, out var assignedMeshes)) continue;
                        meshSources = assignedMeshes.Where(m => !string.Equals(meshSkeleton[m], skeleton, StringComparison.OrdinalIgnoreCase)).ToList(); otherSkeleton = true;
                        if (meshSources.Count == 0) continue;
                    }
                    // Chains whose root bone none of the target meshes has are a skeleton mismatch for an other-skeleton class.
                    bool RootOnMeshes(JToken chain) { var root = chain["ModifyTarget"]?["RootBone"]?["BoneName"]?.ToString(); return root != null && meshSources.All(m => meshBones[m].Contains(root)); }
                    var cdo = exports.FirstOrDefault(o => o.Name.StartsWith("Default__", StringComparison.Ordinal) && o.ExportType == cls.Name);
                    if (cdo is null) { skipped.Add(new { package, reason = "class-default-object-missing" }); continue; }
                    // A layer implementation implements an anim-layer interface and hosts no linked layer itself: it is what a
                    // host blueprint links at runtime (e.g. a breast layer), not another costume's own blueprint.
                    var hostsLinkedLayers = cdo.Properties.Any(p => p.TagData?.StructType?.Contains("LinkedAnimLayer", StringComparison.Ordinal) == true);
                    var layerImplementation = !hostsLinkedLayers && pkg.NameMap.Any(n => n.Name == "ImplementedInterfaces");
                    foreach (var node in cdo.Properties.Where(p => p.TagData?.StructType?.EndsWith("KawaiiPhysics", StringComparison.Ordinal) == true)) {
                        var nodeJson = JObject.Parse(JsonConvert.SerializeObject(node.Tag));
                        var dataPath = nodeJson["Data"]?["ObjectPath"]?.ToString();
                        if (string.IsNullOrEmpty(dataPath)) {
                            var (chain, reason) = InlineChain(nodeJson);
                            if (chain == null) { skipped.Add(new { package, node = node.Name.Text, reason }); continue; }
                            if (otherSkeleton && !RootOnMeshes(chain)) { skipped.Add(new { package, node = node.Name.Text, reason = "assigned-anim-class-bone-mismatch", root = chain["ModifyTarget"]?["RootBone"]?["BoneName"]?.ToString() }); continue; }
                            var text = chain.ToString(Formatting.None);
                            physics.Add(new {
                                model = "kawaii-physics-chain", nodeType = node.TagData!.StructType, nodeName = node.Name.Text,
                                animBlueprint = PackageOf(cls.GetPathName()), targetSkeleton = skeleton, dataAsset = (string?)null,
                                settingsSource = "inline-node", settingsSha256 = Hash(text), boneForwardAxis = "unserialized-default", meshSources, assignedOtherSkeleton = otherSkeleton, layerImplementation,
                                alpha = nodeJson["Alpha"]?.ToObject<double?>(), lodThreshold = nodeJson["LODThreshold"]?.ToObject<int?>(),
                                chains = JsonDocument.Parse("[" + text + "]").RootElement
                            });
                            matched[package] = cls.Name; Track(skeleton, chain);
                            continue;
                        }
                        var dataPackage = PackageOf(dataPath) + ".uasset";
                        if (!provider.TryLoadPackage(dataPackage, out var dataPkg)) { skipped.Add(new { package, dataPackage, reason = "settings-unreadable" }); continue; }
                        var dataObject = dataPkg.GetExports().FirstOrDefault(o => o.Properties.Any(p => p.Name.Text == "Properties"));
                        var chainsTag = dataObject?.Properties.First(p => p.Name.Text == "Properties").Tag;
                        if (chainsTag is null) { skipped.Add(new { package, dataPackage, reason = "settings-structure-mismatch" }); continue; }
                        var chains = JToken.Parse(JsonConvert.SerializeObject(chainsTag)) as JArray;
                        var accepted = chains?.All(c => c?["ModifyTarget"]?["RootBone"]?["BoneName"] != null && c?["General"]?["Damping"] != null && c?["General"]?["Stiffness"] != null) == true;
                        if (!accepted || chains!.Count == 0) { skipped.Add(new { package, dataPackage, reason = "settings-structure-mismatch" }); continue; }
                        if (otherSkeleton) {
                            foreach (var c in chains.Where(c => !RootOnMeshes(c)).ToArray()) skipped.Add(new { package, dataPackage, reason = "assigned-anim-class-bone-mismatch", root = c["ModifyTarget"]?["RootBone"]?["BoneName"]?.ToString() });
                            chains = new JArray(chains.Where(RootOnMeshes)); if (chains.Count == 0) continue;
                        }
                        physics.Add(new {
                            model = "kawaii-physics-chain", nodeType = node.TagData!.StructType, nodeName = node.Name.Text,
                            animBlueprint = PackageOf(cls.GetPathName()), targetSkeleton = skeleton, dataAsset = PackageOf(dataPath),
                            settingsSource = "settings-asset", dataClass = dataObject!.ExportType, meshSources, assignedOtherSkeleton = otherSkeleton, layerImplementation,
                            alpha = nodeJson["Alpha"]?.ToObject<double?>(), lodThreshold = nodeJson["LODThreshold"]?.ToObject<int?>(),
                            chains = JsonDocument.Parse(chains.ToString(Formatting.None)).RootElement
                        });
                        matched[package] = cls.Name; foreach (var c in chains) Track(skeleton, c);
                    }
                } catch (Exception failure) when (!WorkerMemoryPolicy.IsPressure(failure)) { skipped.Add(new { package, reason = "read-failed", detail = failure.GetType().Name }); }
            }
            // Usage evidence is only needed when one root bone receives differing settings.
            object usage = rootSettings.Values.Any(v => v.Count > 1) ? Usage(provider, matched, blueprintPackages, emit) : new { state = "not-needed" };
            emit(new { stage = "secondary-physics", animBlueprints = candidates.Length, examined, matched = physics.Count, skipped = skipped.Count });
            return new { version = 1, status = physics.Count > 0 ? "found" : "none", animBlueprintsExamined = examined, assignedAnimClasses = assignedAnimClasses ?? new Dictionary<string, string>(), physics, skipped, usage = new { postProcessAnimBlueprints = postProcess, actors = usage } };
        } catch (Exception failure) when (!WorkerMemoryPolicy.IsPressure(failure)) {
            return new { version = 1, status = "error", detail = failure.GetType().Name, physics = new List<object>(), skipped };
        }
    }

    const int MaxReferencers = 128;
    static readonly TimeSpan ScanBudget = TimeSpan.FromSeconds(180);

    // CharacterMesh0 is ACharacter's engine-defined mesh component name; AnimClass on that
    // default subobject is the blueprint the game instantiates for that character class.
    static object Usage(IFileProvider provider, Dictionary<string, string> animBlueprints, string[]? blueprintPackages, Action<object> emit) {
        var registries = provider.Files.Keys.Where(p => p.EndsWith("AssetRegistry.bin", StringComparison.OrdinalIgnoreCase)).Distinct(StringComparer.OrdinalIgnoreCase).ToArray();
        if (registries.Length == 0 && blueprintPackages is null) return new { state = "registry-unavailable" };
        var referencers = new Dictionary<string, HashSet<string>>(StringComparer.OrdinalIgnoreCase);
        var dependencyNodes = 0; var failures = new List<string>();
        var shortNames = animBlueprints.Keys.GroupBy(p => "/" + Path.GetFileNameWithoutExtension(p), StringComparer.OrdinalIgnoreCase).ToDictionary(g => g.Key, g => g.ToArray(), StringComparer.OrdinalIgnoreCase);
        foreach (var file in registries) {
            try {
                if (!provider.TryCreateReader(file, out var reader)) { failures.Add(file); continue; }
                using var archive = reader;
                emit(new { stage = "secondary-physics-registry", file, bytes = archive.Length });
                var nodes = RegistryReader.Dependencies(archive);
                dependencyNodes += nodes.Length;
                foreach (var node in nodes) {
                    var name = node.Identifier?.PackageName.Text; if (string.IsNullOrEmpty(name)) continue;
                    var slash = name.LastIndexOf('/'); if (slash < 0 || !shortNames.TryGetValue(name[slash..], out var sameName)) continue;
                    var fixedPath = provider.FixPath(name + ".uasset");
                    var package = sameName.FirstOrDefault(p => string.Equals(fixedPath, p, StringComparison.OrdinalIgnoreCase)); if (package == null) continue;
                    if (!referencers.TryGetValue(package, out var set)) referencers[package] = set = new(StringComparer.OrdinalIgnoreCase);
                    foreach (var index in node.Referencers ?? []) { var r = nodes[index].Identifier?.PackageName.Text; if (!string.IsNullOrEmpty(r)) set.Add(provider.FixPath(r + ".uasset")); }
                }
            } catch (Exception failure) when (!WorkerMemoryPolicy.IsPressure(failure)) { failures.Add(file + ":" + failure.GetType().Name); }
        }
        var scope = "asset-registry-referencers-of-matched-anim-blueprints"; var scan = (object?)null; var scanIncomplete = false;
        if (dependencyNodes == 0) {
            // Cooked registries may omit dependencies. Fall back to the index's Blueprint packages:
            // a package can bind a generated class only if its name table holds that class name.
            if (blueprintPackages is null) return new { state = "registry-dependencies-unavailable", registries = registries.Length, failures };
            scope = "index-blueprint-packages-name-table-then-default-objects";
            var classNames = animBlueprints.GroupBy(p => p.Value, StringComparer.Ordinal).ToDictionary(g => g.Key, g => g.Select(p => p.Key).ToArray(), StringComparer.Ordinal);
            var clock = System.Diagnostics.Stopwatch.StartNew(); var scanned = 0; var unreadable = 0;
            foreach (var package in blueprintPackages) {
                if (clock.Elapsed > ScanBudget) { scanIncomplete = true; break; }
                scanned++;
                try {
                    if (!provider.TryLoadPackage(package, out var header)) { unreadable++; continue; }
                    foreach (var entry in header.NameMap) {
                        if (entry.Name == null || !classNames.TryGetValue(entry.Name, out var owners)) continue;
                        foreach (var owner in owners) { if (!referencers.TryGetValue(owner, out var set)) referencers[owner] = set = new(StringComparer.OrdinalIgnoreCase); set.Add(package); }
                    }
                } catch (Exception failure) when (!WorkerMemoryPolicy.IsPressure(failure)) { unreadable++; }
            }
            scan = new { candidates = blueprintPackages.Length, scanned, unreadable, seconds = Math.Round(clock.Elapsed.TotalSeconds, 1), budgetSeconds = ScanBudget.TotalSeconds };
            if (unreadable > 0) scanIncomplete = true;
        }
        var bindings = new List<object>(); var inspected = 0; var truncated = scanIncomplete; var readFailures = new List<object>();
        foreach (var (animPackage, className) in animBlueprints) {
            if (!referencers.TryGetValue(animPackage, out var refs)) continue;
            foreach (var actor in refs.Order(StringComparer.OrdinalIgnoreCase)) {
                if (inspected >= MaxReferencers) { truncated = true; break; }
                inspected++;
                try {
                    if (!provider.TryLoadPackage(actor, out var pkg)) { readFailures.Add(new { actor, reason = "package-unreadable" }); continue; }
                    foreach (var export in pkg.GetExports()) {
                        var animClass = export.Properties.FirstOrDefault(p => p.Name.Text == "AnimClass")?.Tag;
                        if (animClass == null) continue;
                        var path = JToken.Parse(JsonConvert.SerializeObject(animClass))?["ObjectPath"]?.ToString();
                        if (!string.Equals(PackageOf(path) + ".uasset", animPackage, StringComparison.OrdinalIgnoreCase) && !string.Equals(PackageOf(path), PackageOf(animPackage), StringComparison.OrdinalIgnoreCase)) continue;
                        var outer = export.Outer?.Name.Text ?? "";
                        bindings.Add(new { animBlueprint = PackageOf(animPackage), actor = PackageOf(actor), component = export.Name, owner = outer,
                            characterMesh = export.Name == "CharacterMesh0" && outer.StartsWith("Default__", StringComparison.Ordinal) });
                    }
                } catch (Exception failure) when (!WorkerMemoryPolicy.IsPressure(failure)) { readFailures.Add(new { actor, reason = "read-failed", detail = failure.GetType().Name }); }
            }
        }
        if (readFailures.Count > 0) truncated = true;
        emit(new { stage = "secondary-physics-usage", scope, registries = registries.Length, dependencyNodes, inspected, bindings = bindings.Count, truncated, scan, failedRegistries = failures.Count, resourceUsage = WorkerMemoryPolicy.Snapshot() });
        return new { state = truncated ? "incomplete" : "inspected", scope, registries = registries.Length, dependencyNodes, scan, inspectedActors = inspected, truncated, bindings, readFailures, failures };
    }
}
