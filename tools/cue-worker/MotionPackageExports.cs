using CUE4Parse.FileProvider;
using CUE4Parse.UE4.Pak.Objects;
using CUE4Parse.UE4.Readers;
using CUE4Parse.UE4.Assets;
using CUE4Parse.UE4.Assets.Exports;
using CUE4Parse.UE4.Assets.Exports.Animation;
using CUE4Parse.UE4.Objects.UObject;

// Per-export metadata, not package names or game-specific asset classes.
// A package may hold sequences alongside an unrelated primary export.
static class MotionPackageExports {
 public sealed class Audit {
  public long Packages, Exports, SkippedNonSequence, SequenceCandidates, UnknownFallbacks, MetadataFallbacks;
  public long HeaderSkippedPackages, HeaderExaminedExports, HeaderProbeFallbacks;
 }
 // Split PAK packages can reveal all export types without opening their .uexp payload.
 // Other layouts keep the regular loader; header errors also fall back to that loader.
 public static IEnumerable<UAnimSequence> Sequences(IFileProvider provider,string path,Audit audit) {
  var file=provider is IMotionPackageFiles indexed?indexed.MotionFile(path):provider[path];
  if(TrySkipHeader(file,audit))yield break;
  foreach(var sequence in Sequences(provider.LoadPackage(file),audit))yield return sequence;
 }
 static bool TrySkipHeader(CUE4Parse.FileProvider.Objects.GameFile source,Audit audit) {
  if(source is not FPakEntry file)return false;
  try {
   using var header=file.CreateReader();
   // No provider means resolving a custom class cannot accidentally load another payload.
   // Unknown imports therefore cause a conservative full-loader fallback below.
   var metadata=new Package(header,(FArchive?)null,(FArchive?)null,(FArchive?)null,provider:null,useLazySerialization:true);
   if(!CanSkipHeader(metadata,audit))return false;
   audit.HeaderSkippedPackages++;return true;
  } catch(Exception error) when(!WorkerMemoryPolicy.IsPressure(error)) {audit.HeaderProbeFallbacks++;return false;}
 }
 public static bool CanSkipHeader(IPackage package,Audit audit) {
  for(int i=0;i<package.ExportMapLength;i++) {
   audit.HeaderExaminedExports++;
   var type=MappedType(package.ResolvePackageIndex(new FPackageIndex(package,i+1))?.Class,package);
   if(type==null || type==typeof(UObject) || typeof(UAnimSequence).IsAssignableFrom(type))return false;
  }
  return true;
 }
 public static IEnumerable<UAnimSequence> Sequences(IPackage package, Audit? audit=null) {
  if(audit!=null)audit.Packages++;
  for(int i=0;i<package.ExportMapLength;i++) {
   if(audit!=null)audit.Exports++;
   Type? type=null;
   try { type=MappedType(package.ResolvePackageIndex(new FPackageIndex(package,i+1))?.Class,package); }
   catch(Exception error) when(!WorkerMemoryPolicy.IsPressure(error)) { if(audit!=null)audit.MetadataFallbacks++; }
   // UObject is the parser's unknown-class fallback, never negative evidence.
   if(type!=null && type!=typeof(UObject)) {
    if(!typeof(UAnimSequence).IsAssignableFrom(type)) { if(audit!=null)audit.SkippedNonSequence++;continue; }
    if(audit!=null)audit.SequenceCandidates++;
   } else if(audit!=null)audit.UnknownFallbacks++;
   if(package.GetExport(i) is UAnimSequence sequence)yield return sequence;
  }
 }
 static Type? MappedType(ResolvedObject? cls,IPackage package) {
  // Follow the same registry/super/mapping evidence used by parser construction,
  // but do not deserialize export bodies and terminate malformed inheritance cycles.
  var seen=new HashSet<string>(StringComparer.Ordinal);
  string? name=cls?.Name.Text;
  while(!string.IsNullOrEmpty(name)) {
   if(!seen.Add((cls?.Package.Name??package.Name)+":"+(cls?.ExportIndex??-1)+":"+name))return null;
   if(ObjectTypeRegistry.Get(name) is {} type)return type;
   cls=cls?.Super;
   if(cls!=null){name=cls.Name.Text;continue;}
   if(package.Mappings?.Types.TryGetValue(name,out var mapping)!=true || mapping is null || mapping.SuperType==name)return null;
   name=mapping.SuperType;
  }
  return null;
 }
}
