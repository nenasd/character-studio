using CUE4Parse_Conversion.Textures.BC;

// On Windows, CUE4Parse-Conversion decodes BC7 (and other Detex formats) through the native Detex library,
// which it only uses after initialization; uninitialized, every such texture export fails.
// The DLL ships next to the worker (extracted when the worker is published). A missing copy is extracted from
// the library's embedded resource into the worker folder or, if that is not writable, a temp folder.
// If initialization still fails, decoding behaves exactly as before (those textures fail).
static class DetexSetup
{
    static bool attempted;
    public static void Ensure()
    {
        if (attempted) return;
        attempted = true;
        foreach (var dir in new[] { AppContext.BaseDirectory, Path.Combine(Path.GetTempPath(), "CharacterStudio-detex") })
        {
            try
            {
                Directory.CreateDirectory(dir);
                var dll = Path.Combine(dir, DetexHelper.DLL_NAME);
                if (DetexHelper.LoadDll(dll)) { DetexHelper.Initialize(dll); return; }
            }
            catch { }
        }
    }
}
