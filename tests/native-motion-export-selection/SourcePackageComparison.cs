using System.Text;
using System.Text.Json;
using System.Security.Cryptography;
using CUE4Parse.UE4.Versions;
using CUE4Parse.UE4.Objects.Core.Misc;
using CUE4Parse.UE4.Objects.Core.Math;
using CUE4Parse.UE4.Assets.Exports.Animation;
using CUE4Parse.Encryption.Aes;
using CUE4Parse.MappingsProvider.Usmap;
using CUE4Parse_Conversion.Animations;
static class SourcePackageComparison {
 public static void Run(string requestPath,string[] sources){
  using var request=JsonDocument.Parse(File.ReadAllText(requestPath));var req=request.RootElement;
  var version=req.GetProperty("version").GetString()!;
  using var provider=new DiagnosticFileProvider(req.GetProperty("root").GetString()!,new VersionContainer(Enum.Parse<EGame>(version)));
  provider.Initialize();provider.Mount();
  if(req.TryGetProperty("mappingFile",out var mapping)&&mapping.ValueKind==JsonValueKind.String)provider.MappingsContainer=new FileUsmapTypeMappingsProvider(mapping.GetString()!);
  if(req.TryGetProperty("keyFile",out var keyFile)&&keyFile.ValueKind==JsonValueKind.String){using var keys=JsonDocument.Parse(File.ReadAllText(keyFile.GetString()!));foreach(var key in keys.RootElement.EnumerateArray())provider.SubmitKey(new FGuid(key.GetProperty("guid").GetString()!),new FAesKey(key.GetProperty("key").GetString()!));}
  provider.PostMount();var rows=new List<object>();
  foreach(var source in sources){
   var before=MotionPackageExports.Sequences(provider.LoadPackage(source)).ToArray();var original=before.Select(Digest).ToArray();
   var audit=new MotionPackageExports.Audit();string[] indexed;int files;
   using(provider.BeginIndexedReads()){files=provider.IndexedReadCount;indexed=MotionPackageExports.Sequences(provider,source,audit).Select(Digest).ToArray();}
   if(original.Length==0||!original.SequenceEqual(indexed))throw new Exception("Decoded source data changed: "+source);
   if(provider.IndexedReadCount!=0)throw new Exception("Read scope retained after disposal");
   rows.Add(new{source,clips=original.Length,digests=original,indexedFiles=files,scopedIndexReleased=true});
  }
  Console.WriteLine(JsonSerializer.Serialize(new{status="passed",version,policy="normal payload loader versus indexed/header loader; all decoded frame transforms compared",packages=rows}));
 }
 static string Digest(UAnimSequence animation){
  using var hash=IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
  void Text(string s){var bytes=Encoding.UTF8.GetBytes(s);hash.AppendData(BitConverter.GetBytes(bytes.Length));hash.AppendData(bytes);}
  void Float(float f)=>hash.AppendData(BitConverter.GetBytes(f));
  Text(animation.GetPathName());var set=animation.ConvertAnims();
  foreach(var sequence in set.Sequences){Text(sequence.Name);Float(sequence.NumFrames);Float(sequence.FramesPerSecond);Float(set.Skeleton.BoneCount);
   for(int b=0;b<set.Skeleton.BoneCount;b++){Text(set.Skeleton.ReferenceSkeleton.FinalRefBoneInfo[b].Name.Text);var bind=set.Skeleton.ReferenceSkeleton.FinalRefBonePose[b];
    for(int f=0;f<sequence.NumFrames;f++){FQuat q=bind.Rotation;FVector p=bind.Translation;FVector scale=bind.Scale3D;sequence.Tracks[b].GetBoneTransform(f,sequence.NumFrames,ref q,ref p,ref scale);Float(q.X);Float(q.Y);Float(q.Z);Float(q.W);Float(p.X);Float(p.Y);Float(p.Z);Float(scale.X);Float(scale.Y);Float(scale.Z);}
   }
  }
  return Convert.ToHexString(hash.GetHashAndReset());
 }
}
