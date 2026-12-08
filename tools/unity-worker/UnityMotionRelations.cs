using System.Text.Json;
using System.Text.RegularExpressions;
using AssetStudio;
using Remold.Core.Tables;
// Schema adapter: original model codes + action templates + validated address catalog.
static class UnityMotionRelations {
 static List<PbMessage> Rows(string file){var info=new FileInfo(file);if(info.Length<4||info.Length>64L*1024*1024)throw new InvalidDataException("MOTION_TABLE_SIZE_INVALID");return PbMessage.Parse(File.ReadAllBytes(file).AsSpan(4)).Repeated(1).ToList();}
 public static object Plan(GameObject root,string sourceRoot,string catalogFile){
  var paths=UnityPathBindings.Collect(root).Select(b=>b.AssetPath.Replace('\\','/')).ToArray();var addresses=new HashSet<string>();var evidence=new List<object>();
  foreach(var table in Directory.EnumerateFiles(sourceRoot,"ModelConfigData.bytes",new EnumerationOptions{RecurseSubdirectories=true,MaxRecursionDepth=6,AttributesToSkip=FileAttributes.ReparsePoint})){
   var folder=Path.GetDirectoryName(table)!;var stems=Rows(table).Select(r=>r.Str(2)).Where(s=>!string.IsNullOrEmpty(s)&&(root.m_Name==s||paths.Any(p=>p.Split('/').Contains(s,StringComparer.Ordinal)))).Distinct().ToArray();
   foreach(var stem in stems){var token=Regex.Match(stem!,@"(^.*?)(SSR|SR|R|Dorm)\d*$");string owner=token.Success&&token.Groups[1].Length>0?token.Groups[1].Value:stem!;
    foreach(var (file,fields,location,suffix) in new[]{("DormFormationData",new[]{10},"Dorm_Timeline","Dorm"),("DromInteractData",new[]{8},"Dorm_Timeline","Dorm"),("LobbyActionListData",new[]{6,7,19},"Lobby_Timeline","Lobby"),("LobbyActionData",new[]{5},"Lobby_Timeline","Lobby")}){
     var source=Path.Combine(folder,file+".bytes");if(!File.Exists(source))continue;foreach(var row in Rows(source))foreach(int field in fields){var value=row.Str(field);if(string.IsNullOrEmpty(value)||value.Length>256||value.Contains('/')||value.Contains('\\'))continue;string name;try{name=string.Format(System.Globalization.CultureInfo.InvariantCulture,value,stem);}catch(FormatException){continue;}addresses.Add($"Assets/ConfigPrefab/Nonbattle_Timeline/{location}/{owner}{suffix}/{name}.prefab");}
    }evidence.Add(new{basis="original-model-code-mesh-path-and-action-template-schema",model=stem,table});
   }
  }
  var info=new FileInfo(catalogFile);var key=Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(System.Text.Encoding.UTF8.GetBytes(catalogFile+"|"+info.Length+"|"+info.LastWriteTimeUtc.Ticks+"|motion-relations-v1|"+string.Join('\n',addresses.Order()))));var cache=Path.Combine(AppContext.BaseDirectory,"motion-relations");Directory.CreateDirectory(cache);var cacheFile=Path.Combine(cache,key+".json");if(File.Exists(cacheFile))try{if(new FileInfo(cacheFile).Length<=8L*1024*1024){using var saved=JsonDocument.Parse(File.ReadAllText(cacheFile));if(saved.RootElement.GetProperty("schemaVersion").GetInt32()==1&&saved.RootElement.GetProperty("cabs").ValueKind==JsonValueKind.Array)return saved.RootElement.Clone();}}catch(Exception e)when(e is JsonException or IOException or InvalidOperationException or KeyNotFoundException){}
  var aliases=UnityAddressableCatalog.Discover(sourceRoot,addresses);if(aliases.Length==0)return new{schemaVersion=1,mode="unresolved",cabs=Array.Empty<string>(),evidence};
  var resolved=UnityAssetPaths.Resolve(catalogFile,aliases.Select(a=>a.AssetPath),_=>{});var catalog=UnitySourceInventory.ReadCatalog(catalogFile);var byName=UnityCatalogLookup.For(catalog).Cabs;var pending=new Queue<string>(resolved.Cabs);var seen=new HashSet<string>(StringComparer.OrdinalIgnoreCase);var clips=new HashSet<string>();
  while(pending.TryDequeue(out var name)){if(!seen.Add(name))continue;if(!byName.TryGetValue(name,out var entries)||entries.Length!=1)throw new InvalidDataException("MOTION_RELATION_CAB_AMBIGUOUS");var c=entries[0];if(c.HasClips)clips.Add(c.Name);foreach(var dependency in c.Dependencies)if(byName.ContainsKey(dependency))pending.Enqueue(dependency);}
  var result=new{schemaVersion=1,mode=clips.Count>0?"source-action-relations":"unresolved",cabs=clips.Order().ToArray(),evidence,addresses=aliases.Select(a=>new{a.AssetPath,a.Catalog,a.Key,a.Rule}).ToArray(),completeForAllGameAnimations=false};var temporary=cacheFile+"."+Environment.ProcessId+".tmp";File.WriteAllText(temporary,JsonSerializer.Serialize(result,new JsonSerializerOptions{PropertyNamingPolicy=JsonNamingPolicy.CamelCase}));File.Move(temporary,cacheFile,true);return result;
 }
}
