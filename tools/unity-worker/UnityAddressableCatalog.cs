using System.Buffers.Binary;
using System.Security.Cryptography;
using System.Text;

record UnityAssetAlias(string AssetPath, string InternalId, string Catalog, string Key, string Rule);
// Independent, bounds-checked reader for Unity's BinaryStorageBuffer catalog v1-v3.
// Layout reference: com.unity.addressables BinaryContentCatalogData/BinaryStorageBuffer.
sealed class UnityAddressableCatalog {
    readonly byte[] bytes; readonly int version;
    const uint Nil=uint.MaxValue;
    public UnityAddressableCatalog(byte[] bytes) {this.bytes=bytes;if(U32(0)!=0x0de38942)throw new InvalidDataException("NOT_UNITY_BINARY_CATALOG");version=(int)U32(4);if(version<1||version>3)throw new InvalidDataException("UNSUPPORTED_UNITY_CATALOG_VERSION");}
    uint U32(uint offset) {if(offset>bytes.Length-4L)throw new InvalidDataException("CATALOG_OFFSET_OUT_OF_BOUNDS");return BinaryPrimitives.ReadUInt32LittleEndian(bytes.AsSpan((int)offset,4));}
    ReadOnlySpan<byte> Slice(uint offset,uint count) {if(offset>bytes.Length||count>bytes.Length-(long)offset)throw new InvalidDataException("CATALOG_RANGE_OUT_OF_BOUNDS");return bytes.AsSpan((int)offset,(int)count);}
    public string String(uint encoded,char separator='\0') {
        if(encoded>=0xfffffffe)return "";
        uint offset=encoded&0x3fffffff;
        if((encoded&0x40000000)==0||separator=='\0') {
            if(offset<4)throw new InvalidDataException("INVALID_CATALOG_STRING_OFFSET");uint count=U32(offset-4);var data=Slice(offset,count);
            if((encoded&0x80000000)!=0){if(count%2!=0)throw new InvalidDataException("INVALID_CATALOG_UNICODE_LENGTH");return new UnicodeEncoding(false,false,true).GetString(data);}
            return new UTF8Encoding(false,true).GetString(data);
        }
        var parts=new List<string>();var visited=new HashSet<uint>();
        while(offset!=Nil){if(!visited.Add(offset))throw new InvalidDataException("CATALOG_STRING_CYCLE");uint part=U32(offset),next=U32(checked(offset+4));if(part!=Nil)parts.Add(String(part));offset=next;}
        if(version>=2)parts.Reverse();return string.Join(separator,parts);
    }
    string ObjectString(uint offset) {
        uint type=U32(offset),payload=U32(checked(offset+4));if(type==Nil||payload==Nil)return "";
        var name=String(U32(checked(type+4)),'.');if(name!="System.String"&&name!="mscorlib; System.String")return "";
        uint id=U32(payload);var remap=Slice(checked(payload+4),2);return String(id,(char)BinaryPrimitives.ReadUInt16LittleEndian(remap));
    }
    uint[] Array(uint offset,int stride=4) {if(offset==Nil)return [];if(offset<4)throw new InvalidDataException("INVALID_CATALOG_ARRAY_OFFSET");uint count=U32(offset-4);if(count%stride!=0)throw new InvalidDataException("INVALID_CATALOG_ARRAY_LENGTH");Slice(offset,count);var result=new uint[count/4];for(uint i=0;i<count;i+=4)result[i/4]=U32(offset+i);return result;}
    public static (string Key,string Rule)[] Keys(string path) => [(path,"literal-original-path"),(BitConverter.ToString(MD5.HashData(Encoding.Unicode.GetBytes(path))),"md5-utf16le-hyphenated-whole-original-path")];
    public UnityAssetAlias[] Resolve(IEnumerable<string> paths,string source) {
        var wanted=new Dictionary<string,List<(string Path,string Rule)>>(StringComparer.OrdinalIgnoreCase);
        foreach(var path in paths.Distinct())foreach(var key in Keys(path)){if(!wanted.TryGetValue(key.Key,out var list))wanted[key.Key]=list=[];list.Add((path,key.Rule));}
        var rows=Array(U32(8),8);var result=new List<UnityAssetAlias>();
        for(int i=0;i<rows.Length;i+=2){string key=ObjectString(rows[i]);if(!wanted.TryGetValue(key,out var originals))continue;
            foreach(var location in Array(rows[i+1])){Slice(location,28);string id=String(U32(location+4),'/');if(string.IsNullOrEmpty(id))throw new InvalidDataException("CATALOG_INTERNAL_ID_MISSING");foreach(var original in originals)result.Add(new(original.Path,id,source,key,original.Rule));}
        }return result.Distinct().ToArray();
    }
    public static UnityAssetAlias[] Discover(string root,IEnumerable<string> paths) {
        var result=new List<UnityAssetAlias>();
        foreach(var file in Directory.EnumerateFiles(File.Exists(root)?Path.GetDirectoryName(root)!:root,"*.bin",new EnumerationOptions{RecurseSubdirectories=true,AttributesToSkip=FileAttributes.ReparsePoint})){
            using var stream=File.OpenRead(file);byte[] head=new byte[8];if(stream.Read(head)!=8||BinaryPrimitives.ReadUInt32LittleEndian(head)!=0x0de38942)continue;
            var reader=new UnityAddressableCatalog(File.ReadAllBytes(file));result.AddRange(reader.Resolve(paths,file));
        }return result.Distinct().ToArray();
    }
}
