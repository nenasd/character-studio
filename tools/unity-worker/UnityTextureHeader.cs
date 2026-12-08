using System.Security.Cryptography;
using AssetStudio;

// Bounded, release-layout prefix reader. No image bytes or game-name profiles.
static class UnityTextureHeader {
 public static object Read(Texture2D? texture){
  if(texture==null)return new{status="unavailable",reason="null-source-texture"};
  var version=texture.version;
  if(version.IsTuanjie||version<new UnityVersion("2017.3.0f1")||version>=new UnityVersion("2023.2.0f1")||texture.platform==BuildTarget.NoTarget||texture.type!=ClassIDType.Texture2D)return new{status="unavailable",reason="texture-prefix-layout-unverified"};
  var reader=texture.reader;long previous=reader.Position;
  try{reader.Position=reader.byteStart;var bytes=reader.ReadBytes((int)Math.Min(texture.byteSize,16384));return Parse(bytes,version,reader.Endian,texture);}
  catch(Exception e){return new{status="unavailable",reason=e.GetType().Name+": "+e.Message};}
  finally{reader.Position=previous;}
 }
 public static object Parse(byte[] bytes,UnityVersion version,EndianType endian,Texture2D expected){
  if(bytes.Length>16384||version<new UnityVersion("2017.3.0f1")||version>=new UnityVersion("2023.2.0f1")||version.IsTuanjie)throw new InvalidDataException("TEXTURE_PREFIX_LAYOUT_UNVERIFIED");
  using var reader=new EndianBinaryReader(new MemoryStream(bytes),endian);
  int Int(){if(reader.BaseStream.Length-reader.Position<4)throw new EndOfStreamException();return reader.ReadInt32();}
  bool Bool(){var value=reader.ReadByte();if(value>1)throw new InvalidDataException("TEXTURE_BOOLEAN_INVALID");return value==1;}
  void Align(){reader.Position=(reader.Position+3)&~3L;if(reader.Position>bytes.Length)throw new EndOfStreamException();}
  string Text(){int length=Int();if(length<0||length>4096||length>reader.BaseStream.Length-reader.Position)throw new InvalidDataException("TEXTURE_STRING_INVALID");var s=new System.Text.UTF8Encoding(false,true).GetString(reader.ReadBytes(length));Align();return s;}
  var name=Text();Int();Bool();if(version>=new UnityVersion("2020.2.0f1"))Bool();Align();
  int width=Int(),height=Int();uint size=unchecked((uint)Int());if(version.Major>=2020)Int();int format=Int(),mips=Int();Bool();if(version.Major>=2020)Bool();
  if(version>=new UnityVersion("2019.3.0f1")){Bool();if(version>=new UnityVersion("2022.2.0f1"))Align();}
  if(version>=new UnityVersion("2022.2.0f1"))Text();if(version>=new UnityVersion("2018.2.0f1"))Bool();Align();if(version>=new UnityVersion("2018.2.0f1"))Int();
  int images=Int(),dimension=Int(),filter=Int(),aniso=Int();int biasBits=Int();float bias=BitConverter.Int32BitsToSingle(biasBits);int u=Int(),v=Int(),w=Int(),lightmap=Int(),space=Int();
  var settings=expected.m_TextureSettings;
  if(name!=expected.m_Name||width!=expected.m_Width||height!=expected.m_Height||size!=expected.m_CompleteImageSize||format!=(int)expected.m_TextureFormat||mips!=expected.m_MipCount||images!=expected.m_ImageCount||dimension!=2||filter!=settings.m_FilterMode||aniso!=settings.m_Aniso||biasBits!=BitConverter.SingleToInt32Bits(settings.m_MipBias)||u!=settings.m_WrapMode||space is not (0 or 1)||!float.IsFinite(bias)||u is <0 or >3||v is <0 or >3||w is <0 or >3)throw new InvalidDataException("TEXTURE_PREFIX_IDENTITY_OR_LAYOUT_MISMATCH");
  return new{status="verified",srgb=space==1,colorSpace=space,format=expected.m_TextureFormat.ToString(),mips,settings=new{m_FilterMode=filter,m_Aniso=aniso,m_MipBias=bias,m_WrapU=u,m_WrapV=v,m_WrapW=w},bytes=(int)reader.Position,prefixSha256=Convert.ToHexStringLower(SHA256.HashData(bytes.AsSpan(0,(int)reader.Position))),evidence="release-texture-prefix-name-dimensions-format-mips-and-sampler-checked",scope="texture-prefix-not-image-or-mip-content-certification"};
 }
}
