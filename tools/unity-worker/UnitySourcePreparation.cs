using System.Runtime.Loader;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using AssetStudio;
using AObject = AssetStudio.Object;


static partial class Worker {
    static UnityAssetAlias[] PrepareSource(Request req, UnitySourceFormats sourceFormats, [System.Diagnostics.CodeAnalysis.NotNull] ref AssetsManager? manager) {
            manager = new AssetsManager();
            if(req.Operation=="render-contexts"||req.Operation=="motion-plan")manager.SetAssetFilter(ClassIDType.MonoBehaviour,ClassIDType.SkinnedMeshRenderer,ClassIDType.MeshRenderer,ClassIDType.MeshFilter,ClassIDType.Animator);
            else if(req.Operation=="motions"||req.Operation=="motion-index-plan")manager.SetAssetFilter(ClassIDType.Animator,ClassIDType.Animation,ClassIDType.AnimationClip,ClassIDType.Avatar);
            else manager.SetAssetFilter(ClassIDType.Animator, ClassIDType.Mesh, ClassIDType.Material, ClassIDType.Shader, ClassIDType.Texture2D, ClassIDType.Animation, ClassIDType.AnimationClip, ClassIDType.MeshRenderer, ClassIDType.SkinnedMeshRenderer, ClassIDType.MeshFilter, ClassIDType.Avatar,ClassIDType.MonoBehaviour);
            if(req.Operation=="audit")manager.SetAssetFilter(ClassIDType.Animator,ClassIDType.Mesh,ClassIDType.Material,ClassIDType.Shader,ClassIDType.Texture2D,ClassIDType.Animation,ClassIDType.AnimationClip,ClassIDType.MeshRenderer,ClassIDType.SkinnedMeshRenderer,ClassIDType.MeshFilter,ClassIDType.Avatar,ClassIDType.MonoBehaviour,ClassIDType.PlayableDirector);
            if(req.Operation=="audit")UnitySourceLoader.AllTypesForAudit(manager);
            if(req.Operation=="postprocessing")UnityPostProcessing.ConfigureMetadata(manager);
            if(req.Operation=="postprocessing"&&(req.SourceIndexFile==null||req.Selection?.Cab==null||req.Selection.SourceInput==null))throw new InvalidDataException("POSTPROCESS_SOURCE_CONTEXT_REQUIRED");
            Emit(new { stage = "load-unity-source" });
            if(req.SourceIndexFile != null && req.Selection != null) {
                var sourceInput=req.Selection.SourceInput??throw new InvalidDataException("SOURCE_INPUT_REQUIRED");
                var sourceCab=req.Selection.Cab??throw new InvalidDataException("SOURCE_CAB_REQUIRED");
                UnitySourceInput[] inputs;
                if(req.Operation=="motions"&&req.MotionCabs!=null){
                    // One catalog snapshot per worker; no discarded initial dependency closure.
                    var catalog=UnitySourceInventory.ReadCatalog(req.SourceIndexFile);
                    var rig=UnitySourceInventory.Resolve(catalog,req.Root,req.Fingerprint,sourceInput,sourceCab,false);
                    var clipsOnly=UnitySourceInventory.Resolve(catalog,req.Root,req.Fingerprint,sourceInput,sourceCab,false,req.MotionCabs,includeDependencies:false);
                    inputs=rig.Concat(clipsOnly).GroupBy(i=>i.Path,StringComparer.OrdinalIgnoreCase).Select(g=>g.First() with{Segments=g.SelectMany(i=>i.Segments).DistinctBy(s=>s.Offset).ToArray()}).ToArray();
                }else inputs=UnitySourceInventory.Resolve(req.SourceIndexFile,req.Root,req.Fingerprint,sourceInput,sourceCab,req.Operation=="motions"&&req.IncludeCompatibleMotions&&req.MotionCabs==null,req.Operation is "motions" or "motion-index-plan"?null:req.MotionCabs,includeDependencies:req.Operation!="postprocessing"&&req.Operation!="render-contexts");
                Emit(new {stage="load-source-dependencies",sources=inputs.Length});
                var facts=req.Operation=="motions"?new UnityMotionFactCache(inputs):null;
                UnitySourceLoader.Load(manager,inputs,facts==null?null:facts.Loaded);
                if(facts!=null)Emit(new{stage="motion-source-facts",savedSources=facts.Save()});
            } else UnitySourceLoader.Load(manager,sourceFormats.Discover(req.Root));
            if(req.Operation=="postprocessing")return [];
            if(req.Operation=="motions")Emit(new{stage="motion-sources-ready",objects=manager.AssetsFileList.Sum(f=>f.Objects.Count)});
            UnityAssetAlias[] sourceCatalogBindings=[];
            if(req.Selection!=null&&req.Operation!="index"&&req.Operation!="motions"&&req.Operation!="motion-index-plan"&&req.Operation!="motion-plan"&&req.Operation!="audit"&&req.Operation!="render-contexts") {
                var selected=manager.AssetsFileList.SelectMany(f=>f.Objects).Single(o=>Identity(o)==req.Selection.Id);
                var owner=selected is Animator anim&&anim.m_GameObject.TryGet(out var actor)?actor:selected as GameObject;
                var explicitExcluded=owner==null?new HashSet<Renderer>():UnityPathBindings.ExplicitLowerQuality(owner);
                var bindings=owner==null?[]:UnityPathBindings.Collect(owner).Where(b=>!explicitExcluded.Contains(b.Renderer)).ToArray();
                if(bindings.Length>0&&req.SourceIndexFile!=null){
                    var paths=UnityAssetPaths.Resolve(req.SourceIndexFile,bindings.Select(b=>b.AssetPath),Emit);sourceCatalogBindings=paths.Aliases;
                    UnitySourceLoader.Clear(manager);manager=new AssetsManager();manager.SetAssetFilter(ClassIDType.Animator,ClassIDType.Mesh,ClassIDType.Material,ClassIDType.Shader,ClassIDType.Texture2D,ClassIDType.MeshRenderer,ClassIDType.SkinnedMeshRenderer,ClassIDType.MeshFilter,ClassIDType.Avatar,ClassIDType.MonoBehaviour);
                    UnitySourceLoader.Load(manager,UnitySourceInventory.Resolve(req.SourceIndexFile,req.Root,req.Fingerprint,req.Selection.SourceInput!,req.Selection.Cab!,false,paths.Cabs));
                }
            }
        return sourceCatalogBindings;
    }
}
