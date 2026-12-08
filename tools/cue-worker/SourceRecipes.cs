using CUE4Parse.UE4.Assets.Exports.Component.SkeletalMesh;
using CUE4Parse.UE4.Assets.Exports.Component.StaticMesh;
using CUE4Parse.FileProvider;
using CUE4Parse.UE4.Assets;
using CUE4Parse.UE4.Assets.Exports;
using CUE4Parse.UE4.Assets.Exports.Animation;
using CUE4Parse.UE4.Assets.Exports.Engine;
using CUE4Parse.UE4.Assets.Exports.Material;
using CUE4Parse.UE4.Assets.Exports.SkeletalMesh;
using CUE4Parse.UE4.Assets.Exports.StaticMesh;
using CUE4Parse.UE4.Objects.Core.Math;
using CUE4Parse.UE4.Objects.UObject;
using CUE4Parse_Conversion.Writers.Gltf;
using Newtonsoft.Json.Linq;
using System.Security.Cryptography;
using System.Text;

// Additive reader for "data asset -> Blueprint construction script -> mesh" recipes.
// Runs only for Blueprints that the table-based SourceAppearances path did not already
// cover. Every part needs original evidence (SCS parent/attach name, exact key match,
// animation skeleton cross-check); anything ambiguous is left out with a recorded reason.
static class SourceRecipes {
 public const string ReferencePrefix="recipe:";
 static readonly HashSet<string> NonDataKinds=new(StringComparer.OrdinalIgnoreCase){"unclassified","Blueprint","AnimBlueprint","WidgetBlueprint","DataTable","SkeletalMesh","StaticMesh","Skeleton"};

 static string? PackageOf(DefaultFileProvider provider,string objectPath){
  if(string.IsNullOrEmpty(objectPath)||!objectPath.StartsWith('/'))return null;
  try{return provider.FixPath(objectPath.Split('.')[0]+".uasset");}catch{return null;}
 }
 static IEnumerable<string> SoftPaths(JToken token)=>token.SelectTokens("$..AssetPathName").Where(t=>t.Type==JTokenType.String).Select(t=>t.Value<string>()!).Where(s=>s.Contains('.'));

