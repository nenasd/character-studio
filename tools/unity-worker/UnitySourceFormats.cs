using System.Buffers.Binary;
using System.Text;
using System.Text.Json.Serialization;

// Format algorithms are selected by validated bytes, never by game/folder names.
interface IUnitySourceFormat {
    string Id { get; }
    bool TryProbe(ReadOnlySpan<byte> header, long available, out UnitySourceSegment? segment);
}
record UnitySourceSegment(long Offset, long Length, string Format, byte[]? Key = null, int PrefixLength = 0,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)] bool VersionStripped = false);
record UnitySourceInput(string Path, UnitySourceSegment[] Segments) {
    public string Key => System.IO.Path.GetFullPath(Path);
    public Stream Open(UnitySourceSegment segment) => new UnitySourceStream(Path, segment);
}
sealed class UnitySourceFormats {
    public const string Version = "source-formats-1";
    readonly IUnitySourceFormat[] formats;
    public UnitySourceFormats(params IUnitySourceFormat[] formats) { this.formats = formats.Length == 0 ? [new XorPrefixUnityFsFormat()] : formats; }
    public List<object> Evidence { get; } = [];
    public int UnknownFiles { get; private set; }
    public List<UnitySourceInput> Discover(string root) {
        IEnumerable<string> paths = File.Exists(root) ? new[] { System.IO.Path.GetFullPath(root) } : Directory.EnumerateFiles(root, "*", new EnumerationOptions { RecurseSubdirectories = true, AttributesToSkip = FileAttributes.ReparsePoint }).Order(StringComparer.OrdinalIgnoreCase);
        return DiscoverFiles(paths);
    }
    public List<UnitySourceInput> DiscoverFiles(IEnumerable<string> paths) {
        var inputs = new List<UnitySourceInput>();
        foreach (var path in paths) {
            using var source = File.OpenRead(path);
            var segments = Probe(source);
            if (segments.Length == 0) { UnknownFiles++; continue; }
            inputs.Add(new(path, segments));
            foreach (var segment in segments.Where(s => s.Key != null)) Evidence.Add(new { source = path, offset = segment.Offset, bytes = segment.Length, format = segment.Format, verification = "header-version-length-block-info-bounds", restoration = "read-only-prefix-stream" });
        }
        return inputs;
    }
    public UnitySourceSegment[] Probe(Stream stream) {
        var segments = new List<UnitySourceSegment>(); long offset = 0;
        while (offset < stream.Length) {
            stream.Position = offset; byte[] bytes = new byte[256]; int n = stream.Read(bytes); ReadOnlySpan<byte> header = bytes.AsSpan(0, n);
            UnitySourceSegment? segment = null;
            // Never reinterpret a recognized plain source with a restoration algorithm.
            if (header.StartsWith("UnityFS\0"u8)) {
                if (!UnityFsHeader.TryRead(header, stream.Length - offset, out var length, out bool versionStripped)) return offset == 0 ? [new(0, stream.Length,"native")] : throw new InvalidDataException("INVALID_PLAIN_UNITYFS_HEADER: " + offset);
                segment = new(0, length, "unityfs", VersionStripped: versionStripped);
            } else if (offset == 0 && IsStandard(header, stream.Length)) return [new(0, stream.Length, "native")];
            else {
                var candidates = new List<UnitySourceSegment>();
                foreach(var format in formats) if(format.TryProbe(header, stream.Length - offset, out var found) && found != null) candidates.Add(found);
                if (candidates.Count > 1) throw new InvalidDataException("AMBIGUOUS_SOURCE_FORMAT");
                segment = candidates.SingleOrDefault();
            }
            if (segment == null) {
                if(segments.Count>0&&segments.All(s=>s.Key==null))return [new(0,stream.Length,"native")];
                if (segments.Count != 0) throw new InvalidDataException("UNREADABLE_CONCATENATED_SOURCE: " + offset);
                return [];
            }
            segments.Add(segment with { Offset = offset }); offset = checked(offset + segment.Length);
        }
        return segments.ToArray();
    }
    static bool IsStandard(ReadOnlySpan<byte> h, long length) {
        if (h.StartsWith("UnityRaw\0"u8) || h.StartsWith("UnityWeb\0"u8) || h.StartsWith("UnityWebData1.0\0"u8) || h.StartsWith(new byte[] { 0x1f, 0x8b }) || h.StartsWith("PK\u0003\u0004"u8)) return true;
        if (h.Length < 20) return false;
        var version = BinaryPrimitives.ReadUInt32BigEndian(h[8..]);
        if (version < 5 || version > 100) return false;
        long bytes = version >= 22 && h.Length >= 48 ? BinaryPrimitives.ReadInt64BigEndian(h[24..]) : BinaryPrimitives.ReadUInt32BigEndian(h[4..]);
        long data = version >= 22 && h.Length >= 48 ? BinaryPrimitives.ReadInt64BigEndian(h[32..]) : BinaryPrimitives.ReadUInt32BigEndian(h[12..]);
        return bytes == length && data >= 20 && data < bytes;
    }
}
static class UnityFsHeader {
    public static bool TryRead(ReadOnlySpan<byte> header, long available, out long length, out bool versionStripped) {
        length = 0; versionStripped = false;
        if (header.Length < 48 || !header.StartsWith("UnityFS\0"u8)) return false;
        uint format = BinaryPrimitives.ReadUInt32BigEndian(header[8..]); if (format < 6 || format > 8) return false;
        int position = 12;
        int first = header[position..].IndexOf((byte)0); if (first < 1 || first > 32) return false;
        var engine = Encoding.ASCII.GetString(header.Slice(position, first)); position += first + 1;
        int second = header[position..].IndexOf((byte)0); if (second < 5 || second > 40) return false;
        var revision = Encoding.ASCII.GetString(header.Slice(position, second)); position += second + 1;
        versionStripped = revision == "0.0.0";
        if (!System.Text.RegularExpressions.Regex.IsMatch(engine, @"^\d+\.[\dx]+\.[\dx]+$") ||
            (!versionStripped && !System.Text.RegularExpressions.Regex.IsMatch(revision, @"^\d+\.\d+\.\d+[abfp]\d+.*$"))) return false;
        if (position + 20 > header.Length) return false;
        length = BinaryPrimitives.ReadInt64BigEndian(header[position..]);
        uint compressed = BinaryPrimitives.ReadUInt32BigEndian(header[(position + 8)..]), unpacked = BinaryPrimitives.ReadUInt32BigEndian(header[(position + 12)..]), flags = BinaryPrimitives.ReadUInt32BigEndian(header[(position + 16)..]);
        return length >= position + 20 && length <= available && compressed > 0 && compressed <= length - position - 20 && unpacked > 0 && unpacked <= 256 * 1024 * 1024 && (flags & 0x3f) <= 5 && (flags & ~0x3ffu) == 0;
    }
}
// Known format: a repeating 16-byte XOR over the first 0x8000 bytes.
// The known first 16 bytes alone cannot prove the format. Independently stored
// revision, length and block-info bounds must also validate; the parser then
// decompresses/validates blocks before any objects can enter the common pipeline.
sealed class XorPrefixUnityFsFormat : IUnitySourceFormat {
    public string Id => "unityfs-xor16-prefix32k-v1";
    public bool TryProbe(ReadOnlySpan<byte> header, long available, out UnitySourceSegment? segment) {
        segment = null; if (header.Length < 64 || header.StartsWith("UnityFS\0"u8)) return false;
        ReadOnlySpan<byte> known = [0x55,0x6e,0x69,0x74,0x79,0x46,0x53,0,0,0,0,7,0x35,0x2e,0x78,0x2e];
        byte[] key = new byte[16], decoded = header.ToArray();
        for (int i = 0; i < 16; i++) key[i] = (byte)(header[i] ^ known[i]);
        for (int i = 0; i < decoded.Length; i++) decoded[i] ^= key[i % 16];
        if (!UnityFsHeader.TryRead(decoded, available, out var length, out bool versionStripped) || versionStripped) return false;
        segment = new(0, length, Id, key, 0x8000); return true;
    }
}
sealed class UnitySourceStream : Stream {
    readonly FileStream source; readonly UnitySourceSegment segment; long position;
    public UnitySourceStream(string path, UnitySourceSegment segment) { source = File.OpenRead(path); this.segment = segment; }
    public override int Read(byte[] buffer, int offset, int count) => Read(buffer.AsSpan(offset, count));
    public override int Read(Span<byte> buffer) {
        int count = (int)Math.Min(buffer.Length, Length - position); if (count <= 0) return 0;
        source.Position = segment.Offset + position; int n = source.Read(buffer[..count]);
        if (segment.Key != null) for (int i = 0; i < n && position + i < segment.PrefixLength; i++) buffer[i] ^= segment.Key[(position + i) % segment.Key.Length];
        position += n; return n;
    }
    public override long Seek(long offset, SeekOrigin origin) { Position = checked((origin == SeekOrigin.Begin ? 0 : origin == SeekOrigin.Current ? position : Length) + offset); return position; }
    public override long Position { get => position; set { if (value < 0 || value > Length) throw new IOException("SOURCE_STREAM_OUT_OF_BOUNDS"); position = value; } }
    public override long Length => segment.Length;
    public override bool CanRead => true; public override bool CanSeek => true; public override bool CanWrite => false;
    public override void Flush() { }
    public override void SetLength(long value) => throw new NotSupportedException();
    public override void Write(byte[] buffer, int offset, int count) => throw new NotSupportedException();
    protected override void Dispose(bool disposing) { if (disposing) source.Dispose(); base.Dispose(disposing); }
}
