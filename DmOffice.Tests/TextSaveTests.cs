// [feature:textedit]
using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using DmOffice.Core;
using DmOffice.Dav;
using Microsoft.Extensions.DependencyInjection;

namespace DmOffice.Tests;

/// <summary>Textdatei aus dem Texteditor speichern (PUT /api/files/text): Bytes bleiben, wie sie kommen; Stand, Rechte, Grenzen, Versionen.</summary>
[Collection("server")]
public class TextSaveTests : IClassFixture<SharedCalendarFixture>, IDisposable
{
    private readonly SharedCalendarFixture _fx;
    private readonly IReadOnlyCollection<string> _off = Features.InReleaseOff.ToList();
    public TextSaveTests(SharedCalendarFixture fx) { _fx = fx; Features.Set(_off.Where(x => x != Features.TextEdit)); }
    public void Dispose() => Features.Set(_off);

    private UserDb Db => _fx.Factory.Services.GetRequiredService<Spaces>().Get(_fx.Users["anna"].Id).Db;

    private string NewFile(byte[] data, string name = "notiz.txt")
    {
        var dir = "Texte-" + Guid.NewGuid().ToString("N")[..8];
        FileStore.EnsureDir(Db, dir);
        FileStore.Put(Db, dir + "/" + name, data, null);
        return dir + "/" + name;
    }

    private string Etag(string path) => FileStore.Get(Db, path)!.Etag;
    private byte[] Content(string path) { using var s = FileStore.OpenRead(Db, path); using var m = new MemoryStream(); s.CopyTo(m); return m.ToArray(); }
    private int Versions(string path) => FileStore.Versions(Db, FileStore.Get(Db, path)!.FileId).Count;

    private async Task<HttpResponseMessage> Put(string path, byte[] data, string? etag, string user = "anna", string? sitting = null, bool @explicit = false)
    {
        var url = "/api/files/text?path=" + Uri.EscapeDataString(path) + (sitting == null ? "" : "&sitting=" + sitting) + (@explicit ? "&explicit=1" : "");
        var req = new HttpRequestMessage(HttpMethod.Put, url) { Content = new ByteArrayContent(data) };
        if (etag != null) req.Headers.TryAddWithoutValidation("If-Match", etag);
        return await _fx.As(user).SendAsync(req);
    }

    public static TheoryData<string, byte[]> Samples => new()
    {
        { "UTF-8 mit BOM und CRLF", [0xEF, 0xBB, 0xBF, .. Encoding.UTF8.GetBytes("Grüße\r\nzweite Zeile\r\n")] },
        { "UTF-16 LE", [0xFF, 0xFE, .. Encoding.Unicode.GetBytes("Grüße\r\n")] },
        { "UTF-16 BE", [0xFE, 0xFF, .. Encoding.BigEndianUnicode.GetBytes("Grüße\n")] },
        { "Windows-1252", [0x47, 0x72, 0xFC, 0xDF, 0x65, 0x20, 0x80, 0x0D, 0x0A] },
        { "gemischte Zeilenenden", Encoding.UTF8.GetBytes("a\r\nb\nc\rd") },
        { "leer", [] },
    };

    [Theory]
    [MemberData(nameof(Samples))]
    public async Task Die_Bytes_liegen_danach_unveraendert_in_der_Datei(string what, byte[] data)
    {
        var path = NewFile(Encoding.UTF8.GetBytes("vorher"));
        var r = await Put(path, data, Etag(path));
        Assert.True(r.IsSuccessStatusCode, what + ": " + (int)r.StatusCode + " " + await r.Content.ReadAsStringAsync());
        var body = await r.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(Etag(path), body.GetProperty("etag").GetString());
        Assert.Equal(path, body.GetProperty("path").GetString());
        Assert.Equal(data, Content(path));
    }

    [Fact]
    public async Task Ohne_Stand_mit_Stern_oder_veraltetem_Stand_wird_nichts_ueberschrieben()
    {
        var old = Encoding.UTF8.GetBytes("vorher");
        var path = NewFile(old);
        var first = Etag(path);
        Assert.Equal(428, (int)(await Put(path, [1], null)).StatusCode);
        Assert.Equal(428, (int)(await Put(path, [1], "*")).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await Put(path, Encoding.UTF8.GetBytes("anderer"), first)).StatusCode);
        // Jemand anderes hat gespeichert: Der eigene, veraltete Stand überschreibt das nicht
        var r = await Put(path, Encoding.UTF8.GetBytes("meins"), first);
        Assert.Equal(HttpStatusCode.Conflict, r.StatusCode);
        Assert.True((await r.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("conflict").GetBoolean());
        Assert.Equal("anderer", Encoding.UTF8.GetString(Content(path)));
    }

    [Fact]
    public async Task Angelegt_wird_nichts_und_eigene_Formate_bleiben_unberuehrt()
    {
        var path = NewFile(Encoding.UTF8.GetBytes("x"));
        Assert.Equal(HttpStatusCode.NotFound, (await Put(path[..path.LastIndexOf('/')] + "/gibtesnicht.txt", [1], "\"abc\"")).StatusCode);
        string[] names = ["a.dmdoc", "a.dmtable"];
        foreach (var name in names)
        {
            var own = NewFile(Encoding.UTF8.GetBytes("{}"), name);
            var before = Etag(own);
            Assert.Equal(HttpStatusCode.BadRequest, (await Put(own, [1], before)).StatusCode);
            Assert.Equal(before, Etag(own));
        }
    }

