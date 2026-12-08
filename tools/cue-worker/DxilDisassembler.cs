using System.Runtime.InteropServices;

// DXIL (Shader Model 6) disassembly through the DirectX Shader Compiler shipped next to the worker
// (dxcompiler.dll from the official microsoft/DirectXShaderCompiler release). Only IDxcCompiler::Disassemble
// is used: no compilation, validation or signing (dxil.dll is not needed and not shipped).
// Unavailable library -> IsAvailable false; callers record the shader as unavailable and continue.
static class DxilDisassembler
{
    static readonly Guid CLSID_DxcLibrary = new("6245D6AF-66E0-48FD-80B4-4D271796748C"), IID_IDxcLibrary = new("E5204DC7-D18C-4C3C-BDFB-851673980FE7");
    static readonly Guid CLSID_DxcCompiler = new("73E22D93-E6CE-47F3-B5BF-F0664F39C1B0"), IID_IDxcCompiler = new("8C210BF3-011F-4422-8D70-6F9ACB8DB617");
    [UnmanagedFunctionPointer(CallingConvention.StdCall)] delegate int CreateInstance(ref Guid clsid, ref Guid iid, out IntPtr result);
    [UnmanagedFunctionPointer(CallingConvention.StdCall)] delegate int CreateBlobPinned(IntPtr self, IntPtr data, uint size, uint codePage, out IntPtr blob);
    [UnmanagedFunctionPointer(CallingConvention.StdCall)] delegate int Disassemble(IntPtr self, IntPtr source, out IntPtr text);
    [UnmanagedFunctionPointer(CallingConvention.StdCall)] delegate IntPtr GetPointer(IntPtr self);
    [UnmanagedFunctionPointer(CallingConvention.StdCall)] delegate nuint GetSize(IntPtr self);
    [UnmanagedFunctionPointer(CallingConvention.StdCall)] delegate uint Release(IntPtr self);
    static readonly Lazy<(IntPtr library, IntPtr compiler)?> instance = new(Create);
    public static bool IsAvailable => instance.Value != null;
    public static string? Version { get; private set; }

    static (IntPtr, IntPtr)? Create()
    {
        try
        {
            if (!OperatingSystem.IsWindows()) return null;
            var path = Path.Combine(AppContext.BaseDirectory, "dxcompiler.dll");
            if (!File.Exists(path)) return null;
            Version = System.Diagnostics.FileVersionInfo.GetVersionInfo(path).FileVersion;
            var module = NativeLibrary.Load(path);
            var create = Marshal.GetDelegateForFunctionPointer<CreateInstance>(NativeLibrary.GetExport(module, "DxcCreateInstance"));
            Guid c1 = CLSID_DxcLibrary, i1 = IID_IDxcLibrary, c2 = CLSID_DxcCompiler, i2 = IID_IDxcCompiler;
            if (create(ref c1, ref i1, out var library) < 0 || library == IntPtr.Zero) return null;
            if (create(ref c2, ref i2, out var compiler) < 0 || compiler == IntPtr.Zero) return null;
            return (library, compiler);
        }
        catch { return null; }
    }

    static T Method<T>(IntPtr self, int slot) => Marshal.GetDelegateForFunctionPointer<T>(Marshal.ReadIntPtr(Marshal.ReadIntPtr(self), slot * IntPtr.Size));

    // `container` is a complete DXBC-format container holding a DXIL part.
    public static string Run(byte[] container, int maxBytes)
    {
        var (library, compiler) = instance.Value ?? throw new InvalidOperationException("dxcompiler unavailable");
        var pin = GCHandle.Alloc(container, GCHandleType.Pinned);
        IntPtr blob = IntPtr.Zero, text = IntPtr.Zero;
        try
        {
            // IDxcLibrary vtable: IUnknown(0-2), SetMalloc 3, CreateBlobFromBlob 4, CreateBlobFromFile 5, CreateBlobWithEncodingFromPinned 6.
            if (Method<CreateBlobPinned>(library, 6)(library, pin.AddrOfPinnedObject(), (uint)container.Length, 0, out blob) < 0 || blob == IntPtr.Zero) throw new InvalidDataException("dxc blob");
            // IDxcCompiler vtable: IUnknown(0-2), Compile 3, Preprocess 4, Disassemble 5.
            if (Method<Disassemble>(compiler, 5)(compiler, blob, out text) < 0 || text == IntPtr.Zero) throw new InvalidDataException("dxc disassemble");
            var size = (long)Method<GetSize>(text, 4)(text);
            if (size <= 0 || size > maxBytes) throw new InvalidDataException("dxc text size");
            return Marshal.PtrToStringUTF8(Method<GetPointer>(text, 3)(text), (int)size).TrimEnd('\0');
        }
        finally
        {
            if (text != IntPtr.Zero) Method<Release>(text, 2)(text);
            if (blob != IntPtr.Zero) Method<Release>(blob, 2)(blob);
            pin.Free();
        }
    }
}
