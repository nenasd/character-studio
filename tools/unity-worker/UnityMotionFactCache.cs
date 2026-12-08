using AssetStudio;
using System.Security.Cryptography;
using System.Text;
sealed class UnityMotionFactCache {
 readonly UnityMotionFactStore store=new(Path.Combine(AppContext.BaseDirectory,"motion-bindings"));
 static string Parser=>"unity-bindings-1|"+UnitySourceFormats.Version+"|"+typeof(AnimationClip).Module.ModuleVersionId;
 readonly Dictionary<string,(long Length,long Ticks)> before=new(StringComparer.OrdinalIgnoreCase);
 readonly Dictionary<SerializedFile,UnityMotionStamp> loaded=new();
 public UnityMotionFactCache(IEnumerable<UnitySourceInput> inputs){foreach(var input in inputs){var info=new FileInfo(input.Path);before[input.Path]=(info.Length,info.LastWriteTimeUtc.Ticks);}}
 public void Loaded(SerializedFile file,UnitySourceInput input,UnitySourceSegment segment){
  if(!before.TryGetValue(input.Path,out var stamp))return;
  var player=UnitySourceLoader.SourceOf(file)?.PlayerVersion;
  loaded[file]=new UnityMotionStamp(Path.GetFullPath(input.Path),stamp.Length,stamp.Ticks,segment.Offset,Path.GetFileName(file.fileName.Replace('\\','/')),Parser+player?.CacheSuffix);
 }
 public int Save(){using var process=System.Diagnostics.Process.GetCurrentProcess();if(WorkerMemoryPolicy.Limit-process.PrivateMemorySize64<128L*1024*1024)return 0;
 int saved=0;foreach(var (file,stamp)in loaded){
  int expected=file.m_Objects.Count(o=>o.classID==(int)ClassIDType.AnimationClip);if(expected==0)continue;
  if(store.Read(stamp)!=null)continue;
  var parsed=file.Objects.OfType<AnimationClip>();if(parsed.Count()!=expected)continue;
  long estimate=512L+6L*(stamp.Source.Length+stamp.Cab.Length+stamp.Parser.Length);
  foreach(var clip in parsed){estimate+=256L+6L*clip.m_Name.Length+80L*(clip.m_ClipBindingConstant?.genericBindings.Count??0);foreach(var path in clip.m_RotationCurves.Select(c=>c.path).Concat(clip.m_EulerCurves.Select(c=>c.path)).Concat(clip.m_PositionCurves.Select(c=>c.path)).Concat(clip.m_ScaleCurves.Select(c=>c.path)))estimate+=8L+6L*path.Length;if(estimate>UnityMotionFactStore.MaxBytes)break;}
  // This bounds only the optional metadata cache, never the source/clip search.
  if(estimate>UnityMotionFactStore.MaxBytes)continue;
  var clips=file.Objects.OfType<AnimationClip>().Select(Fact).ToArray();if(store.Write(stamp,expected,clips))saved++;
 }return saved;}
 public static UnityMotionFact Fact(AnimationClip clip){
  var id=Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(clip.assetsFile.fullName+"|"+clip.m_PathID.ToString(System.Globalization.CultureInfo.InvariantCulture)))).ToLowerInvariant();
  return new("unity:"+id,clip.m_Name,clip.m_ClipBindingConstant?.genericBindings.Select(b=>new UnityMotionBinding(b.path,(int)b.typeID,b.attribute)).ToArray()??[],clip.m_RotationCurves.Select(c=>c.path).Concat(clip.m_EulerCurves.Select(c=>c.path)).Concat(clip.m_PositionCurves.Select(c=>c.path)).Concat(clip.m_ScaleCurves.Select(c=>c.path)).ToArray());
 }
 public object Plan(UnitySourceCatalog catalog,string[] candidates,UnityMotionPathIndex index,HashSet<string> referenced){
  var byName=UnityCatalogLookup.For(catalog).Cabs;
  var strippedSources=catalog.Inputs.Where(i=>i.Segments.Any(s=>s.VersionStripped)).GroupBy(i=>i.Path,StringComparer.OrdinalIgnoreCase)
      .ToDictionary(group=>group.Key,group=>(Input:group.First(),Offsets:group.SelectMany(i=>i.Segments.Where(s=>s.VersionStripped).Select(s=>s.Offset)).ToHashSet()),StringComparer.OrdinalIgnoreCase);
  var playerSuffixes=new Dictionary<string,string?>(StringComparer.OrdinalIgnoreCase);
  var stamps=new Dictionary<string,(long Length,long Ticks)>(StringComparer.OrdinalIgnoreCase);var selected=new List<string>();int known=0,unknown=0,skipped=0;
  foreach(var name in candidates){
   UnityMotionFact[]? facts=null;
   if(byName.TryGetValue(name,out var refs)&&refs.Length==1){var source=refs[0];try{
    if(!stamps.TryGetValue(source.Source,out var info)){var file=new FileInfo(source.Source);info=(file.Length,file.LastWriteTimeUtc.Ticks);stamps[source.Source]=info;}
    string? playerSuffix=null;
    if(strippedSources.TryGetValue(source.Source,out var stripped)&&stripped.Offsets.Contains(source.Offset)){
     if(!playerSuffixes.TryGetValue(source.Source,out playerSuffix)){
      playerSuffixes[source.Source]=playerSuffix=UnityPlayerVersion.Find(stripped.Input)?.CacheSuffix;
     }
    }
    facts=store.Read(new UnityMotionStamp(Path.GetFullPath(source.Source),info.Length,info.Ticks,source.Offset,source.Name,Parser+playerSuffix));
    if(source.HasClips&&facts?.Length==0)facts=null;
   }catch(Exception e)when(e is IOException or UnauthorizedAccessException){} }
   // Missing, stale, incomplete or unknown facts always take the original loader path.
   if(facts==null){unknown++;selected.Add(name);continue;}known++;
   if(facts.Any(c=>referenced.Contains(c.Source)||c.Compatible(index)))selected.Add(name);else skipped++;
  }
  return new{schemaVersion=1,mode="source-binding-facts",cabs=selected,total=candidates.Length,cached=known,unknown,skipped,completeForAllGameAnimations=false};
 }
}
