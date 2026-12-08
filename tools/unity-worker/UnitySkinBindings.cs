using System.Text.Json;
using AssetStudio;
using N=System.Numerics;
static class UnitySkinBindings {
 static float[] Values(N.Matrix4x4 m)=>new[]{m.M11,m.M12,m.M13,m.M14,m.M21,m.M22,m.M23,m.M24,m.M31,m.M32,m.M33,m.M34,m.M41,m.M42,m.M43,m.M44};
 static float[] Values(Matrix4x4 m)=>new[]{m.M00,m.M01,m.M02,m.M03,m.M10,m.M11,m.M12,m.M13,m.M20,m.M21,m.M22,m.M23,m.M30,m.M31,m.M32,m.M33};
 static N.Matrix4x4 World(Transform t){var result=N.Matrix4x4.Identity;var seen=new HashSet<Transform>();while(seen.Add(t)){var q=t.m_LocalRotation;var p=t.m_LocalPosition;var s=t.m_LocalScale;var local=N.Matrix4x4.CreateScale(s.X,s.Y,s.Z)*N.Matrix4x4.CreateFromQuaternion(new N.Quaternion(q.X,-q.Y,-q.Z,q.W))*N.Matrix4x4.CreateTranslation(-p.X,p.Y,p.Z);result*=local;if(!t.m_Father.TryGet(out t))return result;}throw new Exception("SOURCE_TRANSFORM_CYCLE");}
 static string PathOf(Transform t){var names=new List<string>();var seen=new HashSet<Transform>();while(seen.Add(t)){if(!t.m_GameObject.TryGet(out var go))throw new Exception("SOURCE_TRANSFORM_OWNER_MISSING");names.Add(go.m_Name);if(!t.m_Father.TryGet(out t)){names.Reverse();return string.Join('/',names);}}throw new Exception("SOURCE_TRANSFORM_CYCLE");}
 public static bool Write(IEnumerable<Renderer> renderers,Dictionary<string,string> paths,string output){
  var allRenderers=renderers.ToArray();var rows=new List<object>();var relevant=new HashSet<Transform>();
  void Add(Transform t){while(relevant.Add(t)){if(!t.m_Father.TryGet(out t))break;}}
  foreach(var renderer in allRenderers){if(renderer.m_GameObject.TryGet(out var go))Add(go.m_Transform);if(renderer is SkinnedMeshRenderer sk)foreach(var ptr in sk.m_Bones)if(ptr.TryGet(out var bone))Add(bone);}
  var poseNodes=new List<object>();foreach(var t in relevant){var original=PathOf(t);if(!paths.TryGetValue(original,out var mapped))continue;var p=t.m_LocalPosition;var q=t.m_LocalRotation;var scale=t.m_LocalScale;poseNodes.Add(new{path=mapped,translation=new[]{-p.X,p.Y,p.Z},rotation=new[]{q.X,-q.Y,-q.Z,q.W},scale=new[]{scale.X,scale.Y,scale.Z}});}
  var reflection=Matrix4x4.Scale(new Vector3(-1,1,1));
  foreach(var skin in allRenderers.OfType<SkinnedMeshRenderer>()){
   if(!skin.m_GameObject.TryGet(out var owner)||!skin.m_Mesh.TryGet(out var mesh))throw new Exception("SOURCE_SKIN_REFERENCE_MISSING");mesh.ProcessData();
   if(skin.m_Bones.Count==0)continue;
   if(mesh.m_BindPose.Length!=skin.m_Bones.Count)throw new Exception("SOURCE_BIND_POSE_COUNT_MISMATCH");
   var originalPath=PathOf(owner.m_Transform);if(!paths.TryGetValue(originalPath,out var path))throw new Exception("EXPORTED_SKIN_FRAME_MISSING");
   var bones=skin.m_Bones.Select((ptr,i)=>{if(!ptr.TryGet(out var bone))throw new Exception("SOURCE_BONE_REFERENCE_MISSING");var original=PathOf(bone);if(!paths.TryGetValue(original,out var mapped))throw new Exception("EXPORTED_BONE_FRAME_MISSING");return new{path=mapped,source=new{cab=bone.assetsFile.fileName,pathId=bone.m_PathID.ToString()},inverseBind=Values(reflection*mesh.m_BindPose[i]*reflection)};}).ToArray();
   rows.Add(new{path,renderer=new{cab=skin.assetsFile.fileName,pathId=skin.m_PathID.ToString()},mesh=new{cab=mesh.assetsFile.fileName,pathId=mesh.m_PathID.ToString()},meshWorld=Values(World(owner.m_Transform)),bones});
  }
  File.WriteAllText(System.IO.Path.Combine(output,"source-skin-bindings.json"),JsonSerializer.Serialize(new{schemaVersion=2,coordinateSystem="right-handed-y-up-x-reflected-from-unity",basis="original-renderer-world-and-mesh-inverse-bind-matrices",skins=rows,sourcePose=new{schemaVersion=1,basis="original-serialized-transform-local-trs",nodes=poseNodes}}));
  return poseNodes.Count>0;
 }
}
