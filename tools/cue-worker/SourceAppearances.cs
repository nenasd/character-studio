using CUE4Parse.FileProvider;
using CUE4Parse.UE4.Assets.Exports.Animation;
using CUE4Parse.UE4.Assets.Exports.StaticMesh;
using CUE4Parse.UE4.Assets.Exports;
using CUE4Parse.UE4.Assets.Exports.Engine;
using CUE4Parse.UE4.Assets.Exports.SkeletalMesh;
using CUE4Parse.UE4.Objects.UObject;
using CUE4Parse.UE4.Assets.Exports.Material;
using CUE4Parse_Conversion.Dto;
using CUE4Parse.UE4.Objects.Core.Math;
using CUE4Parse_Conversion.Writers.Gltf;
using Newtonsoft.Json.Linq;
using Newtonsoft.Json;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;

record CompositionReference(string Table,string Row,string Blueprint,string Reference);
record SourceAppearance(string Id,string Name,string Source,string Kind,CompositionReference Composition);
record SourceComponent(UObject Component,UObject Mesh,FPackageIndex?[] Materials){public string InstanceId=>Component.GetPathName();}
record NativeBinding(string Component,string ParentComponent,string Socket,string OwnerClass,string BinarySha256,string ConstructorRva,string CallRva,string SetupRva);
record NativeManifest(string Binary,string BinarySha256,string OwnerClass,NativeBinding[] Bindings);
record EffectiveSlot(string SlotName,FPackageIndex? Material);
sealed record SourceComposition(SourceComponent Primary,SourceComponent[] Parts,object[] Evidence,string NativeClass,NativeBinding[] NativeBindings){
 // Set only by SourceRecipes: attachments already resolved from the construction script.
 public Dictionary<string,Attachment>? Links{get;init;}
 // Mesh object path -> anim class the source data assigns to it (table-link rows), for secondary-physics selection.
 public Dictionary<string,string>? AnimClasses{get;init;}
}
static class SourceAppearances {
 public static string[] Bones(SourceComponent component)=>component.Mesh is USkinnedAsset mesh?mesh.ReferenceSkeleton.FinalRefBoneInfo.Select(b=>b.Name.Text).ToArray():[];
 static IEnumerable<(string Reference,string Path)> References(JToken row)=>row.SelectTokens("$..AssetPathName").Where(t=>t.Type==JTokenType.String&&t.Value<string>()!.Contains('.')).Select(t=>(t.Path,t.Value<string>()!));
 static string? Blueprint(DefaultFileProvider provider,string path,HashSet<string> packages){
  if(!path.EndsWith("_C",StringComparison.Ordinal))return null;
  var file=provider.FixPath(path.Split('.')[0]+".uasset");return packages.Contains(file)?file:null;
 }
 public static (SourceAppearance[] Entries,object[] Failures) Collect(DefaultFileProvider provider,string[] packages,Func<string,string> kind,Action<object> emit){
  var found=new List<SourceAppearance>();var failures=new List<object>();var known=packages.ToHashSet(StringComparer.OrdinalIgnoreCase);
  // Names only prioritize table discovery; actual row -> Blueprint soft references establish identity.
  var tables=packages.Where(p=>kind(p)=="DataTable"&&Regex.IsMatch(System.IO.Path.GetFileNameWithoutExtension(p),"view|appearance|skin|costume|outfit|preset",RegexOptions.IgnoreCase)).ToArray();
  foreach(var source in tables){try{foreach(var table in provider.LoadPackage(source).GetExports().OfType<UDataTable>()){
   var rows=JObject.FromObject(table.RowMap);foreach(var row in rows.Properties())foreach(var reference in References(row.Value.DeepClone())){
    var bp=Blueprint(provider,reference.Path,known);if(bp is null)continue;
    var identity=Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(source+"#"+row.Name+"#"+reference.Reference))).ToLowerInvariant();
    found.Add(new("appearance:"+identity,row.Name+" · "+System.IO.Path.GetFileNameWithoutExtension(bp)+" ["+string.Join("/",source.Split('/').TakeLast(3).SkipLast(1))+"]",bp,"Appearance",new(source,row.Name,bp,reference.Reference)));
   }
  }}catch(Exception e){failures.Add(new{source,code="APPEARANCE_TABLE_UNREADABLE",errorType=e.GetType().Name});}}
  emit(new{stage="source-appearances",tables=tables.Length,configurations=found.Count,failures=failures.Count});return(found.ToArray(),failures.ToArray());
 }
 public static SourceComposition Resolve(DefaultFileProvider provider,CompositionReference reference,string? nativeDefaultsFile=null){
  var table=provider.LoadPackage(reference.Table).GetExports().OfType<UDataTable>().Single();
  var row=table.RowMap.Single(p=>p.Key.Text==reference.Row).Value;
  var token=JToken.FromObject(row);var selected=References(token).Single(p=>p.Reference==reference.Reference);
  var bp=provider.FixPath(selected.Path.Split('.')[0]+".uasset");if(!bp.Equals(reference.Blueprint,StringComparison.OrdinalIgnoreCase))throw new Exception("APPEARANCE_REFERENCE_CHANGED");
  var exports=provider.LoadPackage(bp).GetExports().ToArray();
  var defaults=exports.Where(o=>o.Name.StartsWith("Default__",StringComparison.Ordinal)).ToArray();
  var primaryComponents=defaults.Select(o=>o.GetOrDefault<FPackageIndex?>("Mesh")?.Load<UObject>()).Where(o=>o!=null).Distinct().ToArray();
  if(primaryComponents.Length!=1)throw new Exception("APPEARANCE_PRIMARY_COMPONENT_UNRESOLVED");
  SourceComponent? Read(UObject component){var meshReference=component.GetOrDefault<FPackageIndex?>("SkeletalMesh");if(meshReference is null||meshReference.IsNull)meshReference=component.GetOrDefault<FPackageIndex?>("StaticMesh");if(meshReference is null||meshReference.IsNull)return null;var mesh=meshReference.Load<UObject>();if(mesh is not USkinnedAsset and not UStaticMesh)throw new Exception("APPEARANCE_COMPONENT_MESH_UNRESOLVED");var mats=component.GetOrDefault<FPackageIndex?[]>("OverrideMaterials",[]);foreach(var m in mats)if(m is {IsNull:false}&&m.Load<UMaterialInterface>() is null)throw new Exception("APPEARANCE_MATERIAL_UNRESOLVED");return new(component,mesh,mats);}
  var primary=Read(primaryComponents[0]!)??throw new Exception("APPEARANCE_BODY_UNRESOLVED");
  var parts=new List<SourceComponent>();
  foreach(var component in exports.Where(o=>o!=primary.Component&&!o.Name.Contains("Weapon",StringComparison.OrdinalIgnoreCase))){
   if(component.GetOrDefault<bool>("bHiddenInGame",false)||!component.GetOrDefault<bool>("bVisible",true))continue;
   if(Read(component) is {} part&&!parts.Any(p=>p.InstanceId==part.InstanceId))parts.Add(part);
  }
  var generated=exports.OfType<UStruct>().FirstOrDefault(o=>o.Name.EndsWith("_C",StringComparison.Ordinal));
  var super=generated is null?null:JObject.FromObject(generated)["SuperStruct"];
  var nativeClass=super is null?"":(string?)super["ObjectPath"]+"."+Regex.Match((string?)super["ObjectName"]??"","'([^']+)'$").Groups[1].Value;
  NativeBinding[] bindings=[];
  if(nativeDefaultsFile is not null){var manifest=System.Text.Json.JsonSerializer.Deserialize<NativeManifest>(File.ReadAllText(nativeDefaultsFile),new System.Text.Json.JsonSerializerOptions{PropertyNameCaseInsensitive=true})!;
   if(manifest.OwnerClass!=nativeClass||Convert.ToHexString(SHA256.HashData(File.ReadAllBytes(manifest.Binary))).ToLowerInvariant()!=manifest.BinarySha256)throw new Exception("NATIVE_DEFAULTS_SOURCE_CHANGED");
   bindings=manifest.Bindings.Where(b=>b.OwnerClass==nativeClass&&b.BinarySha256==manifest.BinarySha256).ToArray();
  }
  var evidence=new[]{primary}.Concat(parts).Select(p=>(object)new{instanceId=p.InstanceId,component=p.Component.Name,mesh=p.Mesh.GetPathName(),materials=p.Materials.Select((m,i)=>new{slot=i,source=m is {IsNull:false}?m.Load<UMaterialInterface>()?.GetPathName():null}).ToArray()}).ToArray();
  return new(primary,parts.ToArray(),evidence,nativeClass,bindings);
 }
 public static Attachment? AttachmentFor(SourceComposition source,SourceComponent part){
  if(source.Links is not null)return source.Links.GetValueOrDefault(part.InstanceId);
  var steps=new List<AttachmentStep>();var seen=new HashSet<string>();var cursor=part.Component;
  while(seen.Add(cursor.GetPathName())){
   if(cursor.GetOrDefault<bool>("bAbsoluteLocation",false)||cursor.GetOrDefault<bool>("bAbsoluteRotation",false)||cursor.GetOrDefault<bool>("bAbsoluteScale",false))return null;
   var parent=cursor.GetOrDefault<FPackageIndex?>("AttachParent")?.Load<UObject>();
   var socket=cursor.GetOrDefault<FName>("AttachSocketName").Text;
   bool declared=cursor.Properties.Any(p=>p.Name.Text=="AttachSocketName");
   if(!declared){var defaults=source.NativeBindings.Where(b=>b.Component==cursor.Name).ToArray();if(defaults.Length>1)return null;if(defaults.Length==1){socket=defaults[0].Socket;declared=true;if(parent is null){var candidates=new[]{source.Primary}.Concat(source.Parts).Where(p=>p.Component.Name==defaults[0].ParentComponent).ToArray();if(candidates.Length!=1)return null;parent=candidates[0].Component;}}}
   if(parent is null)return null;
   var t=Gltf.SwapYZ(cursor.GetOrDefault<FVector>("RelativeLocation",new FVector(0,0,0))*0.01f);
   var q=Gltf.SwapYZ(cursor.GetOrDefault<FRotator>("RelativeRotation",new FRotator(0,0,0)).Quaternion());
   var scale=Gltf.SwapYZ(cursor.GetOrDefault<FVector>("RelativeScale3D",new FVector(1,1,1)));
   steps.Insert(0,new(cursor.GetPathName(),new[]{t.X,t.Y,t.Z},new[]{q.X,q.Y,q.Z,q.W},new[]{scale.X,scale.Y,scale.Z}));
   var owner=new[]{source.Primary}.Concat(source.Parts).SingleOrDefault(p=>p.InstanceId==parent.GetPathName());
   if(owner is not null){
    var names=Bones(owner).ToHashSet();
    if(!string.IsNullOrEmpty(socket)&&socket!="None"){
     if(names.Contains(socket))return new Attachment("bone",socket,null,null,null,owner.InstanceId,part.InstanceId,steps.ToArray());
     if(owner.Mesh is not USkinnedAsset socketMesh)return null;
     var sockets=socketMesh.Sockets.Concat(socketMesh.Skeleton?.Load<USkeleton>()?.Sockets??[]).Select(p=>p.Load<USkeletalMeshSocket>()).Where(s=>s is not null&&s.SocketName.Text==socket).DistinctBy(s=>s!.GetPathName()).ToArray();
     if(sockets.Length!=1||!names.Contains(sockets[0]!.BoneName.Text))return null;
     var original=sockets[0]!;var st=Gltf.SwapYZ(original.RelativeLocation*0.01f);var sq=Gltf.SwapYZ(original.RelativeRotation.Quaternion());var ss=Gltf.SwapYZ(original.RelativeScale);
     steps.Insert(0,new(original.GetPathName(),new[]{st.X,st.Y,st.Z},new[]{sq.X,sq.Y,sq.Z,sq.W},new[]{ss.X,ss.Y,ss.Z}));
     return new Attachment("socket",original.BoneName.Text,null,null,null,owner.InstanceId,part.InstanceId,steps.ToArray());
    }
    bool shared=Bones(part).Any(names.Contains);
    if(!declared&&!shared)return null;
    return new Attachment(shared?"shared":"component",null,null,null,null,owner.InstanceId,part.InstanceId,steps.ToArray());
   }
   if(parent.GetOrDefault<bool>("bAbsoluteLocation",false)||parent.GetOrDefault<bool>("bAbsoluteRotation",false)||parent.GetOrDefault<bool>("bAbsoluteScale",false))return null;
   if(parent.GetOrDefault<FPackageIndex?>("SkeletalMesh") is {IsNull:false}||parent.GetOrDefault<FPackageIndex?>("StaticMesh") is {IsNull:false})return null;
   // An unresolved named socket on an intermediate component needs its own reader.
   if(!string.IsNullOrEmpty(socket)&&socket!="None")return null;
   if(!declared)return null;
   cursor=parent;
  }
  throw new Exception("APPEARANCE_ATTACHMENT_CYCLE");
 }
 public static EffectiveSlot[] Slots(UObject asset,MeshMaterialDto[] originals,SourceComposition? composition,string? instanceId=null){
  var component=composition is null?null:instanceId is null?composition.Primary:new[]{composition.Primary}.Concat(composition.Parts).Single(p=>p.InstanceId==instanceId);
  if(component is not null&&component.Mesh.GetPathName()!=asset.GetPathName())throw new Exception("APPEARANCE_INSTANCE_MESH_MISMATCH");
  if(component?.Materials.Skip(originals.Length).Any(m=>m is {IsNull:false})==true)throw new Exception("APPEARANCE_MATERIAL_SLOT_OUTSIDE_MESH");
  return originals.Select((s,i)=>new EffectiveSlot(s.SlotName,component is not null&&i<component.Materials.Length&&component.Materials[i] is {IsNull:false}?component.Materials[i]:s.Material)).ToArray();
 }
}
