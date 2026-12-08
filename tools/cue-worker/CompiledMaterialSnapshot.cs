using System.IO.Compression;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using CUE4Parse.UE4.Assets;
using CUE4Parse.UE4.Assets.Exports.Material;
using CUE4Parse.UE4.Versions;

// Read-only cooked-resource evidence. No asset names, parameter aliases or shader
// register roles are chosen here. Downstream interpretation is format-specific.
sealed class CompiledMaterialSnapshot {
    readonly Dictionary<string,object?> cache = new();
    readonly string output; readonly EGame game; readonly JsonSerializerOptions json;
    public CompiledMaterialSnapshot(string output,EGame game,JsonSerializerOptions json){this.output=output;this.game=game;this.json=json;}
    public object? Read(UMaterialInterface material){
        try{return ReadCore(material);}catch{return new{status="unavailable",code="COMPILED_MATERIAL_EVIDENCE_UNAVAILABLE"};}
    }
    SharedShaderLibrarySnapshot? shared;
    object? ReadCore(UMaterialInterface material){
        // UE5 cooks keep shader code in shared IoStore libraries; its reader is separate and fail-soft.
        if(game>=EGame.GAME_UE5_0&&OperatingSystem.IsWindows())return (shared??=new SharedShaderLibrarySnapshot(output)).Read(material);
        // UE4.25-4.27 cooks keep memory-image shader maps with code in pak shader libraries.
        if(game>=EGame.GAME_UE4_25&&OperatingSystem.IsWindows())return (shared??=new SharedShaderLibrarySnapshot(output,ue5:false)).Read(material);
        if(game!=EGame.GAME_UE4_24||!OperatingSystem.IsWindows())return null;
        var seen=new HashSet<string>();
        for(int depth=0;depth<64;depth++){
            if(!seen.Add(material.GetPathName()))return null;
            if(material is UMaterial parent){
                var source=parent.GetPathName();if(cache.TryGetValue(source,out var saved))return saved;
                try{return cache[source]=Save(parent);}catch{return cache[source]=new{status="unavailable",code="COMPILED_MATERIAL_LAYOUT_UNSUPPORTED"};}
            }
            if(material is not UMaterialInstance instance)return null;
            if(instance.bHasStaticPermutationResource){var source=instance.GetPathName();if(cache.TryGetValue(source,out var existing))return existing;try{return cache[source]=Save(instance);}catch{return cache[source]=new{status="unavailable",code="COMPILED_INSTANCE_STATIC_PERMUTATION_UNRESOLVED"};}}
            if(instance.StaticParameters is {} parameters&&Newtonsoft.Json.Linq.JObject.FromObject(parameters).Descendants().OfType<Newtonsoft.Json.Linq.JArray>().Any(a=>a.Count>0))return new{status="unavailable",code="COMPILED_INSTANCE_STATIC_PERMUTATION_UNRESOLVED"};
            if(instance.Parent?.Load<UMaterialInterface>() is not {} next)return null;
            material=next;
        }
        return null;
    }
    object? Save(UMaterialInterface material){
        if(material.Owner is not Package package||package.Provider is not {} provider||!material.Properties.Any())return null;
        if(!provider.TryCreateReader(package.Name+".uexp",out var archive))return null;
        byte[] bytes;using(archive){if(archive.Length>32*1024*1024)throw new InvalidDataException();bytes=archive.ReadBytes((int)archive.Length);}
        var export=package.ExportMap.Single(e=>e.ObjectName.Text==material.Name);
        int start=checked((int)(export.SerialOffset-package.Summary.TotalHeaderSize)),end=checked(start+(int)export.SerialSize);
        if(start<0||end>bytes.Length||start>=end)throw new InvalidDataException();
        var shaders=new List<object>();var hashes=new HashSet<string>();int failures=0,candidateFailures=0;
        for(int pos=start;pos<end-2;pos++){
            if(bytes[pos]!=0x78||((bytes[pos]<<8)+bytes[pos+1])%31!=0)continue;
            if(shaders.Count>=128)throw new InvalidDataException();
            bool candidate=false;
            try{
                using var input=new MemoryStream(bytes,pos,end-pos,false);using var z=new ZLibStream(input,CompressionMode.Decompress);
                using var decoded=new MemoryStream();var chunk=new byte[8192];int count;
                while((count=z.Read(chunk))>0){if(decoded.Length+count>16*1024*1024)throw new InvalidDataException();decoded.Write(chunk,0,count);}
                var data=decoded.ToArray();int dxbc=data.AsSpan().IndexOf("DXBC"u8);if(dxbc<0||dxbc+32>data.Length)continue;
                int length=BitConverter.ToInt32(data,dxbc+24),chunks=BitConverter.ToInt32(data,dxbc+28);
                if(length<32||dxbc+length>data.Length||chunks<1||chunks>64)continue;
                // Only pixel shaders with retained opaque base-pass buffer metadata
                // are candidates for the initial GBuffer scalar converter.
                bool namedPass=data.AsSpan(dxbc+length).IndexOf("OpaqueBasePass\0"u8)>=0||data.AsSpan(dxbc+length).IndexOf("TranslucentBasePass\0"u8)>=0;
                bool pixel=false;
                for(int c=0;c<chunks;c++){int at=dxbc+BitConverter.ToInt32(data,dxbc+32+c*4);if(at<dxbc||at+12>dxbc+length)throw new InvalidDataException();if(data.AsSpan(at,4).SequenceEqual("SHEX"u8)||data.AsSpan(at,4).SequenceEqual("SHDR"u8))pixel=(BitConverter.ToUInt32(data,at+8)>>16)==0;}
                if(!pixel)continue;
                candidate=namedPass;
                var code=data.AsSpan(dxbc,length).ToArray();var sha=Convert.ToHexStringLower(SHA256.HashData(code));var bindingSha=Convert.ToHexStringLower(SHA256.HashData(data));if(!hashes.Add(bindingSha))continue;
                string assembly=Disassemble(code);
                bool gbuffer=System.Text.RegularExpressions.Regex.IsMatch(assembly,@"// SV_Target\s+4\s+xyzw\s+\d+\s+TARGET");
                bool coverage=!namedPass&&!gbuffer&&assembly.Contains("discard_");
                if(!namedPass&&!gbuffer&&!coverage)continue;
                candidate=true;
                shaders.Add(new{sha256=sha,bindingSha256=bindingSha,sourceOffset=pos,code=Convert.ToBase64String(data),assembly,coverageOnly=coverage});
            }catch{failures++;if(candidate)candidateFailures++;}
        }
        var id=Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(material.GetPathName())))[..24];
        var folder=Path.Combine(output,"compiled-materials");Directory.CreateDirectory(folder);var file=Path.Combine(folder,id+".json");
        // Header budget includes uniform expressions; the reader validates its own
        // exact boundaries. Shader bytes are separately preserved per candidate.
        var header=bytes.AsSpan(0,Math.Min(end,start+128*1024)).ToArray();
        File.WriteAllText(file,JsonSerializer.Serialize(new{schemaVersion=1,layout="UE4.24",source=material.GetPathName(),rootStart=start,rootEnd=end,properties=material.Properties.Select(p=>new{name=p.Name.Text,type=p.PropertyType.Text,size=p.Size}),packageNames=package.NameMap.Select(n=>n.Name),header=Convert.ToBase64String(header),shaders,decodeFailures=failures,candidateFailures},json));
        return new{status="available",file,layout="UE4.24",source=material.GetPathName(),candidateShaders=shaders.Count};
    }
    [DllImport("d3dcompiler_47.dll",CallingConvention=CallingConvention.StdCall)]
    static extern int D3DDisassemble(byte[] data,nuint length,uint flags,IntPtr comments,out IntPtr result);
    [UnmanagedFunctionPointer(CallingConvention.StdCall)]delegate IntPtr GetPointer(IntPtr self);
    [UnmanagedFunctionPointer(CallingConvention.StdCall)]delegate nuint GetSize(IntPtr self);
    [UnmanagedFunctionPointer(CallingConvention.StdCall)]delegate uint Release(IntPtr self);
    static string Disassemble(byte[] code){
        if(D3DDisassemble(code,(nuint)code.Length,0,IntPtr.Zero,out var blob)<0||blob==IntPtr.Zero)throw new InvalidDataException();
        var table=Marshal.ReadIntPtr(blob);
        try{var pointer=Marshal.GetDelegateForFunctionPointer<GetPointer>(Marshal.ReadIntPtr(table,3*IntPtr.Size))(blob);var size=Marshal.GetDelegateForFunctionPointer<GetSize>(Marshal.ReadIntPtr(table,4*IntPtr.Size))(blob);if(size>4*1024*1024)throw new InvalidDataException();return Marshal.PtrToStringUTF8(pointer,checked((int)size))!.TrimEnd('\0');}
        finally{Marshal.GetDelegateForFunctionPointer<Release>(Marshal.ReadIntPtr(table,2*IntPtr.Size))(blob);}
    }
}
