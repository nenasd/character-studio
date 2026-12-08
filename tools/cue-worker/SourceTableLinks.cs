using CUE4Parse.FileProvider;
using CUE4Parse.UE4.Assets.Exports;
using CUE4Parse.UE4.Assets.Exports.Engine;
using CUE4Parse.UE4.Assets.Exports.SkeletalMesh;
using CUE4Parse.UE4.Assets.Objects;
using CUE4Parse.UE4.Assets.Objects.Properties;
using CUE4Parse.UE4.Objects.UObject;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;

// Additive reader for "table row -> row-name keys -> rows of other mesh tables" compositions.
// A row is a composition root when it holds exactly one top-level skeletal mesh reference and at least one
// Name column of its table is a foreign key: every non-None value of that column is a row key of one other
// mesh table. When several mesh tables hold all keys, the column's own name words must select exactly one
// table name; otherwise the column is left out with a recorded reason. No game, table or row names are coded.
// Parts are attached only by shared bones with the root mesh; a part without shared bones blocks the import.
static class SourceTableLinks {
 public const string ReferencePrefix="tablelink:";
 static readonly HashSet<string> GenericWords=new(StringComparer.OrdinalIgnoreCase){"Name","Key","Id","Resource","Table","Data","Row"};

 static string? PackageOf(DefaultFileProvider provider,string objectPath){
  if(string.IsNullOrEmpty(objectPath)||!objectPath.StartsWith('/'))return null;
  try{return provider.FixPath(objectPath.Split('.')[0]+".uasset");}catch{return null;}
 }
 static string? SoftPath(FPropertyTag p)=>p.Tag?.GenericValue is FSoftObjectPath s&&!s.AssetPathName.IsNone?s.AssetPathName.Text:null;
 static string? NameValue(FPropertyTag p)=>p.PropertyType.Text=="NameProperty"&&p.Tag?.GenericValue is FName n&&!n.IsNone&&n.Text.Length>0?n.Text:null;
 static IEnumerable<string> Words(string s)=>Regex.Matches(s,"[A-Z]+(?![a-z])|[A-Z]?[a-z]+|[0-9]+").Select(m=>m.Value);
 static string[] Significant(string s)=>Words(s).Where(w=>!GenericWords.Contains(w)).ToArray();

 // Every soft reference inside a row value, at any depth.
 static IEnumerable<string> NestedPaths(object? value){
  switch(value){
   case FSoftObjectPath s: if(!s.AssetPathName.IsNone)yield return s.AssetPathName.Text; break;
   case FPropertyTagType t: foreach(var x in NestedPaths(t.GenericValue))yield return x; break;
   case FScriptStruct ss: foreach(var x in NestedPaths(ss.StructType))yield return x; break;
   case IPropertyHolder h: foreach(var p in h.Properties)foreach(var x in NestedPaths(p.Tag))yield return x; break;
   case UScriptArray a: foreach(var e in a.Properties)foreach(var x in NestedPaths(e))yield return x; break;
   case UScriptMap m: foreach(var kv in m.Properties){foreach(var x in NestedPaths(kv.Key))yield return x;foreach(var x in NestedPaths(kv.Value))yield return x;} break;
  }
 }

