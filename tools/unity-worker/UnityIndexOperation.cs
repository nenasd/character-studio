using System.Runtime.Loader;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using AssetStudio;
using AObject = AssetStudio.Object;


static partial class Worker {
    static bool TryPagedIndex(Request req, UnitySourceFormats sourceFormats, SourceLogger log) {
                Emit(new {stage="probe-source-formats"});
                List<UnitySourceInput> inputs;
                if(req.SourceInputs!=null){
                    if(req.SourceInputs.Length==0)throw new InvalidDataException("EXPLICIT_SOURCE_INPUTS_REQUIRED");
                    var rootPath=Path.GetFullPath(req.Root).TrimEnd(Path.DirectorySeparatorChar)+Path.DirectorySeparatorChar;
                    var paths=req.SourceInputs.Select(Path.GetFullPath).ToArray();
                    if(paths.Distinct(StringComparer.OrdinalIgnoreCase).Count()!=paths.Length||paths.Any(p=>!p.StartsWith(rootPath,StringComparison.OrdinalIgnoreCase)))throw new InvalidDataException("SOURCE_INPUT_ESCAPES_ROOT_OR_DUPLICATED");
                    inputs=sourceFormats.DiscoverFiles(paths);
                    if(inputs.Count!=paths.Length)throw new InvalidDataException("EXPLICIT_SOURCE_FORMAT_UNREADABLE");
                }else inputs=sourceFormats.Discover(req.Root);
                // PagedIndex: the caller retries a whole-folder index that hit the memory limit
                // as bounded per-source batches. Same inventory, same 6GiB cap; no source is skipped.
                if(req.SourceInputs!=null||sourceFormats.Evidence.Count > 0||req.PagedIndex) {
                    var result = UnitySourceInventory.Index(req.Root,req.Fingerprint,req.Output,inputs,sourceFormats,ConfigureIndex,IndexRows,Emit,()=>new{sourceWarnings=log.Warnings,sourceErrors=log.Errors});
                    File.WriteAllText(Path.Combine(req.Output,"result.json"),JsonSerializer.Serialize(result,Json));
                    Emit(new {status="completed",resultFile=Path.Combine(req.Output,"result.json")}); return true;
                }
        return false;
    }
}

static partial class Worker {
    static void IndexLoaded(Request req, AObject[] objects, AObject[] entries, SourceLogger log, object[] rendererLayouts) {
                if (entries.Length == 0 && objects.Length == 0) throw new Exception("UNITY_SOURCE_OBJECTS_UNREADABLE: 파일에서 읽을 수 있는 Unity 객체가 없습니다. 미지원 원본 형식·보호 처리 및 sourceErrors·sourceWarnings를 확인하세요.");
                var rows = entries.Select(o => { var root = o is Animator a && a.m_GameObject.TryGet(out var actor) ? actor : o as GameObject; var animated = o is Animator || root?.m_Animation != null;var parent=root?.m_Transform?.m_Father.TryGet(out var parentTransform)==true&&parentTransform.m_GameObject.TryGet(out var parentObject)?Identity(parentObject):null;var refs=root?.m_Transform?.m_Children.Select(p=>p.TryGet(out var t)&&t.m_GameObject.TryGet(out var child)?Identity(child):null).Where(v=>v!=null).ToArray()??[];return new { id = Identity(o), name = Name(o), type = o.type.ToString(), pathId = o.m_PathID.ToString(), source = o.assetsFile.fullName, cab = o.assetsFile.fileName, sourceFile = o.assetsFile.originalPath, hasAnimation = animated,hasSkin=root?.m_SkinnedMeshRenderer!=null,parentId=parent,referenceIds=refs,extractable=root!=null,unavailableReason=root==null?"원본 메시를 참조하는 GameObject 계층이 없습니다. 골격·재질 연결을 추가로 확인해야 합니다.":null,components=root==null?[]:Components(root,recursive:animated), stage = "indexed" }; });
                File.WriteAllText(Path.Combine(req.Output, "result.json"), JsonSerializer.Serialize(new { backend = "assetstudiomod", entries = rows, totalObjects = objects.Length, originalClipCount = objects.OfType<AnimationClip>().Count(), sourceWarnings = log.Warnings, sourceErrors = log.Errors, identitySelection = true,rendererLayouts }, Json));
    }
}
