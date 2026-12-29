using System.Net;
using System.Text;
using System.Text.Json;
using DmOffice.Core;
using DmOffice.Notes;
using Microsoft.Extensions.DependencyInjection;
using Notizi.Sync;

namespace DmOffice.Tests;

/// <summary>Tabellen im Web-Editor (notetables): einfügen, ändern, löschen; unveränderte Tabellen aus der Haftnotiz bleiben zeichengleich;
/// Tabellen mit Bild bleiben gesperrt.</summary>
[Collection("server")]
public class NoteTablesTests : IClassFixture<SharedCalendarFixture>
{
    private readonly SharedCalendarFixture _fx;
    public NoteTablesTests(SharedCalendarFixture fx) => _fx = fx;

    private static async Task<JsonElement> Json(HttpResponseMessage r)
    {
        var body = await r.Content.ReadAsStringAsync();
        Assert.True(r.IsSuccessStatusCode, $"{(int)r.StatusCode}: {body}");
        return body.Length == 0 ? default : JsonDocument.Parse(body).RootElement.Clone();
    }

    private static Task<HttpResponseMessage> Put(HttpClient c, long id, object[] blocks, string? version) =>
        c.PutAsync($"/api/notes/{id}/content", new StringContent(JsonSerializer.Serialize(new { blocks, plain = "x", version }), Encoding.UTF8, "application/json"));

    // So schreibt die Haftnotiz (HtmlFormat.WriteTable): colgroup mit data-width, tbody, td mit Absätzen, colspan
    private const string FromSticky =
        "<table data-cellspacing=\"0\" style=\"margin:4px 0px 8px 0px\"><colgroup><col data-width=\"120\" style=\"width:120px\"/><col data-width=\"1*\"/><col data-width=\"auto\"/></colgroup>" +
        "<tbody><tr style=\"font-weight:700;background-color:#80808022\"><td colspan=\"2\" style=\"padding:4px 6px 4px 6px;border-width:0px 1px 1px 0px;border-color:#80808055\"><p>Zutat</p></td><td style=\"padding:4px 6px 4px 6px\"><p>Menge</p></td></tr>" +
        "<tr><td><p>Mehl</p></td><td><p></p></td><td><p>200 g</p></td></tr></tbody></table>";

    private (HttpClient anna, NotesDb notes) Anna()
    {
        var anna = _fx.As("anna");
        var notes = NotesDb.Of(_fx.Factory.Services.GetRequiredService<Spaces>().Get(_fx.Users["anna"].Id));
        return (anna, notes);
    }

    [Fact]
    public async Task Tabelle_der_Haftnotiz_bleibt_zeichengleich_und_ist_nicht_gesperrt()
    {
        var (anna, notes) = Anna();
        var id = notes.CreateNote(null);
        var original = $"<div data-notizi=\"1\"><p>Rezept</p>{FromSticky}</div>";
        notes.SaveNote(id, original, "Rezept\nMehl");
        var note = await Json(await anna.GetAsync($"/api/notes/{id}"));
        Assert.Equal([false, false], note.GetProperty("protected").EnumerateArray().Select(x => x.GetBoolean()).ToArray());
        // Spaltenbreiten und Zellabstand kommen im Editor an
        var served = note.GetProperty("blocks")[1].GetString()!;
        Assert.Contains("data-width=\"120\"", served);
        Assert.Contains("data-cellspacing=\"0\"", served);
        Assert.Contains("colspan=\"2\"", served);

        // Nur der Text darüber ändert sich, die Tabelle geht als Nummer zurück
        var v = note.GetProperty("version").GetString();
        await Json(await Put(anna, id, [new { html = "<p>Rezept für Gänsekeulen</p>" }, new { i = 1 }], v));
        Assert.Equal($"<div data-notizi=\"1\"><p>Rezept für Gänsekeulen</p>{FromSticky}</div>", notes.GetNote(id)!.Html);
    }

