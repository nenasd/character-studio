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
    public async Task<bool> Asset(string resultFile) {
        if (req.Asset == null || !packages.Contains(req.Asset)) throw new Exception("ASSET_NOT_IN_INDEX");
        var composition=req.Composition is null?null:req.Composition.Reference.StartsWith(SourceTableLinks.ReferencePrefix,StringComparison.Ordinal)?SourceTableLinks.Resolve(provider,req.Composition):req.Composition.Reference.StartsWith(SourceRecipes.ReferencePrefix,StringComparison.Ordinal)?SourceRecipes.Resolve(provider,req.Composition):SourceAppearances.Resolve(provider,req.Composition,req.NativeDefaultsFile);
        var exports = composition is null?provider.LoadPackage(req.Asset).GetExports().ToArray():new UObject[]{composition.Primary.Mesh};
        switch(req.Operation) {
            case "parts": Parts(exports,resultFile); break;
            case "inspect": Inspect(exports,composition,resultFile); break;
            case "motions": Motions(exports,resultFile); break;
            case "export": case "blender": return await Model(exports,composition,resultFile);
            default: throw new Exception("UNKNOWN_OPERATION");
        }
        return true;
    }
}
