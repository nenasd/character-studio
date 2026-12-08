using System.Text.Json;
using AssetStudio;
using AObject=AssetStudio.Object;
var root=args[0];var query=args[1];var output=Path.GetFullPath(args[2]);Directory.CreateDirectory(output);
var manager=new AssetsManager();manager.SetAssetFilter(ClassIDType.MonoBehaviour,ClassIDType.Material,ClassIDType.Shader,ClassIDType.Texture2D,ClassIDType.SkinnedMeshRenderer,ClassIDType.MeshRenderer);
Console.WriteLine("Loading serialized source references (read-only)");manager.LoadFilesAndFolders(root);
var objects=manager.AssetsFileList.SelectMany(f=>f.Objects).ToArray();
var rendererLayouts=UnityRendererLayout.Apply(objects);
File.WriteAllText(Path.Combine(output,"renderer-layouts.json"),JsonSerializer.Serialize(rendererLayouts));
object Ref(AObject o)=>new{cab=o.assetsFile.fileName,pathId=o.m_PathID.ToString()};
foreach(var r in objects.OfType<Renderer>().Where(r=>r.m_GameObject.TryGet(out var go)&&go.m_Name.Contains(query,StringComparison.OrdinalIgnoreCase))){File.WriteAllBytes(Path.Combine(output,"renderer-"+r.m_PathID+".bin"),r.GetRawData());}
var renderers=objects.OfType<Renderer>().Where(r=>r.m_GameObject.TryGet(out var go)&&go.m_Name.Contains(query,StringComparison.OrdinalIgnoreCase)).Select(r=>new{source=Ref(r),version=r.version.ToString(),size=r.byteSize,name=r.m_GameObject.TryGet(out var go)?go.m_Name:null,meshPathId=r is SkinnedMeshRenderer sk?sk.m_Mesh.m_PathID.ToString():null,materialSlots=r.m_Materials.Select(p=>new{pathId=p.m_PathID.ToString(),resolved=p.TryGet(out var m),name=p.TryGet(out m)?m.m_Name:null}).ToArray()}).ToArray();
var related=new Dictionary<long,GameObject>();
foreach(var go in objects.OfType<GameObject>().Where(g=>g.m_Name.Contains(query,StringComparison.OrdinalIgnoreCase))){var node=go;while(related.TryAdd(node.m_PathID,node)){if(node.m_Transform==null||!node.m_Transform.m_Father.TryGet(out var parent)||!parent.m_GameObject.TryGet(out node))break;}}
var componentRows=related.Values.Select(go=>new {gameObject=Ref(go),name=go.m_Name,components=go.m_Components.Select(p=>{if(!p.TryGet(out var c))return (object)new{pathId=p.m_PathID.ToString(),resolved=false};object? tree=null;string? error=null;try{tree=c.ToType();}catch(Exception ex){error=ex.GetType().Name;}return new {source=Ref(c),type=c.type.ToString(),script=c is MonoBehaviour mb&&mb.m_Script.TryGet(out var script)?script.m_Namespace+"."+script.m_ClassName:null,tree,error};}).ToArray()}).ToArray();
File.WriteAllText(Path.Combine(output,"components.json"),JsonSerializer.Serialize(componentRows,new JsonSerializerOptions{WriteIndented=true}));
File.WriteAllText(Path.Combine(output,"script-types.json"),JsonSerializer.Serialize(objects.OfType<MonoBehaviour>().Where(m=>m.m_Script.TryGet(out var script)).GroupBy(m=>m.m_Script.TryGet(out var script)?script.m_Namespace+"."+script.m_ClassName:"").Select(g=>new{script=g.Key,count=g.Count()}).OrderByDescending(x=>x.count)));
var candidates=objects.OfType<Material>().Where(m=>m.m_Name.Contains(query,StringComparison.OrdinalIgnoreCase)).ToArray();
var rows=candidates.Select(m=>new{source=Ref(m),name=m.m_Name,shader=m.m_Shader.TryGet(out var sh)?sh.m_ParsedForm?.m_Name:null,textures=m.m_SavedProperties.m_TexEnvs.Select(e=>new{parameter=e.Key,pathId=e.Value.m_Texture.m_PathID.ToString(),resolved=e.Value.m_Texture.TryGet<Texture2D>(out var t),name=e.Value.m_Texture.TryGet<Texture2D>(out t)?t.m_Name:null}).ToArray()}).ToArray();
var textures=objects.OfType<Texture2D>().Where(t=>t.m_Name.Contains(query,StringComparison.OrdinalIgnoreCase)).Select(t=>new{source=Ref(t),name=t.m_Name,width=t.m_Width,height=t.m_Height}).ToArray();
var samples=new List<object>();
foreach(var m in candidates)foreach(var e in m.m_SavedProperties.m_TexEnvs){if(samples.Count>=3)break;if(!new[]{"_MainTex","_BaseMap","_BaseColorMap","_Diffuse"}.Contains(e.Key)||!e.Value.m_Texture.TryGet<Texture2D>(out var t))continue;try{using var data=t.ConvertToStream(ImageFormat.Png,true);if(data==null)continue;var name=$"source-color-{samples.Count}.png";File.WriteAllBytes(Path.Combine(output,name),data.ToArray());samples.Add(new{material=m.m_Name,parameter=e.Key,texture=t.m_Name,file=name});}catch(Exception ex){Console.WriteLine("Sample decode: "+ex.GetType().Name);}}
var result=new{query,scope="Serialized renderer references and separately named material candidates. Name similarity does not verify runtime assignment.",renderers,materialCandidates=rows,textureCandidates=textures,samples};
File.WriteAllText(Path.Combine(output,"audit.json"),JsonSerializer.Serialize(result,new JsonSerializerOptions{WriteIndented=true}));Console.WriteLine(JsonSerializer.Serialize(new{renderers=renderers.Length,materialCandidates=rows.Length,textureCandidates=textures.Length,samples=samples.Count}));manager.Clear();
