using CUE4Parse.UE4.Assets;
using CUE4Parse.UE4.Assets.Exports;
using CUE4Parse.UE4.Assets.Exports.Animation;
using CUE4Parse.UE4.Objects.UObject;
using CUE4Parse.FileProvider;
using CUE4Parse.MappingsProvider;

if(args.Length>=3 && args[0]=="--compare-source-package"){SourcePackageComparison.Run(args[1],args.Skip(2).ToArray());return;}
if(args.Length>=2 && args[0]=="--probe-headers") {
 using var provider=new DefaultFileProvider(args[1],SearchOption.AllDirectories,true,new CUE4Parse.UE4.Versions.VersionContainer(CUE4Parse.UE4.Versions.EGame.GAME_UE4_25));
 provider.Initialize();provider.Mount();
 if(args.Length>2){using var request=System.Text.Json.JsonDocument.Parse(File.ReadAllText(args[2]));if(request.RootElement.TryGetProperty("keyFile",out var keyFile)&&keyFile.ValueKind==System.Text.Json.JsonValueKind.String){using var keys=System.Text.Json.JsonDocument.Parse(File.ReadAllText(keyFile.GetString()!));foreach(var key in keys.RootElement.EnumerateArray())provider.SubmitKey(new CUE4Parse.UE4.Objects.Core.Misc.FGuid(key.GetProperty("guid").GetString()!),new CUE4Parse.Encryption.Aes.FAesKey(key.GetProperty("key").GetString()!));}}
 provider.PostMount();
 foreach(var path in new[]{"X/Content/GameData/TemplateGameData/VacuityShow.uasset","X/Content/XHUI/BP/Common/Btn/Btn_03_Normal.uasset"}) {
  var timer=System.Diagnostics.Stopwatch.StartNew();var file=provider[path];
  Console.WriteLine("FILE "+file.GetType().Name+" "+path);
  try {using var header=file.CreateReader();Console.WriteLine("READ "+timer.ElapsedMilliseconds);var metadata=new Package(header,(CUE4Parse.UE4.Readers.FArchive?)null,(CUE4Parse.UE4.Readers.FArchive?)null,(CUE4Parse.UE4.Readers.FArchive?)null,provider:null,useLazySerialization:true);Console.WriteLine("HEADER "+timer.ElapsedMilliseconds+" exports "+metadata.ExportMapLength);for(int i=0;i<Math.Min(metadata.ExportMapLength,8);i++){var cls=metadata.ResolvePackageIndex(new FPackageIndex(metadata,i+1))?.Class;Console.WriteLine("CLASS "+cls?.Name.Text+" "+ObjectTypeRegistry.Get(cls?.Name.Text??"")?.Name);}Console.WriteLine("SKIP "+MotionPackageExports.CanSkipHeader(metadata,new())+" "+timer.ElapsedMilliseconds);}
  catch(Exception error){Console.WriteLine("ERROR "+error.GetType().Name+" "+error.Message);}
 }
 return;
}
void Check(bool value,string name){if(!value)throw new Exception(name);Console.WriteLine("PASS "+name);}
ObjectTypeRegistry.RegisterClass("FixtureDerivedSequence",typeof(FixtureDerivedSequence));
var p=new FixturePackage();
var non=new Meta(p,"DataTable");var seq=new Meta(p,"AnimSequence");var custom=new Meta(p,"FixtureDerivedSequence");
var inherited=new Meta(p,"UnregisteredGameSequence"){Parent=seq};
var unresolved=new Meta(p,"UnregisteredUnknown");var generic=new Meta(p,"Object");
var cycle=new Meta(p,"BrokenClass");cycle.Parent=cycle;
p.Add(non,()=>throw new Exception("Known non-animation body must not be read"));
p.Add(seq,()=>new UAnimSequence());p.Add(custom,()=>new FixtureDerivedSequence());p.Add(inherited,()=>new UAnimSequence());
p.Add(unresolved,()=>new UAnimSequence());p.Add(generic,()=>new UAnimSequence());p.Add(cycle,()=>new UAnimSequence());
p.Add(new BrokenMeta(p),()=>new UAnimSequence());
var audit=new MotionPackageExports.Audit();var result=MotionPackageExports.Sequences(p,audit).ToArray();
Check(result.Length==7,"Mixed package preserves embedded sequences and all unknown fallbacks");
Check(p.Reads[0]==0,"Known non-sequence export is not deserialized");
Check(p.Reads.Skip(1).All(n=>n==1),"Every sequence/unknown body is read exactly once");
Check(result.OfType<FixtureDerivedSequence>().Count()==1,"Registered custom sequence subclass survives");
Check(audit.SequenceCandidates==3,"Unregistered subclass follows structural superclass");
Check(audit.UnknownFallbacks==4,"Unknown, UObject fallback, cyclic metadata and error fall back to decoding");
Check(audit.MetadataFallbacks==1,"Metadata error is recorded without suppressing original decode");
Check(audit.SkippedNonSequence==1 && audit.Exports==8,"Counters cover each export, not whole package rejection");
var pressured=new FixturePackage();pressured.Add(new PressureMeta(pressured),()=>new UAnimSequence());
bool pressureEscaped=false;try{MotionPackageExports.Sequences(pressured).ToArray();}catch(OutOfMemoryException){pressureEscaped=true;}
Check(pressureEscaped && pressured.Reads[0]==0,"Memory pressure propagates to rescheduling instead of being swallowed");
Check(!MotionPackageExports.CanSkipHeader(p,new()),"Mixed package header cannot suppress embedded or unknown sequences");
var plain=new FixturePackage();plain.Add(new Meta(plain,"DataTable"),()=>throw new Exception("payload accessed"));
Check(MotionPackageExports.CanSkipHeader(plain,new()) && plain.Reads[0]==0,"Known-only header can skip payload without reading bodies");
var opaque=new FixturePackage();opaque.Add(new Meta(opaque,"NeverSeenClass"),()=>new UAnimSequence());
Check(!MotionPackageExports.CanSkipHeader(opaque,new()),"Unknown header preserves full loader fallback");
var older=new FileStub("Model.uexp");var newer=new FileStub("Model.uexp");var globalBulk=new FileStub("Model.ubulk");var ownBulk=new FileStub("Model.ubulk");var optional=new FileStub("Model.uptnl");
var index=new PackageReadIndex(new[]{new KeyValuePair<string,CUE4Parse.FileProvider.Objects.GameFile>(newer.Path,newer),new(older.Path,older),new(globalBulk.Path,globalBulk),new(optional.Path,optional)},StringComparer.OrdinalIgnoreCase);
Check(ReferenceEquals(index.Find("MODEL.UEXP"),newer),"Snapshot preserves provider priority and comparer");
var own=new Dictionary<string,CUE4Parse.FileProvider.Objects.GameFile>{{"Model.uexp",older},{"Model.ubulk",ownBulk}};var payload=index.Payloads("Model",own);
Check(ReferenceEquals(payload.Uexp,older) && ReferenceEquals(payload.Ubulk,ownBulk),"Payloads prefer their originating archive over newer global entries");
Check(ReferenceEquals(payload.Uptnl,optional) && index.Payloads("Missing",null).Uexp==null,"Optional and absent payload lookup preserves global semantics");
Check(index.Count==3,"Lookup index does not retain duplicate overwritten file metadata");
Console.WriteLine("16 motion export selection/index checks passed");
class FixtureDerivedSequence:UAnimSequence{}
class Meta(FixturePackage package,string name):ResolvedObject(package){public Meta? Parent;public override FName Name=>new(name);public override ResolvedObject? Super=>Parent;}
class BrokenMeta(FixturePackage package):ResolvedObject(package){public override FName Name=>throw new InvalidDataException("metadata fixture");}
class PressureMeta(FixturePackage package):ResolvedObject(package){public override FName Name=>throw new OutOfMemoryException("pressure fixture");}
class ExportMeta(FixturePackage package,ResolvedObject cls):ResolvedObject(package){public override FName Name=>new("EmbeddedObject");public override ResolvedObject Class=>cls;}
class FixturePackage:IPackage{
 public string Name{get;set;}="Neutral/MixedPackage";public IFileProvider? Provider=>null;public TypeMappings? Mappings=>null;
 public FPackageFileSummary Summary=>null!;public FNameEntrySerialized[] NameMap=>[];public int ImportMapLength=>0;public int ExportMapLength=>exports.Count;
 readonly List<ResolvedObject> exports=[];readonly List<Lazy<UObject>> bodies=[];public readonly List<int> Reads=[];
 public void Add(ResolvedObject cls,Func<UObject> body){int index=bodies.Count;Reads.Add(0);exports.Add(new ExportMeta(this,cls));bodies.Add(new Lazy<UObject>(()=>{Reads[index]++;return body();}));}
 public Lazy<UObject>[] ExportsLazy=>bodies.ToArray();public bool IsFullyLoaded=>true;public bool CanDeserialize=>true;
 public bool HasFlags(EPackageFlags flags)=>false;public int GetExportIndex(string name,StringComparison comparisonType=StringComparison.Ordinal)=>-1;
 public ResolvedObject? ResolvePackageIndex(FPackageIndex? index)=>index!=null && index.Index>0 && index.Index<=exports.Count?exports[index.Index-1]:null;
}

class FileStub(string path):CUE4Parse.FileProvider.Objects.GameFile(path,0){public override bool IsEncrypted=>false;public override CUE4Parse.Compression.CompressionMethod CompressionMethod=>CUE4Parse.Compression.CompressionMethod.None;public override byte[] Read(CUE4Parse.UE4.Assets.Objects.FByteBulkDataHeader? header=null)=>throw new Exception("Body must not be read by index");public override CUE4Parse.UE4.Readers.FArchive CreateReader(CUE4Parse.UE4.Assets.Objects.FByteBulkDataHeader? header=null)=>throw new Exception("Body must not be opened by index");}
