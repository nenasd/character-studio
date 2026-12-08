using System.Text.Json;
using CUE4Parse.FileProvider;
using CUE4Parse.Encryption.Aes;
using CUE4Parse.UE4.Objects.Core.Misc;
using CUE4Parse.UE4.Objects.Core.Math;
using CUE4Parse.UE4.Assets.Exports;
using CUE4Parse.UE4.Assets.Exports.Engine;
using CUE4Parse.UE4.Assets.Exports.StaticMesh;
using CUE4Parse.UE4.Assets.Exports.Animation;
using CUE4Parse.UE4.Assets.Exports.Material;
using CUE4Parse.UE4.Assets.Exports.Texture;
using CUE4Parse.UE4.Assets.Exports.SkeletalMesh;
using CUE4Parse_Conversion.Dto;
using CUE4Parse.UE4.Versions;
using CUE4Parse.MappingsProvider;
using CUE4Parse.MappingsProvider.Usmap;
using CUE4Parse_Conversion;
using CUE4Parse_Conversion.Options;
using CUE4Parse_Conversion.Animations;
using CUE4Parse_Conversion.Writers.Gltf;


sealed partial class CueOperations {
    void Inspect(UObject[] exports,SourceComposition? composition,string resultFile) {
            File.WriteAllText(resultFile, JsonSerializer.Serialize(new { compositionEvidence=composition?.Links is null?null:composition.Evidence, nativeContext=composition is null?null:new{ownerClass=composition.NativeClass,primaryComponent=composition.Primary.Component.Name,components=new[]{composition.Primary.Component.Name}.Concat(composition.Parts.Select(p=>p.Component.Name)).ToArray()},compositionParts=composition?.Parts.Select(p=>new{id=p.InstanceId,meshId=p.Mesh.GetPathName(),source=p.Mesh.GetPathName().Split('.')[0]+".uasset",name=p.Component.Name,sharedBones=SourceAppearances.Bones(p).Count(b=>SourceAppearances.Bones(composition.Primary).Contains(b)),attachment=SourceAppearances.AttachmentFor(composition,p),required=true}),bones=composition is null?null:SourceAppearances.Bones(composition.Primary),sockets=Array.Empty<object>(), entries = exports.Where(o => o is USkinnedAsset or UStaticMesh).Select(o => new { id = o.GetPathName(), name = o.Name, type = o.ExportType, source = req.Asset, stage = "resolved" }) }, json));
    }
}
