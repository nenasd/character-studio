using System.Collections;
using System.Text.RegularExpressions;
using AssetStudio;
record UnityQualityCandidate(string Id,string Family,string Level,long Faces);
static class UnityQualitySelection {
 public static HashSet<string> Plan(IEnumerable<UnityQualityCandidate> candidates,IReadOnlyList<string> levels){
  if(levels.Count<2||levels.Any(string.IsNullOrWhiteSpace)||levels.Distinct(StringComparer.Ordinal).Count()!=levels.Count)throw new InvalidDataException("AMBIGUOUS_SOURCE_QUALITY_MARKERS");
  var excluded=new HashSet<string>();
  foreach(var group in candidates.GroupBy(c=>c.Family)){
   var rows=group.ToArray();if(rows.Select(r=>r.Level).Distinct().Count()<2)continue;
   if(rows.Any(r=>!levels.Contains(r.Level)||r.Faces<=0)||rows.GroupBy(r=>r.Level).Any(g=>g.Count()!=1))throw new InvalidDataException("AMBIGUOUS_SOURCE_QUALITY_FAMILY");
   var keep=rows.OrderByDescending(r=>r.Faces).ThenBy(r=>Array.IndexOf(levels.ToArray(),r.Level)).First();foreach(var r in rows)if(r.Id!=keep.Id)excluded.Add(r.Id);
  }return excluded;
 }
 static IEnumerable<GameObject> Nodes(GameObject root){yield return root;foreach(var p in root.m_Transform?.m_Children??[])if(p.TryGet(out var t)&&t.m_GameObject.TryGet(out var child))foreach(var go in Nodes(child))yield return go;}
 static IEnumerable<IDictionary> Records(object? value){if(value is IDictionary d){yield return d;foreach(DictionaryEntry x in d)foreach(var row in Records(x.Value))yield return row;}else if(value is IEnumerable a&&value is not string)foreach(var x in a)foreach(var row in Records(x))yield return row;}
 public static HashSet<Renderer> FromNamedSiblings(GameObject root,HashSet<Renderer> covered,List<object>? evidence=null,IReadOnlyDictionary<Renderer,string>? originalPaths=null){
  var groups=new Dictionary<string,List<(Renderer R,Mesh M,string Level,string Name)>>();
  foreach(var go in Nodes(root)){
   var renderer=(Renderer?)go.m_SkinnedMeshRenderer??go.m_MeshRenderer;if(renderer==null||covered.Contains(renderer))continue;
   var matches=Regex.Matches(go.m_Name,@"(?<![A-Za-z0-9])lod(?:m)?[0-9]+(?![A-Za-z0-9])",RegexOptions.IgnoreCase);if(matches.Count!=1)continue;
   Mesh? mesh=null;if(renderer is SkinnedMeshRenderer skin)skin.m_Mesh.TryGet(out mesh);else go.m_MeshFilter?.m_Mesh.TryGet(out mesh);if(mesh==null)continue;mesh.ProcessData();if(mesh.m_VertexCount==0||mesh.m_Vertices.Length/(int)mesh.m_VertexCount<3)continue;
   var parent=go.m_Transform.m_Father;var family=go.assetsFile.fullName+"|"+parent.m_FileID+"|"+parent.m_PathID+"|"+Regex.Replace(go.m_Name,@"(?<![A-Za-z0-9])lod(?:m)?[0-9]+(?![A-Za-z0-9])","{quality}",RegexOptions.IgnoreCase);
   if(!groups.TryGetValue(family,out var rows))groups[family]=rows=[];rows.Add((renderer,mesh,matches[0].Value,go.m_Name));
  }
  var excluded=new HashSet<Renderer>();
  foreach(var (family,rows) in groups){
   if(rows.Count<2||rows.Select(r=>r.Level).Distinct(StringComparer.OrdinalIgnoreCase).Count()!=rows.Count)continue;
   var chosen=rows.OrderByDescending(r=>r.M.m_Indices.Count).ThenBy(r=>r.Level,StringComparer.Ordinal).First();
   HashSet<string> Materials(Renderer r)=>r.m_Materials.Where(p=>p.m_PathID!=0).Select(p=>p.TryGet(out var m)?m.assetsFile.fullName+"|"+m.m_PathID:"unresolved:"+p.m_FileID+"|"+p.m_PathID).ToHashSet();
   var pathFamilies=rows.Select(r=>originalPaths?.TryGetValue(r.R,out var original)==true?Regex.Replace(original.Replace('\\','/').ToLowerInvariant(),@"(?<![A-Za-z0-9])lod(?:m)?[0-9]+(?![A-Za-z0-9])","{quality}",RegexOptions.IgnoreCase):null).ToArray();
   bool pathFamilyVerified=pathFamilies.All(p=>p!=null)&&pathFamilies.Distinct().Count()==1;
   var materials=Materials(chosen.R);bool nullSlotFamily=pathFamilyVerified&&chosen.R.m_Materials.Count>0&&rows.All(r=>r.R.m_Materials.Count==chosen.R.m_Materials.Count&&r.R.m_Materials.All(p=>p.m_PathID==0));if(!nullSlotFamily&&(materials.Count==0||rows.Any(r=>!Materials(r.R).Overlaps(materials)))){evidence?.Add(new{basis="lod-family-rejected",reason="different-source-materials",family,candidates=rows.Select(r=>new{name=r.Name,materials=Materials(r.R)})});continue;}
   if(chosen.R is SkinnedMeshRenderer chosenSkin){var bones=chosenSkin.m_Bones.Select(p=>p.TryGet(out var t)?t:null).Where(t=>t!=null).ToHashSet();if(bones.Count==0||rows.Any(r=>r.R is not SkinnedMeshRenderer skin||!skin.m_Bones.Any(p=>p.TryGet(out var t)&&bones.Contains(t))))continue;}
   else if(rows.Any(r=>r.R is SkinnedMeshRenderer))continue;
   float[] Bounds(Mesh m){var stride=m.m_Vertices.Length/(int)m.m_VertexCount;var b=new[]{float.MaxValue,float.MaxValue,float.MaxValue,float.MinValue,float.MinValue,float.MinValue};for(int i=0;i<m.m_Vertices.Length;i+=stride)for(int k=0;k<3;k++){b[k]=Math.Min(b[k],m.m_Vertices[i+k]);b[k+3]=Math.Max(b[k+3],m.m_Vertices[i+k]);}return b;}
   var reference=Bounds(chosen.M);var tolerance=Math.Max(0.001f,Enumerable.Range(0,3).Max(k=>reference[k+3]-reference[k])*0.1f);if(reference.Any(v=>!float.IsFinite(v))||rows.Any(r=>Bounds(r.M).Where((v,i)=>!float.IsFinite(v)||!pathFamilyVerified&&Math.Abs(v-reference[i])>tolerance).Any())){evidence?.Add(new{basis="lod-family-rejected",reason="different-source-bounds",family,candidates=rows.Select(r=>new{name=r.Name,bounds=Bounds(r.M),faces=r.M.m_Indices.Count/3}),tolerance});continue;}
   foreach(var row in rows)if(row.R!=chosen.R)excluded.Add(row.R);evidence?.Add(new{basis="inferred-sibling-lod-name-material-skin-bounds-and-face-count",family,selected=chosen.Name,candidates=rows.Select(r=>new{name=r.Name,cab=r.R.assetsFile.fileName,pathId=r.R.m_PathID.ToString(),faces=r.M.m_Indices.Count/3}),boundsTolerance=tolerance,sourcePathFamilyVerified=pathFamilyVerified,sourcePaths=rows.Select(r=>originalPaths?.GetValueOrDefault(r.R)),originalRuntimeLevelVerified=false});
  }return excluded;
 }
 public static HashSet<Renderer> FromSerializedMarkers(GameObject root,List<object>? evidence=null,HashSet<Renderer>? covered=null){
  var excluded=new HashSet<Renderer>();
  foreach(var owner in Nodes(root))foreach(var p in owner.m_Components)if(p.TryGet(out var component)&&component is MonoBehaviour mb&&mb.serializedType?.m_Type?.m_Nodes.Count>0){
   foreach(var record in Records(mb.ToType()))foreach(DictionaryEntry field in record){
    if(field.Key is not string key||!key.Contains("lod",StringComparison.OrdinalIgnoreCase)||field.Value is not IList array||array.Count<2||array.Cast<object>().Any(v=>v is not string))continue;
    var levels=array.Cast<string>().ToArray();if(levels.Any(s=>s.Length==0||s.Any(c=>!char.IsLetterOrDigit(c)&&c!='_')))continue;
    var rows=new List<UnityQualityCandidate>();var sources=new Dictionary<string,Renderer>();
    foreach(var go in Nodes(owner)){
     var renderer=(Renderer?)go.m_SkinnedMeshRenderer??go.m_MeshRenderer;if(renderer==null||covered?.Contains(renderer)==true)continue;
     var matches=levels.Where(l=>Regex.IsMatch(go.m_Name,"(?<![A-Za-z0-9])"+Regex.Escape(l)+"(?![A-Za-z0-9])",RegexOptions.CultureInvariant)).ToArray();if(matches.Length==0)continue;if(matches.Length!=1)throw new InvalidDataException("AMBIGUOUS_SOURCE_QUALITY_MARKER");
     Mesh? mesh=null;if(renderer is SkinnedMeshRenderer skin)skin.m_Mesh.TryGet(out mesh);else go.m_MeshFilter?.m_Mesh.TryGet(out mesh);if(mesh==null)throw new InvalidDataException("SOURCE_QUALITY_MESH_UNRESOLVED");mesh.ProcessData();
     var id=renderer.assetsFile.fullName+"|"+renderer.m_PathID;var parent=go.m_Transform.m_Father;var family=go.assetsFile.fullName+"|"+parent.m_FileID+"|"+parent.m_PathID+"|"+Regex.Replace(go.m_Name,"(?<![A-Za-z0-9])"+Regex.Escape(matches[0])+"(?![A-Za-z0-9])","{quality}");
     rows.Add(new(id,family,matches[0],mesh.m_Indices.Count/3));sources[id]=renderer;
    }
    var plan=Plan(rows,levels);foreach(var id in plan)excluded.Add(sources[id]);if(rows.Count>0)evidence?.Add(new{basis="serialized-quality-markers-and-original-face-count",componentCab=mb.assetsFile.fileName,componentPathId=mb.m_PathID.ToString(),field=key,markers=levels,candidates=rows,excluded=plan});
   }
  }return excluded;
 }
}
