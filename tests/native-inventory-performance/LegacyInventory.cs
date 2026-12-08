using System.Text.Json;
using AssetStudio;

static class LegacySourceInventory {
    static readonly JsonSerializerOptions Json = new() { PropertyNamingPolicy = JsonNamingPolicy.CamelCase, PropertyNameCaseInsensitive = true };
    static string CabName(string value) => Path.GetFileName(value.Replace('\\','/'));
    public static object Index(string root, string? fingerprint, string output, List<UnitySourceInput> inputs, UnitySourceFormats formats, Action<AssetsManager> configure, Func<AssetsManager,object[]> rows, Action<object> emit, Func<object> diagnostics) {
        var shards = new List<UnityEntryShard>(); var cabs = new List<UnityCabReference>(); var clips = new HashSet<string>(); var failures=new List<object>();long objects = 0, clipCount = 0, models = 0; int completed = 0;
        string cache=Path.Combine(AppContext.BaseDirectory,"source-inventory"); Directory.CreateDirectory(cache);
        foreach(var input in inputs) {
            var info = new FileInfo(input.Path);
            string token=Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(System.Text.Encoding.UTF8.GetBytes(input.Path+"|"+info.Length+"|"+info.LastWriteTimeUtc.Ticks+"|inventory-3|"+UnitySourceFormats.Version)));
            string snapshotFile=Path.Combine(cache,token+".json"), rowsFile=Path.Combine(cache,token+".jsonl");
            UnitySourceSnapshot? snapshot=null;
            if(File.Exists(snapshotFile)&&File.Exists(rowsFile))try{snapshot=JsonSerializer.Deserialize<UnitySourceSnapshot>(File.ReadAllText(snapshotFile),Json);}catch(JsonException){}
            if(snapshot?.Errors?.Any(UnityResourceBudget.IsParserMemoryError)==true)snapshot=null;
            if(snapshot==null) {
              var before=JsonSerializer.SerializeToElement(diagnostics(),Json);
              int warningStart=before.GetProperty("sourceWarnings").GetArrayLength(),errorStart=before.GetProperty("sourceErrors").GetArrayLength();
              var manager = new AssetsManager(); configure(manager);
              try {
                var offsets=new Dictionary<SerializedFile,long>();
                UnitySourceLoader.Load(manager, [input],(file,source,segment)=>offsets.Add(file,segment.Offset));
                var sourceCabs=new List<UnityCabReference>(); long sourceObjects=0,sourceClips=0;
                foreach(var file in manager.AssetsFileList) {
                    sourceCabs.Add(new(CabName(file.fileName), input.Path, file.m_Externals.Select(e => CabName(e.fileName)).Distinct(StringComparer.OrdinalIgnoreCase).ToArray(),offsets[file],file.m_Objects.Any(o=>o.classID==(int)ClassIDType.AnimationClip)));
                    sourceObjects += file.m_Objects.Count; sourceClips += file.m_Objects.Count(o=>o.classID==(int)ClassIDType.AnimationClip);
                }
                int count=0;
                using(var writer=new StreamWriter(rowsFile+".tmp",false,new System.Text.UTF8Encoding(false)))
                foreach(var row in rows(manager)) {
                    var node=System.Text.Json.Nodes.JsonNode.Parse(JsonSerializer.Serialize(row,Json))!.AsObject();
                    node["sourceInput"]=input.Path; writer.WriteLine(node.ToJsonString(Json)); count++;
                }
                File.Move(rowsFile+".tmp",rowsFile,true);
                var after=JsonSerializer.SerializeToElement(diagnostics(),Json);
                snapshot=new(sourceObjects,sourceClips,sourceCabs.ToArray(),sourceClips>0?[input.Path]:[],new(rowsFile,count),after.GetProperty("sourceWarnings").EnumerateArray().Skip(warningStart).Select(e=>e.GetString()!).ToArray(),after.GetProperty("sourceErrors").EnumerateArray().Skip(errorStart).Select(e=>e.GetString()!).ToArray());
                File.WriteAllText(snapshotFile+".tmp",JsonSerializer.Serialize(snapshot,Json));File.Move(snapshotFile+".tmp",snapshotFile,true);
              } catch(Exception error)when((error is IOException or NotSupportedException or InvalidDataException)&&!error.Message.StartsWith("RESOURCE_BUDGET_EXCEEDED:")) {
                  failures.Add(new{source=input.Path,message=error.Message});Logger.Warning("Source index failed: "+input.Path+"; "+error.Message);emit(new{stage="index-source-warning",source=input.Path,message=error.Message});completed++;continue;
              } finally { UnitySourceLoader.Clear(manager); }
            } else {foreach(var warning in snapshot.Warnings??[])Logger.Warning(warning);foreach(var error in snapshot.Errors??[])Logger.Error(error);}
            cabs.AddRange(snapshot.Cabs);foreach(var source in snapshot.ClipSources)clips.Add(source);objects+=snapshot.Objects;clipCount+=snapshot.Clips;models+=snapshot.Shard.Count;
            if(snapshot.Shard.Count>0)shards.Add(snapshot.Shard);
            completed++;
            if(completed % 100 == 0 || completed == inputs.Count) { emit(new { stage = "index-source-bundles", completed, total = inputs.Count, models }); GC.Collect(); }
        }
        string catalog = Path.Combine(output,"source-catalog.json");
        File.WriteAllText(catalog, JsonSerializer.Serialize(new UnitySourceCatalog(Path.GetFullPath(root), fingerprint, UnitySourceFormats.Version, inputs.ToArray(), cabs.ToArray(), clips.ToArray()), Json));
        if(objects == 0) throw new InvalidDataException("UNITY_SOURCE_OBJECTS_UNREADABLE: 알려진 형식의 파일을 찾았지만 객체를 해석하지 못했습니다. sourceErrors·sourceWarnings를 확인하세요.");
        return new { backend = "assetstudiomod", entries = Array.Empty<object>(), entryShards=shards, totalEntries=models, totalObjects = objects, originalClipCount = clipCount, sourceIndexFile = catalog, sourceFormats = formats.Evidence, unknownSourceFiles = formats.UnknownFiles, sourceFailures=failures,unloadedArchives=failures.Count,indexComplete=failures.Count==0, indexing = "bounded-source-batches-and-paged-disk-inventory", identitySelection = true, diagnostics = diagnostics(), assemblyVerified = false };
    }
    public static UnitySourceInput[] Resolve(string catalogPath, string root, string? fingerprint, string sourceInput, string cab, bool compatibleMotions, IEnumerable<string>? additionalCabs=null,bool includeDependencies=true) {
        var catalog = JsonSerializer.Deserialize<UnitySourceCatalog>(File.ReadAllText(catalogPath), Json)!;
        if(catalog.FormatVersion != UnitySourceFormats.Version || !string.Equals(Path.GetFullPath(root),catalog.Root,StringComparison.OrdinalIgnoreCase) || fingerprint != catalog.Fingerprint) throw new InvalidDataException("SOURCE_CATALOG_STALE: 원본 목록을 다시 조사하세요.");
        if(!catalog.Inputs.Any(i=>string.Equals(i.Path,sourceInput,StringComparison.OrdinalIgnoreCase))) throw new InvalidDataException("SOURCE_NOT_INDEXED");
        var cabSources = catalog.Cabs.GroupBy(c=>c.Name,StringComparer.OrdinalIgnoreCase).ToDictionary(g=>g.Key,g=>g.Distinct().ToArray(),StringComparer.OrdinalIgnoreCase);
        if(!cabSources.TryGetValue(cab,out var selected)||!selected.Any(c=>c.Source.Equals(sourceInput,StringComparison.OrdinalIgnoreCase)))throw new InvalidDataException("SOURCE_CAB_NOT_INDEXED");
        var visited=new HashSet<string>(StringComparer.OrdinalIgnoreCase); var needed = new List<UnityCabReference>(); var queue = new Queue<string>(new[]{cab});
        foreach(var extra in additionalCabs??[])queue.Enqueue(extra);
        if(compatibleMotions)foreach(var clip in catalog.Cabs.Where(c=>c.HasClips))queue.Enqueue(clip.Name);
        while(queue.TryDequeue(out var name)) {
            if(!visited.Add(name))continue;
            if(!cabSources.TryGetValue(name,out var targets)){if(name.Equals("unity default resources",StringComparison.OrdinalIgnoreCase)||name.Equals("unity_builtin_extra",StringComparison.OrdinalIgnoreCase)||name.Equals("unity editor resources",StringComparison.OrdinalIgnoreCase))continue;throw new InvalidDataException("SOURCE_DEPENDENCY_NOT_INDEXED: " + name);}
            if(targets.Length!=1)throw new InvalidDataException("AMBIGUOUS_SOURCE_CAB: " + name);
            var reference=targets[0];needed.Add(reference);if(includeDependencies)foreach(var dependency in reference.Dependencies)queue.Enqueue(dependency);
        }
        return catalog.Inputs.Where(i=>needed.Any(c=>c.Source.Equals(i.Path,StringComparison.OrdinalIgnoreCase))).Select(i=>i with{Segments=i.Segments.Where(s=>needed.Any(c=>c.Source.Equals(i.Path,StringComparison.OrdinalIgnoreCase)&&c.Offset==s.Offset)).ToArray()}).ToArray();
    }
}