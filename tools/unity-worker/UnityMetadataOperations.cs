using System.Runtime.Loader;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using AssetStudio;
using AObject = AssetStudio.Object;


static partial class Worker {
    static bool TryMetadata(Request req, AssetsManager manager, AObject[] objects) {
            if(req.Operation=="motion-index-plan"){
                var selected=objects.Single(o=>Identity(o)==req.Selection!.Id);var owner=selected is Animator a&&a.m_GameObject.TryGet(out var go)?go:(GameObject)selected;var trace=new List<object>();var root=UnityAssemblyScope.Find(owner,trace);var nodes=Subtree(root).ToArray();
                var catalog=UnitySourceInventory.ReadCatalog(req.SourceIndexFile!);var index=MotionIndex(nodes);var references=ReferencedClips(nodes).Select(c=>"unity:"+Identity(c)).ToHashSet();
                var plan=new UnityMotionFactCache([]).Plan(catalog,req.MotionCabs??catalog.Cabs.Where(c=>c.HasClips).Select(c=>c.Name).Distinct().ToArray(),index,references);
                File.WriteAllText(Path.Combine(req.Output,"motion-index-plan.json"),JsonSerializer.Serialize(plan,Json));Emit(new{status="completed",stage="motion-index-plan"});return true;
            }
            if(req.Operation=="motion-plan"){var selected=objects.Single(o=>Identity(o)==req.Selection!.Id);var owner=selected is Animator a&&a.m_GameObject.TryGet(out var go)?go:(GameObject)selected;var plan=UnityMotionRelations.Plan(owner,req.Root,req.SourceIndexFile!);File.WriteAllText(Path.Combine(req.Output,"motion-plan.json"),JsonSerializer.Serialize(plan,Json));Emit(new{status="completed",stage="motion-plan"});return true;}
            if(req.Operation=="render-contexts"){var chosen=objects.Single(o=>Identity(o)==req.Selection!.Id);var owner=chosen is Animator a&&a.m_GameObject.TryGet(out var go)?go:(GameObject)chosen;var pathMap=Subtree(owner).ToDictionary(n=>TransformPath(n.m_Transform),n=>TransformPath(n.m_Transform));UnityRenderContexts.Write(owner,pathMap,(req.ExportedMeshPaths??pathMap.Values.ToArray()).ToHashSet(),req.Output,req.Root,req.SourceIndexFile,req.Fingerprint,req.Selection?.SourceInput,req.Selection?.Cab);Emit(new{status="completed",stage="render-contexts"});return true;}
            if(req.Operation=="audit"){
                var selected=objects.Single(o=>Identity(o)==req.Selection!.Id);var go=selected is Animator a&&a.m_GameObject.TryGet(out var owner)?owner:(GameObject)selected;
                var audit=Subtree(go).Select(node=>new{name=node.m_Name,components=node.m_Components.Select(p=>{if(!p.TryGet(out var c))return(object)new{resolved=false,pathId=p.m_PathID.ToString()};object? tree=null;string? error=null;try{tree=c.ToType();}catch(Exception e){error=e.Message;}if(c is Renderer)File.WriteAllBytes(Path.Combine(req.Output,"renderer-"+c.m_PathID+".bin"),c.GetRawData());return new{type=c.type.ToString(),pathId=c.m_PathID.ToString(),bytes=c.byteSize,version=c.version.ToString(),schemaNodes=c.serializedType?.m_Type?.m_Nodes.Count??0,script=c is MonoBehaviour mb&&mb.m_Script.TryGet(out var script)?script.m_Namespace+"."+script.m_ClassName:null,tree,error};}).ToArray()}).ToArray();
                var references=new List<object>();foreach(var ptr in go.m_Components)if(ptr.TryGet(out var comp)&&comp is MonoBehaviour mb&&mb.serializedType?.m_Type?.m_Nodes.Count>0)foreach(var record in UnityPathBindings.Records(mb.ToType()))if(record.Contains("m_FileID")&&record.Contains("m_PathID")&&Convert.ToInt64(record["m_PathID"])!=0){var link=new PPtr<AObject>{AssetsFile=mb.assetsFile,m_FileID=Convert.ToInt32(record["m_FileID"]),m_PathID=Convert.ToInt64(record["m_PathID"])};if(link.TryGet(out var target))references.Add(new {id=Identity(target),pathId=target.m_PathID.ToString(),type=target.type.ToString(),name=Name(target),components=target is GameObject targetGo?targetGo.m_Components.Select(p=>p.TryGet(out var c)?new {type=c.type.ToString(),script=c is MonoBehaviour b&&b.m_Script.TryGet(out var sc)?sc.m_Namespace+"."+sc.m_ClassName:null,tree=c.ToType()}:null).ToArray():null,script=target is MonoBehaviour m&&m.m_Script.TryGet(out var script)?script.m_Namespace+"."+script.m_ClassName:null});}File.WriteAllText(Path.Combine(req.Output,"source-reference-audit.json"),JsonSerializer.Serialize(references,AuditJson));
                var parentAudits=new List<object>();var parentNode=go;var parentSeen=new HashSet<string>();
                while(parentNode.m_Transform?.m_Father.TryGet(out var parentTransform)==true&&parentTransform.m_GameObject.TryGet(out parentNode)&&parentSeen.Add(Identity(parentNode))){
                    parentAudits.Add(new{name=parentNode.m_Name,id=Identity(parentNode),components=parentNode.m_Components.Select(p=>{if(!new PPtr<AObject>{AssetsFile=parentNode.assetsFile,m_FileID=p.m_FileID,m_PathID=p.m_PathID}.TryGet(out var component))return(object)new{resolved=false,pathId=p.m_PathID.ToString()};object? tree=null;string? error=null;try{tree=component.ToType();}catch(Exception e){error=e.Message;}return new{type=component.type.ToString(),pathId=component.m_PathID.ToString(),script=component is MonoBehaviour b&&b.m_Script.TryGet(out var script)?script.m_Namespace+"."+script.m_ClassName:null,tree,error};}).ToArray()});
                }
                var graphNodes=new List<object>();var graphUnresolved=new List<object>();var graphQueue=new Queue<AObject>();var graphSeen=new HashSet<string>();var cursor=go;var ancestorSeen=new HashSet<string>();
                while(cursor.m_Transform?.m_Father.TryGet(out var ancestorTransform)==true&&ancestorTransform.m_GameObject.TryGet(out cursor)&&ancestorSeen.Add(Identity(cursor)))foreach(var p in cursor.m_Components)if(new PPtr<AObject>{AssetsFile=cursor.assetsFile,m_FileID=p.m_FileID,m_PathID=p.m_PathID}.TryGet(out var c)&&c.type==ClassIDType.PlayableDirector)graphQueue.Enqueue(c);
                while(graphQueue.Count>0&&graphNodes.Count<300){var current=graphQueue.Dequeue();if(!graphSeen.Add(Identity(current)))continue;object? tree=null;string? error=null;try{tree=current.ToType();}catch(Exception e){error=e.Message;}var links=new List<object>();
                    foreach(var record in UnityPathBindings.Records(tree))if(record.Contains("m_FileID")&&record.Contains("m_PathID")&&Convert.ToInt64(record["m_PathID"])!=0){var ptr=new PPtr<AObject>{AssetsFile=current.assetsFile,m_FileID=Convert.ToInt32(record["m_FileID"]),m_PathID=Convert.ToInt64(record["m_PathID"])};if(ptr.TryGet(out var target)){links.Add(new{id=Identity(target),type=target.type.ToString(),name=Name(target)});if(target.type is ClassIDType.MonoBehaviour or ClassIDType.AnimationClip)graphQueue.Enqueue(target);}else{
                        var external=ptr.m_FileID>0?current.assetsFile.m_Externals.ElementAtOrDefault(ptr.m_FileID-1)?.fileName:null;
                        var targetFile=ptr.m_FileID==0?current.assetsFile:manager.AssetsFileList.FirstOrDefault(f=>string.Equals(f.fileName,Path.GetFileName(external??""),StringComparison.OrdinalIgnoreCase));
                        var classId=targetFile?.m_Objects.Where(o=>o.m_PathID==ptr.m_PathID).Select(o=>(int?)o.classID).FirstOrDefault();
                        graphUnresolved.Add(new{owner=Identity(current),fileId=ptr.m_FileID,pathId=ptr.m_PathID.ToString(),classId});
                    }}
                    graphNodes.Add(new{id=Identity(current),type=current.type.ToString(),name=Name(current),script=current is MonoBehaviour b&&b.m_Script.TryGet(out var script)?script.m_Namespace+"."+script.m_ClassName:null,tree,links,error});
                }
                File.WriteAllText(Path.Combine(req.Output,"source-parent-reference-audit.json"),JsonSerializer.Serialize(new{nodes=graphNodes,traversalComplete=graphQueue.Count==0,complete=graphQueue.Count==0&&graphUnresolved.Count==0,unresolvedReferences=graphUnresolved,scope="serialized-parent-playable-director-assets-following-monobehaviour-and-animationclip-references-no-runtime"},AuditJson));
                var sceneRoot=go;var sceneAncestors=new HashSet<string>();
                while(sceneRoot.m_Transform?.m_Father.TryGet(out var sceneParent)==true&&sceneParent.m_GameObject.TryGet(out var sceneGo)&&sceneAncestors.Add(Identity(sceneGo)))sceneRoot=sceneGo;
                var sceneNodes=Subtree(sceneRoot).Take(10001).ToArray();var sceneRows=new List<object>();
                foreach(var node in sceneNodes.Take(10000)){
                    var components=new List<object>();foreach(var p in node.m_Components){if(!new PPtr<AObject>{AssetsFile=node.assetsFile,m_FileID=p.m_FileID,m_PathID=p.m_PathID}.TryGet(out var component)){components.Add(new{resolved=false,pathId=p.m_PathID.ToString()});continue;}object? tree=null;string? error=null;try{tree=component.ToType();}catch(Exception e){error=e.Message;}var links=new List<object>();foreach(var record in UnityPathBindings.Records(tree))if(record.Contains("m_FileID")&&record.Contains("m_PathID")&&Convert.ToInt64(record["m_PathID"])!=0){var ptr=new PPtr<AObject>{AssetsFile=component.assetsFile,m_FileID=Convert.ToInt32(record["m_FileID"]),m_PathID=Convert.ToInt64(record["m_PathID"])};if(ptr.TryGet(out var target))links.Add(new{id=Identity(target),type=target.type.ToString(),name=Name(target)});}
                    components.Add(new{type=component.type.ToString(),id=Identity(component),pathId=component.m_PathID.ToString(),script=component is MonoBehaviour mb&&mb.m_Script.TryGet(out var script)?script.m_Namespace+"."+script.m_ClassName:null,tree,links,error});}
                    sceneRows.Add(new{name=node.m_Name,id=Identity(node),path=TransformPath(node.m_Transform),components});
                }
                File.WriteAllText(Path.Combine(req.Output,"source-scene-component-audit.json"),JsonSerializer.Serialize(new{root=sceneRoot.m_Name,complete=sceneNodes.Length<=10000,nodes=sceneRows,scope="serialized-scene-components-no-runtime"},AuditJson));
                UnityPostProcessing.Write(sceneRoot,sceneNodes,req.Output,Identity,SourceFlag,go=>TransformPath(go.m_Transform),"selected-serialized-scene-no-runtime");
                File.WriteAllText(Path.Combine(req.Output,"source-parent-audit.json"),JsonSerializer.Serialize(parentAudits,AuditJson));
                File.WriteAllText(Path.Combine(req.Output,"source-audit.json"),JsonSerializer.Serialize(audit,AuditJson));Emit(new{status="completed",stage="source-audit"});return true;
            }
        return false;
    }
}
