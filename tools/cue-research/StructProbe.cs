// Research-only: tests candidate layouts for one mapped struct against real package data.
// The mapping file on disk is never modified; candidates replace the struct only in this process's memory.
using CUE4Parse.MappingsProvider;
using CUE4Parse.UE4.Assets.Exports.Material;
using CUE4Parse.UE4.Assets.Objects;

static class StructProbe
{
    public record Prop(int I, string Name, string Type, string? Enum);
    public record Insert(int At, int Count, string Type);
    public record Candidate(string Id, int Count, Prop[]? Props, Insert[]? Insert = null);
    public record ProbeReq(string Struct, int ObserveWidth, string? CandidatesFile, bool Class = false, string? DumpLayoutsFile = null);
    public record Layout(string Target, Insert[] Insert);

    static PropertyType MakeType(Prop p) => p.Type switch
    {
        "Bool" => new PropertyType("BoolProperty"),
        "Byte" => new PropertyType("ByteProperty"),
        "Float" => new PropertyType("FloatProperty"),
        "Int" => new PropertyType("IntProperty"),
        "Double" => new PropertyType("DoubleProperty"),
        "Enum" => new PropertyType("EnumProperty", innerType: new PropertyType("ByteProperty"), enumName: p.Enum),
        _ when p.Type.StartsWith("Struct:") => new PropertyType("StructProperty", structType: p.Type[7..]),
        _ => throw new Exception("PROBE_UNKNOWN_TYPE " + p.Type)
    };

    public static void Run(DiagnosticFileProvider provider, ProbeReq probe, string[] packages, Action<string, object> save)
    {
        var maps = provider.MappingsForGame ?? throw new Exception("PROBE_NO_MAPPINGS");
        if (probe.DumpLayoutsFile != null) { Dump(provider, maps, probe, packages, save); return; }
        var original = maps.Types[probe.Struct];
        save("probe-original.json", new { original.Name, original.SuperType, original.PropertyCount, props = original.Properties.OrderBy(k => k.Key).Select(k => new { i = k.Key, k.Value.Name, type = k.Value.MappingType.Type, inner = k.Value.MappingType.InnerType?.Type, en = k.Value.MappingType.EnumName, st = k.Value.MappingType.StructType }) });

        // Observe: every index is a 1-byte property, so the header (which indices carry values) is read exactly.
        var obs = new Dictionary<int, PropertyInfo>();
        for (var i = 0; i < probe.ObserveWidth; i++) obs[i] = new PropertyInfo(i, "p" + i, new PropertyType("ByteProperty"), 1);
        maps.Types[probe.Struct] = new Struct(maps, probe.Struct, null, obs, probe.ObserveWidth);
        if (probe.Class) save("probe-observe.json", packages.Select(path => VisitClass(provider, path, probe.Struct)).ToArray());
        else save("probe-observe.json", packages.Select(path => Visit(provider, path, mi => new
        {
            present = Overrides(mi)?.Properties.Select(t => new { name = t.Name.Text, value = t.Tag?.GenericValue }).ToArray()
        })).ToArray());

        if (probe.CandidatesFile != null)
        {
            var candidates = System.Text.Json.JsonSerializer.Deserialize<Candidate[]>(File.ReadAllText(probe.CandidatesFile), new System.Text.Json.JsonSerializerOptions { PropertyNameCaseInsensitive = true })!;
            var summary = new List<object>();
            foreach (var c in candidates)
            {
                var props = new Dictionary<int, PropertyInfo>(); var count = c.Count;
                if (c.Insert != null)
                {
                    // Shift the original mapped properties: every original index at or after an insertion point moves by the inserted count.
                    foreach (var kv in original.Properties) props[kv.Key + c.Insert.Where(x => x.At <= kv.Key).Sum(x => x.Count)] = kv.Value;
                    // Insertions are applied in list order; earlier ones at the same or lower point push later ones forward.
                    for (var n = 0; n < c.Insert.Length; n++) { var ins = c.Insert[n]; var before = c.Insert.Take(n).Where(x => x.At <= ins.At).Sum(x => x.Count) + c.Insert.Skip(n + 1).Where(x => x.At < ins.At).Sum(x => x.Count); for (var k = 0; k < ins.Count; k++) { var at = ins.At + before + k; props[at] = new PropertyInfo(at, "inserted_" + at, MakeType(new Prop(at, "", ins.Type, null)), 1); } }
                    count = original.PropertyCount + c.Insert.Sum(x => x.Count);
                }
                else foreach (var p in c.Props!) props[p.I] = new PropertyInfo(p.I, p.Name, MakeType(p), 1);
                maps.Types[probe.Struct] = new Struct(maps, probe.Struct, original.SuperType, props, count);
                var rows = probe.Class ? packages.Select(path => VisitClass(provider, path, probe.Struct)).ToArray() : packages.Select(path => Visit(provider, path, mi => new
                {
                    parent = mi.Parent?.ResolvedObject?.GetPathName(),
                    parentLoads = mi.Parent?.TryLoad(out var _) == true,
                    textures = (mi as UMaterialInstanceConstant)?.TextureParameterValues.Length,
                    texturesResolved = (mi as UMaterialInstanceConstant)?.TextureParameterValues.Count(t => t.ParameterValue.ResolvedObject != null),
                    staticParams = mi.StaticParameters != null,
                    shaderResources = mi.LoadedMaterialResources?.Count,
                    overrides = Overrides(mi)?.Properties.Select(t => new { name = t.Name.Text, value = t.Tag?.GenericValue }).ToArray()
                })).ToArray();
                if (candidates.Length < 50 || rows.All(r => r.Errors == 0 && r.Objects > 0)) save("probe-" + c.Id.Replace("@", "_at_") + ".json", rows);
                summary.Add(new { c.Id, packages = rows.Length, clean = rows.Count(r => r.Errors == 0 && r.Objects > 0), errors = rows.Sum(r => r.Errors), firstErrors = rows.Where(r => r.Errors > 0).Take(3).Select(r => r.Path + " :: " + r.FirstError) });
            }
            save("probe-summary.json", summary);
        }
        maps.Types[probe.Struct] = original;
    }