 // Mesh -> anim class pairs: a struct (or row) whose own properties hold exactly one skeletal mesh reference and exactly
 // one generated-class reference ("_C") pairs them (a part's mesh data names its anim class beside its mesh). A mesh
 // paired with two different classes is left unpaired.
 static void AnimPairs(DefaultFileProvider provider,object? value,Func<string,bool> isMesh,Dictionary<string,string?> pairs){
  switch(value){
   case FPropertyTagType t: AnimPairs(provider,t.GenericValue,isMesh,pairs); break;
   case FScriptStruct ss: AnimPairs(provider,ss.StructType,isMesh,pairs); break;
   case IPropertyHolder h:{
    var direct=h.Properties.Select(SoftPath).Where(x=>x!=null).Select(x=>x!).ToArray();
    var meshes=direct.Where(x=>PackageOf(provider,x) is {} p&&isMesh(p)).Distinct(StringComparer.OrdinalIgnoreCase).ToArray();
    var classes=direct.Where(x=>x.EndsWith("_C",StringComparison.Ordinal)).Distinct(StringComparer.Ordinal).ToArray();
    if(meshes.Length==1&&classes.Length==1){if(!pairs.TryGetValue(meshes[0],out var known))pairs[meshes[0]]=classes[0];else if(known!=classes[0])pairs[meshes[0]]=null;}
    foreach(var p in h.Properties)AnimPairs(provider,p.Tag,isMesh,pairs); break;}
   case UScriptArray a: foreach(var e in a.Properties)AnimPairs(provider,e,isMesh,pairs); break;
   case UScriptMap m: foreach(var kv in m.Properties){AnimPairs(provider,kv.Key,isMesh,pairs);AnimPairs(provider,kv.Value,isMesh,pairs);} break;
  }
 }

 sealed record MeshTable(string Source,UDataTable Table,Dictionary<string,FStructFallback> Rows);
 sealed record Link(string Column,string Table,string Rule,string[] Candidates);

 static string[] TopMeshes(DefaultFileProvider provider,FStructFallback row,Func<string,bool> isMesh)=>row.Properties.Select(SoftPath).Where(s=>s!=null&&PackageOf(provider,s) is {} p&&isMesh(p)).Select(s=>s!).Distinct(StringComparer.OrdinalIgnoreCase).ToArray();
 static string[] AllMeshes(DefaultFileProvider provider,FStructFallback row,Func<string,bool> isMesh)=>row.Properties.SelectMany(p=>NestedPaths(p.Tag)).Where(s=>PackageOf(provider,s) is {} p&&isMesh(p)).Distinct(StringComparer.OrdinalIgnoreCase).ToArray();

 static List<MeshTable> MeshTables(DefaultFileProvider provider,IEnumerable<string> sources,Func<string,bool> isMesh,List<object> failures){
  var result=new List<MeshTable>();
  foreach(var source in sources){
   try{
    var package=provider.LoadPackage(source);
    // Header check first: only tables whose name map mentions a skeletal mesh package are read.
    if(!package.NameMap.Any(n=>n.Name.StartsWith('/')&&PackageOf(provider,n.Name) is {} p&&isMesh(p)))continue;
    foreach(var table in package.GetExports().OfType<UDataTable>())
     result.Add(new(source,table,table.RowMap.GroupBy(k=>k.Key.Text,StringComparer.Ordinal).ToDictionary(g=>g.Key,g=>g.First().Value,StringComparer.Ordinal)));
   }catch(Exception e) when(!WorkerMemoryPolicy.IsPressure(e)){failures.Add(new{source,code="TABLELINK_TABLE_UNREADABLE",errorType=e.GetType().Name});}
  }
  return result;
 }

 static List<Link> Links(MeshTable root,List<MeshTable> tables,List<object> failures){
  var links=new List<Link>();
  var columns=root.Rows.Values.SelectMany(r=>r.Properties).Where(p=>p.PropertyType.Text=="NameProperty").Select(p=>p.Name.Text).Distinct(StringComparer.Ordinal).ToArray();
  foreach(var column in columns){
   var values=root.Rows.Values.Select(r=>r.Properties.FirstOrDefault(p=>p.Name.Text==column) is {} p?NameValue(p):null).Where(v=>v!=null).Select(v=>v!).Distinct(StringComparer.Ordinal).ToArray();
   if(values.Length==0)continue;
   var candidates=tables.Where(t=>t.Source!=root.Source&&values.All(t.Rows.ContainsKey)).ToArray();
   if(candidates.Length==0)continue;
   // Matching keys alone are not enough (short shared keys such as gender words collide across tables):
   // the column's own words must also name exactly one candidate table.
   var words=Significant(column);
   var named=words.Length==0?[]:candidates.Where(t=>{var tw=Words(System.IO.Path.GetFileNameWithoutExtension(t.Source)).ToHashSet(StringComparer.OrdinalIgnoreCase);return words.Any(tw.Contains);}).ToArray();
   if(named.Length==1)links.Add(new(column,named[0].Source,"all-keys-present+column-word",candidates.Select(c=>c.Source).ToArray()));
   else failures.Add(new{source=root.Source,column,code=named.Length==0?"TABLELINK_COLUMN_UNNAMED":"TABLELINK_COLUMN_AMBIGUOUS",candidates=candidates.Select(c=>c.Source).ToArray()});
  }
  return links;
 }

