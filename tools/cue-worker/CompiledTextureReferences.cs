using System.Text.Json;
using CUE4Parse.UE4.Assets.Exports.Material;
using CUE4Parse.UE4.Assets.Exports.Texture;
using CUE4Parse.UE4.Objects.UObject;

// A compiled shader map can sample textures that are not material parameters. Its uniform expression set
// names them "None" and stores TextureIndex, an index into the shader-map owner's cooked ReferencedTextures
// (a static-permutation instance's own cached list, otherwise the parent material's cached expression data).
// Only those indices are added to the export, so the viewer can bind the exact texture the shader samples.
static class CompiledTextureReferences {
    public static MaterialTextureReference[] Read(UMaterialInterface material, object? snapshot) {
        try {
            var file = JsonSerializer.SerializeToElement(snapshot).TryGetProperty("file", out var f) ? f.GetString() : null;
            if (file == null || !File.Exists(file)) return [];
            using var doc = JsonDocument.Parse(File.ReadAllText(file));
            var root = doc.RootElement; var source = root.TryGetProperty("source", out var s) ? s.GetString() : null;
            if (source == null || !root.TryGetProperty("uniforms", out var uniforms) || !uniforms.TryGetProperty("textures", out var lists) || lists.ValueKind != JsonValueKind.Array) return [];
            var indices = new SortedSet<int>();
            foreach (var list in lists.EnumerateArray()) {
                if (list.ValueKind != JsonValueKind.Array) continue;
                foreach (var p in list.EnumerateArray()) {
                    var name = p.TryGetProperty("ParameterInfo", out var info) && info.ValueKind == JsonValueKind.Object && info.TryGetProperty("Name", out var n) ? n.GetString() : null;
                    if (!string.IsNullOrEmpty(name) && name != "None") continue;
                    if (p.TryGetProperty("TextureIndex", out var ti) && ti.TryGetInt32(out var index) && index >= 0) indices.Add(index);
                }
            }
            if (indices.Count == 0) return [];
            UMaterialInterface? owner = material;
            for (int depth = 0; owner != null && owner.GetPathName() != source && depth < 64; depth++) owner = (owner as UMaterialInstance)?.Parent?.Load<UMaterialInterface>();
            if (owner == null) return [];
            FPackageIndex?[]? referenced = null; string? declaredBy = null;
            for (UMaterialInterface? m = owner; m != null && referenced == null; m = (m as UMaterialInstance)?.Parent?.Load<UMaterialInterface>()) {
                if (m is UMaterialInstance instance) { if (instance.CachedData != null && instance.CachedData.TryGetValue(out FPackageIndex?[] list, "ReferencedTextures")) { referenced = list; declaredBy = m.GetPathName(); } }
                else if (m is UMaterial) { if (m.CachedExpressionData != null && m.CachedExpressionData.TryGetValue(out FPackageIndex?[] list, "ReferencedTextures")) { referenced = list; declaredBy = m.GetPathName(); } break; }
                else break;
            }
            if (referenced == null || declaredBy == null) return [];
            var result = new List<MaterialTextureReference>();
            foreach (var index in indices) {
                if (index >= referenced.Length) continue;
                UTexture? texture = null; try { texture = referenced[index]?.Load<UTexture>(); } catch { }
                result.Add(new($"ReferencedTextures[{index}]", texture, declaredBy, 0, "ReferencedTexture", index, "compiled-uniform-texture"));
            }
            return result.ToArray();
        } catch { return []; }
    }
}
