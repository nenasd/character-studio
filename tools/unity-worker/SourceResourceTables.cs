using System.Security.Cryptography;
using System.Text.Json;
using System.Text.RegularExpressions;
using Remold.Core.Tables;

record SourcePartChoice(long SlotId,long VariantId,long[] ResourceIds,string[] Tokens);
record SourcePartTableFile(string Path,string Sha256);
// Every option the original slot table owns. Default comes from the verified flag; order fields only sort/label.
record SourcePartVariant(long VariantId,long Order,bool Default,long[] ResourceIds,string[] Tokens,string? Problem);
record SourcePartSlot(long SlotId,long Order,SourcePartVariant[] Variants);
record SourcePartRecipe(string Profile,long[] ModelIds,string Model,SourcePartChoice[] Choices,SourcePartTableFile[] Files,string[]? ResourceTokens=null,bool ResourceUniverseComplete=false,SourcePartSlot[]? Slots=null);

// A wire-schema adapter. Activation/skin assembly consumes its recipe independently of table layout.
// Field meanings are grounded in the original tables and the MIT Remold PartScheme schema notes.
static class SourceResourceTables {
 const string Profile="protobuf-modular-resource-graph-v3";
 static readonly string[] Names={"ModelConfigData","PartsTypeListData","PartsGroupData","PartsListData","PartsResourceData"};
 static long Id(PbMessage row,int field)=>checked((long)(row.Num(field)??0));
 static long[] Links(PbMessage row,int field){
  var result=new List<long>();foreach(var part in row.Field(field)){
   if(part.Wire==WireType.Varint){result.Add(checked((long)part.Num));continue;}
   if(part.Wire!=WireType.Len||part.Bytes is not {} raw)throw new InvalidDataException("RESOURCE_TABLE_LINK_WIRE_INVALID");
   int i=0;while(i<raw.Length){ulong value=0;bool done=false;for(int k=0;k<10;k++){if(i>=raw.Length)throw new FormatException("truncated packed reference");byte b=raw[i++];if(k==9&&b>1)throw new FormatException("packed reference overflow");value|=(ulong)(b&127)<<(7*k);if(b<128){done=true;break;}}if(!done)throw new FormatException("overlong packed reference");result.Add(checked((long)value));}
  }if(result.Distinct().Count()!=result.Count)throw new InvalidDataException("RESOURCE_TABLE_DUPLICATE_LINK");return result.ToArray();
 }

