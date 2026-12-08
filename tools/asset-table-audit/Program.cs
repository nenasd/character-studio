using System.Text.Json;
using CUE4Parse.FileProvider;
using CUE4Parse.Encryption.Aes;
using CUE4Parse.UE4.Objects.Core.Misc;
using CUE4Parse.UE4.Versions;
using CUE4Parse.MappingsProvider.Usmap;
using CUE4Parse.UE4.Assets.Exports.Engine;
using Newtonsoft.Json;
var cfg=JsonDocument.Parse(File.ReadAllText(args[0])).RootElement;
string Get(string k)=>cfg.TryGetProperty(k,out var v)&&v.ValueKind==JsonValueKind.String?v.GetString()!:"";
var output=Path.GetFullPath(args[1]);Directory.CreateDirectory(output);
using var provider=new DefaultFileProvider(Get("root"),SearchOption.AllDirectories,new VersionContainer(Enum.Parse<EGame>(Get("version"))),StringComparer.OrdinalIgnoreCase);
provider.Initialize();provider.Mount();
if(Get("mappingFile") is {Length:>0} mapping)provider.MappingsContainer=new FileUsmapTypeMappingsProvider(mapping);
if(Get("keyFile") is {Length:>0} keyFile)foreach(var key in JsonDocument.Parse(File.ReadAllText(keyFile)).RootElement.EnumerateArray())provider.SubmitKey(new FGuid(key.GetProperty("guid").GetString()!),new FAesKey(key.GetProperty("key").GetString()!));
provider.PostMount();
var rows=new List<object>();
foreach(var asset in File.ReadAllLines(args[2]).Where(s=>s.Length>0)){
 try{var exports=provider.LoadPackage(asset).GetExports().ToArray();var data=JsonConvert.SerializeObject(exports,Formatting.Indented);var file=Path.GetFileNameWithoutExtension(asset)+"-"+rows.Count+".json";File.WriteAllText(Path.Combine(output,file),data);rows.Add(new{asset,file,exports=exports.Length,tableRows=exports.OfType<UDataTable>().Sum(t=>t.RowMap?.Count??0),status="read"});}
 catch(Exception e){rows.Add(new{asset,status="failed",errorType=e.GetType().Name,message=e.Message});}
}
File.WriteAllText(Path.Combine(output,"summary.json"),System.Text.Json.JsonSerializer.Serialize(rows,new JsonSerializerOptions{WriteIndented=true}));Console.WriteLine(System.Text.Json.JsonSerializer.Serialize(rows));
