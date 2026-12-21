using System.Net;
using System.Net.Http.Json;
using DmOffice.Core;
using DmOffice.Gallery;
using DmOffice.Storage;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using SkiaSharp;

namespace DmOffice.Tests;

/// <summary>Kennung extbigpreview: Die große Ansicht im Dateibrowser zeigt bei externen Ordnern eine Vorschau statt des Originals
/// (Galerie-Vorschau, wenn das Bild in einem Galerie-Ordner liegt, sonst aus der Datei gerechnet).</summary>
[Collection("server")]
public class ExtBigPreviewTests : IClassFixture<ChatFixture>
{
    private readonly ChatFixture _fx;
    public ExtBigPreviewTests(ChatFixture fx) => _fx = fx;

    private static byte[] Jpeg()
    {
        using var bmp = new SKBitmap(1600, 1200);
        using (var cv = new SKCanvas(bmp)) cv.Clear(SKColors.Teal);
        return bmp.Encode(SKEncodedImageFormat.Jpeg, 80).ToArray();
    }

    private static async Task<int> Width(HttpClient c, string path)
    {
        var r = await c.GetAsync("/api/files/external/thumb?mount=extbp1&size=2048&path=" + Uri.EscapeDataString(path));
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        using var bmp = SKBitmap.Decode(await r.Content.ReadAsByteArrayAsync());
        return bmp.Width;
    }

    [Fact]
    public async Task Grosse_Vorschau_in_und_ausserhalb_eines_Galerie_Ordners()
    {
        var services = _fx.Factory.Services;
        var config = services.GetRequiredService<ServerConfig>();
        var root = Directory.CreateTempSubdirectory("dmextbp").FullName;
        var before = config.Current.ExternalFolders;
        var off = Features.InReleaseOff.ToList();
        Features.Set(off.Where(x => x != Features.ExtBigPreview));
        var c = _fx.As("anna");
        try
        {
            Directory.CreateDirectory(Path.Combine(root, "gal"));
            File.WriteAllBytes(Path.Combine(root, "gal", "gross.jpg"), Jpeg());
            File.WriteAllBytes(Path.Combine(root, "draussen.jpg"), Jpeg());
            config.Update(s => s.ExternalFolders = [new ExternalFolderDef { Id = "extbp1", Name = "Archiv", Path = root }]);
            Assert.Equal(HttpStatusCode.OK, (await c.PostAsJsonAsync("/api/gallery/sources", new { mount = "extbp1", path = "gal", watch = true })).StatusCode);
            await new GalleryScanJob(services.GetRequiredService<Spaces>(), config, NullLogger<GalleryScanJob>.Instance).RunOnceAsync(CancellationToken.None);

            Assert.True(await Width(c, "gal/gross.jpg") > 256);
            Assert.True(await Width(c, "draussen.jpg") > 256);
            // Kleine Vorschau unverändert
            var small = await c.GetAsync("/api/files/external/thumb?mount=extbp1&path=draussen.jpg");
            Assert.Equal(HttpStatusCode.OK, small.StatusCode);
            using var sb = SKBitmap.Decode(await small.Content.ReadAsByteArrayAsync());
            Assert.True(sb.Width <= 256);
        }
        finally
        {
            Features.Set(off);
            config.Update(s => s.ExternalFolders = before);
            Directory.Delete(root, recursive: true);
        }
    }
}
