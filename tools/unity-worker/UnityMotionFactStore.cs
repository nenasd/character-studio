using System.Text.Json;
using System.Security.Cryptography;
using System.Text;
record UnityMotionStamp(string Source,long Length,long Ticks,long Offset,string Cab,string Parser) {
 public static UnityMotionStamp Capture(string source,long offset,string cab,string parser){var info=new FileInfo(source);return new(Path.GetFullPath(source),info.Length,info.LastWriteTimeUtc.Ticks,offset,cab,parser);}
 public bool Current(){try{var info=new FileInfo(Source);return info.Exists&&info.Length==Length&&info.LastWriteTimeUtc.Ticks==Ticks;}catch(IOException){return false;}}
}
record UnityMotionFactSnapshot(int Schema,UnityMotionStamp Stamp,int ExpectedClips,UnityMotionFact[] Clips);
sealed class UnityMotionFactStore(string directory) {
 const int Schema=1;public const long MaxBytes=16L*1024*1024;
 static readonly JsonSerializerOptions Json=new(){PropertyNamingPolicy=JsonNamingPolicy.CamelCase,RespectRequiredConstructorParameters=true};
 string FileName(UnityMotionStamp stamp)=>Path.Combine(directory,Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(JsonSerializer.Serialize(stamp,Json))))+".json");
 public UnityMotionFact[]? Read(UnityMotionStamp stamp){
  try{if(!stamp.Current())return null;var file=FileName(stamp);if(!File.Exists(file)||new FileInfo(file).Length>MaxBytes)return null;var value=JsonSerializer.Deserialize<UnityMotionFactSnapshot>(File.ReadAllText(file),Json);
   if(value?.Schema!=Schema||value.Stamp!=stamp||value.Clips==null||value.ExpectedClips<0||value.ExpectedClips!=value.Clips.Length||value.Clips.Any(c=>c==null||!c.Valid())||value.Clips.Select(c=>c.Source).Distinct().Count()!=value.Clips.Length)return null;
   return stamp.Current()?value.Clips:null;
  }catch(Exception e)when(e is IOException or UnauthorizedAccessException or JsonException or NotSupportedException){return null;}
 }
 public bool Write(UnityMotionStamp stamp,int expectedClips,UnityMotionFact[] clips){
  if(expectedClips!=clips.Length||clips.Any(c=>!c.Valid())||clips.Select(c=>c.Source).Distinct().Count()!=clips.Length||!stamp.Current())return false;
  long estimate=512L+6L*(stamp.Source.Length+stamp.Cab.Length+stamp.Parser.Length);foreach(var clip in clips){estimate+=256L+6L*clip.Name.Length+80L*clip.Bindings.Length+clip.CurvePaths.Sum(p=>8L+6L*p.Length);if(estimate>MaxBytes)return false;}
  string? temporary=null;try{var text=JsonSerializer.Serialize(new UnityMotionFactSnapshot(Schema,stamp,expectedClips,clips),Json);if(Encoding.UTF8.GetByteCount(text)>MaxBytes)return false;Directory.CreateDirectory(directory);var file=FileName(stamp);temporary=file+"."+Guid.NewGuid().ToString("N")+".tmp";File.WriteAllText(temporary,text);if(!stamp.Current())return false;File.Move(temporary,file,true);temporary=null;return true;
  }catch(Exception e)when(e is IOException or UnauthorizedAccessException){return false;}finally{if(temporary!=null)try{File.Delete(temporary);}catch(Exception e)when(e is IOException or UnauthorizedAccessException){}}
 }
}
