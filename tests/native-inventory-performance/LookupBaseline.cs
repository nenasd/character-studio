using System.Text.Json;
static class LookupBaseline {
 public static UnitySourceInput[] Resolve(string file,string root,string? fingerprint,string sourceInput,string cab){
  var catalog=JsonSerializer.Deserialize<UnitySourceCatalog>(File.ReadAllText(file),new JsonSerializerOptions{PropertyNameCaseInsensitive=true})!;
  if(catalog.FormatVersion!=UnitySourceFormats.Version||!string.Equals(Path.GetFullPath(root),catalog.Root,StringComparison.OrdinalIgnoreCase)||fingerprint!=catalog.Fingerprint)throw new InvalidDataException("SOURCE_CATALOG_STALE");
  if(!catalog.Inputs.Any(i=>string.Equals(i.Path,sourceInput,StringComparison.OrdinalIgnoreCase)))throw new InvalidDataException("SOURCE_NOT_INDEXED");
  var byCab=catalog.Cabs.GroupBy(c=>c.Name,StringComparer.OrdinalIgnoreCase).ToDictionary(g=>g.Key,g=>g.Distinct().ToArray(),StringComparer.OrdinalIgnoreCase);
  if(!byCab.TryGetValue(cab,out var selected)||!selected.Any(c=>c.Source.Equals(sourceInput,StringComparison.OrdinalIgnoreCase)))throw new InvalidDataException("SOURCE_CAB_NOT_INDEXED");
  var seen=new HashSet<string>(StringComparer.OrdinalIgnoreCase);var needed=new List<UnityCabReference>();var queue=new Queue<string>(new[]{cab});
  while(queue.TryDequeue(out var name)){if(!seen.Add(name))continue;if(!byCab.TryGetValue(name,out var targets)){if(name.Equals("unity default resources",StringComparison.OrdinalIgnoreCase)||name.Equals("unity_builtin_extra",StringComparison.OrdinalIgnoreCase)||name.Equals("unity editor resources",StringComparison.OrdinalIgnoreCase))continue;throw new InvalidDataException("SOURCE_DEPENDENCY_NOT_INDEXED: "+name);}if(targets.Length!=1)throw new InvalidDataException("AMBIGUOUS_SOURCE_CAB: "+name);var target=targets[0];needed.Add(target);foreach(var dependency in target.Dependencies)queue.Enqueue(dependency);}
  var offsets=needed.GroupBy(c=>c.Source,StringComparer.OrdinalIgnoreCase).ToDictionary(g=>g.Key,g=>g.Select(c=>c.Offset).ToHashSet(),StringComparer.OrdinalIgnoreCase);
  var result=new List<UnitySourceInput>();foreach(var input in catalog.Inputs)if(offsets.TryGetValue(input.Path,out var selectedOffsets))result.Add(input with{Segments=input.Segments.Where(s=>selectedOffsets.Contains(s.Offset)).ToArray()});return result.ToArray();
 }
}
