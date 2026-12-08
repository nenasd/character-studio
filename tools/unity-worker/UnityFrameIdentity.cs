using AssetStudio;
static class UnityFrameIdentity {
 public static object[] Disambiguate(IReadOnlyDictionary<ImportedFrame,string> original,ISet<string> referenced,IReadOnlyDictionary<ImportedFrame,string> identities){
  var plans=new List<(ImportedFrame Frame,string Path,string Identity)>();
  foreach(var group in original.GroupBy(p=>p.Value).Where(g=>g.Count()>1)){
   if(referenced.Contains(group.Key))throw new InvalidDataException("AMBIGUOUS_REFERENCED_SOURCE_TRANSFORM_PATH: "+group.Key);
   foreach(var pair in group){if(!identities.TryGetValue(pair.Key,out var id)||string.IsNullOrWhiteSpace(id))throw new InvalidDataException("DUPLICATE_FRAME_SOURCE_ID_REQUIRED");plans.Add((pair.Key,pair.Value,id));}
  }
  if(plans.GroupBy(p=>(p.Path,p.Identity)).Any(g=>g.Count()>1))throw new InvalidDataException("DUPLICATE_FRAME_SOURCE_ID_NOT_UNIQUE");
  foreach(var plan in plans)plan.Frame.Name+="__source_"+plan.Identity;
  return plans.Select(p=>(object)new{originalPath=p.Path,exportedPath=p.Frame.Path,sourceIdentity=p.Identity,basis="original-object-identity-for-unreferenced-duplicate-frame"}).ToArray();
 }
}
