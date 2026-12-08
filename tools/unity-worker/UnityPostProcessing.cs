using System.Collections;
using System.Text.Json;
using AssetStudio;
using AObject=AssetStudio.Object;

// Bounded serialized evidence. No game names, runtime activation guesses or shader execution.
static class UnityPostProcessing {
 static readonly HashSet<string> VolumeTypes=new(){"UnityEngine.Rendering.Volume","UnityEngine.Rendering.PostProcessing.PostProcessVolume"};
 public static void ConfigureMetadata(AssetsManager manager)=>manager.SetAssetFilter(ClassIDType.Animator,ClassIDType.GameObject,ClassIDType.Transform,ClassIDType.MonoBehaviour,ClassIDType.MonoScript,ClassIDType.Camera);
 public static string[] RequiredCabs(AssetsManager manager){
  var required=new HashSet<string>(StringComparer.OrdinalIgnoreCase);void Need(AObject owner,int fileId,long pathId){if(pathId==0||fileId<=0)return;var ptr=new PPtr<AObject>{AssetsFile=owner.assetsFile,m_FileID=fileId,m_PathID=pathId};if(ptr.TryGet(out _))return;var cab=owner.assetsFile.m_Externals.ElementAtOrDefault(fileId-1)?.fileName;if(!string.IsNullOrEmpty(cab)&&!cab.StartsWith("unity ",StringComparison.OrdinalIgnoreCase))required.Add(Path.GetFileName(cab));}
  foreach(var mb in manager.AssetsFileList.SelectMany(f=>f.Objects).OfType<MonoBehaviour>()){
   Need(mb,mb.m_Script.m_FileID,mb.m_Script.m_PathID);var script=Script(mb);if(script==null)continue;bool volume=VolumeTypes.Contains(script),profile=script is "UnityEngine.Rendering.VolumeProfile" or "UnityEngine.Rendering.PostProcessing.PostProcessProfile";if(!volume&&!profile)continue;
   if(mb.byteSize>1024*1024)throw new InvalidDataException("POSTPROCESS_OBJECT_BYTE_BUDGET");
   foreach(var p in Pointers(mb.ToType()))if(volume&&p.Field is "sharedProfile" or "profile" or "m_SharedProfile"||profile&&(p.Field.StartsWith("components[")||p.Field.StartsWith("components.")||p.Field.StartsWith("settings[")||p.Field.StartsWith("settings.")))Need(mb,p.FileId,p.PathId);
  }return required.ToArray();
 }
 public static string? Script(AObject obj)=>obj is MonoBehaviour mb&&mb.m_Script.TryGet(out var script)?script.m_Namespace+"."+script.m_ClassName:null;
 public static object? SafeTree(object? value,int depth=0){
  if(depth>48)throw new InvalidDataException("POSTPROCESS_TREE_DEPTH_BUDGET");
  if(value is IDictionary dictionary){var result=new Dictionary<string,object?>();foreach(DictionaryEntry entry in dictionary){var key=Convert.ToString(entry.Key)??"";result[key]=key=="m_PathID"?Convert.ToString(entry.Value,System.Globalization.CultureInfo.InvariantCulture):SafeTree(entry.Value,depth+1);}return result;}
  if(value is IList array){if(array.Count>10000)throw new InvalidDataException("POSTPROCESS_ARRAY_BUDGET");return array.Cast<object?>().Select(v=>SafeTree(v,depth+1)).ToArray();}
  if(value is long number&&(number>9007199254740991L||number< -9007199254740991L))return number.ToString(System.Globalization.CultureInfo.InvariantCulture);
  return value;
 }
 public static IEnumerable<(string Field,int FileId,long PathId)> Pointers(object? value,string field="",int depth=0){
  if(depth>48)throw new InvalidDataException("POSTPROCESS_POINTER_DEPTH_BUDGET");
  if(value is IDictionary d){if(d.Contains("m_FileID")&&d.Contains("m_PathID")){yield return (field,Convert.ToInt32(d["m_FileID"]),Convert.ToInt64(d["m_PathID"]));yield break;}foreach(DictionaryEntry entry in d)foreach(var ptr in Pointers(entry.Value,field.Length==0?Convert.ToString(entry.Key)??"":field+"."+entry.Key,depth+1))yield return ptr;}
  else if(value is IList list){if(list.Count>10000)throw new InvalidDataException("POSTPROCESS_POINTER_ARRAY_BUDGET");for(int i=0;i<list.Count;i++)foreach(var ptr in Pointers(list[i],field+"["+i+"]",depth+1))yield return ptr;}
 }
 public static void Write(GameObject root,IEnumerable<GameObject> hierarchy,string output,Func<AObject,string> identity,Func<AObject,string,bool?> flag,Func<GameObject,string> path,string scope){
  var nodes=hierarchy.Take(10001).ToArray();var volumes=new List<object>();var cameras=new List<object>();var graph=new List<object>();var errors=new List<object>();var unresolvedReferences=new List<object>();var unresolvedScripts=new HashSet<string>();var queue=new Queue<MonoBehaviour>();var seen=new HashSet<string>();
  object? Tree(AObject obj){if(obj.byteSize>1024*1024)throw new InvalidDataException("POSTPROCESS_OBJECT_BYTE_BUDGET");return obj.ToType();}
  foreach(var go in nodes.Take(10000))foreach(var p in go.m_Components){if(!new PPtr<AObject>{AssetsFile=go.assetsFile,m_FileID=p.m_FileID,m_PathID=p.m_PathID}.TryGet(out var component))continue;var script=Script(component);
   if(component is MonoBehaviour&&script==null)unresolvedScripts.Add(identity(component));
   if(component.type==ClassIDType.Camera||script=="UnityEngine.Rendering.Universal.UniversalAdditionalCameraData"||script=="UnityEngine.Rendering.PostProcessing.PostProcessLayer"){
    try{var tree=Tree(component);cameras.Add(new{id=identity(component),owner=identity(go),path=path(go),type=component.type.ToString(),script,ownerActive=flag(go,"m_IsActive"),enabled=flag(component,"m_Enabled"),tree=SafeTree(tree)});}catch(Exception e){errors.Add(new{id=identity(component),reason=e.Message});}
   }
   if(script==null||!VolumeTypes.Contains(script)||component is not MonoBehaviour volume)continue;
   try{var tree=Tree(volume);var refs=new List<object>();foreach(var field in Pointers(tree)){if(field.Field is not ("sharedProfile" or "profile" or "m_SharedProfile")||field.PathId==0)continue;var ptr=new PPtr<AObject>{AssetsFile=volume.assetsFile,m_FileID=field.FileId,m_PathID=field.PathId};var resolved=ptr.TryGet(out var target);refs.Add(new{field=field.Field,fileId=field.FileId,pathId=field.PathId.ToString(),resolved,target=resolved?identity(target):null,script=resolved?Script(target):null});if(target is MonoBehaviour profile)queue.Enqueue(profile);}
    if(refs.Any(r=>!JsonSerializer.SerializeToElement(r).GetProperty("resolved").GetBoolean()))unresolvedReferences.Add(new{owner=identity(volume),field="sharedProfile",reason="nonnull-profile-reference-unresolved"});
    volumes.Add(new{id=identity(volume),owner=identity(go),path=path(go),script,ownerActive=flag(go,"m_IsActive"),enabled=flag(volume,"m_Enabled"),tree=SafeTree(tree),references=refs});
   }catch(Exception e){errors.Add(new{id=identity(volume),reason=e.Message});}
  }
  while(queue.Count>0&&seen.Count<256){var current=queue.Dequeue();if(!seen.Add(identity(current)))continue;
   if(Script(current)==null)unresolvedScripts.Add(identity(current));
   try{var tree=Tree(current);var refs=new List<object>();int count=0;foreach(var field in Pointers(tree)){if(++count>1024)throw new InvalidDataException("POSTPROCESS_REFERENCE_BUDGET");if(field.PathId==0||field.Field is "m_Script" or "m_GameObject")continue;var ptr=new PPtr<AObject>{AssetsFile=current.assetsFile,m_FileID=field.FileId,m_PathID=field.PathId};var resolved=ptr.TryGet(out var target);refs.Add(new{field=field.Field,fileId=field.FileId,pathId=field.PathId.ToString(),resolved,target=resolved?identity(target):null,type=resolved?target.type.ToString():null,script=resolved?Script(target):null});if(target is MonoBehaviour next)queue.Enqueue(next);}
    if(refs.Any(r=>!JsonSerializer.SerializeToElement(r).GetProperty("resolved").GetBoolean()))unresolvedReferences.Add(new{owner=identity(current),reason="nonnull-profile-input-unresolved"});
    graph.Add(new{id=identity(current),source=new{cab=current.assetsFile.fileName,pathId=current.m_PathID.ToString()},script=Script(current),tree=SafeTree(tree),references=refs});
   }catch(Exception e){errors.Add(new{id=identity(current),reason=e.Message});}
  }
  var result=new{schemaVersion=1,engine="unity",scope,root=new{id=identity(root),name=root.m_Name},volumes,cameras,profiles=graph,complete=queue.Count==0&&nodes.Length<=10000&&errors.Count==0&&unresolvedScripts.Count==0&&unresolvedReferences.Count==0,errors,unresolvedReferences,unresolvedScripts=unresolvedScripts.ToArray(),runtimeStateRecovered=false,wholeSceneVolumesKnown=false,sourceSettingsApplied=false};
  var json=JsonSerializer.Serialize(result,new JsonSerializerOptions{NumberHandling=System.Text.Json.Serialization.JsonNumberHandling.AllowNamedFloatingPointLiterals});
  if(json.Length>8*1024*1024)json=JsonSerializer.Serialize(new{schemaVersion=1,engine="unity",scope,complete=false,reason="POSTPROCESS_EVIDENCE_BYTE_BUDGET",sourceSettingsApplied=false});
  File.WriteAllText(Path.Combine(output,"source-postprocessing.json"),json);
 }
}
