using System.Text.Json;
using CUE4Parse.FileProvider;
using CUE4Parse.Encryption.Aes;
using CUE4Parse.UE4.Objects.Core.Misc;
using CUE4Parse.UE4.Objects.Core.Math;
using CUE4Parse.UE4.Assets.Exports;
using CUE4Parse.UE4.Assets.Exports.Engine;
using CUE4Parse.UE4.Assets.Exports.StaticMesh;
using CUE4Parse.UE4.Assets.Exports.Animation;
using CUE4Parse.UE4.Assets.Exports.Material;
using CUE4Parse.UE4.Assets.Exports.Texture;
using CUE4Parse.UE4.Assets.Exports.SkeletalMesh;
using CUE4Parse_Conversion.Dto;
using CUE4Parse.UE4.Versions;
using CUE4Parse.MappingsProvider;
using CUE4Parse.MappingsProvider.Usmap;
using CUE4Parse_Conversion;
using CUE4Parse_Conversion.Options;
using CUE4Parse_Conversion.Animations;
using CUE4Parse_Conversion.Writers.Gltf;


sealed partial class CueOperations {
    async Task<bool> Model(UObject[] exports,SourceComposition? composition,string resultFile) {
            var mesh = exports.Single(o => o.GetPathName() == req.Object && o is USkinnedAsset or UStaticMesh);
            if(composition is not null&&req.Parts?.Length>0)throw new Exception("APPEARANCE_MANUAL_ATTACHMENT_FORBIDDEN");
            // Provider-fixed paths can differ from the index only by letter case (e.g. project folder); use the index spelling.
            string IndexSpelling(string fixedPath)=>packages.FirstOrDefault(k=>string.Equals(k,fixedPath,StringComparison.OrdinalIgnoreCase))??fixedPath;
            var automaticParts=composition?.Parts.Select(p=>new PartReference(p.Mesh.GetPathName(),composition.Links is null?p.Mesh.GetPathName().Split('.')[0]+".uasset":IndexSpelling(provider.FixPath(p.Mesh.GetPathName().Split('.')[0]+".uasset")),SourceAppearances.AttachmentFor(composition,p)??throw new Exception("APPEARANCE_ATTACHMENT_REQUIRED"),p.InstanceId)).ToArray()??[];
            
            if(composition is not null)ComponentAttachmentPlan.Validate(composition.Primary.InstanceId,automaticParts.Select(p=>p.Attachment!));
            req=req with{Parts=automaticParts.Concat((req.Parts??[]).Where(p=>!automaticParts.Any(a=>a.Id==p.Id))).ToArray()};
            DetexSetup.Ensure();
            var session = new ExportSession { MaxDegreeOfParallelism = 2 };
            session.Add(mesh);
            var partMeshes = new List<UObject>();var partInstances=new List<(UObject Asset,PartReference Reference)>();
            foreach (var reference in req.Parts ?? []) {
                if (!packages.Contains(reference.Source)) throw new Exception("PART_NOT_IN_INDEX");
                var part = provider.LoadPackage(reference.Source).GetExports().Single(o => o.GetPathName() == reference.Id && o is USkinnedAsset or UStaticMesh);
                if(reference.InstanceId is null&&(part.GetPathName()==mesh.GetPathName()||partMeshes.Any(o=>o.GetPathName()==part.GetPathName())))throw new Exception("DUPLICATE_PART_SELECTION");
                if(reference.InstanceId is not null&&partInstances.Any(p=>p.Reference.InstanceId==reference.InstanceId))throw new Exception("DUPLICATE_COMPONENT_INSTANCE");
                partInstances.Add((part,reference));if(part.GetPathName()!=mesh.GetPathName()&&!partMeshes.Any(o=>o.GetPathName()==part.GetPathName())){partMeshes.Add(part);session.Add(part);}
            }
            EffectiveSlot[] Slots(UObject asset,string? instanceId=null)=>SourceAppearances.Slots(asset,asset is USkinnedAsset skinned ? skinned.SkeletalMaterials.Select(m => new MeshMaterialDto(m)).ToArray() : ((UStaticMesh)asset).StaticMaterials.Select(m => new MeshMaterialDto(m)).ToArray(),composition,instanceId);
            if(req.Operation=="blender"){
                // Blender copy: ActorX keeps Unreal axes, centimeters and bone orientation. Same source objects as the
                // viewer export; the viewer glTF path, cache and textures are not touched. Materials (.mat) and textures (PNG)
                // are written beside the meshes in source folder layout, as the PSK importer expects.
                var blenderDir=Path.Combine(req.Output,"blender");Directory.CreateDirectory(blenderDir);
                var blenderSession=new ExportSession{MaxDegreeOfParallelism=2};
                blenderSession.Add(mesh);foreach(var part in partMeshes)blenderSession.Add(part);
                var blenderResults=await blenderSession.RunAsync(blenderDir,new ExportOptions(meshFormat:EMeshFormat.ActorX,meshQuality:EMeshQuality.Highest,exportAllTextureMips:false,materialDepth:EMaterialDepth.AllLayersNoRef,exportMaterials:true,exportMorphTargets:true));
                ExportResult? BlenderResult(UObject o){var exact=blenderResults.FirstOrDefault(r=>r.ObjectPath==o.GetPathName());if(exact is not null)return exact;var matches=blenderResults.Where(r=>string.Equals(r.ObjectPath,ExporterObjectPath(o),StringComparison.OrdinalIgnoreCase)).ToArray();return matches.Length==1?matches[0]:null;}
                static object Bones(FReferenceSkeleton reference)=>reference.FinalRefBoneInfo.Select((b,i)=>{var pose=reference.FinalRefBonePose[i];return new{index=i,name=b.Name.Text,parent=b.ParentIndex,translation=new[]{pose.Translation.X,pose.Translation.Y,pose.Translation.Z},rotation=new[]{pose.Rotation.X,pose.Rotation.Y,pose.Rotation.Z,pose.Rotation.W},scale=new[]{pose.Scale3D.X,pose.Scale3D.Y,pose.Scale3D.Z}};}).ToArray();
                object Slot(EffectiveSlot s,int i){var material=s.Material?.ResolvedObject?.GetPathName()??s.Material?.Load<UMaterialInterface>()?.GetPathName();return new{index=i,slot=s.SlotName,material};}
                MeshMaterialDto[] Originals(UObject asset)=>asset is USkinnedAsset skinned?skinned.SkeletalMaterials.Select(m=>new MeshMaterialDto(m)).ToArray():((UStaticMesh)asset).StaticMaterials.Select(m=>new MeshMaterialDto(m)).ToArray();
                object BlenderMesh(UObject asset,string? instanceId,string role){
                    var exported=BlenderResult(asset);var skinned=asset as USkinnedAsset;var skeleton=skinned is USkeletalMesh sm?sm.Skeleton?.Load<USkeleton>():null;
                    return new{role,instanceId,source=asset.GetPathName(),files=exported?.Success==true?exported.DiskFilePaths?.Select(f=>Path.GetRelativePath(blenderDir,f).Replace('\\','/')).ToArray()??[]:[],exported=exported?.Success==true,error=exported?.Success==false?exported.Error?.GetType().Name??"EXPORT_FAILED":exported is null?"EXPORT_RESULT_NOT_FOUND":null,
                        // Mesh asset order (what a replacement mesh must keep) and the slots this appearance actually uses.
                        materialSlots=SourceAppearances.Slots(asset,Originals(asset),null).Select(Slot).ToArray(),appearanceMaterialSlots=composition is null?null:Slots(asset,instanceId).Select(Slot).ToArray(),
                        meshBones=skinned is null?null:Bones(skinned.ReferenceSkeleton),skeleton=skeleton is null?null:new{source=skeleton.GetPathName(),bones=Bones(skeleton.ReferenceSkeleton)}};
                }
                // A partial copy is not a successful export (same rule as the viewer path's MESH_OR_DEPENDENCY_EXPORT_FAILED):
                // any failed mesh, material or texture result, or a requested mesh with no result, fails the job.
                var blenderFailures=blenderResults.Where(r=>!r.Success).Select(r=>new{source=r.ObjectPath,error=r.Error?.GetType().Name??"EXPORT_FAILED"})
                    .Concat(new[]{mesh}.Concat(partMeshes).Where(o=>BlenderResult(o) is null).Select(o=>new{source=o.GetPathName(),error="EXPORT_RESULT_NOT_FOUND"})).ToArray();
                if(blenderFailures.Length>0){
                    File.WriteAllText(Path.Combine(req.Output,"blender-failures.json"),JsonSerializer.Serialize(new{total=blenderResults.Count,failed=blenderFailures},json));
                    Emit(new{stage="blender-export-failures",total=blenderResults.Count,failed=blenderFailures.Length,examples=blenderFailures.Take(20)});
                    throw new Exception("BLENDER_EXPORT_FAILED");
                }
                var blenderMeshes=new[]{BlenderMesh(mesh,null,"primary")}.Concat(partInstances.Select(p=>BlenderMesh(p.Asset,p.Reference.InstanceId,"part"))).ToArray();
                File.WriteAllText(Path.Combine(blenderDir,"source-reference.json"),JsonSerializer.Serialize(new{schemaVersion=1,format="actorx",axes="unreal-source",units="centimeter",note="Bone directions, units and slot order are the cooked source values; no viewer conversion was applied.",meshes=blenderMeshes,textures=Directory.EnumerateFiles(blenderDir,"*.png",SearchOption.AllDirectories).Select(f=>Path.GetRelativePath(blenderDir,f).Replace('\\','/')).Order().ToArray()},json));
                File.WriteAllText(resultFile,JsonSerializer.Serialize(new{backend="cue4parse",blender=new{directory=blenderDir,reference="source-reference.json",meshes=blenderMeshes}},json));
                Emit(new{status="completed",resultFile});
                return false;
            }
            var materialGraphs=new Dictionary<string,MaterialTextureGraph>();
            // Compiled snapshots are cached per source, so reading them before the export only moves the work earlier;
            // their non-parameter textures (uniform "None" + TextureIndex) join the export.
            var compiledMaterials=new CompiledMaterialSnapshot(req.Output,game,json);
            var compiledTextures=new Dictionary<string,MaterialTextureReference[]>();
            foreach(var instance in new[]{(Asset:mesh,InstanceId:(string?)null)}.Concat(partInstances.Select(p=>(Asset:p.Asset,InstanceId:p.Reference.InstanceId))))foreach(var slot in Slots(instance.Asset,instance.InstanceId)){
                if(slot.Material?.Load<UMaterialInterface>() is not {} material)continue;
                if(!materialGraphs.TryGetValue(material.GetPathName(),out var graph))materialGraphs[material.GetPathName()]=graph=MaterialTextureGraph.Read(material);
                foreach(var reference in graph.Textures)if(reference.Texture is {} texture)session.Add(texture);
                if(!compiledTextures.ContainsKey(material.GetPathName())){var extra=CompiledTextureReferences.Read(material,compiledMaterials.Read(material));compiledTextures[material.GetPathName()]=extra;foreach(var reference in extra)if(reference.Texture is {} texture)session.Add(texture);}
            }
            var results = await session.RunAsync(req.Output, new ExportOptions(meshFormat: EMeshFormat.Gltf2, meshQuality: EMeshQuality.Highest, exportAllTextureMips: false,materialDepth:EMaterialDepth.AllLayersNoRef));
            if (results.Any(r => !r.Success)) throw new Exception("MESH_OR_DEPENDENCY_EXPORT_FAILED");
            // Exporters name results by provider-fixed package path (e.g. IoStore "/Game/X" -> "<Project>/Content/X").
            // Exact path first; otherwise the exporter's own naming rule, accepted only when it is unique.
            static string ExporterObjectPath(UObject o){var pathName=o.GetPathName();var raw=o.Owner?.Name??pathName;var fixedPath=o.Owner?.Provider?.FixPath(raw)??raw;var basePath=fixedPath.Contains('.')?fixedPath[..fixedPath.LastIndexOf('.')]:fixedPath;var colon=pathName.IndexOf(':');if(colon>0){var sub=pathName[(colon+1)..];var lastDot=sub.LastIndexOf('.');if(lastDot>0)basePath+='/'+sub[..lastDot].Replace('.','/');}return basePath+'.'+o.Name;}
            var resultFor=(UObject? o)=>{if(o is null)return null;var exact=results.FirstOrDefault(r=>r.ObjectPath==o.GetPathName());if(exact is not null)return exact;var key=ExporterObjectPath(o);var matches=results.Where(r=>string.Equals(r.ObjectPath,key,StringComparison.OrdinalIgnoreCase)).ToArray();return matches.Length==1?matches[0]:null;};
            var model = (resultFor(mesh)??throw new Exception("MESH_EXPORT_RESULT_NOT_FOUND")).DiskFilePaths!.First(p => p.EndsWith(".glb"));
            List<object> MaterialSlots(UObject asset,string? instanceId=null) {
            var slots = Slots(asset,instanceId);
            var materialSlots = new List<object>();
            foreach (var slot in slots) {
                var material = slot.Material?.Load<UMaterialInterface>();
                if (material == null) continue;
                var graph=materialGraphs[material.GetPathName()];
                var textures = graph.Textures.Concat(compiledTextures.GetValueOrDefault(material.GetPathName())??[]).Select(reference => {
                    var texture = reference.Texture;
                    return new { parameter = reference.Parameter, source = texture?.GetPathName(), file = resultFor(texture)?.DiskFilePaths?.FirstOrDefault(p => p.EndsWith(".png")),declaredBy=reference.DeclaredBy,inheritanceDepth=reference.Depth,parameterAssociation=reference.Association,parameterIndex=reference.Index,evidence=reference.Evidence,srgb=texture?.SRGB,isNormalMap=texture?.IsNormalMap,normalConvention=texture?.IsNormalMap==true?"directx":null,width=texture?.PlatformData.SizeX,height=texture?.PlatformData.SizeY,wrapS=(texture as UTexture2D)?.AddressX.ToString(),wrapT=(texture as UTexture2D)?.AddressY.ToString() };
                }).ToArray();
                materialSlots.Add(new { slot = slot.SlotName, source = material.GetPathName(), textures,parentChain=graph.ParentChain,warnings=graph.Warnings,textureReferenceSchema=1,materialState=MaterialStateGraph.Read(material),compiledMaterial=compiledMaterials.Read(material) });
            }
            return materialSlots;
            }
            var materialSlots = MaterialSlots(mesh);
            var parts = partInstances.Select(p => new { instanceId=p.Reference.InstanceId,source = p.Asset.GetPathName(), model = (resultFor(p.Asset)??throw new Exception("MESH_EXPORT_RESULT_NOT_FOUND")).DiskFilePaths!.First(p => p.EndsWith(".glb")), materialSlots = MaterialSlots(p.Asset,p.Reference.InstanceId), attachment = p.Reference.Attachment }).ToArray();
            var motionExport=ExportMotions(mesh as USkinnedAsset);
            var motions=motionExport.Motions;var failures=motionExport.Failures;var additive=motionExport.Additive;var skeletonPath=motionExport.Skeleton;
            // Optional runtime physics evidence; Collect never throws for missing/unknown data.
            var secondaryPhysics=SecondaryPhysics.Collect(provider,req.SourceIndexFile,req.AnimBlueprintPackages,new[]{(Mesh:(UObject)mesh,Source:mesh.GetPathName())}.Concat(partInstances.Select(p=>(Mesh:p.Asset,Source:p.Asset.GetPathName()))),Emit,req.BlueprintPackages,(composition?.AnimClasses??new Dictionary<string,string>()).Concat(req.SourceAnimClasses??new Dictionary<string,string>()).GroupBy(kv=>kv.Key,StringComparer.Ordinal).ToDictionary(g=>g.Key,g=>g.Last().Value,StringComparer.Ordinal));
            File.WriteAllText(resultFile, JsonSerializer.Serialize(new { backend = "cue4parse", secondaryPhysics, composition=req.Composition,primaryInstance=composition?.Primary.InstanceId,componentEvidence=composition?.Evidence,nativeBindings=composition?.NativeBindings, model, materialSlots, parts, motions, failures, additiveUnsupported = additive, unloadedArchives = provider.UnloadedVfs.Count, skeleton = skeletonPath, source = mesh.GetPathName(), motionScope = req.AnimationScope ?? "", motionLimit = (int?)null, assemblyVerified = false, materialFidelity = "approximate", quality = "highest-available-cooked-lod" }, json));
        return true;
    }
}