 static IEnumerable<string> TableRoots(string root){
  var pending=new Queue<(string Path,int Depth)>();pending.Enqueue((Path.GetFullPath(root),0));
  while(pending.TryDequeue(out var item)){
   if(File.Exists(Path.Combine(item.Path,Names[0]+".bytes")))yield return item.Path;
   if(item.Depth>=6)continue;
   string[] dirs;try{dirs=Directory.GetDirectories(item.Path);}catch(IOException){continue;}catch(UnauthorizedAccessException){continue;}
   foreach(var dir in dirs)if((File.GetAttributes(dir)&FileAttributes.ReparsePoint)==0)pending.Enqueue((dir,item.Depth+1));
  }
 }
 static List<PbMessage> Read(string file){
  var info=new FileInfo(file);if(info.Length<4||info.Length>64L*1024*1024)throw new InvalidDataException("RESOURCE_TABLE_SIZE_UNSUPPORTED: "+file);
  var data=File.ReadAllBytes(file);return PbMessage.Parse(data.AsSpan(4)).Repeated(1).ToList();
 }
 static Dictionary<long,List<PbMessage>> Index(IEnumerable<PbMessage> rows)=>rows.Where(r=>Id(r,1)>0).GroupBy(r=>Id(r,1)).ToDictionary(g=>g.Key,g=>g.ToList());
 static T Unique<T>(Dictionary<long,List<PbMessage>> rows,long id,Func<PbMessage,T> select){
  if(!rows.TryGetValue(id,out var matches))throw new InvalidDataException("RESOURCE_TABLE_REFERENCE_MISSING: "+id);
  var distinct=matches.Select(select).GroupBy(v=>JsonSerializer.Serialize(v)).Select(g=>g.First()).ToArray();
  if(distinct.Length!=1)throw new InvalidDataException("RESOURCE_TABLE_REFERENCE_CONFLICT: "+id);return distinct[0];
 }
 public static SourcePartRecipe Resolve(string root,string ownerName,IEnumerable<string> sourcePaths){
  var paths=sourcePaths.Select(p=>p.Replace('\\','/').Split('/')).ToArray();var plans=new List<SourcePartRecipe>();
  foreach(var tableRoot in TableRoots(root)){
   var locations=new[]{tableRoot}.Concat(Directory.GetDirectories(tableRoot).Where(d=>(File.GetAttributes(d)&FileAttributes.ReparsePoint)==0)).ToArray();
   var files=new List<SourcePartTableFile>();var tables=new Dictionary<string,Dictionary<long,List<PbMessage>>>();bool complete=true;
   foreach(var name in Names){
    var candidates=locations.Select(d=>Path.Combine(d,name+".bytes")).Where(File.Exists).ToArray();if(candidates.Length==0){complete=false;break;}
    var all=new List<PbMessage>();foreach(var file in candidates){all.AddRange(Read(file));files.Add(new(file,Convert.ToHexString(SHA256.HashData(File.ReadAllBytes(file))).ToLowerInvariant()));}tables[name]=Index(all);
   }
   if(!complete)continue;
   var models=tables[Names[0]];var types=tables[Names[1]];var groups=tables[Names[2]];var variants=tables[Names[3]];var resources=tables[Names[4]];
   foreach(var modelId in models.Keys){
    bool Matches(string? value)=>!string.IsNullOrEmpty(value)&&(ownerName.Equals(value,StringComparison.Ordinal)||(Regex.IsMatch(ownerName,"(?<![A-Za-z0-9])"+Regex.Escape(value)+"(?![A-Za-z0-9])",RegexOptions.CultureInvariant)&&paths.Any(p=>p.Contains(value,StringComparer.Ordinal))));
    if(!models[modelId].Any(r=>Matches(r.Str(2))))continue;
    string? stem=Unique(models,modelId,r=>r.Str(2));if(string.IsNullOrEmpty(stem))continue;
    bool exact=ownerName.Equals(stem,StringComparison.Ordinal);
    bool named=Regex.IsMatch(ownerName,"(?<![A-Za-z0-9])"+Regex.Escape(stem)+"(?![A-Za-z0-9])",RegexOptions.CultureInvariant);
    if(!exact&&!(named&&paths.Any(p=>p.Contains(stem,StringComparer.Ordinal))))continue;
    long clothesId=checked(modelId+1_000_000);if(!types.ContainsKey(clothesId))continue;
    var choices=new List<SourcePartChoice>();var slots=new List<SourcePartSlot>();var allTokens=new HashSet<string>(StringComparer.Ordinal);bool universeComplete=true;
    foreach(var slot in Unique(types,clothesId,r=>Links(r,2))){
     var vids=Unique(groups,slot,r=>Links(r,3));var defaults=new List<long>();
     foreach(var vid in vids){long flag=Unique(variants,vid,r=>Id(r,4));if(flag is not 0 and not 1)throw new InvalidDataException("INVALID_SOURCE_DEFAULT_FLAG");if(flag==1)defaults.Add(vid);}
     if(defaults.Count!=1)throw new InvalidDataException("SOURCE_DEFAULT_PART_SELECTION_AMBIGUOUS: "+slot);
     // Ownership includes inactive options too: a longer resource key must never
     // be mistaken for a selected shorter token plus a context suffix.
     var options=new List<SourcePartVariant>();
     foreach(var vid in vids){long order=0;try{order=Unique(variants,vid,r=>Id(r,2));}catch(Exception e)when(e is InvalidDataException or FormatException or OverflowException or ArgumentException){}
      try{
      if(variants[vid].Any(r=>r.Field(3).Count==0)){universeComplete=false;options.Add(new(vid,order,defaults.Contains(vid),[],[],"SOURCE_RESOURCE_LINKS_ABSENT"));continue;}
      var rids=Unique(variants,vid,r=>Links(r,3));var names=new List<string>();
      foreach(var rid in rids){var name=Unique(resources,rid,r=>r.Str(2));if(string.IsNullOrEmpty(name)||name.Any(c=>!char.IsLetterOrDigit(c)&&c!='_'))throw new InvalidDataException("INVALID_SOURCE_RESOURCE_TOKEN");allTokens.Add(name);names.Add(name);}
      options.Add(new(vid,order,defaults.Contains(vid),rids,names.Distinct(StringComparer.Ordinal).ToArray(),null));
     }catch(Exception e)when(e is InvalidDataException or FormatException or OverflowException or ArgumentException){universeComplete=false;options.Add(new(vid,order,defaults.Contains(vid),[],[],e.Message));}}
     long selected=defaults[0];var tokens=new List<string>();
     if(variants[selected].Any(r=>r.Field(3).Count==0))throw new InvalidDataException("SOURCE_RESOURCE_LINKS_ABSENT: "+selected);
     var resourceIds=Unique(variants,selected,r=>Links(r,3));
     foreach(var rid in resourceIds){
      string? token=Unique(resources,rid,r=>r.Str(2));if(string.IsNullOrEmpty(token)||token.Any(c=>!char.IsLetterOrDigit(c)&&c!='_'))throw new InvalidDataException("INVALID_SOURCE_RESOURCE_TOKEN");tokens.Add(token);
     }
     foreach(var token in tokens)allTokens.Add(token);
     choices.Add(new(slot,selected,resourceIds,tokens.Distinct(StringComparer.Ordinal).ToArray()));
     long slotOrder=0;try{slotOrder=Unique(groups,slot,r=>Id(r,2));}catch(Exception e)when(e is InvalidDataException or FormatException or OverflowException or ArgumentException){}
     slots.Add(new(slot,slotOrder,options.ToArray()));
    }
    plans.Add(new(Profile,new[]{modelId},stem,choices.ToArray(),files.ToArray(),allTokens.Order(StringComparer.Ordinal).ToArray(),universeComplete,slots.ToArray()));
   }
  }
  if(plans.Count==0)throw new InvalidDataException("SOURCE_PART_SCHEME_NOT_FOUND");
  var signatures=plans.GroupBy(p=>JsonSerializer.Serialize(new{p.Model,p.Choices,p.ResourceTokens,p.ResourceUniverseComplete,p.Slots})).ToArray();if(signatures.Length!=1)throw new InvalidDataException("SOURCE_PART_SCHEME_CONFLICT");
  var first=plans[0];return first with {ModelIds=plans.SelectMany(p=>p.ModelIds).Distinct().Order().ToArray(),Files=plans.SelectMany(p=>p.Files).DistinctBy(f=>f.Path).ToArray()};
 }
}
