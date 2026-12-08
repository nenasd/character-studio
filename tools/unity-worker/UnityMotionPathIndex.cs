// Canonical rig identity, rather than multiple textual aliases for the same joint.
sealed class UnityMotionPathIndex(Func<string,uint> hash) {
 public Dictionary<uint,HashSet<string>> Hashes {get;}=new();
 public Dictionary<string,HashSet<string>> Paths {get;}=new(StringComparer.Ordinal);
 readonly HashSet<string> articulated=new(StringComparer.Ordinal);
 public int SourceBoneCount {get;private set;}
 public void MarkArticulated(string identity)=>articulated.Add(identity);
 public void AddSkinRig(IEnumerable<IReadOnlyList<string>> boneAncestors){
  var chains=boneAncestors.Where(c=>c.Count>0).ToArray();
  SourceBoneCount=chains.Length;
  var ancestors=chains.Select(c=>c.ToHashSet(StringComparer.Ordinal)).ToArray();
  foreach(var chain in chains)if(ancestors.Any(a=>!a.Contains(chain[0])))MarkArticulated(chain[0]);
 }
 public bool ArticulatedHash(uint key)=>key!=0&&Hashes.TryGetValue(key,out var targets)&&targets.Count==1&&articulated.Contains(targets.Single());
 public bool ArticulatedPath(string path)=>path.Length>0&&Paths.TryGetValue(path,out var targets)&&targets.Count==1&&articulated.Contains(targets.Single());
 public void Add(string path,string identity){var suffix=path;while(!string.IsNullOrEmpty(suffix)){if(!Paths.TryGetValue(suffix,out var targets))Paths[suffix]=targets=new();targets.Add(identity);var key=hash(suffix);if(!Hashes.TryGetValue(key,out var names))Hashes[key]=names=new();names.Add(identity);int slash=suffix.IndexOf('/');if(slash<0)break;suffix=suffix[(slash+1)..];}}
 public void AddAvatar(string path,string avatar){var suffix=path;while(true){if(Paths.TryGetValue(suffix,out var matches)){if(matches.Count==1)Add(path,matches.Single());return;}int slash=suffix.IndexOf('/');if(slash<0)break;suffix=suffix[(slash+1)..];if(!suffix.Contains('/')&&path.Contains('/'))break;}Add(path,"avatar:"+avatar+":"+path);}
 public bool UniqueHash(uint key)=>key==0||Hashes.TryGetValue(key,out var targets)&&targets.Count==1;
 public bool UniquePath(string path)=>path.Length==0||Paths.TryGetValue(path,out var targets)&&targets.Count==1;
}