    [Fact]
    public async Task Im_Web_eingefuegte_Tabelle_laesst_sich_aendern_erweitern_und_loeschen()
    {
        var (anna, notes) = Anna();
        var id = notes.CreateNote(null);
        notes.SaveNote(id, "<div data-notizi=\"1\"><p>Liste</p></div>", "Liste");
        var v = (await Json(await anna.GetAsync($"/api/notes/{id}"))).GetProperty("version").GetString();

        const string cell = "style=\"padding:4px 6px 4px 6px;border-width:0px 1px 1px 0px;border-color:#80808055\"";
        string Table(string a, string b, string c, string d) =>
            "<table data-cellspacing=\"0\" style=\"margin:4px 0px 8px 0px\"><colgroup><col data-width=\"auto\"></col><col data-width=\"auto\"></col></colgroup><tbody>" +
            $"<tr><td {cell}><p>{a}</p></td><td {cell}><p>{b}</p></td></tr><tr><td {cell}><p>{c}</p></td><td {cell}><p>{d}</p></td></tr></tbody></table>";
        var r = await Json(await Put(anna, id, [new { i = 0 }, new { html = Table("A", "B", "C", "D") }, new { html = "<p></p>" }], v));
        v = r.GetProperty("version").GetString();
        var note = await Json(await anna.GetAsync($"/api/notes/{id}"));
        Assert.Equal([false, false, false], note.GetProperty("protected").EnumerateArray().Select(x => x.GetBoolean()).ToArray());
        var html = notes.GetNote(id)!.Html;
        Assert.Contains("<col data-width=\"auto\" />", html);   // XHTML: Spalte geschlossen
        Assert.Contains("<td", html);
        Assert.Contains("border-width", html);                  // Zellrahmen überlebt die Bereinigung
        Assert.Contains("colgroup", html);
        // wohlgeformt: die Haftnotiz liest es
        System.Xml.Linq.XElement.Parse("<root>" + html + "</root>");

        // Zelle ändern, Zeile anhängen
        var changed = Table("A", "B", "C", "D neu").Replace("</tbody>", $"<tr><td {cell}><p>E</p></td><td {cell}><p>F</p></td></tr></tbody>");
        r = await Json(await Put(anna, id, [new { i = 0 }, new { html = changed }, new { i = 2 }], v));
        v = r.GetProperty("version").GetString();
        Assert.Contains("D neu", notes.GetNote(id)!.Html);
        Assert.Contains("<p>F</p>", notes.GetNote(id)!.Html);

        // Löschen
        await Json(await Put(anna, id, [new { i = 0 }, new { i = 2 }], v));
        Assert.DoesNotContain("<table", notes.GetNote(id)!.Html);
    }

    [Fact]
    public async Task Tabelle_mit_Bild_bleibt_gesperrt()
    {
        var (anna, notes) = Anna();
        var id = notes.CreateNote(null);
        const string withImg = "<table><tbody><tr><td><p><img src=\"blob:abc\" /></p></td></tr></tbody></table>";
        notes.SaveNote(id, $"<div data-notizi=\"1\"><p>x</p>{withImg}</div>", "x");
        var note = await Json(await anna.GetAsync($"/api/notes/{id}"));
        Assert.Equal([false, true], note.GetProperty("protected").EnumerateArray().Select(x => x.GetBoolean()).ToArray());
        var v = note.GetProperty("version").GetString();
        var bad = await Put(anna, id, [new { i = 0 }, new { html = withImg.Replace("<tbody>", "<tbody><tr><td><p>neu</p></td></tr>") }], v);
        Assert.Equal(HttpStatusCode.BadRequest, bad.StatusCode);
    }

    [Fact]
    public async Task Ohne_Schalter_bleibt_die_Tabelle_gesperrt()
    {
        var before = Features.InReleaseOff.ToList();
        Features.Set(before.Append(Features.NoteTables));
        try
        {
            var (anna, notes) = Anna();
            var id = notes.CreateNote(null);
            notes.SaveNote(id, $"<div data-notizi=\"1\"><p>x</p>{FromSticky}</div>", "x");
            var note = await Json(await anna.GetAsync($"/api/notes/{id}"));
            Assert.Equal([false, true], note.GetProperty("protected").EnumerateArray().Select(x => x.GetBoolean()).ToArray());
            var v = note.GetProperty("version").GetString();
            Assert.Equal(HttpStatusCode.BadRequest, (await Put(anna, id, [new { i = 0 }, new { html = FromSticky.Replace("Mehl", "Reis") }], v)).StatusCode);
        }
        finally { Features.Set(before); }
    }
    /// <summary>Ein PC (Haftnotiz) und der Server am selben Abgleichordner; die Notiz mit Tabelle stammt vom PC.</summary>
    private async Task WithPc(Func<HttpClient, NotesDb, long, NotesDb, Func<Task<SyncReport>>, Func<Task<SyncReport>>, Task> run)
    {
        var (anna, notes) = Anna();
        var dir = Directory.CreateTempSubdirectory("dmtab");
        try
        {
            var pc = new NotesDb(new UserDb(Path.Combine(dir.FullName, "pc.db"), new byte[32], "test"));
            var folder = Path.Combine(dir.FullName, "abgleich");
            var store = await SyncStore.CreateAsync(new FileTransport(folder), "tabellen-passwort-1234567", 1000);
            Task<SyncReport> PcSync() => new SyncEngine(store, pc, "BUERO-PC").RunAsync();
            Task<SyncReport> ServerSync() => new SyncEngine(store, notes, "dmOffice").RunAsync();

            var onPc = pc.CreateNote(null);
            pc.ApplyNote(new NoteItem
            {
                Id = pc.GetNote(onPc)!.SyncId, Rev = 2, Created = DateTime.UtcNow, Modified = DateTime.UtcNow, Color = "",
                Html = $"<div data-notizi=\"1\"><p>Rezept</p>{FromSticky}</div>", Plain = "Rezept\r\nMehl", Title = "Rezept"
            }, new BlobCollector(store.Crypto));
            var syncId = pc.GetNote(onPc)!.SyncId;
            Assert.Empty((await PcSync()).Problems);
            Assert.Empty((await ServerSync()).Problems);
            var id = notes.GetAllActive().Single(n => n.SyncId == syncId).Id;
            // Danach weg: Annas Notizen gehen sonst in den Abgleich der anderen Tests mit
            try { await run(anna, notes, id, pc, ServerSync, PcSync); }
            finally { notes.DeleteNote(id); }
        }
        finally { try { dir.Delete(true); } catch (IOException) { } }
    }

