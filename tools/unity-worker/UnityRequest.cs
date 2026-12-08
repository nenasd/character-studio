using System.Runtime.Loader;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using AssetStudio;
using AObject = AssetStudio.Object;


sealed class SourceLogger : ILogger {
    public List<string> Warnings { get; } = new(); public List<string> Errors { get; } = new();
    public void Log(LoggerEvent kind, string message, bool ignoreLevel = false) { if (kind == LoggerEvent.Warning) lock (Warnings) Warnings.Add(message); if (kind == LoggerEvent.Error){UnityResourceBudget.ReportParserError(message);lock (Errors) Errors.Add(message);} }
}
sealed class FlagComponent(ObjectReader reader) : Component(reader);
record Selection(string Id, string? SourceInput = null, string? Cab = null);
record Request(string Operation, string Root, string Output, Selection? Selection, bool IncludeCompatibleMotions = true, bool IncludeHiddenParts = false, bool? IncludeMotions = null, string? SourceIndexFile = null, string? Fingerprint = null, string[]? MotionCabs = null, string[]? ExportedMeshPaths = null, bool MotionDiagnostics=false, string[]? ExportedMotionSources=null, string[]? SourceInputs=null, bool PagedIndex=false);
