using CUE4Parse.UE4.AssetRegistry.Objects;
using CUE4Parse.UE4.AssetRegistry.Readers;
using CUE4Parse.UE4.Readers;
using CUE4Parse.UE4.Versions;

// Read the required sections without keeping the registry's asset tags,
// bundles, or package metadata. Reader types still follow the source format.
static class RegistryReader {
    public static IEnumerable<FPartialAssetData> Assets(FArchive archive) {
        var header = new FAssetRegistryHeader(archive);
        if (header.Version < FAssetRegistryVersionType.HardSoftDependencies) yield break;
        var reader = Open(archive, header);
        var count = AssetCount(reader);
        for (var i = 0; i < count; i++) yield return new FPartialAssetData(reader);
    }

    public static FDependsNode[] Dependencies(FArchive archive) {
        var header = new FAssetRegistryHeader(archive);
        if (header.Version < FAssetRegistryVersionType.HardSoftDependencies) return [];
        var reader = Open(archive, header);
        var assets = AssetCount(reader);
        for (var i = 0; i < assets; i++) _ = new FPartialAssetData(reader);

        var hasFlags = header.Version >= FAssetRegistryVersionType.AddedDependencyFlags;
        var available = reader.Length - reader.Position;
        if (hasFlags) {
            var sectionBytes = reader.Read<long>();
            if (sectionBytes < sizeof(int) || sectionBytes > available - sizeof(long))
                throw new InvalidDataException("Invalid asset registry dependency section size");
            available = sectionBytes;
        }
        var sectionEnd = reader.Position + available;
        var count = reader.Read<int>();
        if (count < 0 || count > (available - sizeof(int)) / sizeof(int))
            throw new InvalidDataException("Invalid asset registry dependency node count");
        var nodes = new FDependsNode[count];
        for (var i = 0; i < count; i++) {
            var node = new FDependsNode(i);
            if (hasFlags) node.SerializeLoad(reader);
            else node.SerializeLoad_BeforeFlags(reader);
            if (reader.Position > sectionEnd) throw new InvalidDataException("Asset registry dependency node exceeds its section");
            nodes[i] = node;
        }
        return nodes;
    }

    static FAssetRegistryArchive Open(FArchive archive, FAssetRegistryHeader header) =>
        header.Version < FAssetRegistryVersionType.FixedTags
            ? new FNameTableArchiveReader(archive, header)
            : new FAssetRegistryReader(archive, header) { IsFilterEditorOnly = header.bFilterEditorOnlyData };

    static int AssetCount(FAssetRegistryArchive reader) {
        var count = reader.Read<int>();
        if (count < 0 || count > (reader.Length - reader.Position) / sizeof(int))
            throw new InvalidDataException("Invalid asset registry row count");
        return count;
    }
}
