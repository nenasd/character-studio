// Research-only: locate a material's cooked shader map in shared IoStore shader libraries of any platform
// (SM5 or SM6), and dump its pixel shader containers plus the uniform expression set for offline analysis.
using System.Security.Cryptography;
using CUE4Parse.Compression;
using CUE4Parse.FileProvider;
using CUE4Parse.UE4.Assets.Exports.Material;
using CUE4Parse.UE4.IO;
using CUE4Parse.UE4.Shaders;
using Newtonsoft.Json.Linq;

static class ShaderProbe
{
    public static void Run(DiagnosticFileProvider provider, string materialPackage, string output)
    {
        Directory.CreateDirectory(output);
        var material = RequestInput.LoadPackage(provider, materialPackage).GetExports().OfType<UMaterialInterface>().FirstOrDefault() ?? throw new ResearchInputException("MATERIAL_NOT_IN_PACKAGE", "패키지에 머티리얼이 없습니다: " + materialPackage);
        UMaterialInterface? target = null; var chain = new List<string>();
        for (var m = material; m != null && chain.Count < 64;)
        {
            chain.Add(m.GetPathName());
            if (m is UMaterial) { target = m; break; }
            if (m is UMaterialInstance mi) { if (mi.bHasStaticPermutationResource) { target = mi; break; } m = mi.Parent?.Load<UMaterialInterface>(); } else break;
        }
        Console.WriteLine("chain " + string.Join(" -> ", chain) + " | target " + target?.GetPathName());
        if (target == null) return;
        // Texture uniform indices refer to referenced-texture lists: dump the instance cached data list and the root material list.
        var refs = new JObject();
        for (var m = target; m != null;) {
            if (m is UMaterialInstance mi0) { if (mi0.CachedData != null && mi0.CachedData.TryGetValue(out CUE4Parse.UE4.Objects.UObject.FPackageIndex?[] refList, "ReferencedTextures")) refs["instance:" + m.GetPathName()] = new JArray(refList.Select((t, i) => i + " " + t?.ResolvedObject?.GetPathName())); m = mi0.Parent?.Load<UMaterialInterface>(); }
            else if (m is UMaterial mm) { refs["material:" + m.GetPathName()] = new JArray(mm.ReferencedTextures.Select((t, i) => i + " " + t?.ResolvedObject?.GetPathName())); break; }
            else break;
        }
        File.WriteAllText(Path.Combine(output, "referenced-textures.json"), refs.ToString());
        var previous = provider.ReadShaderMaps; UMaterialInterface? fresh;
        try { provider.ReadShaderMaps = true; fresh = provider.LoadPackage(target.Owner!.Name).GetExportOrNull<UMaterialInterface>(target.Name); } finally { provider.ReadShaderMaps = previous; }
        foreach (var r in fresh!.LoadedMaterialResources) Console.WriteLine("resource platform=" + r.LoadedShaderMap?.ShaderPlatform + " hash=" + r.LoadedShaderMap?.ResourceHash + " quality=" + r.LoadedShaderMap?.ShaderMapId?.QualityLevel);
        var wantQuality = Environment.GetEnvironmentVariable("PROBE_QUALITY");
        var resource = fresh.LoadedMaterialResources.FirstOrDefault(r => r.LoadedShaderMap?.ResourceHash != null && (wantQuality == null || r.LoadedShaderMap.ShaderMapId?.QualityLevel.ToString() == wantQuality));
        var map = resource?.LoadedShaderMap; if (map?.ResourceHash == null) { Console.WriteLine("NO SHADER MAP"); return; }
        var hash = map.ResourceHash.ToString();
        string? library = null; FShaderCodeArchive? archive = null; int mapIndex = -1;
        foreach (var path in provider.Files.Keys.Where(k => k.EndsWith(".ushaderbytecode", StringComparison.OrdinalIgnoreCase)).Order(StringComparer.OrdinalIgnoreCase))
        {
            try
            {
                if (!provider.TryCreateReader(path, out var ar)) continue;
                FShaderCodeArchive a; using (ar) a = new FShaderCodeArchive(ar);
                var hashes = a.SerializedShaders switch { FIoStoreShaderCodeArchive io => io.ShaderMapHashes, FSerializedShaderArchive ser => ser.ShaderMapHashes, _ => null };
                if (hashes == null) continue;
                for (int m = 0; m < hashes.Length; m++) if (hashes[m].ToString().Equals(hash, StringComparison.OrdinalIgnoreCase)) { library = path; archive = a; mapIndex = m; }
                if (library != null) break;
            }
            catch (Exception e) { Console.WriteLine("library failed " + path + " " + e.GetType().Name + ": " + e.Message); }
        }
        Console.WriteLine("hash " + hash + " library " + library + " map " + mapIndex);
        if (archive?.SerializedShaders is not FIoStoreShaderCodeArchive io2) return;
        var readers = provider.MountedVfs.OfType<IoStoreReader>().ToArray();
        var entry = io2.ShaderMapEntries[mapIndex]; var groups = new Dictionary<uint, byte[]>(); var list = new JArray();
        for (uint s = 0; s < entry.NumShaders; s++)
        {
            var code = io2.ShaderEntries[io2.ShaderIndices[entry.ShaderIndicesOffset + s]];
            var group = io2.ShaderGroupEntries[code.ShaderGroupIndex];
            if (!groups.TryGetValue(code.ShaderGroupIndex, out var bytes)) groups[code.ShaderGroupIndex] = bytes = Group(readers, io2.ShaderGroupIoHashes[code.ShaderGroupIndex], group);
            uint start = code.UncompressedOffsetInGroup, end = (uint)bytes.Length;
            for (uint g = 0; g < group.NumShaders; g++) { var other = io2.ShaderEntries[io2.ShaderIndices[group.ShaderIndicesOffset + g]].UncompressedOffsetInGroup; if (other > start && other < end) end = other; }
            var data = bytes.AsSpan((int)start, (int)(end - start)).ToArray();
            int dxbc = data.AsSpan().IndexOf("DXBC"u8); int length = dxbc >= 0 && dxbc + 28 <= data.Length ? BitConverter.ToInt32(data, dxbc + 24) : -1;
            var name = $"s{s:D3}-{code.Frequency}.bin"; File.WriteAllBytes(Path.Combine(output, name), data);
            if (dxbc >= 0 && length > 0 && dxbc + length <= data.Length) File.WriteAllBytes(Path.Combine(output, $"s{s:D3}-{code.Frequency}.container"), data.AsSpan(dxbc, length).ToArray());
            list.Add(new JObject { ["index"] = s, ["frequency"] = code.Frequency.ToString(), ["size"] = data.Length, ["containerOffset"] = dxbc, ["containerLength"] = length, ["sha256"] = Convert.ToHexStringLower(SHA256.HashData(data)) });
        }
        var set = map.Content is FMaterialShaderMapContent content ? JObject.FromObject(content.MaterialCompilationOutput.UniformExpressionSet, Newtonsoft.Json.JsonSerializer.Create(new Newtonsoft.Json.JsonSerializerSettings { ReferenceLoopHandling = Newtonsoft.Json.ReferenceLoopHandling.Ignore })) : null;
        var shaderTypes = map.Content is FMaterialShaderMapContent c2 ? JToken.FromObject(c2, Newtonsoft.Json.JsonSerializer.Create(new Newtonsoft.Json.JsonSerializerSettings { ReferenceLoopHandling = Newtonsoft.Json.ReferenceLoopHandling.Ignore, MaxDepth = 6 })) : null;
        File.WriteAllText(Path.Combine(output, "shadermap.json"), new JObject { ["target"] = target.GetPathName(), ["chain"] = JArray.FromObject(chain), ["hash"] = hash, ["library"] = library, ["map"] = mapIndex, ["shaders"] = list, ["uniforms"] = set, ["content"] = shaderTypes }.ToString());
        Console.WriteLine("shaders " + list.Count);
    }

    static byte[] Group(IoStoreReader[] readers, CUE4Parse.UE4.IO.Objects.FIoChunkId chunk, FIoStoreShaderGroupEntry group)
    {
        var reader = readers.FirstOrDefault(r => r.DoesChunkExist(chunk)) ?? throw new InvalidDataException("group chunk missing");
        var raw = reader.Read(chunk);
        if (group.CompressedSize == group.UncompressedSize) return raw;
        foreach (var method in new[] { CompressionMethod.Oodle, CompressionMethod.LZ4, CompressionMethod.Zlib })
        { try { var bytes = Compression.Decompress(raw, (int)group.UncompressedSize, method); if (bytes.Length == group.UncompressedSize) return bytes; } catch { } }
        throw new InvalidDataException("group decompression");
    }
}
