using System.Collections.Concurrent;
using System.Globalization;
using MetadataExtractor;
using MetadataExtractor.Formats.Exif;

namespace DmOffice.Dav;

// [feature:cropfocal]
/// <summary>
/// Brennweite eines Fotos und ihr Kleinbild-Gegenwert für die Brennweiten-Rahmen im Editor.
/// Der Cropfaktor kommt aus dem Kleinbild-Eintrag der Kamera (0xA405) oder, wenn der fehlt, aus der Sensorgröße
/// (Auflösung der Bildebene 0xA20E/0xA20F/0xA210 und Bildbreite): Diagonale Kleinbild 43,27 mm geteilt durch die Sensordiagonale.
/// </summary>
public static class PhotoFocal
{
    public sealed record Info(double? Focal, double? Focal35, double? Crop);

    private const double FullFrameDiagonal = 43.27;
    private static readonly ConcurrentDictionary<string, (DateTime At, Info Info)> Cache = new();

    public static async Task<Info> GetAsync(string key, Func<Task<byte[]>> bytes)
    {
        if (Cache.TryGetValue(key, out var hit) && DateTime.UtcNow - hit.At < TimeSpan.FromMinutes(15)) return hit.Info;
        var info = Of(await bytes());
        Cache[key] = (DateTime.UtcNow, info);
        foreach (var old in Cache.OrderByDescending(x => x.Value.At).Skip(64).Select(x => x.Key).ToList()) Cache.TryRemove(old, out _);
        return info;
    }

    public static Info Of(byte[] data)
    {
        try
        {
            var dirs = ImageMetadataReader.ReadMetadata(new MemoryStream(data, writable: false));
            var sub = dirs.OfType<ExifSubIfdDirectory>().FirstOrDefault();
            if (sub == null) return new(null, null, null);
            var focal = Number(sub, ExifDirectoryBase.TagFocalLength) is > 0 and < 5000 and var f ? f : (double?)null;
            var f35 = Number(sub, 0xA405) is > 0 and < 10000 and var e ? e : (double?)null;
            double? crop = focal is { } fl && f35 is { } eq ? eq / fl : SensorCrop(sub, dirs);
            if (crop is not (> 0.4 and < 12)) crop = null;
            f35 ??= focal is { } fo && crop is { } c ? Math.Round(fo * c) : null;
            return new(focal, f35, crop);
        }
        catch (Exception x) when (x is IOException or ImageProcessingException or FormatException or InvalidCastException or ArgumentException) { return new(null, null, null); }
    }

    /// <summary>Cropfaktor aus der Auflösung der Bildebene und der Bildgröße in Pixeln.</summary>
    private static double? SensorCrop(ExifSubIfdDirectory sub, IReadOnlyList<MetadataExtractor.Directory> dirs)
    {
        if (Number(sub, 0xA20E) is not (> 0 and var xres)) return null;
        var yres = Number(sub, 0xA20F) is > 0 and var yr ? yr : xres;
        var mm = (int?)Number(sub, 0xA210) switch { 3 => 10.0, 4 => 1.0, 5 => 0.001, _ => 25.4 };
        var w = Number(sub, ExifDirectoryBase.TagExifImageWidth) ?? dirs.OfType<ExifIfd0Directory>().Select(d => Number(d, ExifDirectoryBase.TagImageWidth)).FirstOrDefault();
        var h = Number(sub, ExifDirectoryBase.TagExifImageHeight) ?? dirs.OfType<ExifIfd0Directory>().Select(d => Number(d, ExifDirectoryBase.TagImageHeight)).FirstOrDefault();
        if (w is not > 0 || h is not > 0) return null;
        var sw = w.Value / xres * mm;
        var sh = h.Value / yres * mm;
        var diag = Math.Sqrt(sw * sw + sh * sh);
        return diag is > 2 and < 100 ? FullFrameDiagonal / diag : null;
    }

    private static double? Number(MetadataExtractor.Directory d, int tag) => d.GetObject(tag) switch
    {
        Rational r when r.Denominator != 0 => r.ToDouble(),
        Rational => null,
        IConvertible c => c.ToDouble(CultureInfo.InvariantCulture),
        _ => null,
    };
}
// [/feature:cropfocal]
