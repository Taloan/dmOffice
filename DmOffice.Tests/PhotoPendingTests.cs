using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using DmOffice.Core;
using DmOffice.Dav;
using DmOffice.Gallery;
using DmOffice.Storage;
using Microsoft.Extensions.DependencyInjection;

namespace DmOffice.Tests;

/// <summary>
/// Kennung photodbfirst: Foto-Angaben stehen sofort in der Datenbank, die Datei folgt im Hintergrund. Schreibbar, nur zum Lesen,
/// später wieder schreibbar, Änderung von außen vor und nach dem Vermerk, Neustart, Schalter aus.
/// </summary>
[Collection("server")]
public class PhotoPendingTests : IClassFixture<ChatFixture>
{
    private readonly ChatFixture _fx;
    public PhotoPendingTests(ChatFixture fx) { _fx = fx; GalleryList.Grace = TimeSpan.Zero; }

    private sealed record Env(HttpClient C, UserSpace Dora, ServerConfig Config, GallerySource Src, string Id, string File, string Mount, string Root);

    private async Task Run(string mount, bool readOnly, Func<Env, Task> body, bool featureOn = true)
    {
        var config = _fx.Factory.Services.GetRequiredService<ServerConfig>();
        var dora = _fx.Space("dora");
        var writeBefore = dora.Settings.PhotoWriteXmp;
        var off = Features.InReleaseOff.ToList();
        Features.Set(featureOn ? off.Where(x => x != Features.PhotoDbFirst) : [.. off, Features.PhotoDbFirst]);
        var root = Directory.CreateTempSubdirectory("dmpp").FullName;
        var before = config.Current.ExternalFolders;
        var file = Path.Combine(root, "foto.jpg");
        try
        {
            System.IO.File.WriteAllBytes(file, XmpForeignLayoutTests.JpegWithXmp(XmpForeignLayoutTests.PacketRot4));
            System.IO.File.SetLastWriteTimeUtc(file, DateTime.UtcNow.AddHours(-2));
            config.Update(s => s.ExternalFolders = [new ExternalFolderDef { Id = mount, Name = "Kamera", Path = root, ReadOnly = readOnly }]);
            var c = _fx.As("dora");
            foreach (var old in GalleryFolders.Of(dora.Db)) await c.DeleteAsync("/api/gallery/sources/" + old.Id);
            Assert.Equal(HttpStatusCode.OK, (await c.PostAsJsonAsync("/api/gallery/sources", new { mount, path = "" })).StatusCode);
            await Scan(config);
            var src = GalleryFolders.Of(dora.Db).Single();
            dora.UpdateSettings(s => s.PhotoWriteXmp = true);
            await body(new Env(c, dora, config, src, $"ext:{src.Id}/foto.jpg", file, mount, root));
            await c.DeleteAsync("/api/gallery/sources/" + src.Id);
        }
        finally
        {
            Features.Set(off);
            dora.UpdateSettings(s => s.PhotoWriteXmp = writeBefore);
            config.Update(s => s.ExternalFolders = before);
            try { Directory.Delete(root, true); } catch (IOException) { }
        }
    }

    private Task Scan(ServerConfig config) =>
        new GalleryScanJob(_fx.Factory.Services.GetRequiredService<Spaces>(), config, Microsoft.Extensions.Logging.Abstractions.NullLogger<GalleryScanJob>.Instance)
            .RunOnceAsync(CancellationToken.None);

