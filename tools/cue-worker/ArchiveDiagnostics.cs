using CUE4Parse.FileProvider.Objects;
using CUE4Parse.UE4.Assets;
using CUE4Parse.UE4.Assets.Objects;
using CUE4Parse.UE4.Pak.Objects;
using CUE4Parse.FileProvider;
using CUE4Parse.UE4.IO;
using CUE4Parse.UE4.Pak;
using CUE4Parse.UE4.Readers;
using CUE4Parse.UE4.Versions;
using CUE4Parse.UE4.VirtualFileSystem;

// Use the upstream readers, capturing the exception type it otherwise logs and swallows.
sealed class DiagnosticFileProvider(string root, VersionContainer versions)
    : DefaultFileProvider(root, SearchOption.AllDirectories, true, versions), IMotionPackageFiles {
    PackageReadIndex? readIndex;
    public int IndexedReadCount=>readIndex?.Count??0;
    public IDisposable BeginIndexedReads(){if(readIndex!=null)throw new InvalidOperationException("Package read scope already active");readIndex=new PackageReadIndex(Files,PathComparer);return new ReadScope(()=>readIndex=null);}
    sealed class ReadScope(Action release):IDisposable{public void Dispose()=>release();}
    public GameFile MotionFile(string path)=>readIndex?.Find(path)??this[path];
    public override IPackage LoadPackage(GameFile file){
        if(readIndex==null || file is not FPakEntry pak)return base.LoadPackage(file);
        var payload=readIndex.Payloads(file.PathWithoutExtension,pak.Vfs?.Files);
        var header=file.CreateReader();
        Func<FByteBulkDataHeader?,FArchive?>? bulk=payload.Ubulk is {} b? h=>b.SafeCreateReader(h):null;
        Func<FByteBulkDataHeader?,FArchive?>? optional=payload.Uptnl is {} o? h=>o.SafeCreateReader(h):null;
        return new Package(header,payload.Uexp?.CreateReader(),bulk,optional,this,UseLazyPackageSerialization);
    }
    public Dictionary<string,string> HeaderFailures { get; } = new(StringComparer.OrdinalIgnoreCase);
    public override void RegisterVfs(FileInfo file) {
        FRandomAccessFileStreamArchive? archive = null;
        try {
            archive = new FRandomAccessFileStreamArchive(file.FullName, Versions);
            AbstractAesVfsReader reader = file.Extension.Equals(".utoc", StringComparison.OrdinalIgnoreCase)
                ? new IoStoreReader(archive, name => new FRandomAccessFileStreamArchive(name, Versions))
                : new PakFileReader(archive);
            if (reader is PakFileReader pak && (pak.Info.IndexOffset < 0 || pak.Info.IndexSize <= 0 || pak.Info.IndexSize > archive.Length || pak.Info.IndexOffset > archive.Length - pak.Info.IndexSize)) throw new InvalidDataException();
            PostLoadReader(reader, false);
        } catch(Exception error) {
            archive?.Dispose();
            if(WorkerMemoryPolicy.IsPressure(error))throw;
            HeaderFailures[file.FullName] = error.GetType().Name;
        }
    }
}
record ArchiveDiagnostic(string Source, string State, bool? IndexEncrypted, string? KeyGuid, bool KeySubmitted, bool? HasDirectoryIndex, int Files, string? ErrorType);
record ArchiveDiagnosticReport(int Discovered, int Registered, int Mounted, int WaitingForKey, int KeyNotAccepted, int HeaderFailed, int NotRegistered, int MountFailed, int NoDirectoryIndex, int VisibleFiles, ArchiveDiagnostic[] Archives);
