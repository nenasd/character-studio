using System.Collections;
using AssetStudio;
using AObject=AssetStudio.Object;
// Discover typed reference collections without guessing what their field names mean.
static class UnityAppearanceDiscovery {
 public static object[] Inspect(MonoBehaviour component,object? tree,Func<GameObject,string> path){
  string[] Targets(AObject value){GameObject? go=value switch{GameObject g=>g,Component c when (c is Transform or Renderer)&&c.m_GameObject.TryGet(out var g)=>g,_=>null};if(go==null)return [];var found=new List<string>();var pending=new Stack<GameObject>();var seen=new HashSet<GameObject>();pending.Push(go);while(pending.TryPop(out var n)){if(!seen.Add(n)||seen.Count>10000)throw new InvalidDataException("APPEARANCE_REFERENCE_NODE_BUDGET");if(n.m_SkinnedMeshRenderer!=null||n.m_MeshRenderer!=null)found.Add(path(n));foreach(var p in n.m_Transform?.m_Children??[])if(p.TryGet(out var t)&&t.m_GameObject.TryGet(out var child))pending.Push(child);}return found.Distinct().Order().ToArray();}
  return Inspect(tree,(fileId,pathId)=>{var ptr=new PPtr<AObject>{AssetsFile=component.assetsFile,m_FileID=fileId,m_PathID=pathId};bool ok=ptr.TryGet(out var target);return (ok?target.type.ToString():"unresolved",ok?Targets(target):[],ok);});
 }
 public static object[] Inspect(object? tree,Func<int,long,(string Kind,string[] Targets,bool Resolved)> resolve){
  var rows=new List<object>();int visited=0;
  void Walk(object? value,string field,int depth,bool quality,IDictionary? parent=null){
   if(depth>32||++visited>50000)throw new InvalidDataException("APPEARANCE_DISCOVERY_TREE_BUDGET");
   if(value is IDictionary d){bool q=quality;foreach(DictionaryEntry e in d){if(e.Key is "m_Script" or "m_GameObject")continue;Walk(e.Value,field.Length==0?Convert.ToString(e.Key)!:field+"."+e.Key,depth+1,q,d);}return;}
   if(value is not IList a)return;if(a.Count>10000)throw new InvalidDataException("APPEARANCE_DISCOVERY_ARRAY_BUDGET");
   bool verifiedQuality=false;if(AppearanceQualityEvidence.IsDistanceTable(parent,a)){var levels=new HashSet<int>();verifiedQuality=true;foreach(IDictionary row in a){if(!int.TryParse(Convert.ToString(row["Level"]),out int level)||level<0||!levels.Add(level)){verifiedQuality=false;break;}foreach(var v in (IList)row["Renderers"]!){if(v is not IDictionary ptr||!ptr.Contains("m_FileID")||!ptr.Contains("m_PathID")){verifiedQuality=false;break;}long id=Convert.ToInt64(ptr["m_PathID"]);if(id==0)continue;var resolved=resolve(Convert.ToInt32(ptr["m_FileID"]),id);if(!resolved.Resolved||resolved.Kind is not ("SkinnedMeshRenderer" or "MeshRenderer")){verifiedQuality=false;break;}}}}
   if(a.Count>0&&a.Cast<object?>().All(v=>v is IDictionary p&&p.Contains("m_FileID")&&p.Contains("m_PathID"))){if(a.Count>256){rows.Add(new{field,classification="large-reference-collection",semanticsVerified=false,count=a.Count,references=Array.Empty<object>()});return;}var refs=new List<object>();bool renderer=false,missing=false;foreach(IDictionary p in a){int fileId=Convert.ToInt32(p["m_FileID"]);long pathId=Convert.ToInt64(p["m_PathID"]);if(pathId==0){refs.Add(new{fileId,pathId="0",kind="null",targets=Array.Empty<string>()});continue;}var reference=resolve(fileId,pathId);bool ok=reference.Resolved;var targets=reference.Targets;renderer|=targets.Length>0;missing|=!ok;refs.Add(new{fileId,pathId=pathId.ToString(),kind=reference.Kind,targets});}if(renderer||missing)rows.Add(new{field,classification=quality?"quality-table-reference":missing?"unresolved-reference-collection":"renderer-reference-collection",semanticsVerified=quality&&!missing,references=refs});return;}
   for(int i=0;i<a.Count;i++)Walk(a[i],field+"["+i+"]",depth+1,quality||verifiedQuality);
  }
  Walk(tree,"",0,false);return rows.ToArray();
 }
}
