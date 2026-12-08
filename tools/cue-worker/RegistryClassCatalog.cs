// Registries may be complete snapshots or patch deltas under the same path.
// Keep the highest-priority record; lower copies only fill absent packages.
sealed class RegistryClassCatalog {
    public Dictionary<string,HashSet<string>> Classes { get; }=new(StringComparer.OrdinalIgnoreCase);
    public int Merge(Dictionary<string,HashSet<string>> copy) {
        var added=0;
        foreach(var (package,types) in copy)if(Classes.TryAdd(package,new HashSet<string>(types,StringComparer.OrdinalIgnoreCase)))added++;
        return added;
    }
}
