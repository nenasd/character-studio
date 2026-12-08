using System.Runtime.InteropServices;
using System.Security.Cryptography;
using CUE4Parse.Compression;
using CUE4Parse.FileProvider;
using CUE4Parse.UE4.Assets.Exports.Material;
using CUE4Parse.UE4.IO;
using CUE4Parse.UE4.Shaders;
using Newtonsoft.Json.Linq;

// Read-only cooked evidence for UE5 materials whose shader code lives in shared IoStore shader
// libraries (ShaderArchive-*-PCD3D_SM5.ushaderbytecode). Locates the material's own cooked shader map
// by its resource hash and saves the uniform expression set plus disassembled pixel shaders.
// No asset names, parameter aliases or register roles are chosen here; interpretation is downstream.
// Every failure returns an "unavailable" record so extraction continues unchanged.
sealed class SharedShaderLibrarySnapshot {
    // UE5 cooks: IoStore libraries + unified preshader fields. UE4.25-4.27 cooks: pak libraries + split
    // vector/scalar preshaders. Both keep the memory-image shader map with a resource hash.
    const string LayoutUE5 = "UE5-SM5-shared-library", LayoutUE4 = "UE4-SM5-shared-library";
    const int MaxPixelShaders = 32, MaxShaderBytes = 1024 * 1024, MaxGroupBytes = 64 * 1024 * 1024;
    readonly string output; readonly bool ue5;
    readonly Dictionary<string, object?> cache = new();
    Dictionary<string, (string library, FShaderCodeArchive archive, int map)>? index;
    public SharedShaderLibrarySnapshot(string output, bool ue5 = true) { this.output = output; this.ue5 = ue5; }

    public object? Read(UMaterialInterface material) {
        try { return ReadCore(material); }
        catch (Exception e) { return new { status = "unavailable", code = "COMPILED_SHARED_LIBRARY_FAILED", detail = e.GetType().Name }; }
    }

    object? ReadCore(UMaterialInterface material) {
        if (!OperatingSystem.IsWindows()) return null;
        // The cooked shader map belongs to the first material in the chain that owns a static permutation resource.
        var seen = new HashSet<string>(); UMaterialInterface? target = null;
        for (int depth = 0; depth < 64 && material != null; depth++) {
            if (!seen.Add(material.GetPathName())) return null;
            if (material is UMaterial) { target = material; break; }
            if (material is not UMaterialInstance instance) return null;
            if (instance.bHasStaticPermutationResource) { target = instance; break; }
            material = instance.Parent?.Load<UMaterialInterface>()!;
        }
        if (target?.Owner is not { } package || package.Provider is not { } provider) return null;
        var source = target.GetPathName();
        if (cache.TryGetValue(source, out var saved)) return saved;
        return cache[source] = Save(target, provider, package.Name, source);
    }

