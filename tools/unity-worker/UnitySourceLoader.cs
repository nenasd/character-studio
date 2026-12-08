using System.Reflection;
using System.Runtime.ExceptionServices;
using AssetStudio;

// Narrow bridge for the pinned AssetStudioMod 0.19.0 binary's stream loader.
// Mirrors Load's queue/cleanup/read/process order, preserving ORIGINAL paths.
// No private field is patched to inject game-specific state. Fail closed on API drift.
static class UnitySourceLoader {
    public sealed record Location(UnitySourceInput Input,UnitySourceSegment Segment,long Length,long WriteTicks,UnityPlayerVersion? PlayerVersion);
    static readonly System.Runtime.CompilerServices.ConditionalWeakTable<SerializedFile,Location> Sources = new();
    public static Location? SourceOf(SerializedFile file)=>Sources.TryGetValue(file,out var source)?source:null;
    static readonly System.Runtime.CompilerServices.ConditionalWeakTable<AssetsManager,List<Stream>> Streams = new();
    public static void Clear(AssetsManager manager) {
        try { manager.Clear(); } finally { if(Streams.TryGetValue(manager,out var streams)) {foreach(var stream in streams)stream.Dispose(); Streams.Remove(manager);} }
    }
    const BindingFlags Private = BindingFlags.Instance | BindingFlags.NonPublic;
    static MethodInfo Method(string name, params Type[] types) => typeof(AssetsManager).GetMethod(name, Private, types) ?? throw new NotSupportedException("SOURCE_LOADER_API_CHANGED: " + name);
    static T Field<T>(AssetsManager manager, string name) => (T)(typeof(AssetsManager).GetField(name, Private)?.GetValue(manager) ?? throw new NotSupportedException("SOURCE_LOADER_API_CHANGED: " + name));
    public static void AddInventoryTypes(AssetsManager manager) => Field<HashSet<ClassIDType>>(manager,"filteredAssetTypesList").UnionWith(new[]{ClassIDType.Animator,ClassIDType.Animation});
    public static void AllTypesForAudit(AssetsManager manager) => Field<HashSet<ClassIDType>>(manager,"filteredAssetTypesList").Clear();
    public static void ContainerTypesOnly(AssetsManager manager) {var types=Field<HashSet<ClassIDType>>(manager,"filteredAssetTypesList");types.Clear();types.Add(ClassIDType.AssetBundle);}
    static object? Call(MethodInfo method, AssetsManager manager, params object[] args) {
        try { return method.Invoke(manager, args); }
        catch(TargetInvocationException e) when(e.InnerException != null) { ExceptionDispatchInfo.Capture(e.InnerException).Throw(); throw; }
    }
    public static void Load(AssetsManager manager, IEnumerable<UnitySourceInput> inputs, Action<SerializedFile,UnitySourceInput,UnitySourceSegment>? loaded=null) {
        var planned=inputs.ToArray();UnityResourceBudget.Plan(planned);
        var load = Method("LoadFile", typeof(FileReader), typeof(bool));
        var read = Method("ReadAssets"); var process = Method("ProcessAssets");
        var queue = Field<List<string>>(manager, "importFiles");
        var hashes = Field<HashSet<string>>(manager, "importFilesHash");
        var paths = planned.ToDictionary(i => System.IO.Path.GetFullPath(i.Path), StringComparer.OrdinalIgnoreCase);
        foreach(var input in paths.Values) { queue.Add(input.Path); hashes.Add(System.IO.Path.GetFileName(input.Path)); }
        try {
            for (int i = 0; i < queue.Count; i++) {
                string path = queue[i];
                if (paths.TryGetValue(System.IO.Path.GetFullPath(path), out var input)) {
                    var player = UnityPlayerVersion.Find(input);
                    foreach (var segment in input.Segments) {
                        UnityResourceBudget.Usage();
                        var version = segment.VersionStripped ? player : null;
                        var sourceInfo=new FileInfo(input.Path);var location=new Location(input,segment,sourceInfo.Length,sourceInfo.LastWriteTimeUtc.Ticks,version);
                        var stream = input.Open(segment); Streams.GetOrCreateValue(manager).Add(stream); FileReader reader;
                        try { reader = new FileReader(path, stream); } catch { stream.Dispose(); throw; }
                        int previous=manager.AssetsFileList.Count;
                        var previousVersion = manager.Options.CustomUnityVersion;
                        try {
                            if (version != null) manager.Options.CustomUnityVersion = new UnityVersion(version.Release);
                            if (!(bool)Call(load, manager, reader, false)!) throw new InvalidDataException("SOURCE_PARSER_REJECTED: " + path);
                        } finally { manager.Options.CustomUnityVersion = previousVersion; }
                        UnityResourceBudget.Usage();
                        foreach(var file in manager.AssetsFileList.Skip(previous)){Sources.Add(file,location);loaded?.Invoke(file,input,segment);}
                    }
                } else {
                    // Dependencies appended by AssetStudio still pass through format detection.
                    var formats = new UnitySourceFormats();
                    var dependency = formats.Discover(path).SingleOrDefault();
                    if(dependency == null) throw new InvalidDataException("UNREADABLE_SOURCE_DEPENDENCY: " + path);
                    UnityResourceBudget.Plan(paths.Values.Append(dependency));
                    paths.Add(System.IO.Path.GetFullPath(path), dependency);
                    i--; // Process the dependency via the same path on the next iteration.
                }
            }
        } finally {
            queue.Clear(); hashes.Clear(); Field<HashSet<string>>(manager,"noexistFiles").Clear(); Field<HashSet<string>>(manager,"assetsFileListHash").Clear();
        }
        if(manager.AssetsFileList.Count > 0) { UnityResourceBudget.Usage();Call(read, manager);UnityResourceBudget.Usage();Call(process, manager);UnityResourceBudget.Usage(); }
    }
}
