using System.Collections;
using System.Text.Json;
using AssetStudio;
using AObject=AssetStudio.Object;

// Restore engine-version field layouts before resolving relationships. No game or asset-name rules.
static class UnityRendererLayout {
    static readonly JsonElement Catalog=Load();
    static readonly Dictionary<Renderer,IDictionary> Trees=new();
    static readonly Dictionary<Renderer,string> Errors=new();
    static JsonElement Load(){using var stream=typeof(UnityRendererLayout).Assembly.GetManifestResourceStream("CharacterStudio.Unity.Data.renderer-layouts.json")??throw new Exception("RENDERER_SCHEMA_MISSING");return JsonDocument.Parse(stream).RootElement.Clone();}
    public static object? Flag(AObject obj,string property)=>obj is Renderer r&&Trees.TryGetValue(r,out var tree)&&tree.Contains(property)?tree[property]:null;
    public static string? Error(Renderer r)=>Errors.GetValueOrDefault(r);
    public static object[] Apply(IEnumerable<AObject> objects){
        Trees.Clear();Errors.Clear();var rows=new List<object>();
        foreach(var r in objects.OfType<Renderer>().Where(r=>r is SkinnedMeshRenderer or MeshRenderer)){
            if(r.version.Major<6000)continue;
            var beforeMesh=r is SkinnedMeshRenderer sk?sk.m_Mesh.m_PathID:0;var beforeMaterials=r.m_Materials.Count;
            try{
                var embedded=r.serializedType?.m_Type?.m_Nodes?.Count>0;
                if(!embedded&&(r.version<new UnityVersion(Catalog.GetProperty("applyFrom").GetString()!)||r.version>=new UnityVersion(Catalog.GetProperty("applyBefore").GetString()!)))throw new Exception("RENDERER_SCHEMA_VERSION_UNSUPPORTED");
                var choices=Catalog.GetProperty("layouts").EnumerateArray().Where(e=>e.GetProperty("classId").GetInt32()==r.classID&&new UnityVersion(e.GetProperty("since").GetString()!)<=r.version).ToArray();
                if(!embedded&&choices.Length==0)throw new Exception("RENDERER_SCHEMA_VERSION_UNSUPPORTED");var layout=choices.Length>0?choices[^1]:default;
                var nodes=embedded?r.serializedType!.m_Type.m_Nodes:layout.GetProperty("nodes").EnumerateArray().Select(n=>new TypeTreeNode{m_Type=n.GetProperty("type").GetString(),m_Name=n.GetProperty("name").GetString(),m_Level=n.GetProperty("level").GetInt32(),m_ByteSize=n.GetProperty("byteSize").GetInt32(),m_Index=n.GetProperty("index").GetInt32(),m_Version=n.GetProperty("version").GetInt32(),m_MetaFlag=n.GetProperty("metaFlag").GetInt32()}).ToList();
                var tree=TypeTreeHelper.ReadType(new TypeTree{m_Nodes=nodes},r.reader);
                if(r.reader.Position-r.reader.byteStart!=r.byteSize||tree.Count!=nodes.Count(n=>n.m_Level==1))throw new Exception("RENDERER_SCHEMA_BYTE_LENGTH_MISMATCH");
                PPtr<T> Ptr<T>(object value)where T:AObject {if(value is not IDictionary p||!p.Contains("m_FileID")||!p.Contains("m_PathID"))throw new Exception("INVALID_SOURCE_POINTER");return new PPtr<T>{AssetsFile=r.assetsFile,m_FileID=Convert.ToInt32(p["m_FileID"]),m_PathID=Convert.ToInt64(p["m_PathID"])};}
                List<PPtr<T>> Ptrs<T>(object value)where T:AObject=>((IEnumerable)value).Cast<object>().Select(v=>Ptr<T>(v)).ToList();
                var materials=Ptrs<Material>(tree["m_Materials"]!);
                if(materials.Any(p=>p.m_PathID!=0&&!p.TryGet(out _)))throw new Exception("SOURCE_MATERIAL_REFERENCE_UNRESOLVED");
                if(r is SkinnedMeshRenderer skin){
                    var mesh=Ptr<Mesh>(tree["m_Mesh"]!);var bones=Ptrs<Transform>(tree["m_Bones"]!);
                    if(mesh.m_PathID!=0&&!mesh.TryGet(out _))throw new Exception("SOURCE_MESH_REFERENCE_UNRESOLVED");
                    if(bones.Any(p=>p.m_PathID!=0&&!p.TryGet(out _)))throw new Exception("SOURCE_BONE_REFERENCE_UNRESOLVED");
                    var weights=((IEnumerable)tree["m_BlendShapeWeights"]!).Cast<object>().Select(Convert.ToSingle).ToArray();
                    skin.m_Mesh=mesh;skin.m_Bones=bones;skin.m_BlendShapeWeights=weights;
                }
                if(r.m_StaticBatchInfo!=null&&tree["m_StaticBatchInfo"] is IDictionary batch){r.m_StaticBatchInfo.firstSubMesh=Convert.ToUInt16(batch["firstSubMesh"]);r.m_StaticBatchInfo.subMeshCount=Convert.ToUInt16(batch["subMeshCount"]);}
                r.m_Materials=materials;Trees[r]=tree;
                rows.Add(new{source=r.assetsFile.fileName,pathId=r.m_PathID.ToString(),version=r.version.ToString(),classId=r.classID,schemaSince=embedded?"embedded-source-type-tree":layout.GetProperty("since").GetString(),status="verified",bytes=r.byteSize,meshBefore=beforeMesh,meshAfter=r is SkinnedMeshRenderer sr?sr.m_Mesh.m_PathID:0,materialsBefore=beforeMaterials,materialsAfter=materials.Count,bones=r is SkinnedMeshRenderer bs?bs.m_Bones.Count:0,evidence="versioned-release-typetree-full-byte-consumption-and-typed-pptr-resolution"});
            }catch(Exception ex){Errors[r]=ex.Message;rows.Add(new{source=r.assetsFile.fileName,pathId=r.m_PathID.ToString(),version=r.version.ToString(),classId=r.classID,status="failed",error=ex.Message});}
        }
        return rows.ToArray();
    }
}
