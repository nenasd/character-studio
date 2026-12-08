using System.Runtime.Loader;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using AssetStudio;
using AObject = AssetStudio.Object;


static partial class Worker {
    static readonly JsonSerializerOptions Json = new() { PropertyNamingPolicy = JsonNamingPolicy.CamelCase };
    static readonly JsonSerializerOptions AuditJson = new(Json) { NumberHandling = System.Text.Json.Serialization.JsonNumberHandling.AllowNamedFloatingPointLiterals };
    static string Identity(AObject obj) => Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(obj.assetsFile.fullName + "|" + obj.m_PathID.ToString(System.Globalization.CultureInfo.InvariantCulture)))).ToLowerInvariant();
    static void Emit(object value) => Console.WriteLine(JsonSerializer.Serialize(value, Json));
    static string Name(AObject obj) => obj is GameObject go ? go.m_Name : obj is Animator anim && anim.m_GameObject.TryGet(out var owner) ? owner.m_Name : obj is NamedObject named ? named.m_Name : obj.type.ToString();
    static IEnumerable<GameObject> Subtree(GameObject root) {
        var seen = new HashSet<string>(); var stack = new Stack<GameObject>(); stack.Push(root);
        while (stack.Count > 0) {
            var go = stack.Pop(); if (!seen.Add(Identity(go))) continue; yield return go;
            if (go.m_Transform == null) continue;
            foreach (var p in go.m_Transform.m_Children) if (p.TryGet(out var t) && t.m_GameObject.TryGet(out var child)) stack.Push(child);
        }
    }
    static HashSet<string> ModelHierarchies(IEnumerable<AObject> objects) {
        var result=new HashSet<string>();
        foreach(var owner in objects.OfType<GameObject>().Where(go=>go.m_Animator!=null||go.m_Animation!=null||go.m_MeshFilter!=null||go.m_MeshRenderer!=null||go.m_SkinnedMeshRenderer!=null)) {
            var go=owner;
            while(result.Add(Identity(go))) {
                if(go.m_Transform==null||!go.m_Transform.m_Father.TryGet(out var parent)||!parent.m_GameObject.TryGet(out go))break;
            }
        }
        return result;
    }
    static List<AnimationClip> ControllerClips(RuntimeAnimatorController controller, HashSet<string>? visited = null) {
        visited ??= new(); if (!visited.Add(Identity(controller))) throw new Exception("CONTROLLER_REFERENCE_CYCLE");
        var clips = new List<AnimationClip>();
        if (controller is AnimatorController normal) {
            foreach (var p in normal.m_AnimationClips) if (p.TryGet(out var clip)) clips.Add(clip);
        } else if (controller is AnimatorOverrideController overrides && overrides.m_Controller.TryGet(out var original)) {
            foreach (var clip in ControllerClips(original, visited)) {
                var entry = overrides.m_Clips.FirstOrDefault(e => e.m_OriginalClip.TryGet(out var src) && Identity(src) == Identity(clip));
                clips.Add(entry != null && entry.m_OverrideClip.TryGet(out var replacement) ? replacement : clip);
            }
        }
        return clips;
    }
    static bool BindingCompatible(AnimationClip clip, UnityMotionPathIndex index) {
        var bindings = clip.m_ClipBindingConstant?.genericBindings;
        if (bindings?.Count > 0) {
            // Root-only/muscle animations cannot prove a compatible rig without humanoid retargeting.
            if (!bindings.Any(b => b.typeID == ClassIDType.Transform && index.ArticulatedHash(b.path))) return false;
            return bindings.All(b => b.path == 0 || index.UniqueHash(b.path));
        }
        var curves = clip.m_RotationCurves.Select(c => c.path).Concat(clip.m_EulerCurves.Select(c => c.path)).Concat(clip.m_PositionCurves.Select(c => c.path)).Concat(clip.m_ScaleCurves.Select(c => c.path)).ToArray();
        return curves.Any(index.ArticulatedPath) && curves.All(p => p.Length == 0 || index.UniquePath(p));
    }
    static UnityMotionPathIndex MotionIndex(GameObject[] nodes) {
        var index=new UnityMotionPathIndex(path=>{var bytes=Encoding.UTF8.GetBytes(path);return SevenZip.CRC.CalculateDigest(bytes,0,(uint)bytes.Length);});
        foreach(var go in nodes)if(go.m_Transform!=null)index.Add(TransformPath(go.m_Transform),Identity(go.m_Transform));
        var bones=nodes.Select(n=>n.m_SkinnedMeshRenderer).Where(s=>s!=null).SelectMany(s=>s!.m_Bones).Select(p=>p.TryGet(out var bone)?bone:null).Where(b=>b!=null).Cast<Transform>().DistinctBy(Identity);
        var chains=new List<IReadOnlyList<string>>();foreach(var bone in bones){var chain=new List<string>();var seen=new HashSet<string>();var cursor=bone;while(seen.Add(Identity(cursor))){chain.Add(Identity(cursor));if(!cursor.m_Father.TryGet(out var parent))break;cursor=parent;}chains.Add(chain);}
        index.AddSkinRig(chains);
        foreach(var go in nodes)if(go.m_Animator?.m_Avatar.TryGet(out var avatar)==true)foreach(var bone in avatar.m_TOS)index.AddAvatar(bone.Value,Identity(avatar));
        return index;
    }
    static List<AnimationClip> ReferencedClips(IEnumerable<GameObject> nodes) {
        var clips=new List<AnimationClip>();foreach(var go in nodes){if(go.m_Animator?.m_Controller.TryGet(out var controller)==true)clips.AddRange(ControllerClips(controller));if(go.m_Animation!=null)foreach(var p in go.m_Animation.m_Animations)if(p.TryGet(out var clip))clips.Add(clip);}
        return clips.DistinctBy(Identity).ToList();
    }
    static string TransformPath(Transform transform) {
        var parts = new List<string>(); var seen = new HashSet<string>();
        while (transform != null && seen.Add(Identity(transform))) {
            if (transform.m_GameObject.TryGet(out var go)) parts.Add(go.m_Name);
            transform = transform.m_Father.TryGet(out var parent) ? parent : null!;
        }
        parts.Reverse(); return string.Join('/', parts);
    }
    static bool? SourceFlag(AObject obj, string property) {
        if(UnityRendererLayout.Flag(obj,property) is {} flag)return System.Convert.ToBoolean(flag);
        try { var tree = obj.ToType(); if (tree != null && tree.Contains(property)) return System.Convert.ToBoolean(tree[property]); } catch { }
        var reader = obj.reader; var position = reader.Position;
        try {
            reader.Reset();
            if (obj is GameObject && property == "m_IsActive" && obj.version >= (5, 0)) { _ = new GameObject(reader); if (reader.Remaining < 3) return null; reader.ReadUInt16(); var value = reader.ReadByte(); return value <= 1 ? value == 1 : null; }
            if (obj is Renderer && property == "m_Enabled" && obj.version >= (5, 4)) { _ = new FlagComponent(reader); var value = reader.ReadByte(); return value <= 1 ? value == 1 : null; }
            return null;
        } catch { return null; }
        finally { reader.Position = position; }
    }
    static object[] Components(GameObject root, bool includeHidden = false, bool recursive = true, HashSet<Renderer>? suppressed = null, Dictionary<Renderer,bool>? activation = null, Func<Renderer,bool>? inclusion = null) {
        var result = new List<object>();
        foreach (var go in recursive?Subtree(root):new[]{root}) foreach (var renderer in new Renderer?[] { go.m_SkinnedMeshRenderer, go.m_MeshRenderer }) {
            if (renderer == null) continue;
            var ptr = renderer is SkinnedMeshRenderer skin ? skin.m_Mesh : go.m_MeshFilter?.m_Mesh;
            Mesh? mesh = null; if (ptr != null) ptr.TryGet(out mesh);
            bool? active = SourceFlag(renderer, "m_Enabled"); var parent = go; var seen = new HashSet<string>();
            while (seen.Add(Identity(parent))) {
                var flag = SourceFlag(parent, "m_IsActive");
                if (flag == false) { active = false; break; }
                if (flag == null && active != false) active = null;
                if (Identity(parent) == Identity(root) || parent.m_Transform == null || !parent.m_Transform.m_Father.TryGet(out var t) || !t.m_GameObject.TryGet(out parent)) break;
            }
            result.Add(new { id = Identity(renderer),objectId=Identity(go),meshIdentity=mesh==null?null:Identity(mesh), source = renderer.assetsFile.fullName, pathId = renderer.m_PathID.ToString(), type = renderer.type.ToString(), name = go.m_Name, path = TransformPath(go.m_Transform), meshName = mesh?.m_Name, meshId = ptr?.m_PathID.ToString(), referencePresent = ptr != null && ptr.m_PathID != 0, resolved = mesh != null, materialSlots = renderer.m_Materials.Select((p,slot)=>{bool found=p.TryGet<Material>(out var m);return new{slot,referencePresent=p.m_PathID!=0,resolved=found,name=found?m.m_Name:null};}).ToArray(), active, qualityExcluded=suppressed?.Contains(renderer)==true, selectedByResourceScheme=activation?.ContainsKey(renderer)==true?(bool?)activation[renderer]:null, included = mesh != null && (inclusion?.Invoke(renderer)??(suppressed?.Contains(renderer)!=true && (includeHidden || (activation?.TryGetValue(renderer,out var selectedByScheme)==true?selectedByScheme:active != false)))) });
        }
        return result.ToArray();
    }
    static Dictionary<string, string> NamespaceFrames(ModelConverter model,List<object>? identityEvidence=null) {
        var frames = new List<ImportedFrame>();
        void Walk(ImportedFrame frame) { frames.Add(frame); for (int i = 0; i < frame.Count; i++) Walk(frame[i]); } Walk(model.RootFrame);
        var original = frames.ToDictionary(f => f, f => f.Path);
        if(original.Values.Distinct().Count()!=original.Count){
            var referenced=model.MeshList.Select(m=>m.Path).Concat(model.MeshList.SelectMany(m=>m.BoneList??[]).Select(b=>b.Path)).Concat(model.AnimationList.SelectMany(a=>a.TrackList).Select(t=>t.Path)).Concat(model.MorphList.Select(m=>m.Path)).Where(p=>p!=null).Cast<string>().ToHashSet();
            var field=typeof(ModelConverter).GetField("transformDictionary",System.Reflection.BindingFlags.NonPublic|System.Reflection.BindingFlags.Instance);
            if(field?.GetValue(model) is not Dictionary<Transform,ImportedFrame> typed)throw new Exception("UPSTREAM_TRANSFORM_IDENTITY_CONTRACT_CHANGED");
            var sourceIds=typed.ToDictionary(p=>p.Value,p=>Identity(p.Key));
            var evidence=UnityFrameIdentity.Disambiguate(original,referenced,sourceIds);identityEvidence?.AddRange(evidence);
        }
        var duplicateNames = frames.GroupBy(f => f.Name).Where(g => g.Count() > 1).Select(g => g.Key).ToHashSet();
        foreach (var frame in frames) if (duplicateNames.Contains(frame.Name)) frame.Name += "__" + Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(original[frame])))[..8].ToLowerInvariant();
        var paths = original.GroupBy(kv=>kv.Value).Where(g=>g.Count()==1).ToDictionary(g=>g.Key,g=>g.Single().Key.Path);
        foreach (var mesh in model.MeshList) { mesh.Path = paths[mesh.Path]; foreach (var bone in mesh.BoneList ?? []) if (bone.Path != null && paths.TryGetValue(bone.Path, out var mapped)) bone.Path = mapped; }
        foreach (var anim in model.AnimationList) foreach (var track in anim.TrackList) if (track.Path != null && paths.TryGetValue(track.Path, out var mapped)) track.Path = mapped;
        foreach (var morph in model.MorphList) if (morph.Path != null && paths.TryGetValue(morph.Path, out var mapped)) morph.Path = mapped;
        return paths;
    }
    static void ConfigureIndex(AssetsManager manager) {
        manager.SetAssetFilter(ClassIDType.Mesh, ClassIDType.MeshRenderer, ClassIDType.SkinnedMeshRenderer, ClassIDType.MeshFilter);
        UnitySourceLoader.AddInventoryTypes(manager);
    }
    static object[] IndexRows(AssetsManager manager) {
        var objects = manager.AssetsFileList.SelectMany(f=>f.Objects).ToArray();
        UnityRendererLayout.Apply(objects);
        var modelHierarchies=ModelHierarchies(objects);
        var referencedMeshes=objects.OfType<GameObject>().Select(go=>go.m_SkinnedMeshRenderer?.m_Mesh??go.m_MeshFilter?.m_Mesh).Where(p=>p!=null).Select(p=>p!.TryGet(out var mesh)?Identity(mesh):null).Where(v=>v!=null).ToHashSet();
        var entries=objects.Where(o=>o is Animator || o is GameObject go && go.m_Animator==null && modelHierarchies.Contains(Identity(go)) || o is Mesh mesh && !referencedMeshes.Contains(Identity(mesh))).ToArray();
        var rows = entries.Select(o => { var root = o is Animator a && a.m_GameObject.TryGet(out var actor) ? actor : o as GameObject; var animated = o is Animator || root?.m_Animation != null;var parent=root?.m_Transform?.m_Father.TryGet(out var parentTransform)==true&&parentTransform.m_GameObject.TryGet(out var parentObject)?Identity(parentObject):null;var refs=root?.m_Transform?.m_Children.Select(p=>p.TryGet(out var t)&&t.m_GameObject.TryGet(out var child)?Identity(child):null).Where(v=>v!=null).ToArray()??[];return new { id = Identity(o), name = Name(o), type = o.type.ToString(), pathId = o.m_PathID.ToString(), source = o.assetsFile.fullName, cab = o.assetsFile.fileName, sourceFile = o.assetsFile.originalPath, sourceInput=UnitySourceLoader.SourceOf(o.assetsFile)?.Input.Path, sourceOffset=UnitySourceLoader.SourceOf(o.assetsFile)?.Segment.Offset.ToString(), hasAnimation = animated,hasSkin=root?.m_SkinnedMeshRenderer!=null,parentId=parent,referenceIds=refs,extractable=root!=null,unavailableReason=root==null?"원본 메시를 참조하는 GameObject 계층이 없습니다. 골격·재질 연결을 추가로 확인해야 합니다.":null,components=root==null?[]:Components(root,recursive:animated), stage = "indexed" }; });
        return rows.Cast<object>().ToArray();
    }
}
