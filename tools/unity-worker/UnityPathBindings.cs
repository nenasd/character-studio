using System.Collections;
using System.Text.Json;
using AssetStudio;

record UnityMeshPathBinding(MonoBehaviour Component, SkinnedMeshRenderer Renderer, string TransformPath, string AssetPath, string Field);
record UnityPathAsset(string Path, string Cab, long PathId);
static class UnityPathBindings {
    public static string Normalize(string value) => value.Replace('\\','/').Trim().ToLowerInvariant();
    static IEnumerable<GameObject> Nodes(GameObject root) {yield return root;foreach(var p in root.m_Transform?.m_Children??[])if(p.TryGet(out var t)&&t.m_GameObject.TryGet(out var child))foreach(var node in Nodes(child))yield return node;}
    static Dictionary<string,List<SkinnedMeshRenderer>> Targets(GameObject root) {
        var result=new Dictionary<string,List<SkinnedMeshRenderer>>(StringComparer.Ordinal);
        void Walk(GameObject node,string path){if(node.m_SkinnedMeshRenderer is {} renderer){if(!result.TryGetValue(path,out var list))result[path]=list=[];list.Add(renderer);}foreach(var p in node.m_Transform?.m_Children??[])if(p.TryGet(out var t)&&t.m_GameObject.TryGet(out var child))Walk(child,path.Length==0?child.m_Name:path+"/"+child.m_Name);}
        Walk(root,"");return result;
    }
    public static IEnumerable<IDictionary> Records(object? value) {
        if(value is IDictionary record){yield return record;foreach(DictionaryEntry field in record)foreach(var child in Records(field.Value))yield return child;}
        else if(value is IEnumerable array&&value is not string)foreach(var item in array)foreach(var child in Records(item))yield return child;
    }
    public static UnityMeshPathBinding[] Collect(GameObject root) {
        var result=new List<UnityMeshPathBinding>();
        foreach(var owner in Nodes(root))foreach(var p in owner.m_Components) {
            if(!p.TryGet(out var component)||component is not MonoBehaviour behaviour||behaviour.serializedType?.m_Type?.m_Nodes.Count==0)continue;
            result.AddRange(CollectTable(owner,behaviour,behaviour.ToType()));
        }
        foreach(var group in result.GroupBy(r=>r.Renderer))if(group.Select(r=>Normalize(r.AssetPath)).Distinct().Count()!=1)throw new InvalidDataException("CONFLICTING_SERIALIZED_MESH_PATHS");
        return result.DistinctBy(r=>r.Renderer).ToArray();
    }
    public static UnityMeshPathBinding[] CollectTable(GameObject owner,MonoBehaviour behaviour,object? tree) {
            var result=new List<UnityMeshPathBinding>();var targets=Targets(owner);
            int row=0;foreach(var record in Records(tree)) {
                var strings=record.Values.Cast<object?>().OfType<string>().ToArray();
                var assets=strings.Where(s=>(s.StartsWith("Assets/",StringComparison.OrdinalIgnoreCase)||s.StartsWith("Packages/",StringComparison.OrdinalIgnoreCase))&&s.EndsWith(".mesh",StringComparison.OrdinalIgnoreCase)).Distinct().ToArray();
                var paths=strings.Where(targets.ContainsKey).Distinct().ToArray();
                if(assets.Length>0&&paths.Length>0){if(assets.Length!=1||paths.Length!=1||targets[paths[0]].Count!=1)throw new InvalidDataException("AMBIGUOUS_SERIALIZED_MESH_PATH_TABLE");result.Add(new(behaviour,targets[paths[0]][0],paths[0],assets[0],"serialized-record["+row+"]"));}row++;
            }
            foreach(var group in result.GroupBy(r=>r.Renderer))if(group.Select(r=>Normalize(r.AssetPath)).Distinct().Count()!=1)throw new InvalidDataException("CONFLICTING_SERIALIZED_MESH_PATHS");
            return result.DistinctBy(r=>r.Renderer).ToArray();
    }
    public static UnityPathAsset[] Assets(AssetsManager manager) {
        var result=new List<UnityPathAsset>();
        foreach(var bundle in manager.AssetsFileList.SelectMany(f=>f.Objects).OfType<AssetBundle>())foreach(var pair in bundle.m_Container){
            var p=pair.Value.asset;if(p.m_PathID==0)continue;
            string cab=p.m_FileID==0?bundle.assetsFile.fileName:bundle.assetsFile.m_Externals.ElementAtOrDefault(p.m_FileID-1)?.fileName??throw new InvalidDataException("INVALID_CATALOG_FILE_ID");
            result.Add(new(pair.Key,Path.GetFileName(cab.Replace('\\','/')),p.m_PathID));
        }return result.ToArray();
    }
    public static object[] Apply(UnityMeshPathBinding[] bindings,AssetsManager manager,UnityAssetAlias[]? aliases=null) {
        var assets=Assets(manager);var meshes=manager.AssetsFileList.SelectMany(f=>f.Objects).OfType<Mesh>().ToDictionary(m=>(m.assetsFile.fileName,m.m_PathID));
        var changes=new List<(UnityMeshPathBinding Binding,Mesh Mesh)>();
        foreach(var binding in bindings){
            var keys=(aliases??[]).Where(a=>Normalize(a.AssetPath)==Normalize(binding.AssetPath)).Select(a=>Normalize(a.InternalId)).Append(Normalize(binding.AssetPath)).ToHashSet();
            var matches=assets.Where(a=>keys.Contains(Normalize(a.Path))).Select(a=>(a.Cab,a.PathId)).Distinct().ToArray();
            if(matches.Length!=1)throw new InvalidDataException(matches.Length==0?"MESH_ASSET_PATH_UNRESOLVED: "+binding.AssetPath:"AMBIGUOUS_MESH_ASSET_PATH: "+binding.AssetPath);
            if(!meshes.TryGetValue(matches[0],out var mesh))throw new InvalidDataException("CATALOG_TARGET_IS_NOT_LOADED_MESH: "+binding.AssetPath);
            if(binding.Renderer.m_Mesh.m_PathID!=0){if(!binding.Renderer.m_Mesh.TryGet(out var existing)||existing!=mesh)throw new InvalidDataException("CONFLICTING_DIRECT_AND_PATH_MESH_BINDING");continue;}
            mesh.ProcessData();if(mesh.m_BindPose.Length!=binding.Renderer.m_Bones.Count)throw new InvalidDataException("PATH_MESH_SKIN_BIND_COUNT_MISMATCH: "+binding.AssetPath);
            changes.Add((binding,mesh));
        }
        var evidence=new List<object>();foreach(var (binding,mesh) in changes){binding.Renderer.m_Mesh=new PPtr<Mesh>{AssetsFile=mesh.assetsFile,m_FileID=0,m_PathID=mesh.m_PathID};evidence.Add(new{basis="serialized-transform-path-and-original-asset-container",componentCab=binding.Component.assetsFile.fileName,componentPathId=binding.Component.m_PathID.ToString(),field=binding.Field,transformPath=binding.TransformPath,assetPath=binding.AssetPath,rendererPathId=binding.Renderer.m_PathID.ToString(),meshCab=mesh.assetsFile.fileName,meshPathId=mesh.m_PathID.ToString(),originalRendererMeshWasNull=true});}return evidence.ToArray();
    }
    public static HashSet<Renderer> ExplicitLowerQuality(GameObject root,List<object>? evidence=null,HashSet<Renderer>? coveredOutput=null) {
        var excluded=new HashSet<Renderer>();var covered=new HashSet<Renderer>();
        foreach(var go in Nodes(root))foreach(var p in go.m_Components)if(p.TryGet(out var c)&&c is MonoBehaviour mb&&mb.serializedType?.m_Type?.m_Nodes.Count>0){
            foreach(var record in Records(mb.ToType()))foreach(DictionaryEntry field in record)if(field.Value is IList array&&AppearanceQualityEvidence.IsDistanceTable(record,array)){
                var levels=new List<(int Level,Renderer[] Renderers)>();
                foreach(var item in array){
                    if(item is not IDictionary row||!row.Contains("Level")||!row.Contains("Renderers")||row["Renderers"] is not IList refs) {levels.Clear();break;}
                    var renderers=new List<Renderer>();foreach(var value in refs){if(value is not IDictionary ptr)throw new InvalidDataException("INVALID_SOURCE_QUALITY_RENDERER");var renderer=UnityRendererContracts.QualityReference(ptr,mb.assetsFile);if(renderer!=null)renderers.Add(renderer);}levels.Add((Convert.ToInt32(row["Level"]),renderers.ToArray()));
                }
                if(levels.Count<2)continue;if(levels.Select(l=>l.Level).Distinct().Count()!=levels.Count)throw new InvalidDataException("AMBIGUOUS_SOURCE_QUALITY_LEVELS");
                if(levels.All(l=>l.Renderers.Length==0))continue;
                foreach(var renderer in levels.SelectMany(l=>l.Renderers))covered.Add(renderer);int best=levels.Where(l=>l.Renderers.Length>0).Min(l=>l.Level);var keep=levels.Where(l=>l.Level==best).SelectMany(l=>l.Renderers).ToHashSet();foreach(var r in levels.Where(l=>l.Level!=best).SelectMany(l=>l.Renderers))if(!keep.Contains(r))excluded.Add(r);
            }
        }coveredOutput?.UnionWith(covered);return excluded;
    }
    public static HashSet<Renderer> LowerQuality(GameObject root,List<object>? evidence=null) {
        var covered=new HashSet<Renderer>();var excluded=ExplicitLowerQuality(root,evidence,covered);
        excluded.UnionWith(UnityQualitySelection.FromSerializedMarkers(root,evidence,covered));covered.UnionWith(excluded);excluded.UnionWith(UnityQualitySelection.FromNamedSiblings(root,covered,evidence,Collect(root).ToDictionary(b=>(Renderer)b.Renderer,b=>b.AssetPath)));return excluded;
    }
}
