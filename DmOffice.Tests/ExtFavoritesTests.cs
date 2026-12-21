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

/// <summary>Kennung galextfav: Favoriten für Fotos aus Galerie-Ordnern bleiben gespeichert und erscheinen in der Galerie.</summary>
[Collection("server")]
public class ExtFavoritesTests : IClassFixture<ChatFixture>
{
    private readonly ChatFixture _fx;
    public ExtFavoritesTests(ChatFixture fx) => _fx = fx;

    private static byte[] Jpeg()
    {
        using var bmp = new SKBitmap(64, 48);
        using (var cv = new SKCanvas(bmp)) cv.Clear(SKColors.Olive);
        return bmp.Encode(SKEncodedImageFormat.Jpeg, 80).ToArray();
    }

    private static async Task<JsonElement> Item(HttpClient c, string q) =>
        (await c.GetFromJsonAsync<JsonElement>("/api/gallery/timeline/search?q=" + q)).GetProperty("items").EnumerateArray().Single();

    private static bool Fav(JsonElement i) => i.TryGetProperty("fv", out var v) && v.GetInt32() == 1;

    [Fact]
    public async Task Favorit_im_Galerie_Ordner_setzen_und_entfernen()
    {
        var services = _fx.Factory.Services;
        var config = services.GetRequiredService<ServerConfig>();
        var root = Directory.CreateTempSubdirectory("dmextfav").FullName;
        var before = config.Current.ExternalFolders;
        var off = Features.InReleaseOff.ToList();
        Features.Set(off.Where(x => x != Features.GalExtFav));
        var c = _fx.As("anna");
        try
        {
            File.WriteAllBytes(Path.Combine(root, "sternextfav.jpg"), Jpeg());
            config.Update(s => s.ExternalFolders = [new ExternalFolderDef { Id = "extfav1", Name = "Archiv", Path = root }]);
            var added = await c.PostAsJsonAsync("/api/gallery/sources", new { mount = "extfav1", path = "", watch = true });
            Assert.Equal(HttpStatusCode.OK, added.StatusCode);
            await new GalleryScanJob(services.GetRequiredService<Spaces>(), config, NullLogger<GalleryScanJob>.Instance).RunOnceAsync(CancellationToken.None);
            var item = await Item(c, "sternextfav");
            var id = item.GetProperty("i").GetString()!;
            Assert.StartsWith("ext:", id);
            Assert.False(Fav(item));

            Assert.Equal(HttpStatusCode.OK, (await c.PostAsJsonAsync("/api/files/favorite", new { path = id, on = true })).StatusCode);
            Assert.True(Fav(await Item(c, "sternextfav")));
            // Ein anderer Benutzer sieht den Favoriten nicht
            Assert.DoesNotContain(id, ExtFavorites.All(_fx.Space("ben").Db));

            Assert.Equal(HttpStatusCode.OK, (await c.PostAsJsonAsync("/api/files/favorite", new { path = id, on = false })).StatusCode);
            Assert.False(Fav(await Item(c, "sternextfav")));

            // Unbekanntes Foto: abgelehnt
            Assert.NotEqual(HttpStatusCode.OK, (await c.PostAsJsonAsync("/api/files/favorite", new { path = id + "x", on = true })).StatusCode);
        }
        finally
        {
            Features.Set(off);
            config.Update(s => s.ExternalFolders = before);
            Directory.Delete(root, recursive: true);
        }
    }
}
