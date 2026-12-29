// [feature:galexclctx]
using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using DmOffice.Core;
using DmOffice.Gallery;
using DmOffice.Storage;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using SkiaSharp;

namespace DmOffice.Tests;

/// <summary>Kennung galexclctx: Unterordner eines Galerie-Ordners ausschließen („ext:Quelle/Pfad“) - die Galerie zeigt ihn sofort nicht mehr.</summary>
[Collection("server")]
public class GalleryExcludeContextTests : IClassFixture<ChatFixture>
{
    private readonly ChatFixture _fx;
    public GalleryExcludeContextTests(ChatFixture fx) => _fx = fx;

    private static byte[] Jpeg(SKColor color)
    {
        using var bmp = new SKBitmap(64, 48);
        using (var cv = new SKCanvas(bmp)) cv.Clear(color);
        return bmp.Encode(SKEncodedImageFormat.Jpeg, 80).ToArray();
    }

    private static async Task<List<string>> Found(HttpClient c, string q) =>
        (await c.GetFromJsonAsync<JsonElement>("/api/gallery/timeline/search?q=" + q)).GetProperty("items").EnumerateArray().Select(i => i.GetProperty("i").GetString()!).ToList();

    [Fact]
    public async Task Unterordner_eines_Galerie_Ordners_ausschliessen_und_wieder_aufnehmen()
    {
        var services = _fx.Factory.Services;
        var config = services.GetRequiredService<ServerConfig>();
        var root = Directory.CreateTempSubdirectory("dmexcl").FullName;
        var before = config.Current.ExternalFolders;
        var off = Features.InReleaseOff.ToList();
        Features.Set(off.Where(x => x != Features.GalleryExcludeContext));
        var c = _fx.As("anna");
        try
        {
            Directory.CreateDirectory(Path.Combine(root, "Urlaub", "2024"));
            Directory.CreateDirectory(Path.Combine(root, "Cover"));
            File.WriteAllBytes(Path.Combine(root, "Urlaub", "2024", "strandexcl.jpg"), Jpeg(SKColors.SteelBlue));
            File.WriteAllBytes(Path.Combine(root, "Cover", "coverexcl.jpg"), Jpeg(SKColors.Gold));
            config.Update(s => s.ExternalFolders = [new ExternalFolderDef { Id = "exclctx1", Name = "Archiv", Path = root }]);
            var added = await c.PostAsJsonAsync("/api/gallery/sources", new { mount = "exclctx1", path = "", watch = true });
            Assert.Equal(HttpStatusCode.OK, added.StatusCode);
            var id = (await added.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetString()!;
            await new GalleryScanJob(services.GetRequiredService<Spaces>(), config, NullLogger<GalleryScanJob>.Instance).RunOnceAsync(CancellationToken.None);
            Assert.Single(await Found(c, "coverexcl"));
            Assert.Single(await Found(c, "strandexcl"));

            // Ausschließen wirkt sofort (ohne Schonfrist des Zwischenspeichers), nur auf den Unterordner
            Assert.Equal(HttpStatusCode.OK, (await c.PutAsJsonAsync("/api/files/photo-excludes", new { folders = new[] { "ext:" + id + "/Cover" } })).StatusCode);
            Assert.Empty(await Found(c, "coverexcl"));
            Assert.Single(await Found(c, "strandexcl"));

            // Wieder aufnehmen
            Assert.Equal(HttpStatusCode.OK, (await c.PutAsJsonAsync("/api/files/photo-excludes", new { folders = Array.Empty<string>() })).StatusCode);
            Assert.Single(await Found(c, "coverexcl"));
        }
        finally
        {
            Features.Set(off);
            config.Update(s => s.ExternalFolders = before);
            await c.PutAsJsonAsync("/api/files/photo-excludes", new { folders = Array.Empty<string>() });
            Directory.Delete(root, recursive: true);
        }
    }
}
// [/feature:galexclctx]
