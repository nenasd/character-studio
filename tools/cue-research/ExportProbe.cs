// Research-only: runs the same Conversion export session as the worker for one mesh and prints every failed result with its exception.
using CUE4Parse.UE4.Assets.Exports;
using CUE4Parse_Conversion;
using CUE4Parse_Conversion.Options;
using CUE4Parse.UE4.Assets.Exports.Material;
using CUE4Parse_Conversion.Meshes;
static class ExportProbe
{
    public static async Task Run(DiagnosticFileProvider provider, string package, string output)
    {
        var mesh = RequestInput.LoadPackage(provider, package).GetExports().FirstOrDefault(o => o is CUE4Parse.UE4.Assets.Exports.Engine.USkinnedAsset) ?? throw new ResearchInputException("MESH_NOT_IN_PACKAGE", "패키지에 스킨 메시가 없습니다: " + package);
        if (Environment.GetEnvironmentVariable("PROBE_DETEX") == "1") { var dll = Path.Combine(Path.GetTempPath(), "cs-research-detex", CUE4Parse_Conversion.Textures.BC.DetexHelper.DLL_NAME); Directory.CreateDirectory(Path.GetDirectoryName(dll)!); Console.WriteLine("DETEX load " + CUE4Parse_Conversion.Textures.BC.DetexHelper.LoadDll(dll)); CUE4Parse_Conversion.Textures.BC.DetexHelper.Initialize(dll); }
        var session = new ExportSession { MaxDegreeOfParallelism = 1 };
        session.Add(mesh);
        var results = await session.RunAsync(output, new ExportOptions(meshFormat: EMeshFormat.Gltf2, meshQuality: EMeshQuality.Highest, exportAllTextureMips: false, materialDepth: EMaterialDepth.AllLayersNoRef));
        Console.WriteLine("RESULTS " + results.Count + " failed " + results.Count(r => !r.Success));
        foreach (var r in results.Where(r => !r.Success)) Console.WriteLine("FAILED " + r.ObjectPath + " :: " + r.Error?.GetType().Name + ": " + r.Error?.Message + " @ " + r.Error?.StackTrace?.Split('\n').Take(8).Aggregate((a, b) => a + " / " + b.Trim()));
    }
}
