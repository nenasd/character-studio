using CUE4Parse.FileProvider.Objects;

interface IMotionPackageFiles { GameFile MotionFile(string path); }
// Input enumeration is the provider's existing highest-priority-first view.
// This stores file metadata only, never deserialized packages or animation bodies.
sealed class PackageReadIndex {
 readonly Dictionary<string,GameFile> visible;
 public int Count=>visible.Count;
 public PackageReadIndex(IEnumerable<KeyValuePair<string,GameFile>> ordered,StringComparer comparer) {
  visible=SourceLookup.FirstVisible(ordered,comparer);
 }
 public GameFile? Find(string path)=>visible.GetValueOrDefault(path);
 public (GameFile? Uexp,GameFile? Ubulk,GameFile? Uptnl) Payloads(string stem,IReadOnlyDictionary<string,GameFile>? sameArchive) {
  GameFile? Pick(string suffix) {if(sameArchive?.TryGetValue(stem+suffix,out var own)==true)return own;return Find(stem+suffix);}
  // Preserve upstream FindPayloads: uexp/ubulk prefer the source archive;
  // uptnl uses the global winning entry.
  return(Pick(".uexp"),Pick(".ubulk"),Find(stem+".uptnl"));
 }
}