    [Theory]
    [InlineData("/")]
    [InlineData("\\")]
    [InlineData("//")]
    public async Task Eigene_Formate_bleiben_auch_mit_Trennzeichen_am_Ende_zu(string end)
    {
        var own = NewFile(Encoding.UTF8.GetBytes("{}"), "a.dmdoc");
        var before = Etag(own);
        Assert.Equal(HttpStatusCode.BadRequest, (await Put(own + end, [1], before)).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await Put("/" + own + end, [1], before)).StatusCode);
        Assert.Equal(before, Etag(own));
        Assert.Equal("{}", Encoding.UTF8.GetString(Content(own)));
    }


    [Fact]
    public async Task Geteilte_Dateien_landen_beim_Besitzer_und_dessen_eigene_Formate_bleiben_zu()
    {
        var text = NewFile(Encoding.UTF8.GetBytes("alt"));
        var dir = text[..text.LastIndexOf('/')];
        FileStore.Put(Db, dir + "/a.dmdoc", Encoding.UTF8.GetBytes("{}"), null);
        var shares = _fx.Factory.Services.GetRequiredService<FolderShareStore>();
        string anna = _fx.Users["anna"].Id, ben = _fx.Users["ben"].Id, cleo = _fx.Users["cleo"].Id;
        // Der Ordner, und das Dokument noch einmal einzeln: Beim Empfänger heißt es „a (von Anna).dmdoc“
        long folder = FileStore.Get(Db, dir)!.FileId, doc = FileStore.Get(Db, dir + "/a.dmdoc")!.FileId;
        shares.Set(anna, folder, [ben, cleo], [cleo]);
        shares.Set(anna, doc, [ben]);
        try
        {
            string at = $"Mit mir geteilt/{dir} (von Anna)", before = Etag(dir + "/a.dmdoc");
            foreach (var own in new[] { at + "/a.dmdoc", at + "/a.dmdoc/", at + "//a.dmdoc", "Mit mir geteilt/a (von Anna).dmdoc" })
                Assert.Equal(HttpStatusCode.BadRequest, (await Put(own, [1], before, "ben")).StatusCode);
            Assert.Equal("{}", Encoding.UTF8.GetString(Content(dir + "/a.dmdoc")));

            // Wer nur lesen darf, schreibt nichts
            Assert.Equal(HttpStatusCode.Forbidden, (await Put(at + "/notiz.txt", [1], Etag(text), "cleo")).StatusCode);
            Assert.Equal("alt", Encoding.UTF8.GetString(Content(text)));
            var r = await Put(at + "/notiz.txt", Encoding.UTF8.GetBytes("von Ben"), Etag(text), "ben");
            Assert.Equal(HttpStatusCode.OK, r.StatusCode);
            Assert.Equal(at + "/notiz.txt", (await r.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("path").GetString());
            Assert.Equal("von Ben", Encoding.UTF8.GetString(Content(text)));
        }
        finally { shares.Set(anna, folder, []); shares.Set(anna, doc, []); }
    }

    [Fact]
    public async Task Zu_gross_wird_abgewiesen()
    {
        var path = NewFile(Encoding.UTF8.GetBytes("x"));
        var before = Etag(path);
        Assert.Equal(413, (int)(await Put(path, new byte[TextSave.MaxBytes + 1], before)).StatusCode);
        Assert.Equal(before, Etag(path));
    }

    [Fact]
    public async Task Ohne_Schalter_gibt_es_den_Weg_nicht()
    {
        var path = NewFile(Encoding.UTF8.GetBytes("x"));
        Features.Set(_off.Append(Features.TextEdit));
        Assert.Equal(HttpStatusCode.NotFound, (await Put(path, [1], Etag(path))).StatusCode);
        Assert.Equal("x", Encoding.UTF8.GetString(Content(path)));
    }

    [Fact]
    public async Task Fremde_Dateien_und_Ordner_ohne_Schreibrecht_bleiben_zu()
    {
        var path = NewFile(Encoding.UTF8.GetBytes("x"));
        var before = Etag(path);
        // Ben sieht Annas Ordner nicht: Unter demselben Pfad liegt bei ihm nichts
        Assert.Equal(HttpStatusCode.NotFound, (await Put(path, [1], before, "ben")).StatusCode);
        Assert.Equal(before, Etag(path));
    }

    [Fact]
    public async Task Automatisches_Speichern_einer_Bearbeitung_wird_gebuendelt_ausdrueckliches_ergibt_eine_Version()
    {
        var path = NewFile(Encoding.UTF8.GetBytes("Anfang"));
        Assert.Equal(0, Versions(path));
        async Task Save(string text, bool @explicit = false) => Assert.Equal(HttpStatusCode.OK, (await Put(path, Encoding.UTF8.GetBytes(text), Etag(path), sitting: "sitzung1", @explicit: @explicit)).StatusCode);
        await Save("eins");
        Assert.Equal(1, Versions(path)); // der Stand vor der Bearbeitung
        await Save("zwei");
        await Save("drei");
        Assert.Equal(1, Versions(path)); // automatisch: keine weitere
        await Save("vier", true);
        Assert.Equal(2, Versions(path));
        Assert.Equal("vier", Encoding.UTF8.GetString(Content(path)));
    }

    [Fact]
    public void Textdateien_fuer_das_Fenster_von_Drive_nach_Name_und_Endung()
    {
        Assert.True(TextSave.Is("Ordner/Notiz.TXT"));
        Assert.True(TextSave.Is("a/Dockerfile"));
        Assert.True(TextSave.Is(".gitignore"));
        Assert.False(TextSave.Is("a/bild.png"));
        Assert.False(TextSave.Is("a/plan.dmtable"));
        Assert.False(TextSave.Is("a/ohne"));
        Features.Set(_off.Append(Features.TextEdit));
        Assert.False(TextSave.Is("Ordner/Notiz.txt"));
    }
}

// [/feature:textedit]
