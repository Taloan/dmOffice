using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using DmOffice.Core;
using DmOffice.Dav;
using DmOffice.Dms;

namespace DmOffice.Tests;

/// <summary>„Herunterladen“ im DMS nach der Einstellung für Mail-Anhänge (Kennung dmsdownload): in einen Ordner der Ablage oder des Tresors.</summary>
[Collection("server")]
public class DmsDownloadTests : IClassFixture<ChatFixture>
{
    private readonly ChatFixture _fx;
    public DmsDownloadTests(ChatFixture fx)
    {
        _fx = fx;
        Tresor.ArgonMemory = 1024; Tresor.ScryptCost = 1024;
        Tresor.ArgonIterations = 1;
    }

    private static async Task<JsonElement> Json(HttpResponseMessage r)
    {
        var body = await r.Content.ReadAsStringAsync();
        Assert.True(r.IsSuccessStatusCode, $"{(int)r.StatusCode}: {body}");
        return body.Length == 0 ? default : JsonDocument.Parse(body).RootElement.Clone();
    }

    private async Task<long> Import(string login, string name, string text, bool tresor = false)
    {
        var space = _fx.Space(login);
        var store = tresor ? DmsStore.ForTresor(space.Db, Tresor.DbOf(space.User.Id)!) : (DmsStore)space.Db;
        var r = await DmsImport.ImportAsync(space, new MemoryStream(Encoding.UTF8.GetBytes(text)), name, "text/plain", new DmsImport.Info("upload"), default, store);
        await DmsImport.ProcessQueueAsync(space, DmsHost.Current!, 10, default, store);
        return r.Id;
    }

    private static string Text(UserSpace space, string path)
    {
        using var s = new MemoryStream();
        using (var from = FileStore.OpenRead(space.Db, path)!) from.CopyTo(s);
        return Encoding.UTF8.GetString(s.ToArray());
    }

    [Fact]
    public async Task Dokument_und_Original_in_einen_Ordner_der_Ablage()
    {
        var c = _fx.As("anna");
        var space = _fx.Space("anna");
        await Json(await c.GetAsync("/api/dms/profiles"));
        var id = await Import("anna", "strom.txt", "Stromrechnung Januar");
        space.Db.Exec("UPDATE dms_docs SET title = 'Strom: Januar' WHERE id = $d", ("$d", id));
        Task<HttpResponseMessage> Save(string dir, bool original = false, long? doc = null) => c.PostAsJsonAsync($"/api/dms/docs/{doc ?? id}/save", new { dir, original });

        // Unter dem Titel, Ordner entsteht bei Bedarf, Vorhandenes bleibt
        var first = (await Json(await Save("Post/Belege"))).GetProperty("path").GetString()!;
        Assert.StartsWith("Post/Belege/Strom", first);
        Assert.EndsWith(" Januar.txt", first);
        Assert.Equal("Stromrechnung Januar", Text(space, first));
        Assert.Equal(first.Replace(".txt", " (2).txt"), (await Json(await Save("Post/Belege"))).GetProperty("path").GetString());

        // Original unter seinem eigenen Namen
        var blob = space.Db.Blobs.Write("Original-Scan"u8.ToArray()).Id!;
        space.Db.Exec("UPDATE dms_docs SET original_blob = $b, original_name = 'scan.jpg' WHERE id = $d", ("$b", blob), ("$d", id));
        Assert.Equal("Post/scan.jpg", (await Json(await Save("Post", original: true))).GetProperty("path").GetString());
        Assert.Equal("Original-Scan", Text(space, "Post/scan.jpg"));

        // Fehlt das Original, gibt es eine Meldung und keine leere Datei
        space.Db.Blobs.Delete(blob);
        var gone = await Save("Post", original: true);
        Assert.Equal(HttpStatusCode.NotFound, gone.StatusCode);
        Assert.Equal("Das Original zu diesem Dokument ist nicht mehr vorhanden.", (await gone.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("error").GetString());
        Assert.Null(FileStore.Get(space.Db, "Post/scan (2).jpg"));

        // Gesperrte und ungültige Orte, unbekanntes Dokument
        Assert.Equal(HttpStatusCode.NotFound, (await Save(FileStore.SystemVault + "/x")).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await Save("../x")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await Save("Post", doc: 99999)).StatusCode);
        // [feature:dmsinternal]
        Assert.Equal(HttpStatusCode.NotFound, (await Save(DmsAreas.Root + "/x")).StatusCode);
        // [/feature:dmsinternal]

        // Schalter aus: kein Weg daran vorbei
        var before = Features.InReleaseOff.ToList();
        try { Features.Set([.. before, Features.DmsDownload]); Assert.Equal(HttpStatusCode.NotFound, (await Save("Post")).StatusCode); }
        finally { Features.Set(before); }
    }

