using System.Collections;
using System.Text.Json;
using AssetStudio;
static class UnityRendererContracts {
 public static Renderer? QualityReference(IDictionary pointer,SerializedFile file){
  if(!pointer.Contains("m_FileID")||!pointer.Contains("m_PathID"))throw new InvalidDataException("INVALID_SOURCE_QUALITY_RENDERER");
  var link=new PPtr<Renderer>{AssetsFile=file,m_FileID=Convert.ToInt32(pointer["m_FileID"]),m_PathID=Convert.ToInt64(pointer["m_PathID"])};
  if(link.m_PathID==0)return null;
  if(!link.TryGet(out var renderer))throw new InvalidDataException("SOURCE_QUALITY_RENDERER_UNRESOLVED");
  return renderer;
 }
 public static bool EmptySlot(Renderer renderer,bool hasSerializedMeshPath)=>!hasSerializedMeshPath&&renderer is SkinnedMeshRenderer skin&&
  skin.m_Mesh.m_PathID==0&&skin.m_Bones.Count==0&&(skin.m_BlendShapeWeights?.Length??0)==0&&skin.m_Materials.All(p=>p.m_PathID==0);
 public static void WriteMaterialSlots(IEnumerable<Renderer> renderers,ModelConverter model,Dictionary<string,string> paths,Func<Transform,string> pathOf,string output){
  var rows=new List<object>();
  foreach(var r in renderers){
   if(!r.m_GameObject.TryGet(out var go)||!paths.TryGetValue(pathOf(go.m_Transform),out var mapped))throw new InvalidDataException("SOURCE_MATERIAL_RENDERER_PATH_MISSING");
   var meshes=model.MeshList.Where(m=>m.Path==mapped).ToArray();if(meshes.Length!=1)throw new InvalidDataException("SOURCE_MATERIAL_RENDERER_NOT_UNIQUE");
   var counts=meshes[0].SubmeshList.Select(s=>s.FaceList.Count*3).ToArray();
   if(r.m_Materials.Count<=counts.Length)continue;
   var slots=r.m_Materials.Select(p=>{if(p.m_PathID==0)return null;if(!p.TryGet(out var material))throw new InvalidDataException("SOURCE_MATERIAL_REFERENCE_UNRESOLVED");return material.m_Name;}).ToArray();
   rows.Add(new{path=mapped,renderer=new{cab=r.assetsFile.fileName,pathId=r.m_PathID.ToString()},submeshIndexCounts=counts,slots});
  }
  File.WriteAllText(Path.Combine(output,"source-renderer-materials.json"),JsonSerializer.Serialize(new{schemaVersion=1,basis="original-renderer-material-slot-order-and-exported-submesh-face-ranges",renderers=rows}));
 }
}
