using System.Text.Json;
using AssetStudio;

record UnitySourceCatalog(string Root, string? Fingerprint, string FormatVersion, UnitySourceInput[] Inputs, UnityCabReference[] Cabs, string[] ClipSources);
record UnityCabReference(string Name, string Source, string[] Dependencies, long Offset=0, bool HasClips=false);
record UnityEntryShard(string Path, int Count);
record UnityInputStamp(string Path,long Length,long WriteTicks);
// Per-input read outcome for failure diagnosis (docs/failure-diagnostics.md step 5).
// Describes what each planned/discovered input yielded; never used for selection.
record UnityInputDiagnostic(string Source, string State, long Objects, long Models, int Warnings, int Errors, bool Cached, string? Message=null,
    [property: System.Text.Json.Serialization.JsonIgnore(Condition=System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)] string? PlayerVersion=null);
record UnitySourceSnapshot(long Objects, long Clips, UnityCabReference[] Cabs, string[] ClipSources, UnityEntryShard Shard, string[]? Warnings=null, string[]? Errors=null,UnitySourceInput[]? LoadedInputs=null,UnityInputStamp[]? SourceStamps=null);
static class UnitySourceInventory {
    static readonly JsonSerializerOptions Json = new() { PropertyNamingPolicy = JsonNamingPolicy.CamelCase, PropertyNameCaseInsensitive = true };
    static string CabName(string value) => Path.GetFileName(value.Replace('\\','/'));
    public static object Index(string root, string? fingerprint, string output, List<UnitySourceInput> inputs, UnitySourceFormats formats, Action<AssetsManager> configure, Func<AssetsManager,object[]> rows, Action<object> emit, Func<object> diagnostics) {
        var shards = new List<UnityEntryShard>(); var cabs = new List<UnityCabReference>(); var clips = new HashSet<string>(); var failures=new List<object>();var inputRows=new List<UnityInputDiagnostic>();long objects = 0, clipCount = 0, models = 0; int completed = 0;
        var allInputs=inputs.ToDictionary(i=>i.Key,StringComparer.OrdinalIgnoreCase);
        var pendingInputs=new List<UnitySourceInput>(inputs);
        string cache=Path.Combine(AppContext.BaseDirectory,"source-inventory"); Directory.CreateDirectory(cache);
        for(int inputAt=0;inputAt<pendingInputs.Count;inputAt++) {
            var input=pendingInputs[inputAt];
            var info = new FileInfo(input.Path);
            var player = UnityPlayerVersion.Find(input);
            string token=Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(System.Text.Encoding.UTF8.GetBytes(input.Path+"|"+info.Length+"|"+info.LastWriteTimeUtc.Ticks+"|inventory-4-owners|"+UnitySourceFormats.Version+player?.CacheSuffix)));
            string snapshotFile=Path.Combine(cache,token+".json"), rowsFile=Path.Combine(cache,token+".jsonl");
            UnitySourceSnapshot? snapshot=null;
            if(File.Exists(snapshotFile)&&File.Exists(rowsFile))try{snapshot=JsonSerializer.Deserialize<UnitySourceSnapshot>(File.ReadAllText(snapshotFile),Json);}catch(JsonException){}
            if(snapshot?.Errors?.Any(UnityResourceBudget.IsParserMemoryError)==true)snapshot=null;
            if(snapshot!=null&&(snapshot.SourceStamps==null||snapshot.SourceStamps.Any(s=>{var f=new FileInfo(s.Path);return !f.Exists||f.Length!=s.Length||f.LastWriteTimeUtc.Ticks!=s.WriteTicks;})))snapshot=null;
            // A cached snapshot recorded its rows file by absolute path; caches moved between worker folders kept the old
            // folder's path, which breaks once that folder is cleaned. The rows file is always this token's file here (checked above).
            if(snapshot!=null)snapshot=snapshot with{Shard=snapshot.Shard with{Path=rowsFile}};
            bool cachedSnapshot=snapshot!=null;
            if(snapshot==null) {
              var before=JsonSerializer.SerializeToElement(diagnostics(),Json);
              int warningStart=before.GetProperty("sourceWarnings").GetArrayLength(),errorStart=before.GetProperty("sourceErrors").GetArrayLength();
              var manager = new AssetsManager(); configure(manager);
              try {
                var offsets=new Dictionary<SerializedFile,long>();
                UnitySourceLoader.Load(manager, [input],(file,source,segment)=>offsets.Add(file,segment.Offset));
                var sourceCabs=new List<UnityCabReference>(); long sourceObjects=0,sourceClips=0;
                foreach(var file in manager.AssetsFileList) {
                    var owner=UnitySourceLoader.SourceOf(file)??throw new InvalidDataException("SOURCE_OWNER_CONTEXT_MISSING");
                    sourceCabs.Add(new(CabName(file.fileName), owner.Input.Path, file.m_Externals.Select(e => CabName(e.fileName)).Distinct(StringComparer.OrdinalIgnoreCase).ToArray(),offsets[file],file.m_Objects.Any(o=>o.classID==(int)ClassIDType.AnimationClip)));
                    if(!StringComparer.OrdinalIgnoreCase.Equals(owner.Input.Key,input.Key))continue;
                    sourceObjects += file.m_Objects.Count; sourceClips += file.m_Objects.Count(o=>o.classID==(int)ClassIDType.AnimationClip);
                }
                int count=0;
                using(var writer=new StreamWriter(rowsFile+".tmp",false,new System.Text.UTF8Encoding(false)))
                foreach(var row in rows(manager)) {
                    var node=System.Text.Json.Nodes.JsonNode.Parse(JsonSerializer.Serialize(row,Json))!.AsObject();
                    var rowOwner=node["sourceInput"]?.GetValue<string>()??throw new InvalidDataException("SOURCE_ROW_OWNER_CONTEXT_MISSING");
                    if(!StringComparer.OrdinalIgnoreCase.Equals(Path.GetFullPath(rowOwner),input.Key))continue;
                    node["sourceInput"]=input.Path; writer.WriteLine(node.ToJsonString(Json)); count++;
                }
                File.Move(rowsFile+".tmp",rowsFile,true);
                var after=JsonSerializer.SerializeToElement(diagnostics(),Json);
                var loaded=manager.AssetsFileList.Select(f=>UnitySourceLoader.SourceOf(f)!).ToArray();
                var stamps=loaded.Select(s=>new UnityInputStamp(s.Input.Path,s.Length,s.WriteTicks))
                    .Concat(loaded.Select(s=>s.PlayerVersion?.Stamp).Append(player?.Stamp).OfType<UnityInputStamp>()).Distinct().ToArray();
                if(stamps.Any(s=>{var f=new FileInfo(s.Path);return !f.Exists||f.Length!=s.Length||f.LastWriteTimeUtc.Ticks!=s.WriteTicks;}))throw new InvalidDataException("SOURCE_CHANGED_DURING_INDEX");
                snapshot=new(sourceObjects,sourceClips,sourceCabs.ToArray(),sourceClips>0?[input.Path]:[],new(rowsFile,count),after.GetProperty("sourceWarnings").EnumerateArray().Skip(warningStart).Select(e=>e.GetString()!).ToArray(),after.GetProperty("sourceErrors").EnumerateArray().Skip(errorStart).Select(e=>e.GetString()!).ToArray(),loaded.Select(s=>s.Input).DistinctBy(i=>i.Key,StringComparer.OrdinalIgnoreCase).ToArray(),stamps);
                File.WriteAllText(snapshotFile+".tmp",JsonSerializer.Serialize(snapshot,Json));File.Move(snapshotFile+".tmp",snapshotFile,true);
              } catch(Exception error)when((error is IOException or NotSupportedException or InvalidDataException)&&!error.Message.StartsWith("RESOURCE_BUDGET_EXCEEDED:")) {
                  failures.Add(new{source=input.Path,message=error.Message});inputRows.Add(new(input.Path,"failed",0,0,0,0,false,error.Message));Logger.Warning("Source index failed: "+input.Path+"; "+error.Message);emit(new{stage="index-source-warning",source=input.Path,message=error.Message});completed++;continue;
              } finally { UnitySourceLoader.Clear(manager); }
            } else {foreach(var warning in snapshot.Warnings??[])Logger.Warning(warning);foreach(var error in snapshot.Errors??[])Logger.Error(error);}
            // Dependencies own their own rows. Schedule an owner once rather
            // than losing it or repeating its rows under every referencing file.
            foreach(var loaded in snapshot.LoadedInputs??[])if(allInputs.TryAdd(loaded.Key,loaded))pendingInputs.Add(loaded);
            cabs.AddRange(snapshot.Cabs);foreach(var source in snapshot.ClipSources)clips.Add(source);objects+=snapshot.Objects;clipCount+=snapshot.Clips;models+=snapshot.Shard.Count;
            if(snapshot.Shard.Count>0)shards.Add(snapshot.Shard);
            inputRows.Add(new(input.Path,snapshot.Objects==0?"read-no-objects":snapshot.Shard.Count==0?"read-no-models":"read",snapshot.Objects,snapshot.Shard.Count,snapshot.Warnings?.Length??0,snapshot.Errors?.Length??0,cachedSnapshot,PlayerVersion:player?.Release));
            completed++;
            if(completed % 100 == 0 || completed == pendingInputs.Count) { emit(new { stage = "index-source-bundles", completed, total = pendingInputs.Count, models }); GC.Collect(); }
        }
        string catalog = Path.Combine(output,"source-catalog.json");
        var uniqueCabs=new Dictionary<(string,string,long),UnityCabReference>();
        foreach(var cab in cabs){var key=(cab.Name.ToLowerInvariant(),Path.GetFullPath(cab.Source).ToLowerInvariant(),cab.Offset);if(uniqueCabs.TryGetValue(key,out var prior)){if(prior.HasClips!=cab.HasClips||!prior.Dependencies.SequenceEqual(cab.Dependencies,StringComparer.OrdinalIgnoreCase))throw new InvalidDataException("CONFLICTING_SOURCE_CAB_METADATA");}else uniqueCabs.Add(key,cab);}
        File.WriteAllText(catalog, JsonSerializer.Serialize(new UnitySourceCatalog(Path.GetFullPath(root), fingerprint, UnitySourceFormats.Version, allInputs.Values.ToArray(), uniqueCabs.Values.ToArray(), clips.ToArray()), Json));
        // Written before the empty-index check so a failed job keeps it.
        var inputSummary=WriteInputDiagnostics(output,inputs.Count,inputRows);
        if(objects == 0) throw new InvalidDataException("UNITY_SOURCE_OBJECTS_UNREADABLE: 알려진 형식의 파일을 찾았지만 객체를 해석하지 못했습니다. sourceErrors·sourceWarnings를 확인하세요.");
        return new { backend = "assetstudiomod", entries = Array.Empty<object>(), entryShards=shards, totalEntries=models, totalObjects = objects, originalClipCount = clipCount, sourceIndexFile = catalog, sourceFormats = formats.Evidence, unknownSourceFiles = formats.UnknownFiles, sourceFailures=failures,unloadedArchives=failures.Count,indexComplete=failures.Count==0,inputCoverage=new{scope="planned-inputs-and-parser-discovered-dependencies",planned=inputs.Count,discoveredDependencies=pendingInputs.Count-inputs.Count,processed=completed,installationCoverageVerified=false}, inputDiagnostics=inputSummary, indexing = "bounded-source-batches-and-paged-disk-inventory", identitySelection = true, diagnostics = diagnostics(), assemblyVerified = false };
    }
    // Full rows go to a file; the result carries counts and a few examples per non-read state.
    static object WriteInputDiagnostics(string output, int planned, List<UnityInputDiagnostic> rows) {
        string file=Path.Combine(output,"input-diagnostics.json");
        var counts=rows.GroupBy(r=>r.State).ToDictionary(g=>g.Key,g=>g.Count());
        var summary=new{schema="unity-input-diagnostics/v1",file,planned,inputs=rows.Count,cached=rows.Count(r=>r.Cached),states=counts,
            examples=rows.Where(r=>r.State!="read").GroupBy(r=>r.State).ToDictionary(g=>g.Key,g=>g.Take(5).ToArray())};
        File.WriteAllText(file+".tmp",JsonSerializer.Serialize(new{summary.schema,planned,inputs=rows.Count,states=counts,rows},Json));File.Move(file+".tmp",file,true);
        return summary;
    }
    static readonly MetadataFileSnapshot<UnitySourceCatalog> Snapshot=new(StringComparer.OrdinalIgnoreCase);
    public static int CatalogReads=>Snapshot.Reads;public static int CatalogHits=>Snapshot.Hits;
    public static void ClearReadSnapshot()=>Snapshot.Clear();
    public static UnitySourceCatalog ReadCatalog(string path)=>Snapshot.Read(path,file=>JsonSerializer.Deserialize<UnitySourceCatalog>(File.ReadAllText(file),Json)??throw new InvalidDataException("SOURCE_CATALOG_UNREADABLE"));
    public static UnitySourceInput[] Resolve(string catalogPath, string root, string? fingerprint, string sourceInput, string cab, bool compatibleMotions, IEnumerable<string>? additionalCabs=null,bool includeDependencies=true)
        =>Resolve(ReadCatalog(catalogPath),root,fingerprint,sourceInput,cab,compatibleMotions,additionalCabs,includeDependencies);
    public static UnitySourceInput[] Resolve(UnitySourceCatalog catalog, string root, string? fingerprint, string sourceInput, string cab, bool compatibleMotions, IEnumerable<string>? additionalCabs=null,bool includeDependencies=true) {
        if(catalog.FormatVersion != UnitySourceFormats.Version || !string.Equals(Path.GetFullPath(root),catalog.Root,StringComparison.OrdinalIgnoreCase) || fingerprint != catalog.Fingerprint) throw new InvalidDataException("SOURCE_CATALOG_STALE: 원본 목록을 다시 조사하세요.");
        var lookup=UnityCatalogLookup.For(catalog);
        if(!lookup.ContainsInput(sourceInput)) throw new InvalidDataException("SOURCE_NOT_INDEXED");
        var cabSources = lookup.DistinctCabs;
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
        // Preserve input/segment order and every exact source offset without a cross-product scan.
        var offsets=needed.GroupBy(c=>c.Source,StringComparer.OrdinalIgnoreCase).ToDictionary(g=>g.Key,g=>g.Select(c=>c.Offset).ToHashSet(),StringComparer.OrdinalIgnoreCase);
        return lookup.SelectOffsets(offsets);
    }
}
