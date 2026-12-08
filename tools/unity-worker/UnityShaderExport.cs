using System.Security.Cryptography;
using System.Text;
using AssetStudio;
using Newtonsoft.Json;
using Newtonsoft.Json.Converters;
static class UnityShaderExport {
 static readonly JsonSerializerSettings Json=new(){Converters={new StringEnumConverter()}};
 public static object Keywords(Material material){
  if(!material.version.ToString().StartsWith("2019.")||material.platform.ToString()=="NoTarget")return new{status="unavailable",reason="material-header-layout-unverified"};
  try{using var reader=new BinaryReader(new MemoryStream(material.GetRawData()),Encoding.UTF8);int length=reader.ReadInt32();if(length<0||length>4096)throw new InvalidDataException();var name=Encoding.UTF8.GetString(reader.ReadBytes(length));reader.BaseStream.Position=(reader.BaseStream.Position+3)&~3L;int file=reader.ReadInt32();long id=reader.ReadInt64();if(name!=material.m_Name||file!=material.m_Shader.m_FileID||id!=material.m_Shader.m_PathID)throw new InvalidDataException();length=reader.ReadInt32();if(length<0||length>65536||reader.BaseStream.Position+length>reader.BaseStream.Length)throw new InvalidDataException();return new{status="verified",values=Encoding.UTF8.GetString(reader.ReadBytes(length)).Split((char[]?)null,StringSplitOptions.RemoveEmptyEntries),evidence="serialized-header-name-and-shader-pointer-checked"};}
  catch(Exception e){return new{status="unavailable",reason=e.GetType().Name};}
 }
 public static object Write(Shader shader,string output){
  try{UnityResourceBudget.Usage();var raw=shader.GetRawData();if(raw.Length>64*1024*1024)return new{status="unavailable",reason="shader-evidence-resource-budget"};var hash=Convert.ToHexStringLower(SHA256.HashData(raw));var directory=Path.Combine(output,"unity-shader-inputs");Directory.CreateDirectory(directory);var file=Path.Combine(directory,hash+".json");
   if(!File.Exists(file)){var document=new{schemaVersion=1,raw=Convert.ToBase64String(raw),source=new{cab=shader.assetsFile.fileName,pathId=shader.m_PathID.ToString()},parsed=shader.m_ParsedForm,platforms=shader.platforms,offsets=shader.offsets,compressedLengths=shader.compressedLengths,decompressedLengths=shader.decompressedLengths,compressedBlob=shader.compressedBlob,unsupported=shader.GetType().GetField("platformInfos")?.GetValue(shader)!=null};var json=JsonConvert.SerializeObject(document,Json);if(Encoding.UTF8.GetByteCount(json)>128*1024*1024)return new{status="unavailable",reason="shader-envelope-resource-budget"};File.WriteAllText(file,json);UnityResourceBudget.Usage();}
   return new{status="available",file="unity-shader-inputs/"+hash+".json",sha256=hash};
  }catch(Exception e)when(e is not OutOfMemoryException){return new{status="unavailable",reason=e.GetType().Name+": "+e.Message};}
 }
 public static object? TextureSettings(Texture2D? texture){if(texture==null)return null;var value=texture.GetType().GetField("m_TextureSettings")?.GetValue(texture);return value==null?null:value.GetType().GetFields().ToDictionary(f=>f.Name,f=>{var v=f.GetValue(value);return v is Enum?Convert.ToInt32(v):v;});}
}
