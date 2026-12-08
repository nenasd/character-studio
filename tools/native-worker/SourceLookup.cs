// Engine-neutral metadata policies. Ordering and conflict handling are explicit.
static class SourceLookup {
 public static Dictionary<string,T> FirstVisible<T>(IEnumerable<KeyValuePair<string,T>> ordered,StringComparer comparer) {
  var result=new Dictionary<string,T>(comparer);foreach(var entry in ordered)result.TryAdd(entry.Key,entry.Value);return result;
 }
 public static Dictionary<string,T[]> Candidates<T>(IEnumerable<T> ordered,Func<T,string> key,StringComparer comparer) {
  var groups=new Dictionary<string,List<T>>(comparer);
  foreach(var entry in ordered){var name=key(entry);if(!groups.TryGetValue(name,out var list))groups[name]=list=[];list.Add(entry);}
  return groups.ToDictionary(p=>p.Key,p=>p.Value.ToArray(),comparer);
 }
}
// One metadata snapshot per worker, never a cache of parsed models or source payloads.
sealed class MetadataFileSnapshot<T>(StringComparer comparer) where T:class {
 string? file;long length,ticks;T? value;
 public int Reads{get;private set;}public int Hits{get;private set;}
 public T Read(string path,Func<string,T> parse){
  var full=Path.GetFullPath(path);var before=new FileInfo(full);var size=before.Length;var modified=before.LastWriteTimeUtc.Ticks;
  if(value!=null&&file!=null&&comparer.Equals(full,file)&&size==length&&modified==ticks){Hits++;return value;}
  var next=parse(full);var after=new FileInfo(full);
  if(size!=after.Length||modified!=after.LastWriteTimeUtc.Ticks)throw new IOException("SOURCE_METADATA_CHANGED_DURING_READ");
  file=full;length=size;ticks=modified;value=next;Reads++;return next;
 }
 public void Clear(){file=null;value=null;length=ticks=0;}
}
