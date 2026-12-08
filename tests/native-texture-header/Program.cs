using System.Text.Json;
using AssetStudio;
var fixtures=JsonDocument.Parse(File.ReadAllText(Path.Combine(AppContext.BaseDirectory,"fixtures.json"))).RootElement;int checks=0;
Texture2D Expected()=>new(){m_Name="a",m_Width=2,m_Height=4,m_CompleteImageSize=64,m_TextureFormat=(TextureFormat)4,m_MipCount=3,m_ImageCount=1,m_TextureSettings=new GLTextureSettings{m_FilterMode=1,m_Aniso=1,m_MipBias=0,m_WrapMode=1}};
void Check(bool value){checks++;if(!value)throw new Exception("Texture header fixture mismatch");}
void Reject(Action run){bool rejected=false;try{run();}catch(InvalidDataException){rejected=true;}catch(EndOfStreamException){rejected=true;}Check(rejected);}
foreach(var f in fixtures.EnumerateArray()){
 var data=Convert.FromBase64String(f.GetProperty("data").GetString()!);var version=new UnityVersion(f.GetProperty("version").GetString()!);var endian=f.GetProperty("bigEndian").GetBoolean()?EndianType.BigEndian:EndianType.LittleEndian;
 var result=JsonSerializer.SerializeToElement(UnityTextureHeader.Parse(data,version,endian,Expected()));Check(result.GetProperty("srgb").GetBoolean()==f.GetProperty("srgb").GetBoolean());Check(result.GetProperty("bytes").GetInt32()==data.Length);Check(result.GetProperty("settings").GetProperty("m_WrapV").GetInt32()==0);Check(result.GetProperty("settings").GetProperty("m_WrapW").GetInt32()==2);
 Reject(()=>UnityTextureHeader.Parse(data[..^1],version,endian,Expected()));var wrong=Expected();wrong.m_Width=3;Reject(()=>UnityTextureHeader.Parse(data,version,endian,wrong));
 var corrupt=(byte[])data.Clone();Array.Fill(corrupt,(byte)127,corrupt.Length-4,4);Reject(()=>UnityTextureHeader.Parse(corrupt,version,endian,Expected()));
}
Reject(()=>UnityTextureHeader.Parse(new byte[16385],new UnityVersion("2019.4.29f1"),EndianType.LittleEndian,Expected()));Reject(()=>UnityTextureHeader.Parse(new byte[80],new UnityVersion("6000.0.1f1"),EndianType.LittleEndian,Expected()));
Console.WriteLine(JsonSerializer.Serialize(new{status="passed",checks,scope="Independent release-prefix fixtures across 2017/2018/2019/2020/2022, both color flags, endian, truncation and identity mismatch; not image fidelity"}));