 public static (SourceAppearance[] Entries,object[] Failures) Collect(DefaultFileProvider provider,string[] packages,Func<string,string> kind,Action<object> emit){
  var started=DateTime.UtcNow;var failures=new List<object>();var found=new List<SourceAppearance>();
  // Canonical spelling of each package as the index lists it (lookups elsewhere compare exactly).
  var known=new Dictionary<string,string>(StringComparer.OrdinalIgnoreCase);foreach(var p in packages)known.TryAdd(p,p);
  bool IsMesh(string p)=>known.TryGetValue(p,out var c)&&kind(c)=="SkeletalMesh";
  var tables=MeshTables(provider,packages.Where(p=>kind(p)=="DataTable"),IsMesh,failures);
  int roots=0;
  foreach(var root in tables){
   var rowsWithMesh=root.Rows.Where(r=>TopMeshes(provider,r.Value,IsMesh).Length==1).ToArray();
   if(rowsWithMesh.Length==0)continue;
   var links=Links(root,tables,failures);
   if(links.Count==0)continue;roots++;
   var spec=string.Join(";",links.Select(l=>l.Column+"="+l.Table));
   foreach(var (row,value) in rowsWithMesh){
    if(!links.Any(l=>value.Properties.FirstOrDefault(p=>p.Name.Text==l.Column) is {} p&&NameValue(p)!=null))continue;
    var mesh=known[PackageOf(provider,TopMeshes(provider,value,IsMesh)[0])!];
    var reference=ReferencePrefix+spec;
    var identity=Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(root.Source+"#"+row+"#"+reference))).ToLowerInvariant();
    found.Add(new("tablelink:"+identity,row+" · "+System.IO.Path.GetFileNameWithoutExtension(mesh)+" ["+System.IO.Path.GetFileNameWithoutExtension(root.Source)+"]",mesh,"Appearance",new(root.Source,row,mesh,reference)));
   }
  }
  emit(new{stage="source-table-links",meshTables=tables.Count,rootTables=roots,configurations=found.Count,failures=failures.Count,seconds=Math.Round((DateTime.UtcNow-started).TotalSeconds,1)});
  return(found.ToArray(),failures.ToArray());
 }

 public static SourceComposition Resolve(DefaultFileProvider provider,CompositionReference reference){
  var rootTable=provider.LoadPackage(reference.Table).GetExports().OfType<UDataTable>().Single();
  var row=rootTable.RowMap.Single(p=>p.Key.Text==reference.Row).Value;
  bool IsSkeletal(string package){try{return provider.LoadPackage(package).GetExports().Any(o=>o is USkinnedAsset);}catch(Exception e) when(!WorkerMemoryPolicy.IsPressure(e)){return false;}}
  var cache=new Dictionary<string,bool>(StringComparer.OrdinalIgnoreCase);bool IsMesh(string p)=>cache.TryGetValue(p,out var v)?v:cache[p]=IsSkeletal(p);
  var top=TopMeshes(provider,row,IsMesh);
  if(top.Length!=1||!string.Equals(PackageOf(provider,top[0]),reference.Blueprint,StringComparison.OrdinalIgnoreCase))throw new Exception("TABLELINK_ROOT_MESH_CHANGED");
  UObject Load(string path)=>provider.TryLoadPackageObject(path,out UObject? o)&&o is USkinnedAsset?o:throw new Exception("TABLELINK_MESH_UNRESOLVED");
  var rootMesh=Load(top[0]);var primary=new SourceComponent(rootMesh,rootMesh,[]);
  var parts=new List<SourceComponent>();var evidence=new List<object>();var links=new Dictionary<string,Attachment>(StringComparer.Ordinal);
  var animPairs=new Dictionary<string,string?>(StringComparer.OrdinalIgnoreCase);
  var rootBones=SourceAppearances.Bones(primary).ToHashSet();
  foreach(var spec in reference.Reference[ReferencePrefix.Length..].Split(';',StringSplitOptions.RemoveEmptyEntries)){
   var eq=spec.IndexOf('=');var column=spec[..eq];var tablePath=spec[(eq+1)..];
   var key=row.Properties.FirstOrDefault(p=>p.Name.Text==column) is {} prop?NameValue(prop):null;
   if(key is null){evidence.Add(new{column,table=tablePath,key=(string?)null,code="TABLELINK_KEY_NONE"});continue;}
   var target=provider.LoadPackage(tablePath).GetExports().OfType<UDataTable>().Single();
   var match=target.RowMap.Where(p=>p.Key.Text==key).Select(p=>p.Value).ToArray();
   if(match.Length!=1)throw new Exception("TABLELINK_TARGET_ROW_MISSING");
   // A row's own top-level mesh is its mesh; nested references are alternatives then. Without one, every nested mesh is a part.
   var own=TopMeshes(provider,match[0],IsMesh);
   if(own.Length>1)throw new Exception("TABLELINK_TARGET_MESH_AMBIGUOUS");
   var meshes=own.Length==1?own:AllMeshes(provider,match[0],IsMesh);
   AnimPairs(provider,match[0],IsMesh,animPairs);
   evidence.Add(new{column,table=tablePath,key,rule=own.Length==1?"row-mesh":"row-nested-meshes",meshes,alternatives=own.Length==1?AllMeshes(provider,match[0],IsMesh).Where(m=>!m.Equals(own[0],StringComparison.OrdinalIgnoreCase)).ToArray():[]});
   foreach(var path in meshes){
    var mesh=Load(path);var part=new SourceComponent(mesh,mesh,[]);
    if(part.InstanceId==primary.InstanceId||parts.Any(p=>p.InstanceId==part.InstanceId))continue;
    parts.Add(part);
    if(SourceAppearances.Bones(part).Any(rootBones.Contains))links[part.InstanceId]=new Attachment("shared",null,null,null,null,primary.InstanceId,part.InstanceId,[]);
   }
  }
  // Every evidence entry is one component with its mesh; the table-link summary rides on the root component.
  var summary=new{table=reference.Table,row=reference.Row,links=evidence.ToArray(),materialOverrides="not-applied"};
  var components=new[]{primary}.Concat(parts).Select(p=>(object)new{instanceId=p.InstanceId,mesh=p.Mesh.GetPathName(),sharedBones=p==primary?(int?)null:SourceAppearances.Bones(p).Count(rootBones.Contains),attachment=p==primary?null:links.GetValueOrDefault(p.InstanceId)?.Kind,tableLink=p==primary?summary:null}).ToArray();
  // Pairs only for meshes that became components (by their object paths).
  var componentPaths=new[]{primary}.Concat(parts).Select(p=>p.Mesh.GetPathName()).ToArray();
  var animClasses=new Dictionary<string,string>(StringComparer.Ordinal);
  foreach(var (mesh,cls) in animPairs){if(cls==null)continue;var path=componentPaths.FirstOrDefault(c=>string.Equals(c,mesh,StringComparison.OrdinalIgnoreCase));if(path!=null)animClasses[path]=cls;}
  return new(primary,parts.ToArray(),components,"",[]){Links=links,AnimClasses=animClasses};
 }
}