    // Applies several shifted layouts at once, labelling every property as d<dataIndex>:<mappedName>, and streams all material exports as JSON lines.
    static void Dump(DiagnosticFileProvider provider, TypeMappings maps, ProbeReq probe, string[] packages, Action<string, object> save)
    {
        var layouts = System.Text.Json.JsonSerializer.Deserialize<Layout[]>(File.ReadAllText(probe.DumpLayoutsFile!), new System.Text.Json.JsonSerializerOptions { PropertyNameCaseInsensitive = true })!;
        var originals = new Dictionary<string, Struct>();
        foreach (var l in layouts)
        {
            var original = maps.Types[l.Target]; originals[l.Target] = original;
            var props = new Dictionary<int, PropertyInfo>();
            foreach (var kv in original.Properties) { var at = kv.Key + l.Insert.Where(x => x.At <= kv.Key).Sum(x => x.Count); var pi = (PropertyInfo)kv.Value.Clone(); pi.Name = "d" + at + ":" + pi.Name; props[at] = pi; }
            for (var n = 0; n < l.Insert.Length; n++) { var ins = l.Insert[n]; var before = l.Insert.Take(n).Where(x => x.At <= ins.At).Sum(x => x.Count) + l.Insert.Skip(n + 1).Where(x => x.At < ins.At).Sum(x => x.Count); for (var k = 0; k < ins.Count; k++) { var at = ins.At + before + k; props[at] = new PropertyInfo(at, "d" + at + ":inserted", MakeType(new Prop(at, "", ins.Type, null)), 1); } }
            maps.Types[l.Target] = new Struct(maps, l.Target, original.SuperType, props, original.PropertyCount + l.Insert.Sum(x => x.Count));
        }
        static object? Simple(object? v) => v is bool or byte or int or float or double or string or CUE4Parse.UE4.Objects.UObject.FName ? v : v is System.Collections.ICollection col ? "count:" + col.Count : v?.ToString();
        var outPath = Path.Combine(Path.GetDirectoryName(probe.DumpLayoutsFile!)!, "dump.jsonl");
        using var w = new StreamWriter(outPath);
        int pk = 0, errs = 0, objs = 0;
        foreach (var path in packages)
        {
            var before = ConsoleErrSink.Errors; ConsoleErrSink.FirstSince = null; ConsoleErrSink.Quiet = true;
            var data = new List<object>();
            try
            {
                var package = provider.LoadPackage(path);
                foreach (var item in package.ExportsLazy)
                {
                    if (item.Value is not UMaterialInterface m) continue;
                    var mi = m as UMaterialInstance;
                    data.Add(new
                    {
                        cls = m.ExportType, name = m.Name, path = m.GetPathName(), parent = mi?.Parent?.ResolvedObject?.GetPathName(),
                        overrides = mi != null ? Overrides(mi)?.Properties.Select(t => new[] { t.Name.Text, Simple(t.Tag?.GenericValue) }).ToArray() : null,
                        props = m.Properties.Where(t => t.Name.Text != "BasePropertyOverrides").Select(t => new[] { t.Name.Text, Simple(t.Tag?.GenericValue) }).ToArray(),
                        textures = (mi as UMaterialInstanceConstant)?.TextureParameterValues.Length
                    });
                }
            }
            catch (Exception ex) { ConsoleErrSink.Errors++; ConsoleErrSink.FirstSince ??= "LOAD " + ex.Message; }
            finally { ConsoleErrSink.Quiet = false; }
            var e = ConsoleErrSink.Errors - before; pk++; errs += e > 0 ? 1 : 0; objs += data.Count;
            if (data.Count > 0 || e > 0) w.WriteLine(Newtonsoft.Json.JsonConvert.SerializeObject(new { path, errors = e, firstError = ConsoleErrSink.FirstSince, data }));
        }
        foreach (var kv in originals) maps.Types[kv.Key] = kv.Value;
        save("dump-summary.json", new { packages = pk, packagesWithErrors = errs, materialObjects = objs });
    }

