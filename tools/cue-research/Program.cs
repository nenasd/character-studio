using System.Text.Json;
using CUE4Parse.Encryption.Aes;
using CUE4Parse.UE4.Objects.Core.Misc;
using CUE4Parse.UE4.Versions;
using CUE4Parse.UE4.VirtualFileSystem;
using CUE4Parse.MappingsProvider.Usmap;
using Newtonsoft.Json;
Serilog.Log.Logger=new Serilog.LoggerConfiguration().MinimumLevel.Warning().WriteTo.Sink(new ConsoleErrSink()).CreateLogger();
Console.OutputEncoding=new System.Text.UTF8Encoding(false);
string? failureOutput=null;
try{
if(args.Length!=1)throw new ResearchInputException("REQUEST_REQUIRED","요청 JSON 파일 경로 하나를 인자로 넘기세요.");
var req=RequestInput.Load<Req>(args[0]);
if(string.IsNullOrWhiteSpace(req.Root)||string.IsNullOrWhiteSpace(req.Output)||string.IsNullOrWhiteSpace(req.Version))throw new ResearchInputException("REQUEST_FIELDS_REQUIRED","root, version, output은 필수입니다.");
if(!Enum.TryParse<EGame>(req.Version,out var game))throw new ResearchInputException("VERSION_UNKNOWN","알 수 없는 version입니다: "+req.Version);
failureOutput=req.Output;
Directory.CreateDirectory(req.Output);
using var provider=new DiagnosticFileProvider(req.Root,new VersionContainer(game));
provider.Initialize();provider.Mount();
if(req.MappingFile!=null)provider.MappingsContainer=new FileUsmapTypeMappingsProvider(req.MappingFile);
if(req.KeyFile!=null){using var keys=JsonDocument.Parse(File.ReadAllText(req.KeyFile));foreach(var key in keys.RootElement.EnumerateArray())provider.SubmitKey(new FGuid(key.GetProperty("guid").GetString()!),new FAesKey(key.GetProperty("key").GetString()!));}
provider.PostMount();
provider.ReadShaderMaps=req.ReadShaderMaps??false;
if(req.ShaderProbe!=null){ShaderProbe.Run(provider,req.ShaderProbe,req.Output);return;}
if(req.ExportProbe!=null){await ExportProbe.Run(provider,req.ExportProbe,req.Output);return;}
if(req.Probe!=null){StructProbe.Run(provider,req.Probe,req.Packages??[],(n,o)=>File.WriteAllText(Path.Combine(req.Output,n),JsonConvert.SerializeObject(o,Formatting.Indented)));Console.WriteLine("Probe done");return;}
void Save(string name,object obj)=>File.WriteAllText(Path.Combine(req.Output,name),JsonConvert.SerializeObject(obj,Formatting.Indented));
var paths=provider.Files.Keys.Distinct(StringComparer.OrdinalIgnoreCase).Order().ToArray();
Save("files.json",paths);
Save("inventory.json",new{mounted=provider.MountedVfs.Count(),failedHeaders=provider.HeaderFailures,extensions=paths.GroupBy(Path.GetExtension).OrderByDescending(g=>g.Count()).Select(g=>new{extension=g.Key,count=g.Count()})});
foreach(var path in req.RawFiles??[]){try{using var reader=provider.CreateReader(path);if(reader.Length>32*1024*1024)throw new Exception("RAW_FILE_TOO_LARGE");File.WriteAllBytes(Path.Combine(req.Output,Path.GetFileName(path)),reader.ReadBytes((int)reader.Length));}catch(Exception ex){Save(Path.GetFileName(path)+".error.json",new{type=ex.GetType().Name,message=ex.Message});}}
foreach(var path in req.Packages??[]){
 var id=Path.GetFileNameWithoutExtension(path);Console.WriteLine("Inspect "+path);
 try{var package=RequestInput.LoadPackage(provider,path);Save(id+".names.json",package.NameMap.Select(n=>n.Name));
 Save(id+".summary.json",package.Summary);
 if(package is CUE4Parse.UE4.Assets.Package legacy)Save(id+".object-table.json",legacy.ExportMap.Select((e,i)=>new{index=i,name=e.ObjectName.Text,className=package.ResolvePackageIndex(e.ClassIndex)?.Name.ToString(),e.SerialOffset,e.SerialSize,flags=e.ObjectFlags.ToString()}));
 if (req.ReadRigDetails == true)
 {
     foreach (var export in package.GetExports())
     {
         if (export is CUE4Parse.UE4.Assets.Exports.ControlRig.URigHierarchy hierarchy)
         {
             Save(id + ".detail." + export.Name + ".json", hierarchy);
             var parents = hierarchy.Elements
                 .OfType<CUE4Parse.UE4.Objects.ControlRig.FRigMultiParentElement>()
                 .Select(element => new
                 {
                     element.LoadedKey,
                     Parents = element.IndexLookup.OrderBy(pair => pair.Value).Select(pair => pair.Key)
                 });
             Save(id + ".detail." + export.Name + ".parents.json", parents);
         }
         else if (export is CUE4Parse.UE4.Objects.RigVM.URigVMBlueprintGeneratedClass ||
             export is CUE4Parse.UE4.Objects.Engine.Animation.UAnimBlueprintGeneratedClass ||
             export is CUE4Parse.UE4.Objects.UObject.UFunction)
         {
             Save(id + ".detail." + export.Name + ".json", export);
         }
     }
 }
 var exports=new List<object>();foreach(var item in package.ExportsLazy){try{var obj=item.Value;if(obj is CUE4Parse.UE4.Assets.Exports.Engine.USkinnedAsset mesh)Save(id+".skin.json",new{skeleton=mesh.Skeleton.ResolvedObject?.GetPathName(),referenceSkeleton=mesh.ReferenceSkeleton});if(obj is CUE4Parse.UE4.Assets.Exports.Material.UMaterialInterface material)Save(id+".shader-resources.json",material.LoadedMaterialResources);if(obj is CUE4Parse.UE4.Objects.RigVM.URigVM vm)Save(id+".rigvm."+obj.Name+".json",vm);exports.Add(new{name=obj.Name,path=obj.GetPathName(),type=obj.GetType().Name,properties=obj.Properties});}catch(Exception ex){exports.Add(new{error=ex.GetType().Name,message=ex.Message});}}
 Save(id+".exports.json",exports);
 foreach(var item in package.ExportsLazy){try{var obj=item.Value;
  if(obj is CUE4Parse.UE4.Assets.Exports.Engine.UDataTable dt)Save(id+".rows.json",dt.RowMap.ToDictionary(k=>k.Key.Text,v=>v.Value.Properties));
  // Static mesh geometry summary (LOD0): vertex/index counts and whether sections and indices stay inside the buffers.
  if(obj is CUE4Parse.UE4.Assets.Exports.StaticMesh.UStaticMesh sm){var lods=sm.RenderData?.LODs;var l0=lods?.FirstOrDefault();var verts=l0?.PositionVertexBuffer?.Verts?.Length??0;var idx=l0?.IndexBuffer?.Buffer;long maxIndex=idx is {Length:>0}?idx.Max():-1;long sectionIndices=l0?.Sections.Sum(s=>(long)s.NumTriangles*3)??0;bool sectionsInside=l0!=null&&l0.Sections.All(s=>s.FirstIndex>=0&&(long)s.FirstIndex+(long)s.NumTriangles*3<=(idx?.Length??0)&&s.MaxVertexIndex<verts);
   Save(id+".smsum.json",new{lods=lods?.Length,bounds=sm.RenderData?.Bounds,lod0Vertices=verts,lod0NumVertices=l0?.NumVertices,lod0Indices=idx?.Length,maxIndex,sectionIndices,sectionsInside,consistent=verts>0&&idx is {Length:>0}&&maxIndex<verts&&sectionIndices<=idx.Length&&sectionsInside,sections=l0?.Sections.Select(s=>new{s.MaterialIndex,s.FirstIndex,s.NumTriangles,s.MinVertexIndex,s.MaxVertexIndex})});}
  if(obj is CUE4Parse.UE4.Assets.Exports.SkeletalMesh.USkeletalMesh sk){Save(id+".materials-loaded.json",sk.SkeletalMaterials.Select(m=>{try{var mi=m.MaterialInterface?.Load<CUE4Parse.UE4.Assets.Exports.Material.UMaterialInterface>();return (object)new{slot=m.MaterialSlotName.Text,path=mi?.GetPathName(),type=mi?.ExportType,props=mi?.Properties.Select(p=>p.Name.Text).ToArray(),parent=(mi as CUE4Parse.UE4.Assets.Exports.Material.UMaterialInstance)?.Parent?.ResolvedObject?.GetPathName(),streaming=mi?.TextureStreamingData?.Length,cachedExpr=mi?.CachedExpressionData!=null,graph=GraphProbe(mi),parentField=(mi as CUE4Parse.UE4.Assets.Exports.Material.UMaterialInstance)?.Parent!=null,staticPerm=(mi as CUE4Parse.UE4.Assets.Exports.Material.UMaterialInstance)?.bHasStaticPermutationResource,texParams=(mi as CUE4Parse.UE4.Assets.Exports.Material.UMaterialInstanceConstant)?.TextureParameterValues.Length};}catch(Exception ex){return new{slot=m.MaterialSlotName.Text,error=ex.Message};}}).ToArray());var lod=sk.LODModels?.FirstOrDefault();Save(id+".meshsum.json",new{bones=sk.ReferenceSkeleton.FinalRefBoneInfo.Select(b=>b.Name.Text),materials=sk.SkeletalMaterials.Select(m=>new{slot=m.MaterialSlotName.Text,mat=m.MaterialInterface?.ResolvedObject?.GetPathName()}),bounds=sk.ImportedBounds,lods=sk.LODModels?.Length,lod0Vertices=lod?.NumVertices,sections=lod?.Sections.Select(s=>new{s.MaterialIndex,s.NumTriangles,s.NumVertices,bonemap=s.BoneMap.Length})});}
 }catch(Exception ex){Save(id+".extra.error.json",new{ex.Message});}}
 }catch(Exception ex){Save(id+".error.json",new{type=ex.GetType().Name,message=ex.Message});}
}
Console.WriteLine("Completed "+paths.Length+" visible paths");
}catch(Exception error){
 // Report instead of crashing: input mistakes are expected in research runs.
 var code=error is ResearchInputException input?input.Code:"RESEARCH_FAILED";
 var report=System.Text.Json.JsonSerializer.Serialize(new{status="failed",code,type=error.GetType().Name,message=error.Message},new JsonSerializerOptions{Encoder=System.Text.Encodings.Web.JavaScriptEncoder.UnsafeRelaxedJsonEscaping});
 Console.Error.WriteLine(report);
 if(failureOutput!=null)try{Directory.CreateDirectory(failureOutput);File.WriteAllText(Path.Combine(failureOutput,"research-error.json"),report);}catch{}
 Environment.ExitCode=1;
}
static string? GraphProbe(CUE4Parse.UE4.Assets.Exports.Material.UMaterialInterface? m){if(m==null)return null;try{var g=MaterialStateGraph.Read(m);return "ok render="+string.Join(",",g.RenderState.Select(kv=>kv.Key+"="+kv.Value.Value))+" params="+g.Parameters.Length+" warnings="+string.Join(",",g.Warnings);}catch(Exception ex){return "FAIL "+ex.GetType().Name+": "+ex.Message+" @ "+ex.StackTrace?.Split('\n').Take(6).Aggregate((a,b)=>a+" / "+b.Trim());}}
record Req(string Root,string Version,string Output,string? KeyFile,string? MappingFile,string[]? Packages,string[]? RawFiles,bool? ReadShaderMaps,StructProbe.ProbeReq? Probe,string? ExportProbe,string? ShaderProbe,bool? ReadRigDetails);

sealed class ConsoleErrSink:Serilog.Core.ILogEventSink{public static int Errors;public static string? FirstSince;public static bool Quiet;public void Emit(Serilog.Events.LogEvent e){if(e.Level>=Serilog.Events.LogEventLevel.Error){Errors++;FirstSince??=e.RenderMessage()+(e.Exception is null?"":" | "+e.Exception.Message+Inner(e.Exception.InnerException).Split(" @ ")[0]);}if(Quiet)return;Console.WriteLine("LOG "+e.Level+" "+e.RenderMessage()+(e.Exception is null?"":" | "+e.Exception.GetType().Name+": "+e.Exception.Message+" @ "+e.Exception.StackTrace?.Split('\n').Take(4).Aggregate((a,b)=>a+" / "+b.Trim())+Inner(e.Exception.InnerException)));}
static string Inner(Exception? x)=>x is null?"":" || INNER "+x.GetType().Name+": "+x.Message+" @ "+x.StackTrace?.Split('\n').Take(6).Aggregate((a,b)=>a+" / "+b.Trim())+Inner(x.InnerException);}