    object Save(UMaterialInterface target, IFileProvider provider, string packageName, string source) {
        // Reload only this package with shader maps enabled; the shared provider flag is restored at once.
        UMaterialInterface? fresh; var previous = provider.ReadShaderMaps;
        try { provider.ReadShaderMaps = true; fresh = provider.LoadPackage(packageName).GetExportOrNull<UMaterialInterface>(target.Name); }
        finally { provider.ReadShaderMaps = previous; }
        var resource = fresh?.LoadedMaterialResources.FirstOrDefault(r => r.LoadedShaderMap?.ShaderPlatform == CUE4Parse.UE4.Assets.Exports.Material.EShaderPlatform.SP_PCD3D_SM5 && r.LoadedShaderMap.ResourceHash != null);
        var map = resource?.LoadedShaderMap;
        // Shader Model 6 only cooks (DXIL): separate path, used only when no SM5 map exists (SM5 behaviour unchanged).
        if (map?.ResourceHash == null && ue5) return SaveSm6(fresh, provider, source);
        if (map?.ResourceHash == null) return new { status = "unavailable", code = "COMPILED_SHARED_SHADER_MAP_ABSENT", source };
        var hash = map.ResourceHash.ToString();
        index ??= BuildIndex(provider);
        if (!index.TryGetValue(hash, out var location)) return new { status = "unavailable", code = "COMPILED_SHARED_SHADER_MAP_NOT_IN_LIBRARY", source, resourceHash = hash };
        var readers = provider is CUE4Parse.FileProvider.Vfs.AbstractVfsFileProvider vfs ? vfs.MountedVfs.OfType<IoStoreReader>().ToArray() : Array.Empty<IoStoreReader>();
        var shaders = new List<object>(); int failures = 0;
        foreach (var load in PixelShaders(location.archive, location.map, readers)) {
            if (shaders.Count >= MaxPixelShaders) throw new InvalidDataException("pixel shader budget");
            try {
                var data = load();
                int dxbc = data.AsSpan().IndexOf("DXBC"u8); if (dxbc < 0 || dxbc + 32 > data.Length) throw new InvalidDataException("no dxbc");
                int length = BitConverter.ToInt32(data, dxbc + 24); if (length < 32 || dxbc + length > data.Length) throw new InvalidDataException("dxbc length");
                var dx = data.AsSpan(dxbc, length).ToArray();
                shaders.Add(new { sha256 = Convert.ToHexStringLower(SHA256.HashData(dx)), bindingSha256 = Convert.ToHexStringLower(SHA256.HashData(data)), dxbcOffset = dxbc, code = Convert.ToBase64String(data), assembly = Disassemble(dx) });
            } catch { failures++; }
        }
        var set = JObject.FromObject(map.Content is CUE4Parse.UE4.Assets.Exports.Material.FMaterialShaderMapContent content ? content.MaterialCompilationOutput.UniformExpressionSet : throw new InvalidDataException("content"), Newtonsoft.Json.JsonSerializer.Create(new Newtonsoft.Json.JsonSerializerSettings { ReferenceLoopHandling = Newtonsoft.Json.ReferenceLoopHandling.Ignore }));
        var uniforms = new JObject {
            ["format"] = ue5 ? "preshader-fields" : "preshader-split",
            ["numeric"] = set["UniformNumericParameters"], ["preshaders"] = set["UniformPreshaders"], ["fields"] = set["UniformPreshaderFields"],
            ["vectorPreshaders"] = set["UniformVectorPreshaders"], ["scalarPreshaders"] = set["UniformScalarPreshaders"],
            ["vectorParameters"] = set["UniformVectorParameters"], ["scalarParameters"] = set["UniformScalarParameters"],
            ["bufferSize"] = set["UniformPreshaderBufferSize"], ["preshaderData"] = set["UniformPreshaderData"]?["Data"], ["defaultValues"] = set["DefaultValues"],
            ["textures"] = set["UniformTextureParameters"], ["parameterCollections"] = set["ParameterCollections"],
            // Material uniform-buffer resource members (texture/sampler order) map shader resource tokens to texture parameters.
            ["layout"] = set["UniformBufferLayoutInitializer"]?["Resources"]
        };
        var Layout = ue5 ? LayoutUE5 : LayoutUE4;
        var id = Convert.ToHexStringLower(SHA256.HashData(System.Text.Encoding.UTF8.GetBytes(source)))[..24];
        var folder = Path.Combine(output, "compiled-materials"); Directory.CreateDirectory(folder); var file = Path.Combine(folder, id + ".json");
        var doc = new JObject { ["schemaVersion"] = 2, ["layout"] = Layout, ["source"] = source, ["resourceHash"] = hash, ["library"] = location.library, ["shaderMapIndex"] = location.map, ["uniforms"] = uniforms, ["candidateFailures"] = failures, ["shaders"] = JArray.FromObject(shaders) };
        File.WriteAllText(file, doc.ToString(Newtonsoft.Json.Formatting.None));
        return new { status = "available", file, layout = Layout, source, candidateShaders = shaders.Count };
    }

