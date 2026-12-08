using System.Buffers.Binary;
using System.Security.Cryptography;
using System.Text;
using AssetStudio;

var checks = new List<string>();
void Check(bool value,string label) { if(!value)throw new Exception(label); checks.Add(label); }
byte[] Bundle(int payload=0,string revision="2019.4.29f1") {
    // Fully parseable empty directory, with optional unreferenced block payload.
    byte[] bytes=new byte[72+payload]; "UnityFS\0"u8.CopyTo(bytes); BinaryPrimitives.WriteUInt32BigEndian(bytes.AsSpan(8),7);
    var version=Encoding.ASCII.GetBytes("5.x.x\0"+revision+"\0");version.CopyTo(bytes.AsSpan(12));int fields=12+version.Length;
    BinaryPrimitives.WriteUInt32BigEndian(bytes.AsSpan(fields+8),24);BinaryPrimitives.WriteUInt32BigEndian(bytes.AsSpan(fields+12),24);BinaryPrimitives.WriteUInt32BigEndian(bytes.AsSpan(fields+16),64);
    // Header alignment reaches 64, so block-info actually belongs at 64.
    Array.Resize(ref bytes,88+payload); BinaryPrimitives.WriteInt64BigEndian(bytes.AsSpan(fields),bytes.Length); return bytes;
}
byte[] Encode(byte[] plain, byte seed) { var bytes=plain.ToArray();for(int i=0;i<Math.Min(bytes.Length,0x8000);i++)bytes[i]^=(byte)(seed+(i%16)*13);return bytes; }
var root=Path.Combine(Path.GetTempPath(),"studio-formats-"+Guid.NewGuid());Directory.CreateDirectory(root);
try {
    var registry=new UnitySourceFormats(); var plain=Bundle(40000);var encoded=Encode(plain,17);
    var plainSegments=registry.Probe(new MemoryStream(plain));Check(plainSegments.Length==1&&plainSegments[0].Key==null,"Plain UnityFS keeps its standard route");
    var stripped=Bundle(revision:"0.0.0");
    var mixed=registry.Probe(new MemoryStream(stripped.Concat(plain).ToArray()));
    Check(mixed.Length==2&&mixed[0].VersionStripped&&!mixed[1].VersionStripped,"Only the explicit stripped UnityFS segment can use the player version");
    Check(UnityPlayerVersion.Find(new(Path.Combine(root,"Example_Data","bundle"),[mixed[0]]))==null,"Missing player evidence leaves the stripped bundle without a version hint");
    Check(!new XorPrefixUnityFsFormat().TryProbe(Encode(stripped,17),stripped.Length,out _),"Missing version does not weaken XOR format evidence");
    var segments=registry.Probe(new MemoryStream(encoded));Check(segments.Length==1&&segments[0].Format=="unityfs-xor16-prefix32k-v1","Content selects registered algorithm");
    string file=Path.Combine(root,"arbitrary-name.unknown");File.WriteAllBytes(file,encoded);var original=SHA256.HashData(encoded);
    using(var restored=new UnitySourceStream(file,segments[0])) {
        byte[] roundtrip=new byte[plain.Length];restored.ReadExactly(roundtrip);Check(roundtrip.SequenceEqual(plain),"Restored bytes equal original including untouched suffix");
        restored.Seek(0x7ff8,SeekOrigin.Begin);byte[] crossing=new byte[24];restored.ReadExactly(crossing);Check(crossing.SequenceEqual(plain.AsSpan(0x7ff8,24).ToArray()),"Random seek across restoration prefix boundary");
        restored.Seek(-3,SeekOrigin.End);byte[] tail=new byte[8];Check(restored.Read(tail)==3&&restored.Read(tail)==0,"Segment reads stop exactly at end");
        try{restored.Seek(1,SeekOrigin.End);Check(false,"Out of bounds rejected");}catch(IOException){Check(true,"Out of bounds rejected");}
    }
    Check(SHA256.HashData(File.ReadAllBytes(file)).SequenceEqual(original),"Restoration leaves source untouched");
    var discovered=registry.Discover(root);Check(discovered.Count==1&&registry.Evidence.Count==1,"No filename, extension or game-path prerequisite");
    var second=Bundle();var concat=encoded.Concat(Encode(second,93)).Concat(second).ToArray();var parts=registry.Probe(new MemoryStream(concat));Check(parts.Length==3&&parts[1].Offset==plain.Length&&parts[2].Key==null,"Concatenated independent keys and plain segment retained");
    File.WriteAllBytes(file,concat);using(var stream=new UnitySourceStream(file,parts[1])){byte[] result=new byte[second.Length];stream.ReadExactly(result);Check(result.SequenceEqual(second),"Segment restoration uses local offsets");}
    Check(registry.Probe(new MemoryStream(RandomNumberGenerator.GetBytes(256))).Length==0,"Random bytes do not match known plaintext alone");
    var wrong=plain.ToArray();wrong[18]=(byte)'Q';Check(!new XorPrefixUnityFsFormat().TryProbe(Encode(wrong,17),wrong.Length,out _),"Invalid independent version rejected");
    wrong=plain.ToArray();BinaryPrimitives.WriteInt64BigEndian(wrong.AsSpan(30),plain.Length+1);Check(!new XorPrefixUnityFsFormat().TryProbe(Encode(wrong,17),wrong.Length,out _),"Out-of-file length rejected");
    wrong=plain.ToArray();BinaryPrimitives.WriteUInt32BigEndian(wrong.AsSpan(38),uint.MaxValue);Check(!new XorPrefixUnityFsFormat().TryProbe(Encode(wrong,17),wrong.Length,out _),"Invalid block-info bounds rejected");
    try{registry.Probe(new MemoryStream(encoded.Concat(new byte[80]).ToArray()));Check(false,"Bad concatenated remainder rejected");}catch(InvalidDataException){Check(true,"Bad concatenated remainder rejected");}
    try{new UnitySourceFormats(new XorPrefixUnityFsFormat(),new XorPrefixUnityFsFormat()).Probe(new MemoryStream(encoded));Check(false,"Ambiguous candidate algorithms rejected");}catch(InvalidDataException){Check(true,"Ambiguous candidate algorithms rejected");}
    Check(registry.Probe(new MemoryStream(plain.Concat(new byte[80]).ToArray())).Single().Format=="native","Plain custom trailers remain the original parser's responsibility");
    var minimal=Encode(Bundle(),72);File.WriteAllBytes(file,minimal);var input=new UnitySourceFormats().Discover(file).Single();var log=new TestLogger();Logger.Default=log;var manager=new AssetsManager();
    try {UnitySourceLoader.Load(manager,[input]);Check(log.Errors.Count==0,"Restored stream passes pinned native bundle parser");}finally{UnitySourceLoader.Clear(manager);}
    File.WriteAllBytes(file,Bundle());input=new UnitySourceFormats().Discover(file).Single();manager=new AssetsManager();try{UnitySourceLoader.Load(manager,[input]);Check(log.Errors.Count==0,"Stream bridge also accepts standard bundle");}finally{UnitySourceLoader.Clear(manager);}
    var catalogFile=Path.Combine(root,"catalog.json");var options=new System.Text.Json.JsonSerializerOptions{PropertyNamingPolicy=System.Text.Json.JsonNamingPolicy.CamelCase};
    var catalog=new UnitySourceCatalog(root,"test",UnitySourceFormats.Version,[new(file,[new(0,100,"unityfs"),new(100,100,"unityfs"),new(200,100,"unityfs")])],[new("A",file,["B"],0),new("B",file,["A"],100),new("C",file,[],200,true)],[]);
    File.WriteAllText(catalogFile,System.Text.Json.JsonSerializer.Serialize(catalog,options));
    var resolved=UnitySourceInventory.Resolve(catalogFile,root,"test",file,"A",false);Check(resolved.Single().Segments.Select(s=>s.Offset).SequenceEqual(new long[]{0,100}),"Dependency closure includes required segments and handles cycles");
    Check(UnitySourceInventory.Resolve(catalogFile,root,"test",file,"A",true).Single().Segments.Length==3,"Requested compatible clip segments remain available without a count cap");
    try{UnitySourceInventory.Resolve(catalogFile,root,"changed",file,"A",false);Check(false,"Stale source catalog rejected");}catch(InvalidDataException){Check(true,"Stale source catalog rejected");}
    catalog=catalog with{Cabs=[new("A",file,["missing"],0)]};File.WriteAllText(catalogFile,System.Text.Json.JsonSerializer.Serialize(catalog,options));
    try{UnitySourceInventory.Resolve(catalogFile,root,"test",file,"A",false);Check(false,"Missing dependency rejected");}catch(InvalidDataException){Check(true,"Missing dependency rejected");}
    var bytes=new byte[512];void U(int offset,uint value)=>BinaryPrimitives.WriteUInt32LittleEndian(bytes.AsSpan(offset),value);
    uint S(int offset,string value){var text=Encoding.UTF8.GetBytes(value);U(offset-4,(uint)text.Length);text.CopyTo(bytes.AsSpan(offset));return(uint)offset;}
    string assetPath="Assets/Arbitrary/opaque.mesh",address=UnityAddressableCatalog.Keys(assetPath)[1].Key;
    U(0,0x0de38942);U(4,1);U(8,32);U(28,8);U(32,48);U(36,64);U(48,80);U(52,96);U(60,4);U(64,112);U(84,S(160,"System.String"));U(96,S(200,address));U(116,S(300,"opaque-guid"));
    var aliases=new UnityAddressableCatalog(bytes).Resolve(new[]{assetPath},"synthetic.bin");Check(aliases.Length==1&&aliases[0].InternalId=="opaque-guid"&&aliases[0].Rule=="md5-utf16le-hyphenated-whole-original-path","Original full path derives an address which resolves through a real catalog location");
    Check(new UnityAddressableCatalog(bytes).Resolve(new[]{"Assets/Other/opaque.mesh"},"synthetic.bin").Length==0,"Same basename in another original directory cannot match");
    foreach(uint catalogVersion in new uint[]{2,3}){var versioned=bytes.ToArray();BinaryPrimitives.WriteUInt32LittleEndian(versioned.AsSpan(4),catalogVersion);Check(new UnityAddressableCatalog(versioned).Resolve(new[]{assetPath},"versioned.bin").Single().InternalId=="opaque-guid","Explicit catalog version "+catalogVersion+" retains location identity");}
    var cycle=new byte[128];BinaryPrimitives.WriteUInt32LittleEndian(cycle,0x0de38942);BinaryPrimitives.WriteUInt32LittleEndian(cycle.AsSpan(4),1);BinaryPrimitives.WriteUInt32LittleEndian(cycle.AsSpan(64),uint.MaxValue);BinaryPrimitives.WriteUInt32LittleEndian(cycle.AsSpan(68),64);try{new UnityAddressableCatalog(cycle).String(0x40000040,'/');Check(false,"Cyclic catalog strings rejected");}catch(InvalidDataException){Check(true,"Cyclic catalog strings rejected");}
    var truncated=bytes[..130];try{new UnityAddressableCatalog(truncated).Resolve(new[]{assetPath},"bad.bin");Check(false,"Truncated catalog rejected");}catch(InvalidDataException){Check(true,"Truncated catalog rejected");}
    var corrupt=bytes.ToArray();BinaryPrimitives.WriteUInt32LittleEndian(corrupt.AsSpan(28),7);try{new UnityAddressableCatalog(corrupt).Resolve(new[]{assetPath},"bad.bin");Check(false,"Unaligned key table rejected");}catch(InvalidDataException){Check(true,"Unaligned key table rejected");}
    var source=(SerializedFile)System.Runtime.CompilerServices.RuntimeHelpers.GetUninitializedObject(typeof(SerializedFile));source.fileName="original.assets";source.fullName="original.assets";source.ObjectsDic=new();source.Objects=new();source.m_Externals=new();
    T Empty<T>()where T:AssetStudio.Object{var obj=(T)System.Runtime.CompilerServices.RuntimeHelpers.GetUninitializedObject(typeof(T));obj.assetsFile=source;return obj;}
    var parent=Empty<GameObject>();parent.m_Name="OpaqueRoot";parent.m_PathID=1;var transform=Empty<Transform>();transform.m_PathID=2;parent.m_Transform=transform;transform.m_Children=new();
    var child=Empty<GameObject>();child.m_Name="arbitrary-part";child.m_PathID=3;var childTransform=Empty<Transform>();childTransform.m_PathID=4;child.m_Transform=childTransform;childTransform.m_Children=new();childTransform.m_GameObject=new PPtr<GameObject>{AssetsFile=source,m_PathID=3};transform.m_Children.Add(new PPtr<Transform>{AssetsFile=source,m_PathID=4});source.ObjectsDic[3]=child;source.ObjectsDic[4]=childTransform;
    var skin=Empty<SkinnedMeshRenderer>();skin.m_PathID=5;skin.m_Mesh=new PPtr<Mesh>{AssetsFile=source};skin.m_Bones=new();child.m_SkinnedMeshRenderer=skin;var component=Empty<MonoBehaviour>();component.m_PathID=6;
    var row=new System.Collections.Hashtable{{"unfamiliar-field-a","arbitrary-part"},{"unfamiliar-field-b",assetPath}};
    var bindings=UnityPathBindings.CollectTable(parent,component,row);Check(bindings.Length==1&&bindings[0].Renderer==skin,"Serialized path table is recognized by structure and exact hierarchy, not script or field names");
    row["unfamiliar-field-a"]="absent-child";Check(UnityPathBindings.CollectTable(parent,component,row).Length==0,"Absent hierarchy target is never guessed");
    row["unfamiliar-field-a"]="arbitrary-part";var alternate=new System.Collections.Hashtable{{"a","arbitrary-part"},{"b","Assets/Other/opaque.mesh"}};
    try{UnityPathBindings.CollectTable(parent,component,new[]{row,alternate});Check(false,"Conflicting mesh path rows rejected");}catch(InvalidDataException){Check(true,"Conflicting mesh path rows rejected");}
    var reused=UnitySourceInventory.ReadCatalog(catalogFile);Check(ReferenceEquals(reused,UnitySourceInventory.ReadCatalog(catalogFile)),"One unchanged catalog snapshot is reused inside the worker");
    Check(ReferenceEquals(UnityCatalogLookup.For(reused),UnityCatalogLookup.For(reused)),"One catalog owns one weakly-held graph lookup");
    string pathA=Path.Combine(root,"first-source"),pathB=Path.Combine(root,"second-source");
    var orderedCatalog=new UnitySourceCatalog(root,"ordered",UnitySourceFormats.Version,[new(pathB,[new(30,10,"unityfs"),new(20,10,"unityfs")]),new(pathA,[new(10,10,"unityfs")]),new(pathB,[new(20,10,"unityfs")])],[new("Root",pathA,["Shared"],10),new("Shared",pathB,[],20)],[]);
    var ordered=UnitySourceInventory.Resolve(orderedCatalog,root,"ordered",pathA,"Root",false);
    Check(ordered.Select(i=>i.Path).SequenceEqual(new[]{pathB,pathA,pathB}) && ordered.SelectMany(i=>i.Segments).Select(i=>i.Offset).SequenceEqual(new long[]{20,10,20}),"Sparse lookup preserves physical input order, segment order and repeated source instances");
    var ambiguous=orderedCatalog with{Cabs=orderedCatalog.Cabs.Concat(new[]{new UnityCabReference("Shared",pathA,[],10)}).ToArray()};
    try{UnitySourceInventory.Resolve(ambiguous,root,"ordered",pathA,"Root",false);Check(false,"Duplicate CAB identities never silently choose a winner");}catch(InvalidDataException e){Check(e.Message.StartsWith("AMBIGUOUS_SOURCE_CAB:"),"Duplicate CAB identities never silently choose a winner");}
    var same=orderedCatalog.Cabs[1];var duplicate=orderedCatalog with{Cabs=orderedCatalog.Cabs.Append(same).ToArray()};
    Check(UnityCatalogLookup.For(duplicate).Cabs["Shared"].Length==2&&UnityCatalogLookup.For(duplicate).DistinctCabs["Shared"].Length==1,"Fact ambiguity and resolver distinctness remain separate policies");
    var first=SourceLookup.FirstVisible(new[]{new KeyValuePair<string,string>("A","newest"),new("a","older")},StringComparer.OrdinalIgnoreCase);
    Check(first["a"]=="newest","Shared lookup preserves explicit archive-priority policy");
    var groups=SourceLookup.Candidates(new[]{"A","a"},x=>x,StringComparer.OrdinalIgnoreCase);
    Check(groups["a"].Length==2,"Shared candidate lookup preserves all ambiguous identities");
    var fileSnapshot=new MetadataFileSnapshot<string>(StringComparer.Ordinal);var metadataFile=Path.Combine(root,"metadata.json");File.WriteAllText(metadataFile,"before");int parses=0;
    string Parse(string name){parses++;return File.ReadAllText(name);}
    Check(fileSnapshot.Read(metadataFile,Parse)=="before"&&fileSnapshot.Read(metadataFile,Parse)=="before"&&parses==1,"Snapshot reuse does not reread the metadata file");
    File.WriteAllText(metadataFile,"changed-and-longer");Check(fileSnapshot.Read(metadataFile,Parse)=="changed-and-longer"&&parses==2,"Changed metadata invalidates the snapshot");
    File.WriteAllText(metadataFile,"another-and-longer");File.SetLastWriteTimeUtc(metadataFile,DateTime.UtcNow.AddSeconds(-10));Check(fileSnapshot.Read(metadataFile,Parse)=="another-and-longer"&&parses==3,"Same-length metadata with a changed timestamp invalidates the snapshot");
    fileSnapshot.Clear();Check(fileSnapshot.Read(metadataFile,Parse)=="another-and-longer"&&parses==4,"Scope clear releases cached metadata");
    File.Delete(metadataFile);try{fileSnapshot.Read(metadataFile,Parse);Check(false,"Deleted metadata cannot return a stale cached snapshot");}catch(IOException){Check(true,"Deleted metadata cannot return a stale cached snapshot");}
    Console.WriteLine(System.Text.Json.JsonSerializer.Serialize(new{status="passed",scope="Synthetic format selection, stream restoration and pinned native bridge; not game model acceptance",checks}));
}finally{Directory.Delete(root,true);}
sealed class TestLogger:ILogger {
    public List<string> Errors=[];
    public void Log(LoggerEvent type,string text,bool ignoreLevel=false){if(type is LoggerEvent.Warning or LoggerEvent.Error)Errors.Add(text);}
}