    [Fact]
    public async Task Im_Web_geaenderte_Tabelle_uebernimmt_der_PC_ohne_Kopie()
    {
        await WithPc(async (anna, notes, id, pc, serverSync, pcSync) =>
        {
            var syncId = notes.GetNote(id)!.SyncId;
            var note = await Json(await anna.GetAsync($"/api/notes/{id}"));
            var v = note.GetProperty("version").GetString();
            var served = note.GetProperty("blocks")[1].GetString()!;
            // Zelle ändern, danach nur noch den Text darüber: Der PC sieht beides erst zusammen
            var r = await Json(await Put(anna, id, [new { i = 0 }, new { html = served.Replace("Mehl", "Dinkelmehl") }], v));
            await Json(await Put(anna, id, [new { html = "<p>Rezept für Brot</p>" }, new { i = 1 }], r.GetProperty("version").GetString()));

            Assert.Empty((await serverSync()).Problems);
            var report = await pcSync();
            Assert.Empty(report.Problems);
            Assert.Equal(0, report.Conflicts);
            Assert.DoesNotContain(pc.GetAllActive(), n => n.SyncId != syncId && n.Plain.Contains("Rezept"));
            Assert.Equal(notes.GetNote(id)!.Html, pc.GetAllActive().Single(n => n.SyncId == syncId).Html);

            // Der nächste Abgleich des Servers bringt die alte Fassung nicht zurück
            Assert.Empty((await serverSync()).Problems);
            var web = await Json(await anna.GetAsync($"/api/notes/{id}"));
            Assert.Contains("Dinkelmehl", web.GetProperty("blocks")[1].GetString());
            Assert.Contains("Rezept für Brot", web.GetProperty("blocks")[0].GetString());
        });
    }

    /// <summary>Eine Kopie in eine andere Datenbank (eigene Notiz in einen geteilten Ordner) ist eine neue Notiz: Sie gilt nicht als
    /// Fassung mit im Web geänderter Tabelle, der PC prüft spätere Fassungen aus dem Web an ihr wie sonst.</summary>
    [Fact]
    public async Task Kopie_einer_Notiz_mit_im_Web_geaenderter_Tabelle_wird_wieder_geprueft()
    {
        await WithPc(async (anna, notes, id, pc, serverSync, pcSync) =>
        {
            var blobs = new BlobCollector(SyncCrypto.Create("x", 1000).Crypto);
            var note = await Json(await anna.GetAsync($"/api/notes/{id}"));
            var served = note.GetProperty("blocks")[1].GetString()!;
            await Json(await Put(anna, id, [new { i = 0 }, new { html = served.Replace("Mehl", "Dinkelmehl") }], note.GetProperty("version").GetString()));
            Assert.Null(notes.ExportNote(notes.GetNote(id)!.SyncId, blobs).Editor);

            var dir = Directory.CreateTempSubdirectory("dmtabcopy");
            try
            {
                var other = new NotesDb(new UserDb(Path.Combine(dir.FullName, "other.db"), new byte[32], "test"));
                var copy = other.GetNote(other.ImportFrom(notes, id, null, new()))!;
                Assert.Contains("Dinkelmehl", copy.Html);
                Assert.Equal(NoteItem.BasicEditor, other.ExportNote(copy.SyncId, blobs).Editor);
            }
            finally { try { dir.Delete(true); } catch (IOException) { } }
        });
    }

