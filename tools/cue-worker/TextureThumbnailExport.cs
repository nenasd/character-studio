using CUE4Parse.UE4.Assets.Exports.Texture;
using CUE4Parse_Conversion.Textures;
using SkiaSharp;

record ThumbnailSource(string Package, string Object);

static class TextureThumbnailExport
{
    const int Size = 128;

    public static int Run(DiagnosticFileProvider provider, Dictionary<string, ThumbnailSource>? sources, string output)
    {
        if (sources is not { Count: > 0 and <= 256 } || sources.Any(pair =>
            pair.Key.Length != 32 || !pair.Key.All(Uri.IsHexDigit) || pair.Value is null ||
            string.IsNullOrWhiteSpace(pair.Value.Package) || string.IsNullOrWhiteSpace(pair.Value.Object)))
            throw new ArgumentException("Invalid texture thumbnail request.");

        DetexSetup.Ensure();
        int exported = 0;
        foreach (var (id, source) in sources)
        {
            try
            {
                if (!provider.TryLoadPackage(source.Package, out var package)) continue;
                var texture = package.GetExports().OfType<UTexture2D>().FirstOrDefault(item => item.Name == source.Object);
                var bitmap = texture?.Decode(Size);
                if (bitmap is null) continue;
                using var image = bitmap.ToSkBitmap();
                var scale = Math.Min(1.0, (double) Size / Math.Max(image.Width, image.Height));
                using SKBitmap? resized = scale < 1 ? image.Resize(new SKImageInfo(
                    Math.Max(1, (int) Math.Round(image.Width * scale)), Math.Max(1, (int) Math.Round(image.Height * scale)),
                    image.ColorType, image.AlphaType), SKFilterQuality.Medium) : null;
                if (scale < 1 && resized is null) continue;
                using SKData? png = (resized ?? image).Encode(SKEncodedImageFormat.Png, 100);
                if (png is null) continue;
                File.WriteAllBytes(Path.Combine(output, id + ".png"), png.ToArray());
                exported++;
            }
            catch (Exception error) when (!WorkerMemoryPolicy.IsPressure(error) && error is not IOException)
            {
                // An unsupported or missing source texture has no preview.
            }
        }
        return exported;
    }
}