    private static async Task Info(Env e, object body)
    {
        var r = await e.C.PostAsJsonAsync("/api/gallery/info", body);
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        Assert.Empty((await r.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("failed").EnumerateArray());
        await GalleryInfo.AllPending();
        await PhotoWork.Drain();
    }

    private static FileMeta.Row FileRow(Env e) => FileMeta.Read("foto.jpg", new MemoryStream(System.IO.File.ReadAllBytes(e.File)), TimeZoneInfo.Utc)!;

    private static async Task<JsonElement> Meta(Env e) =>
        (await e.C.GetFromJsonAsync<JsonElement>("/api/gallery/external")).GetProperty("meta").EnumerateArray().Single(x => x.GetProperty("key").GetString() == e.Id);

    private static int? N(JsonElement m, string k) => m.TryGetProperty(k, out var p) && p.ValueKind == JsonValueKind.Number ? p.GetInt32() : null;
    private static string? S(JsonElement m, string k) => m.TryGetProperty(k, out var p) && p.ValueKind == JsonValueKind.String ? p.GetString() : null;

    private static bool Marked(Env e) => e.Dora.Db.Scalar("SELECT 1 FROM photo_marks WHERE key = $k", ("$k", e.Id)) != null;

    private static void Writable(Env e) =>
        e.Config.Update(s => s.ExternalFolders = [new ExternalFolderDef { Id = e.Mount, Name = "Kamera", Path = e.Root, ReadOnly = false }]);

    private static async Task Flush(Env e, bool all = true)
    {
        PhotoPending.Request(e.Dora, e.Config, all);
        await GalleryInfo.AllPending();
    }

    [Fact]
    public Task Schreibbar_Angaben_landen_in_der_Datei_und_der_Vermerk_verschwindet() => Run("pp1", readOnly: false, async e =>
    {
        await Info(e, new { items = new[] { e.Id }, rating = 2, pick = 1, title = "Hafen", addKeywords = new[] { "Meer", "Boot" } });
        var row = FileRow(e);
        Assert.Equal(2, row.Rating);
        Assert.Equal(1, row.Pick);
        Assert.Equal("Hafen", row.Title);
        Assert.Equal(["boot", "meer"], row.Keywords!.Split('\n').Select(k => k.ToLowerInvariant()).Order());
        Assert.Equal("red", row.Label);
        Assert.Null(PhotoPending.Of(e.Dora.Db, e.Id));
        Assert.False(Marked(e));
        var m = await Meta(e);
        Assert.Equal(2, N(m, "rating"));
        Assert.Equal("Hafen", S(m, "title"));

        // Stichwort entfernen: nur dieses fällt in der Datei weg
        await Info(e, new { items = new[] { e.Id }, removeKeywords = new[] { "boot" } });
        Assert.Equal("Meer", FileRow(e).Keywords);
        Assert.Null(PhotoPending.Of(e.Dora.Db, e.Id));
    });

    [Fact]
    public Task Nur_zum_Lesen_bleibt_vermerkt_und_wird_nachgeholt_sobald_schreibbar() => Run("pp2", readOnly: true, async e =>
    {
        var before = System.IO.File.ReadAllBytes(e.File);
        await Info(e, new { items = new[] { e.Id }, rating = 3, title = "Berg" });
        Assert.Equal(before, System.IO.File.ReadAllBytes(e.File));
        var p = PhotoPending.Of(e.Dora.Db, e.Id);
        Assert.NotNull(p);
        Assert.Equal(["rating", "title"], p!.Fields);
        Assert.NotNull(p.Error);
        var m = await Meta(e);
        Assert.Equal(3, N(m, "rating"));
        Assert.Equal("Berg", S(m, "title"));

        // Neu einlesen (Datei mit neuer Zeit): der Vermerk geht weiter vor
        System.IO.File.SetLastWriteTimeUtc(e.File, DateTime.UtcNow.AddHours(-1));
        await Scan(e.Config);
        await GalleryFolders.FullAsync(e.Dora, e.Config, e.Src, DateTime.UtcNow.AddMinutes(1), null, CancellationToken.None);
        Assert.Equal(3, N(await Meta(e), "rating"));
        Assert.NotNull(PhotoPending.Of(e.Dora.Db, e.Id));

        // Wieder schreibbar: nachgeholt
        Writable(e);
        await Flush(e);
        var row = FileRow(e);
        Assert.Equal(3, row.Rating);
        Assert.Equal("Berg", row.Title);
        Assert.Null(PhotoPending.Of(e.Dora.Db, e.Id));
        Assert.False(Marked(e));
        Assert.Equal(3, N(await Meta(e), "rating"));
    });

    [Fact]
    public Task Aenderung_von_aussen_nach_dem_Vermerk_die_Datei_gilt() => Run("pp3", readOnly: true, async e =>
    {
        await Info(e, new { items = new[] { e.Id }, rating = 3, title = "Berg" });
        // Lightroom ändert danach die Bewertung, den Titel nicht
        var changed = PhotoMeta.WriteJpeg(System.IO.File.ReadAllBytes(e.File), new PhotoMeta.Fields(Rating: 5));
        System.IO.File.WriteAllBytes(e.File, changed);
        System.IO.File.SetLastWriteTimeUtc(e.File, DateTime.UtcNow.AddSeconds(5));
        Writable(e);
        await Flush(e);
        var row = FileRow(e);
        Assert.Equal(5, row.Rating);
        Assert.Equal("Berg", row.Title);
        Assert.Null(PhotoPending.Of(e.Dora.Db, e.Id));
        Assert.False(Marked(e));
        var m = await Meta(e);
        Assert.Equal(5, N(m, "rating"));
        Assert.Equal("Berg", S(m, "title"));
    });

    [Fact]
    public Task Aenderung_von_aussen_vor_dem_Vermerk_der_Vermerk_gilt() => Run("pp4", readOnly: true, async e =>
    {
        // Datei schon vorher geändert, aber noch nicht eingelesen: dmOffice kennt den alten Wert
        var changed = PhotoMeta.WriteJpeg(System.IO.File.ReadAllBytes(e.File), new PhotoMeta.Fields(Rating: 5, Title: "Draußen"));
        System.IO.File.WriteAllBytes(e.File, changed);
        System.IO.File.SetLastWriteTimeUtc(e.File, DateTime.UtcNow.AddMinutes(-30));
        await Info(e, new { items = new[] { e.Id }, rating = 1 });
        Writable(e);
        await Flush(e);
        var row = FileRow(e);
        Assert.Equal(1, row.Rating);
        // Nicht geänderte Angaben bleiben, wie sie in der Datei stehen
        Assert.Equal("Draußen", row.Title);
        Assert.Null(PhotoPending.Of(e.Dora.Db, e.Id));
    });

    [Fact]
    public Task Neustart_holt_Vermerke_aus_der_Datenbank_nach() => Run("pp5", readOnly: true, async e =>
    {
        await Info(e, new { items = new[] { e.Id }, pick = -1, label = "green" });
        var p = PhotoPending.Of(e.Dora.Db, e.Id);
        Assert.NotNull(p);
        // Der Fehlschlag hat den nächsten Versuch hinausgeschoben: ein gewöhnlicher Durchgang lässt ihn liegen
        Writable(e);
        await Flush(e, all: false);
        Assert.NotNull(PhotoPending.Of(e.Dora.Db, e.Id));
        // Nach dem Start nimmt der Hintergrund alle Vermerke, auch die noch nicht fälligen
        new PhotoPendingJob(_fx.Factory.Services.GetRequiredService<Spaces>(), e.Config, Microsoft.Extensions.Logging.Abstractions.NullLogger<PhotoPendingJob>.Instance).RunOnce(all: true);
        await GalleryInfo.AllPending();
        var row = FileRow(e);
        Assert.Equal(-1, row.Pick);
        Assert.Equal("green", row.Label);
        Assert.Null(PhotoPending.Of(e.Dora.Db, e.Id));
    });

    [Fact]
    public Task Angaben_in_die_Fotos_schreiben_deaktiviert_nachgeholt_beim_Aktivieren() => Run("pp6", readOnly: false, async e =>
    {
        // Vermerk bei nur zum Lesen, dann wird „Angaben in die Fotos schreiben“ deaktiviert: nichts wird geschrieben
        e.Config.Update(s => s.ExternalFolders = [new ExternalFolderDef { Id = e.Mount, Name = "Kamera", Path = e.Root, ReadOnly = true }]);
        await Info(e, new { items = new[] { e.Id }, rating = 2 });
        Writable(e);
        Assert.Equal(HttpStatusCode.OK, (await e.C.PutAsJsonAsync("/api/gallery/settings", new { writeXmp = false })).StatusCode);
        await Flush(e);
        Assert.Equal(4, FileRow(e).Rating);
        Assert.Equal(2, N(await Meta(e), "rating"));
        // Wieder aktiviert: nachgeholt
        Assert.Equal(HttpStatusCode.OK, (await e.C.PutAsJsonAsync("/api/gallery/settings", new { writeXmp = true })).StatusCode);
        await GalleryInfo.AllPending();
        Assert.Equal(2, FileRow(e).Rating);
        Assert.Null(PhotoPending.Of(e.Dora.Db, e.Id));
    });

    [Fact]
    public Task Schalter_aus_bisheriges_Verhalten() => Run("pp7", readOnly: true, async e =>
    {
        await Info(e, new { items = new[] { e.Id }, rating = 2 });
        Assert.Null(PhotoPending.Of(e.Dora.Db, e.Id));
        Assert.Equal(2, N(await Meta(e), "rating"));
        Assert.Equal(4, FileRow(e).Rating);
    }, featureOn: false);
}
