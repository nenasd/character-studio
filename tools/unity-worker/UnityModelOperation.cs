using System.Runtime.Loader;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using AssetStudio;
using AObject = AssetStudio.Object;


static partial class Worker {
    static bool Model(Request req, AssetsManager manager, AObject[] objects, AObject[] entries, UnityAssetAlias[] sourceCatalogBindings, SourceLogger log, object[] rendererLayouts) {
                var obj = entries.Single(o => Identity(o) == req.Selection!.Id);
                if(obj is Mesh)throw new Exception("MESH_HIERARCHY_REFERENCE_REQUIRED");
                var root = obj is Animator animator && animator.m_GameObject.TryGet(out var actor) ? actor : (GameObject)obj;
                var selectionRoot=root;var assemblyScopeTrace=new List<object>();root=UnityAssemblyScope.Find(root,assemblyScopeTrace);
                var declaredQuality=UnityPathBindings.ExplicitLowerQuality(root);
                var declaredPaths=UnityPathBindings.Collect(root);
                var sourcePathBindings=UnityPathBindings.Apply(declaredPaths.Where(b=>!declaredQuality.Contains(b.Renderer)).ToArray(),manager,sourceCatalogBindings);
                var sourcePathRenderers=declaredPaths.Select(b=>(Renderer)b.Renderer).ToHashSet();
                var emptyRendererSlots=Subtree(root).SelectMany(go=>new Renderer?[]{go.m_SkinnedMeshRenderer,go.m_MeshRenderer}).Where(r=>r!=null&&UnityRendererContracts.EmptySlot(r!,sourcePathRenderers.Contains(r!))).Cast<Renderer>().ToHashSet();
                var qualitySelections=new List<object>();var lowerQuality=UnityPathBindings.LowerQuality(root,qualitySelections);
                var runtimeParts=req.Operation=="motions"?new UnityPartPlan(new(),[]):UnityRuntimeParts.Build(root,req.Root,lowerQuality);var runtimePartSelections=runtimeParts.Evidence;
                var sourceAssemblyRoot=new{selectedId=Identity(selectionRoot),resolvedId=Identity(root),name=root.m_Name,promoted=Identity(root)!=Identity(selectionRoot),basis="nearest-original-parent-containing-source-bones-without-unrelated-rigs"};
                var nodes = Subtree(root).ToArray();
                // Build before detaching skin metadata; share the exact index with the cached planner.
                var motionIndex=req.IncludeMotions!=false&&req.IncludeCompatibleMotions?MotionIndex(nodes):null;
                // Remove renderer links only in memory. ModelConverter then converts
                // the same transform hierarchy and clips without decoding geometry/textures.
                if(req.Operation=="motions")foreach(var node in nodes){node.m_MeshRenderer=null!;node.m_SkinnedMeshRenderer=null!;node.m_MeshFilter=null!;}
                var sourceRenderers = nodes.SelectMany(go => new Renderer?[] { go.m_SkinnedMeshRenderer, go.m_MeshRenderer }).Where(r => r != null).Select(r => r!).DistinctBy(Identity).ToArray();
                bool SourceIncluded(Renderer r){if(emptyRendererSlots.Contains(r)||lowerQuality.Contains(r))return false;if(req.IncludeHiddenParts)return true;if(runtimeParts.Activation.TryGetValue(r,out var sourceSelected))return sourceSelected||runtimeParts.Optional?.Contains(r)==true;if(SourceFlag(r,"m_Enabled")==false)return false;if(!r.m_GameObject.TryGet(out var go))return false;var seen=new HashSet<string>();while(Identity(go)!=Identity(root)&&seen.Add(Identity(go))){if(SourceFlag(go,"m_IsActive")==false)return false;if(go.m_Transform==null||!go.m_Transform.m_Father.TryGet(out var parent)||!parent.m_GameObject.TryGet(out go))break;}return true;}
                foreach(var renderer in sourceRenderers){
                    if(!SourceIncluded(renderer))continue;
                    if(UnityRendererLayout.Error(renderer) is {} error)throw new Exception("SOURCE_RENDERER_LAYOUT_FAILED: "+error);
                    if(req.Operation!="motions"&&renderer is SkinnedMeshRenderer skin&&!skin.m_Mesh.TryGet(out _))throw new Exception("SOURCE_MESH_BINDING_MISSING: name-only replacement is not a verified source relationship");
                    if(req.Operation!="motions"&&renderer.m_Materials.Count==0)throw new Exception("SOURCE_MATERIAL_BINDING_MISSING");
                }
                var sourceMaterials = new List<Material>();
                foreach (var renderer in sourceRenderers.Where(SourceIncluded)) foreach (var ptr in renderer.m_Materials) if (ptr.TryGet<Material>(out var material)) sourceMaterials.Add(material);
                sourceMaterials = sourceMaterials.DistinctBy(Identity).ToList();
                var duplicatedMaterials = sourceMaterials.GroupBy(m => m.m_Name).Where(g => g.Count() > 1).Select(g => g.Key).ToHashSet();
                foreach (var material in sourceMaterials) if (duplicatedMaterials.Contains(material.m_Name)) material.m_Name += "__" + Identity(material)[..12];
                var clips=req.IncludeMotions!=false?ReferencedClips(nodes):new List<AnimationClip>();
                var referenced = clips.Select(Identity).ToHashSet();
                if (req.IncludeMotions!=false && req.IncludeCompatibleMotions) {
                    var index=motionIndex!;
                    foreach(var clip in objects.OfType<AnimationClip>())if(!referenced.Contains(Identity(clip))&&BindingCompatible(clip,index))clips.Add(clip);
                    if(req.MotionDiagnostics){var targetPaths=nodes.Where(n=>n.m_Transform!=null).GroupBy(n=>Identity(n.m_Transform)).ToDictionary(g=>g.Key,g=>TransformPath(g.First().m_Transform));File.WriteAllText(Path.Combine(req.Output,"motion-binding-audit.json"),JsonSerializer.Serialize(new{skinBones=index.SourceBoneCount,candidates=objects.OfType<AnimationClip>().Select(c=>new{name=c.m_Name,source=Identity(c),referenced=referenced.Contains(Identity(c)),compatible=BindingCompatible(c,index),bindings=c.m_ClipBindingConstant?.genericBindings.Select(b=>new{hash=b.path,type=b.typeID.ToString(),attribute=b.attribute,articulated=index.ArticulatedHash(b.path),targets=index.Hashes.TryGetValue(b.path,out var ids)?ids.Where(targetPaths.ContainsKey).Select(id=>targetPaths[id]).ToArray():[]})})},Json));}
                    clips = clips.DistinctBy(Identity).ToList();
                }
                var alreadyConverted=new HashSet<string>(req.Operation=="motions"?req.ExportedMotionSources??[]:[],StringComparer.Ordinal);
                int beforeDeduplication=clips.Count;
                if(alreadyConverted.Count>0)clips=clips.Where(c=>!alreadyConverted.Contains("unity:"+Identity(c))).ToList();
                if(req.Operation=="motions")Emit(new{stage="motion-binding-summary",available=objects.OfType<AnimationClip>().Count(),matched=clips.Count,skippedPreviouslyConverted=beforeDeduplication-clips.Count,sourceErrors=log.Errors.Take(3),samples=req.MotionDiagnostics?objects.OfType<AnimationClip>().Take(3).Select(c=>new{name=c.m_Name,version=c.version.ToString(),bindings=c.m_ClipBindingConstant?.genericBindings.Select(b=>new{path=b.path,type=b.typeID.ToString(),b.attribute}).Take(8),curves=c.m_PositionCurves.Select(p=>p.path).Take(4)}).Cast<object>().ToArray():[]});
                var sourceClips = clips.Select(c => new { id = Identity(c), name = c.m_Name, source = c.assetsFile.fullName, pathId = c.m_PathID.ToString(), association = referenced.Contains(Identity(c)) ? "source-reference" : "compatible-binding-paths" }).ToArray();
                // Upstream may deduplicate equal clip names. Make source identities distinct in memory only.
                var duplicates = clips.GroupBy(c => c.m_Name).Where(g => g.Count() > 1).Select(g => g.Key).ToHashSet();
                foreach (var clip in clips) if (duplicates.Contains(clip.m_Name)) clip.m_Name += "__" + Identity(clip)[..12];
                Emit(new { stage = "convert-unity-model", referencedClips = clips.Count });
                ModelConverter ConvertClips(List<AnimationClip> subset) => obj is Animator a && Identity(root)==Identity(selectionRoot) ? new ModelConverter(a, ImageFormat.Png, subset) : new ModelConverter(root, ImageFormat.Png, subset);
                // Upstream's equality comparer uses PathID+byteSize without CAB identity.
                // Split only colliding identities into additional conversion batches to preserve every source clip.
                var batches = new List<List<AnimationClip>> { new() };
                foreach (var clip in clips) {
                    var batch = batches.FirstOrDefault(b => b.All(c => c.m_PathID != clip.m_PathID || c.byteSize != clip.byteSize));
                    if (batch == null) { batch = new(); batches.Add(batch); } batch.Add(clip);
                }
                if(req.Operation=="motions"){
                    var groups=batches.SelectMany(b=>b.Chunk(16)).ToList();
                    var motionFiles=new List<string>();var motionRows=new List<object>();var clipIdentities=clips.ToDictionary(c=>c.m_Name,c=>Identity(c));
                    foreach(var group in groups){var piece=ConvertClips(group.ToList());NamespaceFrames(piece);
                      if(piece.MeshList.Count!=0||piece.TextureList.Count!=0)throw new Exception("MOTION_ONLY_CONVERSION_HAS_GEOMETRY");
                      if(piece.AnimationList.Count!=group.Length)throw new Exception("REFERENCED_ANIMATION_CONVERSION_INCOMPLETE");
                      var motionFile=Path.Combine(req.Output,"motions-"+motionFiles.Count.ToString("D5")+".fbx");motionFiles.Add(motionFile);
                      ModelExporter.ExportFbx(motionFile,piece,new Fbx.Settings{EulerFilter=false,ExportAllNodes=true,ExportAnimations=true,ExportSkins=false,ExportBlendShape=false});
                      foreach(var pair in piece.AnimationList.Select((c,i)=>(c,i))){var c=pair.c;motionRows.Add(new{name=c.Name,clip=pair.i,file=motionFile,source="unity:"+clipIdentities[c.Name],association=referenced.Contains(clipIdentities[c.Name])?"source-reference":"compatible-binding-paths",tracks=c.TrackList.Count,duration=c.TrackList.SelectMany(t=>t.Scalings.Select(k=>k.time).Concat(t.Rotations.Select(k=>k.time)).Concat(t.Translations.Select(k=>k.time))).DefaultIfEmpty(0).Max()});}
                      piece.AnimationList.Clear();GC.Collect(2,GCCollectionMode.Optimized);UnityResourceBudget.Usage();
                    }
                    var animatorStates=UnityAnimatorStates.Read(nodes,Identity,TransformPath);
                    File.WriteAllText(Path.Combine(req.Output,"result.json"),JsonSerializer.Serialize(new{backend="assetstudiomod",model=motionFiles.FirstOrDefault(),motionFiles,sourceClips,motions=motionRows,animatorStates=animatorStates.States,animatorStateFailures=animatorStates.Failures,skippedPreviouslyConverted=beforeDeduplication-clips.Count,resourceUsage=WorkerMemoryPolicy.Snapshot(),meshes=0,textures=0,geometryExported=false,motionCompletenessVerified=false},Json));
                    Emit(new{status="completed",stage="unity-motions-only",clips=motionRows.Count,files=motionFiles.Count,meshes=0,textures=0});return false;
                }
                var converted = ConvertClips(batches[0]);
                foreach (var batch in batches.Skip(1)) converted.AnimationList.AddRange(ConvertClips(batch).AnimationList);
                MaterialSnapshot.EnsureMaterials(converted,sourceMaterials);
                var colorProperties = new HashSet<string>(StringComparer.OrdinalIgnoreCase) { "_BaseMap", "_BaseColorMap", "_BaseColorTexture", "_Albedo", "_AlbedoMap", "_DiffuseMap", "_DiffuseTexture", "_MainTexture" };
                var materialBindings = new List<object>();
                var materialParameters = new List<object>();
                foreach (var material in sourceMaterials) {
                    var imported = converted.MaterialList.SingleOrDefault(m => m.Name == material.m_Name); if (imported == null) continue;
                    int index = 0; var colorCandidates = new List<(int Index, string Parameter, string Source, int Score)>();
                    var properties = material.m_Shader.TryGet(out var shader) ? shader.m_ParsedForm?.m_PropInfo?.m_Props : null;
                    foreach (var env in material.m_SavedProperties.m_TexEnvs) {
                        if (!env.Value.m_Texture.TryGet<Texture2D>(out var texture)) continue;
                        if (index >= imported.Textures.Count) throw new Exception("MATERIAL_TEXTURE_REFERENCE_MISMATCH");
                        var label = properties?.FirstOrDefault(p => p.m_Name == env.Key)?.m_Description ?? "";
                        materialParameters.Add(new { material = material.m_Name, parameter = env.Key, description = label, texture = texture.m_Name, attributes = properties?.FirstOrDefault(p => p.m_Name == env.Key)?.m_Attributes });
                        var declaredColor = System.Text.RegularExpressions.Regex.IsMatch(label, @"\b(albedo|diffuse|base\s*colou?r|base\s*map|colou?r\s*texture|main\s*texture)\b", System.Text.RegularExpressions.RegexOptions.IgnoreCase) && !System.Text.RegularExpressions.Regex.IsMatch(label, "detail|normal|mask|emiss", System.Text.RegularExpressions.RegexOptions.IgnoreCase);
                        if (colorProperties.Contains(env.Key) || env.Key == "_MainTex" || declaredColor) colorCandidates.Add((index, env.Key, Identity(texture), colorProperties.Contains(env.Key) ? 100 : declaredColor ? 90 : 80));
                        index++;
                    }
                    if (colorCandidates.Count > 0) {
                        var best = colorCandidates.Where(c => c.Score == colorCandidates.Max(x => x.Score)).ToArray();
                        if (best.Select(c => c.Source).Distinct().Count() == 1) {
                            foreach (var texture in imported.Textures) if (texture.Dest == 0) texture.Dest = -1;
                            var chosen = best[0]; imported.Textures[chosen.Index].Dest = 0;
                            materialBindings.Add(new { material = Identity(material), parameter = chosen.Parameter, texture = chosen.Source, exported = imported.Textures[chosen.Index].Name });
                        }
                    }
                    foreach (var color in material.m_SavedProperties.m_Colors) if (color.Key == "_BaseColor") imported.Diffuse = color.Value;
                }
                var activeFlags = nodes.ToDictionary(Identity, go => SourceFlag(go, "m_IsActive"));
                var hiddenPaths = new HashSet<string>();
                foreach (var renderer in sourceRenderers) if (renderer.m_GameObject.TryGet(out var go) && (!SourceIncluded(renderer))) hiddenPaths.Add(TransformPath(go.m_Transform));
                var hiddenMeshes = converted.MeshList.Count(m => hiddenPaths.Contains(m.Path));
                var excludedConverted=UnityConvertedSelection.Filter(converted.MeshList,converted.MorphList,hiddenPaths);
                var frameIdentityEvidence=new List<object>();
                var framePaths = NamespaceFrames(converted,frameIdentityEvidence);
                var exportedFramePaths=framePaths.Values.ToHashSet();
                if(converted.MeshList.Any(m=>m.BoneList?.Any(b=>b.Path==null||!exportedFramePaths.Contains(b.Path))==true))throw new Exception("EXPORTED_SKIN_BONE_FRAME_MISSING");
                if (converted.MeshList.Count == 0 || converted.MeshList.All(m => m.VertexList.Count == 0)) throw new Exception("MODEL_HAS_NO_GEOMETRY");
                if (converted.AnimationList.Count != clips.Count) throw new Exception("REFERENCED_ANIMATION_CONVERSION_INCOMPLETE");
                var model = Path.Combine(req.Output, "character.fbx");
                // Contexts are written before export so optional slot meshes can still be withdrawn (fail-soft).
                if(req.Operation!="motions"){
                    var basePartPlan=runtimeParts;string? slotProblem=runtimeParts.SlotProblem;bool slotsWritten=false;
                    if(runtimeParts.Optional is {Count:>0})try{
                        var exportedSet=converted.MeshList.Select(m=>m.Path).ToHashSet();var slots=UnityPartSlots.Prepare(runtimeParts,framePaths,TransformPath,exportedSet);
                        var contract=UnityRenderContexts.Write(root,framePaths,exportedSet,req.Output,req.Root,req.SourceIndexFile,req.Fingerprint,req.Selection?.SourceInput,req.Selection?.Cab);
                        var verified=UnityRuntimeParts.VerifyContexts(runtimeParts with{Contexts=slots.Contexts},framePaths,TransformPath,contract,req.Output);
                        UnityPartSlots.Append(req.Output,slots,verified,framePaths,TransformPath);
                        runtimeParts=verified with{Evidence=[..verified.Evidence,UnityPartSlots.Evidence(runtimeParts,"resolved-options",null,slots.OptionalMeshes)]};slotsWritten=true;
                    }catch(Exception slotError)when(slotError is InvalidDataException or IOException or InvalidOperationException or ArgumentException or KeyNotFoundException or JsonException){slotProblem=slotError.Message;}
                    if(!slotsWritten){
                        int withdrawn=0;if(basePartPlan.Optional is {Count:>0}){withdrawn=UnityPartSlots.Withdraw(converted,basePartPlan,framePaths,TransformPath);hiddenMeshes+=withdrawn;}
                        runtimeParts=basePartPlan with{Optional=null};
                        var contextContract=UnityRenderContexts.Write(root,framePaths,converted.MeshList.Select(m=>m.Path).ToHashSet(),req.Output,req.Root,req.SourceIndexFile,req.Fingerprint,req.Selection?.SourceInput,req.Selection?.Cab);runtimeParts=UnityRuntimeParts.VerifyContexts(runtimeParts,framePaths,TransformPath,contextContract,req.Output);
                        if(basePartPlan.Slots is {Length:>0}||slotProblem!=null)runtimeParts=runtimeParts with{Evidence=[..runtimeParts.Evidence,UnityPartSlots.Evidence(basePartPlan,"options-withdrawn",slotProblem,withdrawn)]};
                    }
                    runtimePartSelections=runtimeParts.Evidence;
                }
                ModelExporter.ExportFbx(model, converted, new Fbx.Settings { EulerFilter = false, ExportAllNodes = true, ExportAnimations = true, ExportSkins = true, ExportBlendShape = true });
                UnityVertexAttributes.Write(converted.MeshList,req.Output);
                MaterialSnapshot.Write(converted,sourceMaterials,req.Output);
                UnityPostProcessing.Write(root,nodes,req.Output,Identity,SourceFlag,go=>TransformPath(go.m_Transform),"selected-model-hierarchy-no-global-scene-guarantee");
                UnityRendererContracts.WriteMaterialSlots(sourceRenderers.Where(SourceIncluded),converted,framePaths,TransformPath,req.Output);
                var sourcePrefabPose=UnitySkinBindings.Write(sourceRenderers.Where(SourceIncluded),framePaths,req.Output);
                var clipIdentitiesForExport=clips.ToDictionary(c=>c.m_Name,c=>Identity(c));
                var rendererRefs = Components(root, req.IncludeHiddenParts, suppressed:lowerQuality,activation:runtimeParts.Activation,inclusion:SourceIncluded);
                File.WriteAllText(Path.Combine(req.Output, "result.json"), JsonSerializer.Serialize(new { backend = "assetstudiomod", model, source = new { id = Identity(obj), name = Name(obj), pathId = obj.m_PathID.ToString(), cab = obj.assetsFile.fileName }, sourceClips, motions = converted.AnimationList.Select((c, i) => new { name = c.Name, index = i, source="unity:"+clipIdentitiesForExport[c.Name], association=referenced.Contains(clipIdentitiesForExport[c.Name])?"source-reference":"compatible-binding-paths", tracks = c.TrackList.Count }).ToArray(), meshes = converted.MeshList.Count, rendererRefs, materialBindings, materialParameters, hiddenMeshes, includedHiddenParts = req.IncludeHiddenParts, sourceActivationKnown = activeFlags.Values.Count(v => v.HasValue), framePaths, compatibleIndependentClips = sourceClips.Count(c => c.association == "compatible-binding-paths"), animationPolicy = "source-references-and-optional-unambiguous-compatible-bindings-no-count-limit", motionCompletenessVerified = false, hierarchyRenderersConverted = converted.MeshList.Count + (req.IncludeHiddenParts ? 0 : hiddenMeshes) == rendererRefs.Length, assemblyVerified = false, sourceWarnings = log.Warnings, sourceErrors = log.Errors, identitySelection = true, identityCollisionBatches = batches.Count,sourceAssemblyRoot,assemblyScopeTrace,frameIdentityEvidence,sourcePathBindings,sourceCatalogBindings,qualityPolicy="highest-explicit-source-level-no-distance-switching",qualitySelections,runtimePartSelections,sourcePrefabPose,emptyRendererSlots=emptyRendererSlots.Select(r=>new{cab=r.assetsFile.fileName,pathId=r.m_PathID.ToString(),basis="original-null-mesh-no-bones-no-morphs-no-assigned-materials-no-path-binding"}).ToArray(),rendererLayouts=rendererLayouts.Where(row=>sourceRenderers.Any(r=>r.m_PathID.ToString()==System.Text.Json.JsonSerializer.SerializeToElement(row).GetProperty("pathId").GetString())).ToArray() }, Json));
        return true;
    }
}