    // ---- Shader Model 6 (DXIL) ------------------------------------------------------------------------
    // The High quality map is preferred (then any). Pixel shaders are kept with their cooked shader type and
    // vertex factory (ResourceIndex = archive order, checked by frequency); Nanite rasterisation and hit-proxy
    // shaders carry no material output and are skipped. Disassembly uses the bundled dxcompiler.dll.
    // Vertex shaders of the depth-only and base passes are kept as well (`vertexShaders`): interpolants that are not
    // mesh attributes (customized UV slots) are computed there, and their formulas are the evidence for the pixel inputs.
    const string LayoutSM6 = "UE5-SM6-shared-library"; const int MaxSm6PixelShaders = 48, MaxSm6VertexShaders = 16, MaxSm6Text = 8 * 1024 * 1024;
    static bool KeepsVertexShader(string type, string vf) => (type.Contains("DepthOnlyVS") || type.Contains("BasePassVS")) && !vf.Contains("Nanite");
    Dictionary<string, (string library, FShaderCodeArchive archive, int map)>? indexSm6;
    // Engine minor version from the reader profile (game profiles follow their base engine version in EGame order).
    static string? EngineMinor(IFileProvider provider) { var game = provider.Versions.Game; for (int x = 9; x >= 0; x--) if (Enum.TryParse<CUE4Parse.UE4.Versions.EGame>("GAME_UE5_" + x, out var g) && game >= g) return "5." + x; return null; }
    // Engine type names come from the reader's hashed-name table; an unknown hash stays as its hex value.
    static string HashedName(CUE4Parse.UE4.Assets.Exports.Material.FHashedName h) => CUE4Parse.UE4.Assets.Exports.Material.HashedNamesProvider.TryGetEntry(h.Hash, out var n) && n != null ? n : h.ToString();
    object SaveSm6(UMaterialInterface? fresh, IFileProvider provider, string source) {
        var resources = fresh?.LoadedMaterialResources.Where(r => r.LoadedShaderMap?.ShaderPlatform == CUE4Parse.UE4.Assets.Exports.Material.EShaderPlatform.SP_PCD3D_SM6 && r.LoadedShaderMap.ResourceHash != null).ToArray() ?? [];
        var resource = resources.FirstOrDefault(r => r.LoadedShaderMap!.ShaderMapId?.QualityLevel.ToString() == "High") ?? resources.FirstOrDefault();
        var map = resource?.LoadedShaderMap;
        if (map?.ResourceHash == null) return new { status = "unavailable", code = "COMPILED_SHARED_SHADER_MAP_ABSENT", source };
        if (!DxilDisassembler.IsAvailable) return new { status = "unavailable", code = "COMPILED_DXIL_DISASSEMBLER_UNAVAILABLE", source };
        var hash = map.ResourceHash.ToString();
        indexSm6 ??= BuildIndex(provider, "-PCD3D_SM6");
        if (!indexSm6.TryGetValue(hash, out var location)) return new { status = "unavailable", code = "COMPILED_SHARED_SHADER_MAP_NOT_IN_LIBRARY", source, resourceHash = hash };
        if (location.archive.SerializedShaders is not FIoStoreShaderCodeArchive io) return new { status = "unavailable", code = "COMPILED_SM6_LIBRARY_FORMAT_UNSUPPORTED", source };
        if (map.Content is not CUE4Parse.UE4.Assets.Exports.Material.FMaterialShaderMapContent content) throw new InvalidDataException("content");
        // ResourceIndex -> (type, vertex factory, frequency) from the cooked shader map content.
        var types = new Dictionary<int, (string type, string vf, string frequency)>();
        void Add(CUE4Parse.UE4.Assets.Exports.Material.FShader? s, string vf) { if (s != null && !types.ContainsKey(s.ResourceIndex)) types[s.ResourceIndex] = (HashedName(s.Type), s.VFType.Hash == 0 ? vf : HashedName(s.VFType), s.Target.Frequency.ToString()); }
        foreach (var s in content.Shaders ?? []) Add(s, "");
        foreach (var p in content.ShaderPipelines ?? []) foreach (var s in p.Shaders ?? []) Add(s, "");
        foreach (var m in content.OrderedMeshShaderMaps ?? []) { var vf = HashedName(m.VertexFactoryTypeName); foreach (var s in m.Shaders ?? []) Add(s, vf); foreach (var p in m.ShaderPipelines ?? []) foreach (var s in p.Shaders ?? []) Add(s, vf); }
        var readers = provider is CUE4Parse.FileProvider.Vfs.AbstractVfsFileProvider vfs ? vfs.MountedVfs.OfType<IoStoreReader>().ToArray() : Array.Empty<IoStoreReader>();
        var entry = io.ShaderMapEntries[location.map]; var groups = new Dictionary<uint, byte[]>(); var shaders = new List<object>(); var vertexShaders = new List<object>(); int failures = 0, skipped = 0, vertexFailures = 0, vertexSkipped = 0;
        for (uint s = 0; s < entry.NumShaders; s++) {
            var code = io.ShaderEntries[io.ShaderIndices[entry.ShaderIndicesOffset + s]];
            bool vertex = code.Frequency == EShaderFrequency.SF_Vertex;
            if (code.Frequency != EShaderFrequency.SF_Pixel && !vertex) continue;
            if (!types.TryGetValue((int)s, out var info) || info.frequency != (vertex ? "SF_Vertex" : "SF_Pixel")) { if (vertex) vertexFailures++; else failures++; continue; } // index/frequency must agree
            if (vertex) { if (!KeepsVertexShader(info.type, info.vf) || vertexShaders.Count >= MaxSm6VertexShaders) { vertexSkipped++; continue; } }
            else {
            if (info.type.StartsWith("FHWRasterizePS") || info.type.StartsWith("FHitProxyPS")) { skipped++; continue; }
            if (shaders.Count >= MaxSm6PixelShaders) throw new InvalidDataException("pixel shader budget");
            }
            try {
                var group = io.ShaderGroupEntries[code.ShaderGroupIndex];
                if (!groups.TryGetValue(code.ShaderGroupIndex, out var bytes)) groups[code.ShaderGroupIndex] = bytes = Group(readers, io.ShaderGroupIoHashes[code.ShaderGroupIndex], group);
                uint start = code.UncompressedOffsetInGroup, end = (uint)bytes.Length;
                for (uint g = 0; g < group.NumShaders; g++) { var other = io.ShaderEntries[io.ShaderIndices[group.ShaderIndicesOffset + g]].UncompressedOffsetInGroup; if (other > start && other < end) end = other; }
                if (end <= start || end - start > MaxShaderBytes) throw new InvalidDataException("shader bounds");
                var data = bytes.AsSpan((int)start, (int)(end - start)).ToArray();
                int dxbc = data.AsSpan().IndexOf("DXBC"u8); if (dxbc < 0 || dxbc + 32 > data.Length) throw new InvalidDataException("no container");
                int length = BitConverter.ToInt32(data, dxbc + 24); if (length < 32 || dxbc + length > data.Length) throw new InvalidDataException("container length");
                var container = data.AsSpan(dxbc, length).ToArray();
                (vertex ? vertexShaders : shaders).Add(new { resourceIndex = (int)s, type = info.type, vertexFactory = info.vf, sha256 = Convert.ToHexStringLower(SHA256.HashData(container)), assembly = DxilDisassembler.Run(container, MaxSm6Text) });
            } catch { if (vertex) vertexFailures++; else failures++; }
        }
        var set = JObject.FromObject(content.MaterialCompilationOutput.UniformExpressionSet, Newtonsoft.Json.JsonSerializer.Create(new Newtonsoft.Json.JsonSerializerSettings { ReferenceLoopHandling = Newtonsoft.Json.ReferenceLoopHandling.Ignore }));
        var uniforms = new JObject {
            ["format"] = "preshader-fields", ["numeric"] = set["UniformNumericParameters"], ["preshaders"] = set["UniformPreshaders"], ["fields"] = set["UniformPreshaderFields"],
            ["bufferSize"] = set["UniformPreshaderBufferSize"], ["preshaderData"] = set["UniformPreshaderData"]?["Data"], ["defaultValues"] = set["DefaultValues"],
            ["textures"] = set["UniformTextureParameters"], ["parameterCollections"] = set["ParameterCollections"], ["layout"] = set["UniformBufferLayoutInitializer"]?["Resources"]
        };
        var id = Convert.ToHexStringLower(SHA256.HashData(System.Text.Encoding.UTF8.GetBytes(source)))[..24];
        var folder = Path.Combine(output, "compiled-materials"); Directory.CreateDirectory(folder); var file = Path.Combine(folder, id + ".json");
        // Material parameter collections referenced by the material chain (cached expression data), with the
        // collection assets' own StateId and parameter defaults. Matching by StateId is done downstream.
        var collections = new JArray();
        for (UMaterialInterface? m = fresh; m != null && collections.Count == 0; m = (m as UMaterialInstance)?.Parent?.Load<UMaterialInterface>()) {
            if (m.CachedExpressionData == null || !m.CachedExpressionData.TryGetValue(out CUE4Parse.UE4.Assets.Objects.FStructFallback[] infos, "ParameterCollectionInfos")) { if (m is UMaterial) break; continue; }
            foreach (var info in infos) {
                var row = new JObject { ["info"] = JToken.FromObject(info.Properties.ToDictionary(p => p.Name.Text, p => p.Tag?.GenericValue?.ToString())) };
                try { var pointer = info.Properties.Select(p => p.Tag?.GenericValue).OfType<CUE4Parse.UE4.Objects.UObject.FPackageIndex>().FirstOrDefault();
                    var collection = pointer?.Load();
                    if (collection != null) row["collection"] = new JObject { ["path"] = collection.GetPathName(), ["properties"] = JToken.FromObject(collection.Properties, Newtonsoft.Json.JsonSerializer.Create(new Newtonsoft.Json.JsonSerializerSettings { ReferenceLoopHandling = Newtonsoft.Json.ReferenceLoopHandling.Ignore })) };
                } catch (Exception e) { row["error"] = e.GetType().Name; }
                collections.Add(row);
            }
            if (m is UMaterial) break;
        }
        uniforms["collections"] = collections;
        var doc = new JObject { ["schemaVersion"] = 2, ["layout"] = LayoutSM6, ["engineVersion"] = EngineMinor(provider), ["source"] = source, ["resourceHash"] = hash, ["quality"] = resource!.LoadedShaderMap!.ShaderMapId?.QualityLevel.ToString(), ["library"] = location.library, ["shaderMapIndex"] = location.map, ["disassembler"] = "dxcompiler " + DxilDisassembler.Version, ["uniforms"] = uniforms, ["candidateFailures"] = failures, ["skippedPixelShaders"] = skipped, ["shaders"] = JArray.FromObject(shaders), ["vertexShaders"] = JArray.FromObject(vertexShaders), ["vertexShaderFailures"] = vertexFailures, ["skippedVertexShaders"] = vertexSkipped };
        File.WriteAllText(file, doc.ToString(Newtonsoft.Json.Formatting.None));
        return new { status = "available", file, layout = LayoutSM6, source, candidateShaders = shaders.Count };
    }

