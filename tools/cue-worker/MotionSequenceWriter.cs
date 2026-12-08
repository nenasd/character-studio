using System.Text.Json;
// Stream one track at a time; never retain all bone/frame arrays or a whole JSON string.
static class MotionSequenceWriter {
 public static void Write(string file,object header,IEnumerable<object> tracks,JsonSerializerOptions options){
  string temporary=file+"."+Guid.NewGuid().ToString("N")+".tmp";
  try{
   using(var stream=new FileStream(temporary,FileMode.CreateNew,FileAccess.Write,FileShare.None))
   using(var writer=new Utf8JsonWriter(stream,new JsonWriterOptions{Indented=options.WriteIndented,Encoder=options.Encoder})){
    writer.WriteStartObject();foreach(var property in JsonSerializer.SerializeToElement(header,options).EnumerateObject())property.WriteTo(writer);
    writer.WritePropertyName("tracks");writer.WriteStartArray();foreach(var track in tracks)JsonSerializer.Serialize(writer,track,options);writer.WriteEndArray();writer.WriteEndObject();writer.Flush();
   }
   File.Move(temporary,file,true);
  }finally{if(File.Exists(temporary))File.Delete(temporary);}
 }
}