    [Fact]
    public void Lange_Namen_passen_in_die_Ablage()
    {
        Assert.Equal("Strom.pdf", DmsApi.Fitting("Strom.pdf"));
        var fit = DmsApi.Fitting(new string('書', 120) + ".pdf");
        Assert.InRange(Encoding.UTF8.GetByteCount(fit), 230, 240);
        Assert.EndsWith("書.pdf", fit);
    }

    [Fact]
    public async Task Ohne_Platz_wird_nichts_gespeichert()
    {
        var c = _fx.As("dora");
        var space = _fx.Space("dora");
        await Json(await c.GetAsync("/api/dms/profiles"));
        var id = await Import("dora", "gross.txt", new string('x', 4000));
        FileStore.QuotaFor[space.Db.UserId] = () => UserStorage.Database(space.Db) + 1000;
        try
        {
            var r = await c.PostAsJsonAsync($"/api/dms/docs/{id}/save", new { dir = "Post" });
            Assert.Equal((HttpStatusCode)507, r.StatusCode);
        }
        finally { FileStore.QuotaFor.TryRemove(space.Db.UserId, out _); }
    }

    [Fact]
    public async Task Aus_dem_Tresor_nur_in_einen_gewaehlten_Ordner()
    {
        var c = _fx.As("cleo");
        var space = _fx.Space("cleo");
        Tresor.Delete(_fx.Id("cleo"));
        await Json(await c.PostAsJsonAsync("/api/tresor/setup", new { password = "tresor-pass-1", name = "Testhandy" }));
        await Json(await c.GetAsync("/api/dms/profiles"));
        await Json(await c.PostAsJsonAsync("/api/dms/profiles", new
        {
            name = "Privat", target = "tresor", folder = "Dokumente", folders = "{doc_year}", names = "{title}", unknown = "Unbekannt", follow = true, language = "de",
        }));
        var id = await Import("cleo", "Befund.txt", "Befund Blutwerte", tresor: true);
        Task<HttpResponseMessage> Save(string dir, bool outside = false) => c.PostAsJsonAsync($"/api/dms/docs/{id}/save?area=tresor", new { dir, outside });

        var refused = await Save("Post");
        Assert.Equal(HttpStatusCode.Forbidden, refused.StatusCode);
        Assert.Equal("sealed_target", (await refused.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("code").GetString());
        Assert.Null(FileStore.Get(space.Db, "Post"));

        // Im Tresor ohne Rückfrage, außerhalb erst mit gewähltem Ordner
        Assert.Equal("tresor:/Post/Befund.txt", (await Json(await Save("tresor:/Post"))).GetProperty("path").GetString());
        Assert.Equal("tresor:/Post/Befund (2).txt", (await Json(await Save("tresor:/Post"))).GetProperty("path").GetString());
        Assert.Null(space.Db.Scalar("SELECT 1 FROM files WHERE path LIKE 'tresor:%'"));
        Assert.Equal("Post/Befund.txt", (await Json(await Save("Post", outside: true))).GetProperty("path").GetString());

        await Json(await c.PostAsync("/api/tresor/close", null));
        Assert.Equal((HttpStatusCode)423, (await Save("Post", outside: true)).StatusCode);
        Assert.Equal((HttpStatusCode)423, (await Save("tresor:/Post")).StatusCode);
    }
}
