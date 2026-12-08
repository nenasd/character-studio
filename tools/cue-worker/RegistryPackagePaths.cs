// /Game belongs to the project that supplied this registry, not whichever
// auxiliary project happened to be mounted first by the file provider.
sealed class RegistryPackagePaths {
    readonly Dictionary<string,string> canonical = new(StringComparer.OrdinalIgnoreCase);
    readonly Dictionary<string,List<string>> gameAliases = new(StringComparer.OrdinalIgnoreCase);
    public RegistryPackagePaths(IEnumerable<string> packages) {
        foreach(var raw in packages) {
            var p=raw.Replace('\\','/').TrimStart('/');canonical.TryAdd(p,raw);
            var marker=p.IndexOf("/Content/",StringComparison.OrdinalIgnoreCase);
            if(marker<1 || p[..marker].Equals("Engine",StringComparison.OrdinalIgnoreCase))continue;
            var alias="Game/"+p[(marker+9)..];
            if(!gameAliases.TryGetValue(alias,out var list))gameAliases[alias]=list=new();
            if(!list.Contains(raw,StringComparer.OrdinalIgnoreCase))list.Add(raw);
        }
    }
    public string? Resolve(string packageName,string registryPath,string fallback) {
        var p=packageName.Replace('\\','/').TrimStart('/');
        if(!p.EndsWith(".uasset",StringComparison.OrdinalIgnoreCase))p+=".uasset";
        if(p.StartsWith("Game/",StringComparison.OrdinalIgnoreCase)) {
            var origin=registryPath.Replace('\\','/').TrimStart('/');
            var tree=p[5..];if(tree.StartsWith("Content/",StringComparison.OrdinalIgnoreCase))tree=tree[8..];
            // Walk registry ancestors to support nested auxiliary projects too.
            for(var slash=origin.LastIndexOf('/');slash>0;slash=origin.LastIndexOf('/')) {
                origin=origin[..slash];
                if(!origin.Equals("Engine",StringComparison.OrdinalIgnoreCase)&&canonical.TryGetValue(origin+"/Content/"+tree,out var contextual))return contextual;
            }
            if(gameAliases.TryGetValue("Game/"+tree,out var choices)&&choices.Count==1)return choices[0];
            // Do not guess ownership when several projects expose the same alias.
            return null;
        }
        if(canonical.TryGetValue(p,out var direct))return direct;
        if(p.StartsWith("Engine/",StringComparison.OrdinalIgnoreCase)) {
            var tree=p[7..];if(!tree.StartsWith("Content/",StringComparison.OrdinalIgnoreCase))tree="Content/"+tree;
            if(canonical.TryGetValue("Engine/"+tree,out var engine))return engine;
        }
        return canonical.GetValueOrDefault(fallback.Replace('\\','/').TrimStart('/'));
    }
}
