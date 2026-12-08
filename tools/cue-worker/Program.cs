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

// Only the main process creates this request. Credentials never appear in argv/results.
Console.OutputEncoding = new System.Text.UTF8Encoding(false);
var json = new JsonSerializerOptions { PropertyNamingPolicy = JsonNamingPolicy.CamelCase, Encoder = System.Text.Encodings.Web.JavaScriptEncoder.Create(System.Text.Unicode.UnicodeRanges.All) };
void Emit(object value) => Console.WriteLine(JsonSerializer.Serialize(value, json));
ArchiveDiagnosticReport? archiveDiagnostics = null;
try {
    WorkerProcessLimit.Attach(WorkerMemoryPolicy.Limit);
    if (args.Length == 1 && args[0] == "--capabilities") {
        Emit(new { backend = "cue4parse", version = "1.2.2.202610-instances4-motions6-memory6-physics3-tangent1-catalog1-paths1-mapneed1-recipes1-vtrial1-sharedshader3-detex1-selfcontained1-sm6dxil3-sm6vs1-tablelinks1-blender3-reftex1-assignedabp3-registry1-structure1", maximumWorkerMemoryBytes=WorkerMemoryPolicy.Maximum, upstreamRevision = "1e3293d4b3ecaf6ef3d73641b9ffe47fa4cf1562", engines = new[] { "unreal" }, versions = Enum.GetNames<EGame>(), stages = new[] { "index", "inspect", "parts", "export", "motions", "find-keys", "mapping-need", "version-trial", "blender", "read-data-tables", "texture-thumbnails" } });
        return;
    }
    var req = JsonSerializer.Deserialize<Request>(File.ReadAllText(args.Single()), new JsonSerializerOptions { PropertyNameCaseInsensitive = true })!;
    if (req.Operation == "version-trial") { VersionTrial.Run(req, Emit, json); return; }
    var catalogOnly = string.IsNullOrWhiteSpace(req.Version);
    if (catalogOnly && req.Operation != "index" && req.Operation != "find-keys" && req.Operation != "mapping-need") throw new Exception("UNREAL_VERSION_REQUIRED");
    // Catalog listing without a selected version may only use a container-family default (IoStore TOC header), never a guessed exact version.
    var catalogVersion = catalogOnly ? req.CatalogVersion is null or "GAME_UE4_LATEST" or "GAME_UE5_LATEST" ? req.CatalogVersion ?? "GAME_UE4_LATEST" : throw new Exception("UNREAL_VERSION_REQUIRED") : null;
    if (!Enum.TryParse<EGame>(catalogVersion ?? req.Version, out var game)) throw new Exception("UNREAL_VERSION_REQUIRED");
    if (catalogOnly) Emit(new { stage = "catalog-profile", profile = catalogVersion, source = req.CatalogVersion is null ? "default" : "iostore-toc-family", versionVerified = false });
    Directory.CreateDirectory(req.Output);
    using var provider = new DiagnosticFileProvider(req.Root, new VersionContainer(game));
    var submittedKeys = new HashSet<FGuid>();
    var keyEntries = new List<(FGuid Guid, FAesKey Key)>();
    if (req.KeyFile != null) {
        var keyDoc = JsonDocument.Parse(File.ReadAllText(req.KeyFile));
        foreach (var key in keyDoc.RootElement.EnumerateArray()) keyEntries.Add((new FGuid(key.GetProperty("guid").GetString()!), new FAesKey(key.GetProperty("key").GetString()!)));
    }
    // Only container mounting is classified as a catalog-profile failure; key-file parsing stays outside.
    try {
    provider.Initialize();
    provider.Mount();
    if (req.MappingFile != null) provider.MappingsContainer = new FileUsmapTypeMappingsProvider(req.MappingFile);
    foreach (var (guid, key) in keyEntries) { submittedKeys.Add(guid); provider.SubmitKey(guid, key); }
    provider.PostMount();
    } catch (Exception failure) when (catalogOnly && !WorkerMemoryPolicy.IsPressure(failure)) { throw new Exception("CATALOG_PROFILE_UNREADABLE", failure); }
    if (req.Operation == "texture-thumbnails") {
        var count = TextureThumbnailExport.Run(provider, req.ThumbnailSources, req.Output);
        Emit(new { status = "completed", count });
        return;
    }
    KeyDiscoveryReport? keyDiscovery=null;
    if(req.Operation=="find-keys"){
        if(req.CandidatesFile is null)throw new Exception("KEY_CANDIDATES_REQUIRED");
        keyDiscovery=KeyDiscovery.Run(provider,req.CandidatesFile,req.Output,Emit,json);
        submittedKeys.UnionWith(provider.MountedVfs.Where(r=>r.IsEncrypted&&r.AesKey is not null).Select(r=>r.EncryptionKeyGuid));
    }
    var mounted = provider.MountedVfs.ToHashSet();
    var readers = provider.MountedVfs.Concat(provider.UnloadedVfs).ToDictionary(r => Path.GetFullPath(r.Path), StringComparer.OrdinalIgnoreCase);
    var discovered = req.ArchivePaths ?? Directory.EnumerateFiles(req.Root, "*", SearchOption.AllDirectories).Where(p => p.EndsWith(".pak", StringComparison.OrdinalIgnoreCase) || p.EndsWith(".utoc", StringComparison.OrdinalIgnoreCase)).Select(p => Path.GetRelativePath(req.Root,p)).ToArray();
    var rows = discovered.Select(relative => {
        var file = Path.GetFullPath(Path.Combine(req.Root,relative));
        if (!readers.TryGetValue(file, out var reader)) return new ArchiveDiagnostic(relative, provider.HeaderFailures.ContainsKey(file) ? "header-failed" : "not-registered", null, null, false, null, 0, provider.HeaderFailures.GetValueOrDefault(file));
        var supplied = submittedKeys.Contains(reader.EncryptionKeyGuid);
        var state = mounted.Contains(reader) ? "mounted" : !reader.HasDirectoryIndex ? "no-directory-index" : reader.IsEncrypted && reader.CustomEncryption is null ? supplied ? "key-not-accepted" : "key-required" : "mount-failed";
        return new ArchiveDiagnostic(relative, state, reader.IsEncrypted, reader.IsEncrypted ? reader.EncryptionKeyGuid.ToString() : null, supplied, reader.HasDirectoryIndex, reader.FileCount, null);
    }).ToArray();
    archiveDiagnostics = new ArchiveDiagnosticReport(rows.Length,readers.Count,mounted.Count,rows.Count(r=>r.State=="key-required"),rows.Count(r=>r.State=="key-not-accepted"),rows.Count(r=>r.State=="header-failed"),rows.Count(r=>r.State=="not-registered"),rows.Count(r=>r.State=="mount-failed"),rows.Count(r=>r.State=="no-directory-index"),provider.Files.Count,rows);
    File.WriteAllText(Path.Combine(req.Output,"archive-diagnostics.json"),JsonSerializer.Serialize(archiveDiagnostics,json));
    Emit(new {stage="archive-diagnostics",archiveDiagnostics.Discovered,archiveDiagnostics.Registered,archiveDiagnostics.Mounted,archiveDiagnostics.WaitingForKey,archiveDiagnostics.KeyNotAccepted,archiveDiagnostics.HeaderFailed,archiveDiagnostics.MountFailed,archiveDiagnostics.VisibleFiles});
    if(req.Operation=="read-data-tables"){CueMetadataOperations.ReadTables(req,provider,json,Emit);return;}
    if(req.Operation=="mapping-need"){CueMetadataOperations.MappingNeed(req,provider,catalogOnly,catalogVersion,archiveDiagnostics,json,Emit);return;}
    if(keyDiscovery is not null){
        var keyResultFile=Path.Combine(req.Output,"result.json");
        File.WriteAllText(keyResultFile,JsonSerializer.Serialize(new{entries=Array.Empty<object>(),keyDiscovery,validatedKeyFile=keyDiscovery.ValidatedKeyFile,archiveDiagnostics},json));
        Emit(new{status="completed",resultFile=keyResultFile});return;
    }
    var packages = provider.Files.Keys.Where(k => k.EndsWith(".uasset", StringComparison.OrdinalIgnoreCase)).Order().ToArray();
    if (packages.Length == 0) throw new Exception(archiveDiagnostics.WaitingForKey>0?"ARCHIVE_KEY_REQUIRED":archiveDiagnostics.KeyNotAccepted>0?"ARCHIVE_KEY_NOT_ACCEPTED":archiveDiagnostics.HeaderFailed>0?"ARCHIVE_HEADER_UNSUPPORTED":archiveDiagnostics.Mounted>0?"NO_ASSET_PACKAGES":"ARCHIVE_INDEX_UNREADABLE");
    Directory.CreateDirectory(req.Output);
    var resultFile = Path.Combine(req.Output, "result.json");
    var operations = new CueOperations(req,provider,packages,game,json,Emit);
    if(req.Operation=="index")operations.Index(resultFile,catalogOnly,catalogVersion,archiveDiagnostics);
    else if(!await operations.Asset(resultFile))return;

    Emit(new { status = "completed", resultFile });
} catch (Exception error) {
    // Upstream messages may contain credential material. Keep details out of public logs.
    var known = new[] {"APPEARANCE_ATTACHMENT_REQUIRED","APPEARANCE_MANUAL_ATTACHMENT_FORBIDDEN","ARCHIVE_INDEX_UNREADABLE","UNREAL_VERSION_REQUIRED","ARCHIVE_KEY_REQUIRED","ARCHIVE_KEY_NOT_ACCEPTED","ARCHIVE_HEADER_UNSUPPORTED","NO_ASSET_PACKAGES","CATALOG_PROFILE_UNREADABLE","BLENDER_EXPORT_FAILED","DATA_TABLE_REQUEST_REQUIRED","DATA_TABLE_NOT_FOUND","DATA_TABLE_AMBIGUOUS"};
    var code = WorkerMemoryPolicy.IsPressure(error)?"WORKER_MEMORY_PRESSURE":known.Contains(error.Message) ? error.Message : "CUE_WORKER_FAILED";
    var message = code switch {
        "WORKER_MEMORY_PRESSURE" => "워커 메모리 한도에 도달했습니다. 작업을 분할하거나 여유 메모리를 기다립니다.",
        "APPEARANCE_ATTACHMENT_REQUIRED" => "연결 해석 미완료: 필수 부품의 원본 연결을 확인하지 못해 불러오기를 중단했습니다.",
        "APPEARANCE_MANUAL_ATTACHMENT_FORBIDDEN" => "원본 외형 가져오기에서는 부품 연결을 임의로 지정할 수 없습니다.",
        "ARCHIVE_KEY_REQUIRED" => "암호화된 디렉터리가 확인됐고 해당 Key GUID의 키가 제출되지 않았습니다. 컨테이너 진단의 GUID에 맞는 키 파일을 연결하고 다시 조사하세요.",
        "ARCHIVE_KEY_NOT_ACCEPTED" => "해당 GUID의 키를 제출했지만 디렉터리를 읽지 못했습니다. 키 불일치 또는 게임별 암호화·형식 차이를 확인해야 합니다.",
        "ARCHIVE_HEADER_UNSUPPORTED" => "일부 컨테이너의 헤더 등록에 실패했습니다. 키 누락으로 확정할 수 없습니다. 컨테이너 진단의 파일·예외 종류를 확인하세요. 파일 손상·커스텀 형식·파서 설정을 추가로 조사해야 합니다.",
        "NO_ASSET_PACKAGES" => "컨테이너는 열었지만 모델을 조사할 .uasset 패키지를 찾지 못했습니다. 데이터 전용 패키지이거나 현재 로더가 이 게임의 패키지 구성을 해석하지 못할 수 있습니다.",
        "ARCHIVE_INDEX_UNREADABLE" => "컨테이너 디렉터리 마운트에 실패했습니다. 키 누락 여부는 아직 확인되지 않았습니다. 컨테이너 진단에서 등록·암호화·디렉터리 상태를 확인하세요.",
        "UNREAL_VERSION_REQUIRED" => "패키지 목록 이후 모델 해석에는 엔진 버전 또는 게임 프로필이 필요합니다.",
        "CATALOG_PROFILE_UNREADABLE" => "엔진 버전이 확인되지 않아 기본 형식으로 컨테이너를 열었지만 해석하지 못했습니다. 버전·게임 프로필을 직접 선택한 뒤 리소스 목록을 다시 조사하세요.",
        "BLENDER_EXPORT_FAILED" => "블렌더용 내보내기에서 메시·머티리얼·텍스처 중 일부를 내보내지 못해 저장하지 않았습니다. 실패 목록은 작업 로그(blender-export-failures)에 있습니다.",
        "DATA_TABLE_REQUEST_REQUIRED" => "읽을 게임 데이터 테이블을 지정하세요.",
        "DATA_TABLE_NOT_FOUND" => "요청한 게임 데이터 테이블을 읽지 못했습니다. 설치본과 버전·키·매핑을 확인하세요.",
        "DATA_TABLE_AMBIGUOUS" => "요청한 패키지에 데이터 테이블이 여러 개 있어 원본을 확정할 수 없습니다.",
        _ => "언리얼 원본 해석에 실패했습니다. 선택한 버전·게임 프로필·타입 매핑 또는 지원하지 않는 형식인지 확인하세요."
    };
    Emit(new { status = "failed", code, message, errorType = error.GetType().Name });
    Environment.ExitCode = 1;
}
