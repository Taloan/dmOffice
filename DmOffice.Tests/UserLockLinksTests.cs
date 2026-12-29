using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using DmOffice.Core;
using SkiaSharp;

namespace DmOffice.Tests;

/// <summary>Gesperrtes Konto: Was es ohne Anmeldung nach außen zeigt (Links auf Dateien und Ordner, öffentlich gezeigte Alben),
/// ruht mit der Sperre und gilt nach dem Entsperren wieder.</summary>
[Collection("server")]
public class UserLockLinksTests : IClassFixture<ChatFixture>
{
    private readonly ChatFixture _fx;
    public UserLockLinksTests(ChatFixture fx) => _fx = fx;

    private HttpClient Browser() =>
        _fx.Factory.CreateClient(new Microsoft.AspNetCore.Mvc.Testing.WebApplicationFactoryClientOptions { HandleCookies = true });

    private static Task<HttpResponseMessage> LoginAs(HttpClient c, string login) =>
        c.PostAsJsonAsync("/api/auth/login", new { login, password = "geheim-123456" });

    private static async Task<JsonElement> Json(HttpResponseMessage r)
    {
        Assert.True(r.IsSuccessStatusCode, $"{(int)r.StatusCode}: {await r.Content.ReadAsStringAsync()}");
        return JsonDocument.Parse(await r.Content.ReadAsStringAsync()).RootElement.Clone();
    }

    [Fact]
    public async Task Links_und_oeffentliche_Alben_ruhen_solange_das_Konto_gesperrt_ist()
    {
        var before = Features.InReleaseOff.ToList();
        Features.Set(before.Where(x => x != Features.UserLock).ToList());
        try
        {
            var admin = Browser();
            (await LoginAs(admin, "anna")).EnsureSuccessStatusCode();
            var cleo = Browser();
            (await LoginAs(cleo, "cleo")).EnsureSuccessStatusCode();

            // Ein Link zum Ansehen, einer zum Ablegen, ein öffentlich gezeigtes Album
            using var bmp = new SKBitmap(300, 200);
            using (var cv = new SKCanvas(bmp)) cv.Clear(SKColors.Orange);
            var form = new MultipartFormDataContent { { new ByteArrayContent(bmp.Encode(SKEncodedImageFormat.Jpeg, 80).ToArray()), "files", "sonne.jpg" } };
            (await cleo.PostAsync("/api/files/upload?path=SperrLink", form)).EnsureSuccessStatusCode();
            (await cleo.PostAsJsonAsync("/api/files/mkdir", new { path = "SperrEinwurf" })).EnsureSuccessStatusCode();
            var read = (await Json(await cleo.PostAsJsonAsync("/api/files/links", new { path = "SperrLink", mode = "read" }))).GetProperty("token").GetString()!;
            var drop = (await Json(await cleo.PostAsJsonAsync("/api/files/links", new { path = "SperrEinwurf", mode = "drop" }))).GetProperty("token").GetString()!;
            var albumId = (await Json(await cleo.PostAsJsonAsync("/api/gallery/albums", new { name = "Sommer" }))).GetProperty("id").GetInt64();
            await Json(await cleo.PostAsJsonAsync($"/api/gallery/albums/{albumId}/add", new { paths = new[] { "SperrLink/sonne.jpg" } }));
            var album = (await Json(await cleo.PostAsJsonAsync($"/api/gallery/albums/{albumId}/links", new { download = true }))).GetProperty("token").GetString()!;

            var anon = _fx.Factory.CreateClient();
            Task<HttpResponseMessage> Upload(string name) => anon.PostAsync($"/api/public/{drop}/upload",
                new MultipartFormDataContent { { new ByteArrayContent("hallo"u8.ToArray()), "files", name } });
            Assert.Equal(HttpStatusCode.OK, (await anon.GetAsync($"/api/public/{read}/")).StatusCode);
            Assert.Equal(HttpStatusCode.OK, (await anon.GetAsync($"/api/public/{read}/download?path=sonne.jpg")).StatusCode);
            Assert.Equal(HttpStatusCode.OK, (await Upload("vorher.txt")).StatusCode);
            var k = (await Json(await anon.GetAsync($"/api/public-album/{album}/"))).GetProperty("items").EnumerateArray().Single().GetProperty("k").GetString()!;
            Assert.Equal(HttpStatusCode.OK, (await anon.GetAsync($"/api/public-album/{album}/file?k={k}&download=true")).StatusCode);

            (await admin.PostAsync($"/api/admin/users/{_fx.Id("cleo")}/lock", null)).EnsureSuccessStatusCode();

            // Nach außen wie ein Link, den es nicht gibt: nichts zu lesen, nichts abzulegen
            Assert.Equal(HttpStatusCode.NotFound, (await anon.GetAsync($"/api/public/{read}/")).StatusCode);
            Assert.Equal(HttpStatusCode.NotFound, (await anon.GetAsync($"/api/public/{read}/download?path=sonne.jpg")).StatusCode);
            Assert.Equal(HttpStatusCode.NotFound, (await anon.GetAsync($"/api/public/{read}/thumb?path=sonne.jpg")).StatusCode);
            Assert.Equal(HttpStatusCode.NotFound, (await Upload("gesperrt.txt")).StatusCode);
            Assert.Null(Dav.FileStore.Get(_fx.Space("cleo").Db, "SperrEinwurf/gesperrt.txt"));
            Assert.Equal(HttpStatusCode.NotFound, (await anon.GetAsync($"/api/public-album/{album}/")).StatusCode);
            Assert.Equal(HttpStatusCode.NotFound, (await anon.GetAsync($"/api/public-album/{album}/thumb?k={k}")).StatusCode);
            Assert.Equal(HttpStatusCode.NotFound, (await anon.GetAsync($"/api/public-album/{album}/file?k={k}&download=true")).StatusCode);
            // Wer einen gültigen Link aufruft, wird dafür nicht wie bei einem geratenen Link ausgesperrt
            for (var i = 0; i < 12; i++) Assert.Equal(HttpStatusCode.NotFound, (await anon.GetAsync($"/api/public/{read}/")).StatusCode);

            // Die Links selbst bleiben: Nach dem Entsperren gelten sie wieder
            (await admin.PostAsync($"/api/admin/users/{_fx.Id("cleo")}/unlock", null)).EnsureSuccessStatusCode();
            Assert.Equal(HttpStatusCode.OK, (await anon.GetAsync($"/api/public/{read}/")).StatusCode);
            Assert.Equal(HttpStatusCode.OK, (await Upload("nachher.txt")).StatusCode);
            Assert.Equal(HttpStatusCode.OK, (await anon.GetAsync($"/api/public-album/{album}/")).StatusCode);
        }
        finally { Features.Set(before); }
    }
}