    static FStructFallback? Overrides(UMaterialInstance mi) =>
        mi.Properties.FirstOrDefault(t => t.Name.Text == "BasePropertyOverrides")?.Tag?.GenericValue is FScriptStruct { StructType: FStructFallback f } ? f : null;

    static Row VisitClass(DiagnosticFileProvider provider, string path, string cls)
    {
        var before = ConsoleErrSink.Errors; ConsoleErrSink.FirstSince = null; ConsoleErrSink.Quiet = true;
        var data = new List<object>();
        try { var package = provider.LoadPackage(path); foreach (var item in package.ExportsLazy) { var o = item.Value; if (o.ExportType == cls) data.Add(new { name = o.Name, present = o.Properties.Select(t => new { name = t.Name.Text, value = t.Tag?.GenericValue is bool or byte or int or float or double or string or CUE4Parse.UE4.Objects.UObject.FName ? t.Tag?.GenericValue : (t.Tag?.GenericValue is System.Collections.ICollection col ? "count:" + col.Count : t.Tag?.GenericValue?.GetType().Name) }).ToArray() }); } }
        catch (Exception ex) { ConsoleErrSink.Errors++; ConsoleErrSink.FirstSince ??= "LOAD " + ex.Message; }
        finally { ConsoleErrSink.Quiet = false; }
        return new Row(path, ConsoleErrSink.Errors - before, ConsoleErrSink.FirstSince, data.Count, data.ToArray());
    }

    public record Row(string Path, int Errors, string? FirstError, int Objects, object[] Data);

    static Row Visit(DiagnosticFileProvider provider, string path, Func<UMaterialInstance, object> read)
    {
        var before = ConsoleErrSink.Errors; ConsoleErrSink.FirstSince = null; ConsoleErrSink.Quiet = true;
        var data = new List<object>();
        try
        {
            var package = provider.LoadPackage(path);
            foreach (var item in package.ExportsLazy) if (item.Value is UMaterialInstance mi) data.Add(read(mi));
        }
        catch (Exception ex) { ConsoleErrSink.Errors++; ConsoleErrSink.FirstSince ??= "LOAD " + ex.Message; }
        finally { ConsoleErrSink.Quiet = false; }
        return new Row(path, ConsoleErrSink.Errors - before, ConsoleErrSink.FirstSince, data.Count, data.ToArray());
    }
}