    /// <summary>Eine wiederhergestellte Version mit anderer Tabelle nimmt der PC an wie eine Tabellenänderung im Web-Editor.</summary>
    [Fact]
    public async Task Wiederhergestellte_Version_mit_anderer_Tabelle_uebernimmt_der_PC_ohne_Kopie()
    {
        await WithPc(async (anna, notes, id, pc, serverSync, pcSync) =>
        {
            var syncId = notes.GetNote(id)!.SyncId;
            var blobs = new BlobCollector(SyncCrypto.Create("x", 1000).Crypto);
            var note = await Json(await anna.GetAsync($"/api/notes/{id}"));
            var served = note.GetProperty("blocks")[1].GetString()!;
            await Json(await Put(anna, id, [new { i = 0 }, new { html = served.Replace("Mehl", "Dinkelmehl") }], note.GetProperty("version").GetString()));
            Assert.Empty((await serverSync()).Problems);
            Assert.Empty((await pcSync()).Problems);
            // Der PC liefert die Notiz neu: Ab hier misst er Fassungen aus dem Web wieder an seinem Stand
            var item = pc.ExportNote(syncId, blobs);
            item.Rev++; item.Html = item.Html.Replace("Rezept", "Rezept vom PC"); item.Modified = DateTime.UtcNow;
            pc.ApplyNote(item, blobs);
            Assert.Empty((await pcSync()).Problems);
            Assert.Empty((await serverSync()).Problems);
            Assert.Contains("Rezept vom PC", notes.GetNote(id)!.Html);

            var first = notes.Versions(id).Single(v => notes.Version(id, v.Id)!.Html.Contains("<p>Mehl</p>"));
            await Json(await anna.PostAsync($"/api/notes/{id}/versions/{first.Id}/restore", null));
            Assert.Contains("<p>Mehl</p>", notes.GetNote(id)!.Html);
            Assert.Empty((await serverSync()).Problems);
            var report = await pcSync();
            Assert.Empty(report.Problems);
            Assert.Equal(0, report.Conflicts);
            Assert.Equal(notes.GetNote(id)!.Html, pc.GetAllActive().Single(n => n.SyncId == syncId).Html);
            Assert.Empty((await serverSync()).Problems);
            Assert.Contains("<p>Mehl</p>", notes.GetNote(id)!.Html);
        });
    }

    [Fact]
    public async Task Ohne_Tabellenaenderung_prueft_der_PC_die_Fassung_aus_dem_Web_weiter()
    {
        await WithPc(async (anna, notes, id, pc, serverSync, pcSync) =>
        {
            var syncId = notes.GetNote(id)!.SyncId;
            var blobs = new BlobCollector(SyncCrypto.Create("x", 1000).Crypto);
            var v = (await Json(await anna.GetAsync($"/api/notes/{id}"))).GetProperty("version").GetString();
            var r = await Json(await Put(anna, id, [new { html = "<p>Rezept für Brot</p>" }, new { i = 1 }], v));
            Assert.Equal(NoteItem.BasicEditor, notes.ExportNote(syncId, blobs).Editor);

            // Nach einer Tabellenänderung gilt die Notiz als vollständige Fassung, bis der PC sie neu liefert
            var served = (await Json(await anna.GetAsync($"/api/notes/{id}"))).GetProperty("blocks")[1].GetString()!;
            await Json(await Put(anna, id, [new { i = 0 }, new { html = served.Replace("Mehl", "Dinkelmehl") }], r.GetProperty("version").GetString()));
            Assert.Null(notes.ExportNote(syncId, blobs).Editor);
            Assert.Empty((await serverSync()).Problems);
            Assert.Equal(0, (await pcSync()).Conflicts);

            var onPc = pc.GetAllActive().Single(n => n.SyncId == syncId);
            var item = pc.ExportNote(syncId, blobs);
            item.Rev++; item.Html = onPc.Html.Replace("Rezept für Brot", "Brot vom PC"); item.Modified = DateTime.UtcNow;
            pc.ApplyNote(item, blobs);
            Assert.Empty((await pcSync()).Problems);
            Assert.Empty((await serverSync()).Problems);
            Assert.Contains("Brot vom PC", notes.GetNote(id)!.Html);
            v = (await Json(await anna.GetAsync($"/api/notes/{id}"))).GetProperty("version").GetString();
            await Json(await Put(anna, id, [new { html = "<p>Brot</p>" }, new { i = 1 }], v));
            Assert.Equal(NoteItem.BasicEditor, notes.ExportNote(syncId, blobs).Editor);
        });
    }
}
