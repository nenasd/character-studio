using System.Collections;
using System.Security.Cryptography;
using System.Text.Json;
using AssetStudio;

if(args.Length<2||args.Length>3)throw new Exception("Usage: input-failures-json output-directory [metadata]");
bool metadataOnly=args.Length==3;
string output=Path.GetFullPath(args[1]);Directory.CreateDirectory(output);
var source=JsonDocument.Parse(File.ReadAllText(args[0])).RootElement;
var failures=source.GetProperty("sourceFailures");var reports=new List<object>();var json=new JsonSerializerOptions{WriteIndented=true,IncludeFields=true,NumberHandling=System.Text.Json.Serialization.JsonNumberHandling.AllowNamedFloatingPointLiterals};
Logger.Default=new AuditLogger();
foreach(var failure in failures.EnumerateArray()) {
    string path=failure.GetProperty("source").GetString()!,name=Path.GetFileName(path),dir=Path.Combine(output,name);Directory.CreateDirectory(dir);
    var manager=new AssetsManager();using var reader=new FileReader(path);var bundle=new BundleFile(reader,manager.Options.BundleOptions);
    var files=new List<object>();
    foreach(var entry in bundle.fileList) {
        entry.stream.Position=0;byte[] data=new byte[entry.stream.Length];entry.stream.ReadExactly(data);using var inner=new FileReader(Path.Combine(dir,entry.fileName),new MemoryStream(data));
        if(inner.FileType!=FileType.AssetsFile){files.Add(new{name=entry.fileName,kind=inner.FileType.ToString(),bytes=inner.BaseStream.Length});continue;}
        // This constructor reads serialized FORMAT metadata before the application's version gate.
        var file=new SerializedFile(inner,manager);var objects=new List<object>();
        foreach(var info in file.m_Objects){
            var objectReader=new ObjectReader(inner,file,info);object? tree=null;string? error=null;long consumed=0;
            var sourceTree=info.serializedType?.m_Type;
            var byteCharNodes=sourceTree?.m_Nodes.Count(n=>n.m_Type=="char"&&n.m_ByteSize==1)??0;
            try{if(!metadataOnly&&sourceTree?.m_Nodes.Count>0){
                // AssetStudio's helper treats char as UTF-16 even when the ORIGINAL
                // C++ schema explicitly says one byte. Correct only that analysis view.
                var schema=byteCharNodes==0?sourceTree:new TypeTree{m_Nodes=sourceTree.m_Nodes.Select(n=>new TypeTreeNode{m_Type=n.m_Type=="char"&&n.m_ByteSize==1?"UInt8":n.m_Type,m_Name=n.m_Name,m_Level=n.m_Level,m_ByteSize=n.m_ByteSize,m_Index=n.m_Index,m_Version=n.m_Version,m_TypeFlags=n.m_TypeFlags,m_MetaFlag=n.m_MetaFlag}).ToList()};
                tree=TypeTreeHelper.ReadType(schema,objectReader);consumed=objectReader.Position-objectReader.byteStart;
            }}
            catch(Exception e){error=e.GetType().Name+": "+e.Message;}
            var row=new{pathId=info.m_PathID.ToString(),classId=info.classID,type=((ClassIDType)info.classID).ToString(),offset=info.byteStart,bytes=info.byteSize,schemaNodes=info.serializedType?.m_Type?.m_Nodes.Count??0,byteCharNodes,consumed,exact=tree!=null&&consumed==info.byteSize,error,tree};objects.Add(row);
        }
        string objectFile=Path.Combine(dir,entry.fileName+".objects.json");File.WriteAllText(objectFile,JsonSerializer.Serialize(objects,json));
        files.Add(new{name=entry.fileName,kind="SerializedFile",bytes=inner.BaseStream.Length,serializedFormat=(int)file.header.m_Version,serializedVersion=file.version.ToString(),platform=file.m_TargetPlatform.ToString(),metadataBytes=file.header.m_MetadataSize,dataOffset=file.header.m_DataOffset,types=file.m_Types.Select(t=>new{classId=t.classID,name=((ClassIDType)t.classID).ToString(),schemaNodes=t.m_Type?.m_Nodes.Count??0}),objectCount=file.m_Objects.Count,classes=file.m_Objects.GroupBy(i=>i.classID).ToDictionary(g=>((ClassIDType)g.Key).ToString(),g=>g.Count()),externals=file.m_Externals.Select(e=>new{e.pathName,e.fileName,e.type,guid=e.guid.ToString()}),objectsFile=objectFile});
    }
    reports.Add(new{source=path,bytes=new FileInfo(path).Length,sha256=Convert.ToHexString(SHA256.HashData(File.ReadAllBytes(path))).ToLowerInvariant(),bundleVersion=bundle.m_Header.version,engineVersion=bundle.m_Header.unityVersion,engineRevision=bundle.m_Header.unityRevision.ToString(),files});
    Console.WriteLine(JsonSerializer.Serialize(new{file=name,entries=files.Count}));
}
File.WriteAllText(Path.Combine(output,"inventory.json"),JsonSerializer.Serialize(reports,json));
sealed class AuditLogger:ILogger{public void Log(LoggerEvent type,string message,bool ignoreLevel=false){if(type is LoggerEvent.Error or LoggerEvent.Warning)Console.Error.WriteLine(message);}}