 // ---------- index ----------
 public static (SourceAppearance[] Entries,object[] Failures) Collect(DefaultFileProvider provider,string[] packages,Func<string,string> kind,HashSet<string> coveredBlueprints,Action<object> emit){
  var found=new List<SourceAppearance>();var failures=new List<object>();var known=packages.ToHashSet(StringComparer.OrdinalIgnoreCase);
  var started=DateTime.UtcNow;
  // Game-defined data classes only: engine classes known to the reader are not recipe holders.
  var candidates=packages.Where(p=>{var k=kind(p);return !NonDataKinds.Contains(k)&&CUE4Parse.UE4.Assets.ObjectTypeRegistry.Get(k) is null;}).ToArray();
  var blueprintCheck=new Dictionary<string,bool>(StringComparer.OrdinalIgnoreCase);
  int headerHits=0;
  foreach(var source in candidates){
   try{
    var package=provider.LoadPackage(source);
    var names=package.NameMap.Select(n=>n.Name).Where(n=>n.StartsWith("/Game/",StringComparison.Ordinal)||n.StartsWith('/')&&!n.StartsWith("/Script/",StringComparison.Ordinal)).Select(n=>PackageOf(provider,n)).Where(p=>p!=null&&known.Contains(p)).Select(p=>p!).ToArray();
    if(!names.Any(n=>kind(n)=="Blueprint"))continue;
    headerHits++;
    foreach(var asset in package.GetExports().Where(o=>o is not UStruct)){
     var token=JToken.FromObject(asset.Properties);
     var blueprints=SoftPaths(token).Where(s=>s.EndsWith("_C",StringComparison.Ordinal)).Select(s=>PackageOf(provider,s)).Where(p=>p!=null&&known.Contains(p)&&kind(p)=="Blueprint").Select(p=>p!).Distinct(StringComparer.OrdinalIgnoreCase)
      .Where(bp=>{if(!blueprintCheck.TryGetValue(bp,out var ok)){ok=HasSkeletalConstruction(provider,bp);blueprintCheck[bp]=ok;}return ok;}).ToArray();
     if(blueprints.Length==0)continue;
     if(blueprints.Length>1){failures.Add(new{source,code="RECIPE_BLUEPRINT_AMBIGUOUS",blueprints});continue;}
     var bp=blueprints[0];if(coveredBlueprints.Contains(bp))continue;
     bool IsMesh(string s){var p=PackageOf(provider,s);return p!=null&&known.Contains(p)&&kind(p)=="SkeletalMesh";}
     var maps=(token as JArray ?? new JArray()).OfType<JObject>().Where(p=>(string?)p["PropertyType"]=="MapProperty"&&p["Tag"] is JArray entries&&entries.OfType<JObject>().Any(e=>e["Value"] is {} v&&SoftPaths(v).Any(IsMesh))).ToArray();
     if(maps.Length>1){failures.Add(new{source,code="RECIPE_VARIANT_MAP_AMBIGUOUS",maps=maps.Select(m=>(string?)m["Name"]).ToArray()});continue;}
     var variants=maps.Length==0?new[]{(Map:"",Key:"")}:((JArray)maps[0]["Tag"]!).OfType<JObject>().Where(e=>e["Value"] is {} v&&SoftPaths(v).Any(IsMesh)).Select(e=>(Map:(string)maps[0]["Name"]!,Key:e["Key"]?.ToString()??"")).ToArray();
     foreach(var v in variants){
      var reference=ReferencePrefix+asset.Name+(v.Map.Length>0?"/"+v.Map:"");
      var identity=Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(source+"#"+v.Key+"#"+reference+"#"+bp))).ToLowerInvariant();
      var label=asset.Name+(v.Map.Length>0?" · "+v.Map+" "+v.Key:"")+" · "+System.IO.Path.GetFileNameWithoutExtension(bp);
      found.Add(new("recipe:"+identity,label,bp,"Appearance",new(source,v.Key,bp,reference)));
     }
    }
   }catch(Exception e) when(!WorkerMemoryPolicy.IsPressure(e)){failures.Add(new{source,code="RECIPE_SOURCE_UNREADABLE",errorType=e.GetType().Name});}
  }
  emit(new{stage="source-recipes",candidates=candidates.Length,headerHits,blueprints=blueprintCheck.Count(b=>b.Value),configurations=found.Count,failures=failures.Count,seconds=Math.Round((DateTime.UtcNow-started).TotalSeconds,1)});
  return(found.ToArray(),failures.ToArray());
 }

 static bool HasSkeletalConstruction(DefaultFileProvider provider,string blueprint){
  try{return Construction(provider,blueprint,out _).Values.Any(n=>n.Template is USkeletalMeshComponent||n.Template.Properties.Any(p=>p.Name.Text=="SkeletalMesh"));}
  catch(Exception e) when(!WorkerMemoryPolicy.IsPressure(e)){return false;}
 }

 // ---------- construction script ----------
 sealed class Node{public required string Variable;public required UObject Template;public string? Parent;public string AttachTo="";public required string Blueprint;}

 // Variable name -> node, for the Blueprint and its Blueprint ancestors; child ICH records replace templates.
 static Dictionary<string,Node> Construction(DefaultFileProvider provider,string blueprint,out string nativeClass){
  var chain=new List<(string Package,UObject[] Exports)>();nativeClass="";
  var visited=new HashSet<string>(StringComparer.OrdinalIgnoreCase);var current=blueprint;
  while(current!=null&&visited.Add(current)){
   var exports=provider.LoadPackage(current).GetExports().ToArray();chain.Add((current,exports));
   var generated=exports.OfType<UStruct>().FirstOrDefault(o=>o.Name.EndsWith("_C",StringComparison.Ordinal));
   var super=generated?.SuperStruct?.ResolvedObject?.GetPathName();current=null;
   if(super is null)break;
   if(super.StartsWith("/Script/",StringComparison.Ordinal)){nativeClass=super;break;}
   current=PackageOf(provider,super);
  }
  var nodes=new Dictionary<string,Node>(StringComparer.Ordinal);
  for(int i=chain.Count-1;i>=0;i--){
   var (package,exports)=chain[i];
   foreach(var scs in exports.OfType<USimpleConstructionScript>()){
    foreach(var index in scs.AllNodes){
     if(index is null||index.IsNull)continue;var node=index.Load<USCS_Node>();if(node is null)continue;
     var template=node.ComponentTemplate?.Load<UObject>();if(template is null)continue;
     var variable=node.InternalVariableName.Text;
     nodes[variable]=new Node{Variable=variable,Template=template,AttachTo=node.GetOrDefault<FName>("AttachToName").Text??"",Blueprint=package,Parent=nodes.TryGetValue(variable,out var old)?old.Parent:null};
     var parentName=node.GetOrDefault<FName>("ParentComponentOrVariableName").Text;
     if(!string.IsNullOrEmpty(parentName)&&parentName!="None"&&!node.GetOrDefault<bool>("bIsParentComponentNative",false))nodes[variable].Parent=parentName;
     else if(!string.IsNullOrEmpty(parentName)&&parentName!="None")nodes[variable].Parent="native:"+parentName;
    }
    foreach(var index in scs.AllNodes){
     if(index is null||index.IsNull)continue;var node=index.Load<USCS_Node>();if(node is null)continue;
     foreach(var child in node.ChildNodes){var c=child?.Load<USCS_Node>();if(c!=null&&nodes.TryGetValue(c.InternalVariableName.Text,out var n))n.Parent=node.InternalVariableName.Text;}
    }
   }
   foreach(var handler in exports.OfType<UInheritableComponentHandler>())
    foreach(var record in handler.Records){
     var variable=record.ComponentKey.SCSVariableName.Text;var template=record.ComponentTemplate?.Load<UObject>();
     if(template!=null&&nodes.TryGetValue(variable,out var n))n.Template=template;
    }
  }
  return nodes;
 }

 // ---------- resolve ----------
 record MeshRef(string? Key,UObject Mesh,string Path);

 public static SourceComposition Resolve(DefaultFileProvider provider,CompositionReference reference){
  var evidence=new List<object>();
  var spec=reference.Reference[ReferencePrefix.Length..];var slash=spec.IndexOf('/');
  var assetName=slash<0?spec:spec[..slash];var mapName=slash<0?"":spec[(slash+1)..];
  var asset=provider.LoadPackage(reference.Table).GetExports().Single(o=>o.Name==assetName&&o is not UStruct);
  JToken scope=JToken.FromObject(asset.Properties);
  if(mapName.Length>0){
   var map=((JArray)scope).OfType<JObject>().Single(p=>(string?)p["Name"]==mapName)["Tag"] as JArray??throw new Exception("RECIPE_VARIANT_MAP_MISSING");
   scope=map.OfType<JObject>().Single(e=>(e["Key"]?.ToString()??"")==reference.Row)["Value"]??throw new Exception("RECIPE_VARIANT_MISSING");
  }
  var bpPath=SoftPaths(scope.Root).Where(s=>s.EndsWith("_C",StringComparison.Ordinal)).Select(s=>PackageOf(provider,s)).FirstOrDefault(p=>string.Equals(p,reference.Blueprint,StringComparison.OrdinalIgnoreCase));
  if(bpPath is null&&!SoftPaths(JToken.FromObject(asset.Properties)).Any(s=>string.Equals(PackageOf(provider,s),reference.Blueprint,StringComparison.OrdinalIgnoreCase)))throw new Exception("RECIPE_BLUEPRINT_REFERENCE_CHANGED");

  // Mesh references of the variant, keyed by their nearest map key inside the variant.
  var meshes=new List<MeshRef>();
  void Walk(JToken t,string? key){
   if(t is JObject o){
    if(o["AssetPathName"] is JValue{Type:JTokenType.String} v&&((string)v!).Contains('.')){
     var path=(string)v!;if(provider.TryLoadPackageObject(path,out UObject? loaded)&&loaded is USkinnedAsset or UStaticMesh)meshes.Add(new(key,loaded,path));return;
    }
    if(o.ContainsKey("Key")&&o.ContainsKey("Value")&&o.Count==2){Walk(o["Value"]!,o["Key"]?.ToString());return;}
    foreach(var p in o.Properties())Walk(p.Value,key);
   } else if(t is JArray a)foreach(var c in a)Walk(c,key);
  }
  if(mapName.Length>0)Walk(scope,null);
  else foreach(var p in ((JArray)scope).OfType<JObject>())Walk(p["Tag"]??new JObject(),null);

  var nodes=Construction(provider,reference.Blueprint,out var nativeClass);
  bool IsSkeletal(Node n)=>n.Template is USkeletalMeshComponent||n.Template.Properties.Any(p=>p.Name.Text=="SkeletalMesh");
  bool IsStatic(Node n)=>n.Template is UStaticMeshComponent||n.Template.Properties.Any(p=>p.Name.Text=="StaticMesh");
  UObject? TemplateMesh(Node n){var r=n.Template.GetOrDefault<FPackageIndex?>("SkeletalMesh");if(r is null||r.IsNull)r=n.Template.GetOrDefault<FPackageIndex?>("StaticMesh");return r is null||r.IsNull?null:r.Load<UObject>();}

  // Rule 1/2: keyed mesh -> component whose variable name, or one property value, equals the key exactly.
  var assigned=new Dictionary<string,(UObject Mesh,string Source)>(StringComparer.Ordinal);
  var unmatched=new List<object>();
  foreach(var m in meshes.Where(m=>m.Key!=null)){
   var byName=nodes.Values.Where(n=>n.Variable==m.Key&&(IsSkeletal(n)||IsStatic(n))).ToArray();
   var byValue=byName.Length>0?byName:nodes.Values.Where(n=>(IsSkeletal(n)||IsStatic(n))&&n.Template.Properties.Any(p=>p.Tag?.GenericValue?.ToString()==m.Key)).ToArray();
   if(byValue.Length!=1||assigned.ContainsKey(byValue[0].Variable)){unmatched.Add(new{key=m.Key,mesh=m.Path,code=byValue.Length==0?"RECIPE_KEY_UNMATCHED":"RECIPE_KEY_AMBIGUOUS"});continue;}
   assigned[byValue[0].Variable]=(m.Mesh,byName.Length>0?"variant-key-variable":"variant-key-property");
  }
  // Rule 3: body = the single skeletal component without a skeletal ancestor.
  bool HasSkeletalAncestor(Node n){var seen=new HashSet<string>();var p=n.Parent;while(p!=null&&seen.Add(p)&&nodes.TryGetValue(p,out var pn)){if(IsSkeletal(pn))return true;p=pn.Parent;}return false;}
  var roots=nodes.Values.Where(n=>IsSkeletal(n)&&!HasSkeletalAncestor(n)).ToArray();
  if(roots.Length!=1)throw new Exception("RECIPE_BODY_COMPONENT_AMBIGUOUS");
  var body=roots[0];
  var unkeyed=meshes.Where(m=>m.Key==null&&m.Mesh is USkinnedAsset).GroupBy(m=>m.Mesh.GetPathName()).Select(g=>g.First()).ToArray();
  if(unkeyed.Length>1)throw new Exception("RECIPE_BODY_MESH_AMBIGUOUS");
  if(unkeyed.Length==1){if(assigned.ContainsKey(body.Variable))throw new Exception("RECIPE_BODY_MESH_AMBIGUOUS");assigned[body.Variable]=(unkeyed[0].Mesh,"variant-unkeyed");}
  // Rule 4: no override -> template mesh.
  foreach(var n in nodes.Values)if(!assigned.ContainsKey(n.Variable)&&TemplateMesh(n) is {} t&&t is USkinnedAsset or UStaticMesh)assigned[n.Variable]=(t,"blueprint-template");
  if(!assigned.ContainsKey(body.Variable))throw new Exception("APPEARANCE_BODY_UNRESOLVED");

  SourceComponent Component(Node n){var mats=n.Template.GetOrDefault<FPackageIndex?[]>("OverrideMaterials",[]);foreach(var m in mats)if(m is {IsNull:false}&&m.Load<UMaterialInterface>() is null)throw new Exception("APPEARANCE_MATERIAL_UNRESOLVED");return new(n.Template,assigned[n.Variable].Mesh,mats);}
  var primary=Component(body);
  var excluded=new List<object>();

  // Animation-class skeleton cross-check.
  string? AnimSkeleton(Node n){
   var cls=n.Template.GetOrDefault<FPackageIndex?>("AnimClass");if(cls is null||cls.IsNull)return null;
   var path=cls.ResolvedObject?.GetPathName();if(path is null||path.StartsWith("/Script/",StringComparison.Ordinal))return null;
   try{var pkg=PackageOf(provider,path);if(pkg is null)return null;foreach(var o in provider.LoadPackage(pkg).GetExports()){var s=o.GetOrDefault<FPackageIndex?>("TargetSkeleton");if(s is {IsNull:false})return s.ResolvedObject?.GetPathName();}}catch(Exception e) when(!WorkerMemoryPolicy.IsPressure(e)){}
   return null;
  }
  string? MeshSkeleton(UObject mesh)=>mesh is USkinnedAsset s?s.Skeleton?.ResolvedObject?.GetPathName():null;

  var candidates=new List<(Node Node,SourceComponent Part)>();
  foreach(var n in nodes.Values.Where(n=>n!=body&&assigned.ContainsKey(n.Variable))){
   if(n.Template.GetOrDefault<bool>("bHiddenInGame",false)||!n.Template.GetOrDefault<bool>("bVisible",true)){excluded.Add(new{component=n.Variable,code="RECIPE_TEMPLATE_HIDDEN"});continue;}
   var anim=AnimSkeleton(n);var meshSkeleton=MeshSkeleton(assigned[n.Variable].Mesh);
   if(anim!=null&&meshSkeleton!=null&&!string.Equals(anim,meshSkeleton,StringComparison.OrdinalIgnoreCase)){excluded.Add(new{component=n.Variable,code="RECIPE_ANIM_SKELETON_MISMATCH",anim,meshSkeleton});continue;}
   candidates.Add((n,Component(n)));
  }
  // Alternatives: same parent, same attach name, same template class, told apart only by a matched key value
  // (e.g. face quality tiers). Keep the most detailed mesh; others are recorded, not loaded.
  int Triangles(UObject mesh)=>mesh is USkeletalMesh sk&&sk.LODModels is {Length:>0} l?l[0].Sections.Sum(s=>s.NumTriangles):0;
  var parts=new List<(Node Node,SourceComponent Part)>();
  // Alternatives = same parent, same attach name, same class, told apart by one enum property whose values all differ.
  static string[] EnumValues(UObject t,string name)=>t.Properties.Where(p=>p.Name.Text==name&&p.Tag?.GetType().Name=="EnumProperty").Select(p=>p.Tag!.GenericValue?.ToString()??"").ToArray();
  foreach(var group in candidates.GroupBy(c=>(c.Node.Parent,c.Node.AttachTo,Class:c.Node.Template.ExportType))){
   var list=group.ToList();
   var discriminator=list.Count<2?null:list[0].Node.Template.Properties.Where(p=>p.Tag?.GetType().Name=="EnumProperty").Select(p=>p.Name.Text).FirstOrDefault(n=>list.All(c=>EnumValues(c.Node.Template,n).Length==1)&&list.Select(c=>EnumValues(c.Node.Template,n)[0]).Distinct().Count()==list.Count);
   if(discriminator!=null&&group.Key.AttachTo.Length>0&&group.Key.AttachTo!="None"){
    // Detail order: triangles, then rig bones (expression detail), then material slots.
    var keep=list.OrderByDescending(c=>Triangles(c.Part.Mesh)).ThenByDescending(c=>SourceAppearances.Bones(c.Part).Length).ThenByDescending(c=>c.Part.Mesh is USkinnedAsset s?s.SkeletalMaterials.Length:0).First();parts.Add(keep);
    var tied=list.Count(c=>Triangles(c.Part.Mesh)==Triangles(keep.Part.Mesh)&&SourceAppearances.Bones(c.Part).Length==SourceAppearances.Bones(keep.Part).Length);
    if(tied>1)excluded.Add(new{component=keep.Node.Variable,code="RECIPE_ALTERNATIVE_DETAIL_TIED",alternatives=list.Count});
    foreach(var other in list.Where(c=>c.Node!=keep.Node))excluded.Add(new{component=other.Node.Variable,mesh=other.Part.Mesh.GetPathName(),code="RECIPE_ALTERNATIVE_NOT_DEFAULT",kept=keep.Node.Variable,discriminator});
   } else parts.AddRange(list);
  }
  // Attachments from the construction tree.
  var resolved=new[]{(Node:body,Part:primary)}.Concat(parts).ToDictionary(p=>p.Node.Variable,p=>p.Part,StringComparer.Ordinal);
  var links=new Dictionary<string,Attachment>(StringComparer.Ordinal);
  var final=new List<SourceComponent>();
  foreach(var (n,part) in parts){
   var link=Link(n,part);
   if(link is null){excluded.Add(new{component=n.Variable,code="RECIPE_ATTACHMENT_UNRESOLVED",parent=n.Parent,attachTo=n.AttachTo});continue;}
   links[part.InstanceId]=link;final.Add(part);
  }
  // A part whose parent part was left out cannot be placed: drop it too (repeat until stable).
  for(bool changed=true;changed;){
   changed=false;
   foreach(var part in final.ToArray()){
    var parent=links[part.InstanceId].ParentInstance;
    if(parent==primary.InstanceId||final.Any(p=>p.InstanceId==parent))continue;
    final.Remove(part);links.Remove(part.InstanceId);changed=true;
    excluded.Add(new{component=part.Component.Name,code="RECIPE_PARENT_EXCLUDED",parent});
   }
  }
  Attachment? Link(Node node,SourceComponent part){
   var steps=new List<AttachmentStep>();var cursor=node;var socket=node.AttachTo;var seen=new HashSet<string>();
   while(seen.Add(cursor.Variable)){
    var t=cursor.Template;
    if(t.GetOrDefault<bool>("bAbsoluteLocation",false)||t.GetOrDefault<bool>("bAbsoluteRotation",false)||t.GetOrDefault<bool>("bAbsoluteScale",false))return null;
    var tr=Gltf.SwapYZ(t.GetOrDefault<FVector>("RelativeLocation",new FVector(0,0,0))*0.01f);
    var q=Gltf.SwapYZ(t.GetOrDefault<FRotator>("RelativeRotation",new FRotator(0,0,0)).Quaternion());
    var sc=Gltf.SwapYZ(t.GetOrDefault<FVector>("RelativeScale3D",new FVector(1,1,1)));
    steps.Insert(0,new(t.GetPathName(),new[]{tr.X,tr.Y,tr.Z},new[]{q.X,q.Y,q.Z,q.W},new[]{sc.X,sc.Y,sc.Z}));
    if(cursor.Parent is null||!nodes.TryGetValue(cursor.Parent,out var parent))return null;
    if(resolved.TryGetValue(parent.Variable,out var owner)){
     var names=SourceAppearances.Bones(owner).ToHashSet();
     if(!string.IsNullOrEmpty(socket)&&socket!="None"){
      if(names.Contains(socket))return new Attachment("bone",socket,null,null,null,owner.InstanceId,part.InstanceId,steps.ToArray());
      if(owner.Mesh is not USkinnedAsset socketMesh)return null;
      var sockets=socketMesh.Sockets.Concat(socketMesh.Skeleton?.Load<USkeleton>()?.Sockets??[]).Select(p=>p.Load<USkeletalMeshSocket>()).Where(s=>s is not null&&s.SocketName.Text==socket).DistinctBy(s=>s!.GetPathName()).ToArray();
      if(sockets.Length!=1||!names.Contains(sockets[0]!.BoneName.Text))return null;
      var o=sockets[0]!;var st=Gltf.SwapYZ(o.RelativeLocation*0.01f);var sq=Gltf.SwapYZ(o.RelativeRotation.Quaternion());var ss=Gltf.SwapYZ(o.RelativeScale);
      steps.Insert(0,new(o.GetPathName(),new[]{st.X,st.Y,st.Z},new[]{sq.X,sq.Y,sq.Z,sq.W},new[]{ss.X,ss.Y,ss.Z}));
      return new Attachment("socket",o.BoneName.Text,null,null,null,owner.InstanceId,part.InstanceId,steps.ToArray());
     }
     var shared=SourceAppearances.Bones(part).Any(names.Contains);
     return new Attachment(shared?"shared":"component",null,null,null,null,owner.InstanceId,part.InstanceId,steps.ToArray());
    }
    // Intermediate non-mesh scene component: carry its transform, but a named socket there is unresolved.
    if(TemplateMesh(parent) is not null||assigned.ContainsKey(parent.Variable))return null;
    if(!string.IsNullOrEmpty(parent.AttachTo)&&parent.AttachTo!="None")return null;
    if(!string.IsNullOrEmpty(socket)&&socket!="None")return null;
    cursor=parent;socket=parent.AttachTo;
   }
   return null;
  }
  foreach(var u in unmatched)excluded.Add(u);
  var components=new[]{primary}.Concat(final).Select(p=>{var n=nodes.Values.First(x=>x.Template==p.Component);return (object)new{instanceId=p.InstanceId,component=n.Variable,mesh=p.Mesh.GetPathName(),meshSource=assigned[n.Variable].Source,attachTo=n.AttachTo,animSkeleton=AnimSkeleton(n),meshSkeleton=MeshSkeleton(p.Mesh),materials=p.Materials.Select((m,i)=>new{slot=i,source=m is {IsNull:false}?m.Load<UMaterialInterface>()?.GetPathName():null}).ToArray()};}).ToList();
  components.Add(new{recipe=new{dataAsset=reference.Table,variant=reference.Row,blueprint=reference.Blueprint,nativeClass},excluded=excluded.ToArray()});
  return new(primary,final.ToArray(),components.ToArray(),nativeClass,[]){Links=links};
 }
}
