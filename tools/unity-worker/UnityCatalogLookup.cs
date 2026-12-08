using System.Runtime.CompilerServices;
// Scoped to the immutable catalog object. Weak ownership releases old catalogs.
sealed class UnityCatalogLookup {
 static readonly ConditionalWeakTable<UnitySourceCatalog,UnityCatalogLookup> Cache=new();
 public static int Created{get;private set;}
 public static UnityCatalogLookup For(UnitySourceCatalog catalog)=>Cache.GetValue(catalog,c=>new(c));
 public Dictionary<string,UnityCabReference[]> Cabs{get;}
 public Dictionary<string,UnityCabReference[]> DistinctCabs{get;}
 readonly Dictionary<string,OrderedInput[]> inputs;
 sealed record OrderedInput(UnitySourceInput Value,int Order);
 UnityCatalogLookup(UnitySourceCatalog catalog){
  Cabs=SourceLookup.Candidates(catalog.Cabs,c=>c.Name,StringComparer.OrdinalIgnoreCase);
  DistinctCabs=Cabs.ToDictionary(p=>p.Key,p=>p.Value.Distinct().ToArray(),StringComparer.OrdinalIgnoreCase);
  inputs=SourceLookup.Candidates(catalog.Inputs.Select((input,i)=>new OrderedInput(input,i)),i=>i.Value.Path,StringComparer.OrdinalIgnoreCase);Created++;
 }
 public bool ContainsInput(string path)=>inputs.ContainsKey(path);
 public UnitySourceInput[] SelectOffsets(Dictionary<string,HashSet<long>> offsets){
  // Restore original input and segment order, including repeated physical paths.
  return offsets.Keys.Where(inputs.ContainsKey).SelectMany(path=>inputs[path]).OrderBy(i=>i.Order)
   .Select(i=>i.Value with{Segments=i.Value.Segments.Where(s=>offsets[i.Value.Path].Contains(s.Offset)).ToArray()}).ToArray();
 }
}
