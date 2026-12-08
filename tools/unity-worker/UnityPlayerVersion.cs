using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text.RegularExpressions;

sealed record UnityPlayerVersion(string Release, UnityInputStamp Stamp) {
    static readonly Regex ReleaseField = new(@"\A((\d+\.\d+\.\d+)[abfp]\d+)(?:_[0-9a-fA-F]+)?\z", RegexOptions.CultureInvariant);
    public string CacheSuffix => "|player-version-1|" + Release + "|" + Stamp.Path + "|" + Stamp.Length + "|" + Stamp.WriteTicks;

    public static UnityPlayerVersion? Find(UnitySourceInput input) {
        if (!OperatingSystem.IsWindows() || !input.Segments.Any(segment => segment.VersionStripped)) return null;
        var data = new FileInfo(input.Path).Directory;
        while (data != null && !data.Name.EndsWith("_Data", StringComparison.OrdinalIgnoreCase)) data = data.Parent;
        if (data?.Parent == null) return null;
        var player = Path.Combine(data.Parent.FullName, "UnityPlayer.dll");
        var before = new FileInfo(player);
        if (!before.Exists || before.Attributes.HasFlag(FileAttributes.ReparsePoint)) return null;
        var stamp = new UnityInputStamp(player, before.Length, before.LastWriteTimeUtc.Ticks);
        string? release = ReadVersionResource(player);
        var after = new FileInfo(player);
        if (!after.Exists || after.Length != stamp.Length || after.LastWriteTimeUtc.Ticks != stamp.WriteTicks)
            throw new IOException("UNITY_PLAYER_VERSION_SOURCE_CHANGED: " + player);
        return release == null ? null : new(release, stamp);
    }

    static string? ReadVersionResource(string player) {
        uint size = GetFileVersionInfoSizeW(player, out _);
        if (size == 0 || size > 64 * 1024) return null;
        byte[] data = new byte[size];
        var handle = GCHandle.Alloc(data, GCHandleType.Pinned);
        try {
            IntPtr resource = handle.AddrOfPinnedObject();
            if (!GetFileVersionInfoW(player, 0, size, resource) ||
                !VerQueryValueW(resource, @"\VarFileInfo\Translation", out var translations, out uint bytes)) return null;
            var fixedVersion = FileVersionInfo.GetVersionInfo(player);
            string numericVersion = $"{fixedVersion.FileMajorPart}.{fixedVersion.FileMinorPart}.{fixedVersion.FileBuildPart}";
            var releases = new HashSet<string>(StringComparer.Ordinal);
            for (int offset = 0; offset + 4 <= bytes; offset += 4) {
                ushort language = unchecked((ushort)Marshal.ReadInt16(translations, offset));
                ushort codePage = unchecked((ushort)Marshal.ReadInt16(translations, offset + 2));
                string field = $@"\StringFileInfo\{language:x4}{codePage:x4}\Unity Version";
                if (!VerQueryValueW(resource, field, out var text, out uint chars) || chars <= 1 || chars > 64) continue;
                var match = ReleaseField.Match(Marshal.PtrToStringUni(text, (int)chars - 1) ?? "");
                if (match.Success && match.Groups[2].Value == numericVersion) releases.Add(match.Groups[1].Value);
            }
            return releases.Count == 1 ? releases.Single() : null;
        } finally { handle.Free(); }
    }

    [DllImport("version.dll", CharSet = CharSet.Unicode, ExactSpelling = true)]
    static extern uint GetFileVersionInfoSizeW(string fileName, out uint handle);

    [DllImport("version.dll", CharSet = CharSet.Unicode, ExactSpelling = true)]
    static extern bool GetFileVersionInfoW(string fileName, uint handle, uint length, IntPtr data);

    [DllImport("version.dll", CharSet = CharSet.Unicode, ExactSpelling = true)]
    static extern bool VerQueryValueW(IntPtr data, string subBlock, out IntPtr value, out uint length);
}