    static Dictionary<string, (string, FShaderCodeArchive, int)> BuildIndex(IFileProvider provider, string platform = "-PCD3D_SM5") {
        var result = new Dictionary<string, (string, FShaderCodeArchive, int)>(StringComparer.OrdinalIgnoreCase);
        foreach (var path in provider.Files.Keys.Where(k => k.EndsWith(".ushaderbytecode", StringComparison.OrdinalIgnoreCase) && k.Contains(platform, StringComparison.OrdinalIgnoreCase)).Order(StringComparer.OrdinalIgnoreCase)) {
            try {
                if (!provider.TryCreateReader(path, out var ar)) continue;
                FShaderCodeArchive archive; using (ar) archive = new FShaderCodeArchive(ar);
                var hashes = archive.SerializedShaders switch { FIoStoreShaderCodeArchive io => io.ShaderMapHashes, FSerializedShaderArchive ser => ser.ShaderMapHashes, _ => null };
                if (hashes == null) continue;
                for (int m = 0; m < hashes.Length; m++) result.TryAdd(hashes[m].ToString(), (path, archive, m));
            } catch { }
        }
        return result;
    }

    // Pixel shaders of one shader map, each loaded (and decompressed) on demand.
    static IEnumerable<Func<byte[]>> PixelShaders(FShaderCodeArchive archive, int map, IoStoreReader[] readers) {
        if (archive.SerializedShaders is FIoStoreShaderCodeArchive io) {
            var entry = io.ShaderMapEntries[map]; var groups = new Dictionary<uint, byte[]>();
            for (uint s = 0; s < entry.NumShaders; s++) {
                var code = io.ShaderEntries[io.ShaderIndices[entry.ShaderIndicesOffset + s]];
                if (code.Frequency != EShaderFrequency.SF_Pixel) continue;
                yield return () => {
                    var group = io.ShaderGroupEntries[code.ShaderGroupIndex];
                    if (!groups.TryGetValue(code.ShaderGroupIndex, out var bytes)) groups[code.ShaderGroupIndex] = bytes = Group(readers, io.ShaderGroupIoHashes[code.ShaderGroupIndex], group);
                    uint start = code.UncompressedOffsetInGroup, end = (uint)bytes.Length;
                    for (uint g = 0; g < group.NumShaders; g++) { var other = io.ShaderEntries[io.ShaderIndices[group.ShaderIndicesOffset + g]].UncompressedOffsetInGroup; if (other > start && other < end) end = other; }
                    if (end <= start || end - start > MaxShaderBytes) throw new InvalidDataException("shader bounds");
                    return bytes.AsSpan((int)start, (int)(end - start)).ToArray();
                };
            }
        } else if (archive.SerializedShaders is FSerializedShaderArchive ser) {
            var entry = ser.ShaderMapEntries[map];
            for (uint s = 0; s < entry.NumShaders; s++) {
                var index = ser.ShaderIndices[entry.ShaderIndicesOffset + s]; var code = ser.ShaderEntries[index];
                if (code.Frequency != (byte)EShaderFrequency.SF_Pixel) continue;
                yield return () => {
                    if (code.UncompressedSize > MaxShaderBytes) throw new InvalidDataException("shader budget");
                    var raw = archive.ShaderCode[index]; return code.Size == code.UncompressedSize ? raw : Decompress(raw, (int)code.UncompressedSize);
                };
            }
        }
    }
    static byte[] Decompress(byte[] raw, int size) {
        foreach (var method in new[] { CompressionMethod.Oodle, CompressionMethod.LZ4, CompressionMethod.Zlib }) {
            try { var bytes = Compression.Decompress(raw, size, method); if (bytes.Length == size) return bytes; } catch { }
        }
        throw new InvalidDataException("shader decompression");
    }

