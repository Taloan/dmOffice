using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using DmOffice.Core;
using DmOffice.Dav;
using DmOffice.Gallery;
using DmOffice.Storage;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using SkiaSharp;

namespace DmOffice.Tests;

/// <summary>
/// Kennzeichen „Bearbeitet“ (~e am Etag) in der Galerie: gleich nach dem Speichern, auch wenn die Zeitleiste eben erst gebaut wurde
/// (Schonfrist) - eigene Ablage und Galerie-Ordner, nur Zuschnitt wie Regler.
/// </summary>
[Collection("server")]
public class PhotoEditBadgeTests : IClassFixture<ChatFixture>
{
    private readonly ChatFixture _fx;
    public PhotoEditBadgeTests(ChatFixture fx) => _fx = fx;

    private static byte[] Jpeg(SKColor color)
    {
        using var bmp = new SKBitmap(40, 30);
        using (var c = new SKCanvas(bmp)) c.Clear(color);
        return bmp.Encode(SKEncodedImageFormat.Jpeg, 80).ToArray();
    }

    /// <summary>Etags aller Fotos der Zeitleiste (Id → Etag).</summary>
    private static async Task<Dictionary<string, string>> Timeline(HttpClient c)
    {
        var all = new Dictionary<string, string>();
        foreach (var b in (await c.GetFromJsonAsync<JsonElement>("/api/gallery/timeline/buckets")).GetProperty("buckets").EnumerateArray())
            foreach (var i in (await c.GetFromJsonAsync<JsonElement>("/api/gallery/timeline/bucket?k=" + Uri.EscapeDataString(b.GetProperty("k").GetString()!))).GetProperty("items").EnumerateArray())
                all[i.GetProperty("i").GetString()!] = i.GetProperty("e").GetString()!;
        return all;
    }

    [Fact]
    public async Task Zuschnitt_sofort_als_bearbeitet_gekennzeichnet()
    {
        var services = _fx.Factory.Services;
        var config = services.GetRequiredService<ServerConfig>();
        var space = _fx.Space("anna");
        var dir = "Crop-" + Guid.NewGuid().ToString("N")[..6];
        var root = Directory.CreateTempSubdirectory("dmcrop").FullName;
        var (before, grace) = (config.Current.ExternalFolders, GalleryTimeline.Grace);
        try
        {
            FileStore.EnsureDir(space.Db, dir);
            FileStore.Put(space.Db, dir + "/crop.jpg", Jpeg(SKColors.Coral), "image/jpeg");
            FileStore.Put(space.Db, dir + "/regler.jpg", Jpeg(SKColors.SeaGreen), "image/jpeg");
            File.WriteAllBytes(Path.Combine(root, "xcrop.jpg"), Jpeg(SKColors.SteelBlue));
            var c = _fx.As("anna");
            config.Update(s => s.ExternalFolders = [new ExternalFolderDef { Id = "cropb01", Name = "Crop", Path = root }]);
            Assert.Equal(HttpStatusCode.OK, (await c.PostAsJsonAsync("/api/gallery/sources", new { mount = "cropb01", path = "", watch = true })).StatusCode);
            await new GalleryScanJob(services.GetRequiredService<Spaces>(), config, NullLogger<GalleryScanJob>.Instance).RunOnceAsync(CancellationToken.None);

            // Galerie offen (Zeitleiste eben gebaut), dann zügig bearbeitet: die Schonfrist darf den alten Stand nicht weiter liefern
            GalleryTimeline.Grace = TimeSpan.FromMinutes(5);
            var shown = await Timeline(c);
            var ext = shown.Keys.Single(i => i.StartsWith("ext:", StringComparison.Ordinal) && i.EndsWith("/xcrop.jpg", StringComparison.Ordinal));
            Assert.DoesNotContain("~e", shown[dir + "/crop.jpg"]);
            Assert.DoesNotContain("~e", shown[ext]);

            var crop = new { x = 0.1, y = 0.1, w = 0.5, h = 0.5 };
            string Fp(JsonElement r) => r.GetProperty("fingerprint").GetString()!;
            var own = Fp(await (await c.PutAsJsonAsync("/api/files/photo-edits", new { path = dir + "/crop.jpg", rotate = 0, crop, adjust = (object?)null, lens = (object?)null })).Content.ReadFromJsonAsync<JsonElement>());
            var extFp = Fp(await (await c.PutAsJsonAsync("/api/files/photo-edits", new { path = ext, rotate = 0, crop, adjust = (object?)null, lens = (object?)null })).Content.ReadFromJsonAsync<JsonElement>());
            var adj = Fp(await (await c.PutAsJsonAsync("/api/files/photo-edits", new { path = dir + "/regler.jpg", rotate = 0, crop = (object?)null, adjust = new { exposure = 0.5 }, lens = (object?)null })).Content.ReadFromJsonAsync<JsonElement>());
            shown = await Timeline(c);
            Assert.EndsWith("~e" + own, shown[dir + "/crop.jpg"]);
            Assert.EndsWith("~e" + extFp, shown[ext]);
            Assert.EndsWith("~e" + adj, shown[dir + "/regler.jpg"]);

            // Bearbeitung entfernt: Kennzeichen gleich weg
            Assert.Equal(HttpStatusCode.OK, (await c.DeleteAsync("/api/files/photo-edits?path=" + Uri.EscapeDataString(dir + "/crop.jpg"))).StatusCode);
            Assert.DoesNotContain("~e", (await Timeline(c))[dir + "/crop.jpg"]);
        }
        finally
        {
            GalleryTimeline.Grace = grace;
            config.Update(s => s.ExternalFolders = before);
            Directory.Delete(root, true);
        }
    }
}
