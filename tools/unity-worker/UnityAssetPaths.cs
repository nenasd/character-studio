using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using AssetStudio;

static class UnityAssetPaths {
    static readonly JsonSerializerOptions Json=new(){PropertyNamingPolicy=JsonNamingPolicy.CamelCase,PropertyNameCaseInsensitive=true};
    public static (string[] Cabs,UnityAssetAlias[] Aliases) Resolve(string catalogFile,IEnumerable<string> required,Action<object> emit) {
        var catalog=UnitySourceInventory.ReadCatalog(catalogFile);
        var originals=required.Distinct().ToArray();var aliases=UnityAddressableCatalog.Discover(catalog.Root,originals);
        var wanted=originals.Concat(aliases.Select(a=>a.InternalId)).Select(UnityPathBindings.Normalize).ToHashSet();var found=new List<UnityPathAsset>();
        string cache=Path.Combine(AppContext.BaseDirectory,"source-asset-paths");Directory.CreateDirectory(cache);int done=0;
        // Search every source: a first same-name hit cannot certify a unique original asset path.
        var readable=catalog.Cabs.Select(c=>c.Source).ToHashSet(StringComparer.OrdinalIgnoreCase);
        foreach(var input in catalog.Inputs.Where(i=>readable.Contains(i.Path))) {
            var info=new FileInfo(input.Path);string token=Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(input.Path+"|"+info.Length+"|"+info.LastWriteTimeUtc.Ticks+"|asset-paths-1|"+UnitySourceFormats.Version+UnityPlayerVersion.Find(input)?.CacheSuffix)));
            string file=Path.Combine(cache,token+".json");UnityPathAsset[]? assets=null;
            if(File.Exists(file))try{assets=JsonSerializer.Deserialize<UnityPathAsset[]>(File.ReadAllText(file),Json);}catch(JsonException){}
            if(assets==null){
                var manager=new AssetsManager();UnitySourceLoader.ContainerTypesOnly(manager);
                try{UnitySourceLoader.Load(manager,[input]);assets=UnityPathBindings.Assets(manager);File.WriteAllText(file+".tmp",JsonSerializer.Serialize(assets,Json));File.Move(file+".tmp",file,true);}
                finally{UnitySourceLoader.Clear(manager);}
            }
            found.AddRange(assets.Where(a=>wanted.Contains(UnityPathBindings.Normalize(a.Path))));done++;if(done%200==0||done==catalog.Inputs.Length){emit(new{stage="index-original-asset-paths",completed=done,total=catalog.Inputs.Length,matchedPaths=found.Select(a=>UnityPathBindings.Normalize(a.Path)).Distinct().Count()});GC.Collect();}
        }
        foreach(var path in originals){var keys=aliases.Where(a=>UnityPathBindings.Normalize(a.AssetPath)==UnityPathBindings.Normalize(path)).Select(a=>UnityPathBindings.Normalize(a.InternalId)).Append(UnityPathBindings.Normalize(path)).ToHashSet();var matches=found.Where(a=>keys.Contains(UnityPathBindings.Normalize(a.Path))).Select(a=>(a.Cab,a.PathId)).Distinct().ToArray();if(matches.Length!=1)throw new InvalidDataException((matches.Length==0?"MESH_ASSET_PATH_NOT_INDEXED: ":"AMBIGUOUS_MESH_ASSET_PATH: ")+path);}
        return (found.Select(a=>a.Cab).Distinct(StringComparer.OrdinalIgnoreCase).ToArray(),aliases);
    }
}
