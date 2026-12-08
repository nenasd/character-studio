using System.Security.Cryptography;
using System.Text;
using AssetStudio;
using AObject=AssetStudio.Object;
static class UnityAssemblyScope {
    static string Identity(AObject obj)=>Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(obj.assetsFile.fullName+"|"+obj.m_PathID))).ToLowerInvariant();
    static IEnumerable<GameObject> Subtree(GameObject root){var seen=new HashSet<string>();var stack=new Stack<GameObject>();stack.Push(root);while(stack.Count>0){var go=stack.Pop();if(!seen.Add(Identity(go)))continue;yield return go;if(go.m_Transform==null)continue;foreach(var p in go.m_Transform.m_Children)if(p.TryGet(out var t)&&t.m_GameObject.TryGet(out var child))stack.Push(child);}}
    public static GameObject Find(GameObject selected,List<object> trace) {
        var initial=Subtree(selected).Select(g=>g.m_SkinnedMeshRenderer).Where(r=>r!=null).Cast<SkinnedMeshRenderer>().ToArray();
        var bones=initial.SelectMany(r=>r.m_Bones).Select(p=>p.TryGet(out var t)?t:null).Where(t=>t!=null).Cast<Transform>().DistinctBy(Identity).ToArray();
        if(bones.Length==0)return selected;
        bool Under(GameObject ancestor,Transform t){var seen=new HashSet<string>();while(t.m_GameObject.TryGet(out var go)&&seen.Add(Identity(t))){if(Identity(go)==Identity(ancestor))return true;if(!t.m_Father.TryGet(out t))break;}return false;}
        var current=selected;var visited=new HashSet<string>();
        while(visited.Add(Identity(current))){
            var inside=bones.Count(b=>Under(current,b));
            trace.Add(new{name=current.m_Name,sourceId=Identity(current),bonesInside=inside,totalBones=bones.Length,renderers=Subtree(current).Where(g=>g.m_SkinnedMeshRenderer!=null).Select(g=>new{name=g.m_Name,bones=g.m_SkinnedMeshRenderer.m_Bones.Count,sharedBones=g.m_SkinnedMeshRenderer.m_Bones.Count(p=>p.TryGet(out var t)&&bones.Any(b=>Identity(b)==Identity(t))),mesh=g.m_SkinnedMeshRenderer.m_Mesh.m_PathID.ToString()}).ToArray()});
            if(inside==bones.Length){
                var rig=bones.Select(Identity).ToHashSet();
                var candidates=Subtree(current).Select(g=>g.m_SkinnedMeshRenderer).Where(r=>r!=null).Cast<SkinnedMeshRenderer>();
                // Do not turn a shared scene ancestor into an assembly of unrelated rigs.
                bool Connected(Transform t){var seen=new HashSet<string>();while(seen.Add(Identity(t))){if(rig.Contains(Identity(t)))return true;if(t.m_GameObject.TryGet(out var go)&&Identity(go)==Identity(current))break;if(!t.m_Father.TryGet(out t))break;}return false;}
                if(candidates.All(r=>initial.Contains(r)||r.m_Bones.Any(p=>p.TryGet(out var t)&&Connected(t))))return current;
                return selected;
            }
            if(current.m_Transform==null||!current.m_Transform.m_Father.TryGet(out var parent)||!parent.m_GameObject.TryGet(out current))break;
        }
        return selected;
    }
}