    static byte[] Group(IoStoreReader[] readers, CUE4Parse.UE4.IO.Objects.FIoChunkId chunk, FIoStoreShaderGroupEntry group) {
        if (group.UncompressedSize > MaxGroupBytes || group.CompressedSize > MaxGroupBytes) throw new InvalidDataException("group budget");
        var reader = readers.FirstOrDefault(r => r.DoesChunkExist(chunk)) ?? throw new InvalidDataException("group chunk missing");
        var raw = reader.Read(chunk);
        if (group.CompressedSize == group.UncompressedSize) return raw;
        foreach (var method in new[] { CompressionMethod.Oodle, CompressionMethod.LZ4, CompressionMethod.Zlib }) {
            try { var bytes = Compression.Decompress(raw, (int)group.UncompressedSize, method); if (bytes.Length == group.UncompressedSize) return bytes; } catch { }
        }
        throw new InvalidDataException("group decompression");
    }

    [DllImport("d3dcompiler_47.dll", CallingConvention = CallingConvention.StdCall)]
    static extern int D3DDisassemble(byte[] data, nuint length, uint flags, IntPtr comments, out IntPtr result);
    [UnmanagedFunctionPointer(CallingConvention.StdCall)] delegate IntPtr GetPointer(IntPtr self);
    [UnmanagedFunctionPointer(CallingConvention.StdCall)] delegate nuint GetSize(IntPtr self);
    [UnmanagedFunctionPointer(CallingConvention.StdCall)] delegate uint Release(IntPtr self);
    static string Disassemble(byte[] code) {
        if (D3DDisassemble(code, (nuint)code.Length, 0, IntPtr.Zero, out var blob) < 0 || blob == IntPtr.Zero) throw new InvalidDataException();
        var table = Marshal.ReadIntPtr(blob);
        try {
            var pointer = Marshal.GetDelegateForFunctionPointer<GetPointer>(Marshal.ReadIntPtr(table, 3 * IntPtr.Size))(blob);
            var size = Marshal.GetDelegateForFunctionPointer<GetSize>(Marshal.ReadIntPtr(table, 4 * IntPtr.Size))(blob);
            if (size > 4 * 1024 * 1024) throw new InvalidDataException();
            return Marshal.PtrToStringAnsi(pointer, (int)size)!.TrimEnd('\0');
        } finally { Marshal.GetDelegateForFunctionPointer<Release>(Marshal.ReadIntPtr(table, 2 * IntPtr.Size))(blob); }
    }
}
