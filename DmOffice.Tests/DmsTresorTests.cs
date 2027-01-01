using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using DmOffice.Core;
using DmOffice.Dms;
using DmOffice.Storage;

namespace DmOffice.Tests;

/// <summary>DMS im Tresor (docs/dms-konzept.md, „Tresor“): Ablage und Suche nur im offenen Tresor, nichts im offenen Bereich,
/// Ablage bei geschlossenem Tresor und Übernahme beim Öffnen, Verschieben zwischen den Bereichen.</summary>
[Collection("server")]
public class DmsTresorTests : IClassFixture<ChatFixture>
{
    private readonly ChatFixture _fx;
    public DmsTresorTests(ChatFixture fx)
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

    private static Task<HttpResponseMessage> Upload(HttpClient c, string profile, string name, string text) =>
        c.PostAsync("/api/dms/upload?profile=" + profile, new MultipartFormDataContent { { new ByteArrayContent(Encoding.UTF8.GetBytes(text)), "file", name } });

    private async Task Process(string login)
    {
        var space = _fx.Space(login);
        var store = DmsStore.ForTresor(space.Db, Tresor.DbOf(space.User.Id)!);
        await DmsImport.ProcessQueueAsync(space, DmsHost.Current!, 100, default, store);
    }

    [Fact]
    public async Task Dokumente_im_Tresor_offen_zu_und_verschieben()
    {
        var id = _fx.Id("cleo");
        Tresor.Delete(id);
        var c = _fx.As("cleo");
        await Json(await c.PostAsJsonAsync("/api/tresor/setup", new { password = "tresor-pass-1", name = "Testhandy" }));
        await Json(await c.GetAsync("/api/dms/profiles"));
        var profile = (await Json(await c.PostAsJsonAsync("/api/dms/profiles", new
        {
            name = "Privat", target = "tresor", folder = "Dokumente", folders = "{doc_year}", names = "{title}", unknown = "Unbekannt", follow = true, language = "de",
        }))).GetProperty("id").GetString()!;

        // Offen: liegt im Tresor, nicht im offenen Bereich
        await Json(await Upload(c, profile, "Befund.txt", "Befund Dr. Muster Blutwerte vom 03.02.2026"));
        await Process("cleo");
        var inTresor = await Json(await c.GetAsync("/api/dms/docs?area=tresor"));
        var doc = inTresor.GetProperty("items")[0];
        // [feature:dmsinternal]
        Assert.Equal($"{DmOffice.Dav.DmsAreas.DirOf(profile)}/.INBOX/Befund.txt", doc.GetProperty("path").GetString());
        // [feature:dmsinternal:else]
        // Assert.Equal("Dokumente/.INBOX/Befund.txt", doc.GetProperty("path").GetString());
        // [/feature:dmsinternal]
        Assert.Equal(1, (await Json(await c.GetAsync("/api/dms/docs?area=tresor&q=Blutwerte"))).GetProperty("total").GetInt32());
        Assert.Equal(0, (await Json(await c.GetAsync("/api/dms/docs"))).GetProperty("total").GetInt32());
        Assert.Null(_fx.Space("cleo").Db.Scalar("SELECT 1 FROM dms_text WHERE body LIKE '%Blutwerte%'"));
        Assert.Empty((await Json(await c.GetAsync("/api/files/search/content?q=Blutwerte"))).GetProperty("items").EnumerateArray());

        // Herunterladen aus dem offenen Tresor, unter dem Titel
        var docId = doc.GetProperty("id").GetInt64().ToString();
        HttpContent Pick(params string[] ids) => new FormUrlEncodedContent(ids.Select(x => new KeyValuePair<string, string>("ids", x)).Append(new("area", "tresor")));
        var one = await c.PostAsync("/api/dms/docs/download", Pick(docId));
        Assert.True(one.IsSuccessStatusCode);
        Assert.EndsWith(".txt", (one.Content.Headers.ContentDisposition?.FileNameStar ?? one.Content.Headers.ContentDisposition?.FileName ?? "").Trim('"'));
        Assert.Contains("Blutwerte", await one.Content.ReadAsStringAsync());

        // Zu: nicht lesbar, Neues wird verschlüsselt abgelegt und beim Öffnen übernommen
        await Json(await c.PostAsync("/api/tresor/close", null));
        Assert.Equal((HttpStatusCode)423, (await c.GetAsync("/api/dms/docs?area=tresor")).StatusCode);
        Assert.Equal((HttpStatusCode)423, (await c.PostAsync("/api/dms/docs/download", Pick(docId))).StatusCode);
        var up = await Json(await Upload(c, profile, "Rezept.txt", "Rezept Ibuprofen 10.02.2026"));
        Assert.True(up.GetProperty("files")[0].GetProperty("dropped").GetBoolean());
        Assert.Equal(1, Tresor.Pending(id));
        await Json(await c.PostAsJsonAsync("/api/tresor/open", new { password = "tresor-pass-1" }));
        Assert.Equal(0, Tresor.Pending(id));
        await Process("cleo");
        var pair = await Json(await c.GetAsync("/api/dms/docs?area=tresor"));
        Assert.Equal(2, pair.GetProperty("total").GetInt32());

        // Mehrere als ZIP
        var zipped = await c.PostAsync("/api/dms/docs/download", Pick([.. pair.GetProperty("items").EnumerateArray().Select(x => x.GetProperty("id").GetInt64().ToString())]));
        Assert.Equal("application/zip", zipped.Content.Headers.ContentType?.MediaType);
        using (var zip = new System.IO.Compression.ZipArchive(new MemoryStream(await zipped.Content.ReadAsByteArrayAsync())))
            Assert.Equal(2, zip.Entries.Count);

        // Aus dem Tresor holen: im offenen Bereich mit Angaben und Text, im Tresor weg
        var moved = await Json(await c.PostAsJsonAsync("/api/dms/docs/move-area", new { ids = new[] { doc.GetProperty("id").GetInt64() }, to = "files" }));
        Assert.Equal(1, moved.GetProperty("moved").GetInt32());
        var open = await Json(await c.GetAsync("/api/dms/docs?q=Blutwerte"));
        Assert.Equal(1, open.GetProperty("total").GetInt32());
        // [feature:dmsinternal]
        Assert.StartsWith(DmOffice.Dav.DmsAreas.Root + "/", open.GetProperty("items")[0].GetProperty("path").GetString());
        // [feature:dmsinternal:else]
        // Assert.StartsWith("Dokumente/", open.GetProperty("items")[0].GetProperty("path").GetString());
        // [/feature:dmsinternal]
        Assert.Equal(1, (await Json(await c.GetAsync("/api/dms/docs?area=tresor"))).GetProperty("total").GetInt32());

        // Unterbrochenes Verschieben (Kopie im Tresor fertig, die im offenen Bereich blieb): erneut verschieben löscht die offene Kopie
        var files = (await Json(await c.GetAsync("/api/dms/profiles"))).EnumerateArray().First(p => p.GetProperty("target").GetString() == "files").GetProperty("id").GetString()!;
        await Json(await Upload(c, files, "Laborbefund.txt", "Laborbefund Kalium 4,2 vom 05.02.2026"));
        await DmsImport.ProcessQueueAsync(_fx.Space("cleo"), DmsHost.Current!, 100, default);
        await Json(await Upload(c, profile, "Laborbefund.txt", "Laborbefund Kalium 4,2 vom 05.02.2026"));
        await Process("cleo");
        var both = (await Json(await c.GetAsync("/api/dms/docs?q=Kalium"))).GetProperty("items")[0].GetProperty("id").GetInt64();
        var merged = await Json(await c.PostAsJsonAsync("/api/dms/docs/move-area", new { ids = new[] { both }, to = "tresor" }));
        Assert.Equal(0, merged.GetProperty("moved").GetInt32());
        Assert.Equal(1, merged.GetProperty("merged").GetInt32());
        Assert.Equal(0, (await Json(await c.GetAsync("/api/dms/docs?q=Kalium"))).GetProperty("total").GetInt32());
        Assert.Equal(1, (await Json(await c.GetAsync("/api/dms/docs?area=tresor&q=Kalium"))).GetProperty("total").GetInt32());

        // Bestätigt verschoben: im Tresor nach dem Ordnermuster, nicht im Inbox-Ordner
        await Json(await Upload(c, files, "Lohnsteuer.txt", "Lohnsteuerbescheinigung 2025 vom 01.04.2026"));
        await DmsImport.ProcessQueueAsync(_fx.Space("cleo"), DmsHost.Current!, 100, default);
        var tax = (await Json(await c.GetAsync("/api/dms/docs?q=Lohnsteuerbescheinigung"))).GetProperty("items")[0].GetProperty("id").GetInt64();
        await Json(await c.PostAsJsonAsync("/api/dms/docs/batch", new { ids = new[] { tax }, change = new { confirm = true } }));
        await Json(await c.PostAsJsonAsync("/api/dms/docs/move-area", new { ids = new[] { tax }, to = "tresor", profile }));
        var taxDoc = (await Json(await c.GetAsync("/api/dms/docs?area=tresor&q=Lohnsteuerbescheinigung"))).GetProperty("items")[0];
        Assert.False(taxDoc.GetProperty("inbox").GetBoolean());
        Assert.DoesNotContain(".INBOX", taxDoc.GetProperty("path").GetString());

        // Zusammengeführt (Kopie im Tresor noch im Inbox-Ordner): bestätigt und nach dem Ordnermuster
        await Json(await Upload(c, files, "Rentenbescheid.txt", "Rentenbescheid Versicherungsverlauf vom 01.05.2026"));
        await DmsImport.ProcessQueueAsync(_fx.Space("cleo"), DmsHost.Current!, 100, default);
        await Json(await Upload(c, profile, "Rentenbescheid.txt", "Rentenbescheid Versicherungsverlauf vom 01.05.2026"));
        await Process("cleo");
        var rent = (await Json(await c.GetAsync("/api/dms/docs?q=Versicherungsverlauf"))).GetProperty("items")[0].GetProperty("id").GetInt64();
        await Json(await c.PostAsJsonAsync("/api/dms/docs/batch", new { ids = new[] { rent }, change = new { confirm = true } }));
        Assert.Equal(1, (await Json(await c.PostAsJsonAsync("/api/dms/docs/move-area", new { ids = new[] { rent }, to = "tresor", profile }))).GetProperty("merged").GetInt32());
        var rentDoc = (await Json(await c.GetAsync("/api/dms/docs?area=tresor&q=Versicherungsverlauf"))).GetProperty("items")[0];
        Assert.False(rentDoc.GetProperty("inbox").GetBoolean());
        Assert.DoesNotContain(".INBOX", rentDoc.GetProperty("path").GetString());
        Tresor.Delete(id);
    }

    [Fact]
    public async Task Bestaetigt_mit_Korrespondent_unter_Ober_eintrag_landet_im_Tresor_nach_Muster()
    {
        var id = _fx.Id("cleo");
        Tresor.Delete(id);
        var c = _fx.As("cleo");
        await Json(await c.PostAsJsonAsync("/api/tresor/setup", new { password = "tresor-pass-1", name = "Testhandy" }));
        var profiles = await Json(await c.GetAsync("/api/dms/profiles"));
        var files = profiles.EnumerateArray().First(p => p.GetProperty("target").GetString() == "files").GetProperty("id").GetString()!;
        var profile = (await Json(await c.PostAsJsonAsync("/api/dms/profiles", new
        {
            name = "Tresor", target = "tresor", folder = "DMS", folders = "{correspondent}/{doc_year}", names = "{doc_date} {doctype} {title}", unknown = "Unbekannt", follow = true, inbox = ".INBOX", language = "de",
        }))).GetProperty("id").GetString()!;
        var parent = (await Json(await c.PostAsJsonAsync("/api/dms/lists", new { kind = Dms.Dms.Correspondent, name = "21_Finanzamt", match = Dms.Dms.None }))).GetProperty("id").GetString();
        var child = (await Json(await c.PostAsJsonAsync("/api/dms/lists", new { kind = Dms.Dms.Correspondent, name = "Finanzen", parent, match = Dms.Dms.None }))).GetProperty("id").GetString();

        await Json(await Upload(c, files, "logo.txt", "Logo Fotografie Rechnungskopf vom 09.11.2026"));
        await DmsImport.ProcessQueueAsync(_fx.Space("cleo"), DmsHost.Current!, 100, default);
        var doc = (await Json(await c.GetAsync("/api/dms/docs?q=Rechnungskopf"))).GetProperty("items")[0].GetProperty("id").GetInt64();
        await Json(await c.PostAsJsonAsync("/api/dms/docs/batch", new { ids = new[] { doc }, change = new { correspondent = child, confirm = true } }));
        // Wie ein Bild mit PDF-Fassung: das Original liegt getrennt (original_blob), abgelegt ist die Archivfassung
        var sp = _fx.Space("cleo");
        var ob = await sp.Db.Blobs.WriteAsync(new MemoryStream(Encoding.UTF8.GetBytes("PNG-Original")), long.MaxValue, () => new IOException(), default);
        sp.Db.Exec("UPDATE dms_docs SET original_blob = $b, original_name = 'logo.png', archive = 1 WHERE id = $d", ("$b", ob.Id), ("$d", doc));
        var moved = await Json(await c.PostAsJsonAsync("/api/dms/docs/move-area", new { ids = new[] { doc }, to = "tresor", profile }));
        Assert.True(moved.GetProperty("moved").GetInt32() == 1, moved.ToString());
        Assert.Equal(0, (await Json(await c.GetAsync("/api/dms/docs?q=Rechnungskopf"))).GetProperty("total").GetInt32());
        var t = (await Json(await c.GetAsync("/api/dms/docs?area=tresor&q=Rechnungskopf"))).GetProperty("items")[0];
        Assert.False(t.GetProperty("inbox").GetBoolean());
        Assert.DoesNotContain(".INBOX", t.GetProperty("path").GetString());

        // Zwei Verarbeitungen desselben Dokuments gleichzeitig (Verschieben und Hintergrund): nur eine Datei, kein „ (2)“
        await Json(await Upload(c, profile, "Doppelt.txt", "Doppelt Probe vom 08.11.2026"));
        var store = DmsStore.ForTresor(sp.Db, Tresor.DbOf(id)!);
        var queued = Convert.ToInt64(store.Scalar("SELECT id FROM dms_docs WHERE state = 'queued' ORDER BY id DESC LIMIT 1"));
        await Task.WhenAll(DmsImport.ProcessAsync(sp, DmsHost.Current!, queued, default, store), DmsImport.ProcessAsync(sp, DmsHost.Current!, queued, default, store));
        var once = (await Json(await c.GetAsync("/api/dms/docs?area=tresor&q=Probe"))).GetProperty("items")[0].GetProperty("path").GetString()!;
        Assert.DoesNotContain("(2)", once);
        Assert.Equal(1, Convert.ToInt32(store.Scalar("SELECT COUNT(*) FROM dms_docs WHERE state = 'done' AND title LIKE '%Doppelt%'")));
        Tresor.Delete(id);
    }

    private sealed record Move(HttpClient Client, UserSpace Space, DmsStore Open, DmsStore Vault, string Files, string Inside)
    {
        public async Task<JsonElement> To(string to, long id, string? profile = null) =>
            await Json(await Client.PostAsJsonAsync("/api/dms/docs/move-area", new { ids = new[] { id }, to, profile }));
        public long Count(DmsStore s) => Convert.ToInt64(s.Scalar("SELECT COUNT(*) FROM dms_docs"));
        public long Only(DmsStore s) => Convert.ToInt64(s.Scalar("SELECT id FROM dms_docs"));
        public async Task<string> File(DmsStore s, long id) => Encoding.UTF8.GetString(await DmsImport.ReadFileAsync(Space, DmsHost.Current!, s, Dms.Dms.Get(s, id), default));
        public string Original(DmsStore s, long id)
        {
            using var r = new StreamReader(DmsImport.OpenOriginal(Space, DmsHost.Current!, id, out _, out _, s));
            return r.ReadToEnd();
        }
        /// <summary>Nicht verschoben, mit diesem Grund; im Ziel liegt nichts, im Ursprung alles.</summary>
        public async Task Stays(JsonElement result, DmsStore from, DmsStore to, long id, string reason)
        {
            Assert.Equal(0, result.GetProperty("moved").GetInt32());
            Assert.Equal(0, result.GetProperty("merged").GetInt32());
            Assert.Equal(reason, result.GetProperty("failed")[0].GetProperty("error").GetString());
            Assert.Equal(0, Count(to));
            Assert.Equal("Fassung", await File(from, id));
            Assert.Equal("Vorlage", Original(from, id));
        }
    }

    /// <summary>Alle Dokumente im offenen Bereich samt Dateien entfernen.</summary>
    private static void Clear(UserSpace space)
    {
        foreach (var (old, file) in space.Db.Query("SELECT id, COALESCE(fileid, 0) FROM dms_docs", r => (r.GetInt64(0), r.GetInt64(1))))
        {
            Dms.Dms.Fix(space.Db, old, false);
            DmsHost.Current!.Delete(space, space.Db, file, purge: true);
            DmsImport.ForgetUnplaced(space.Db, old);
        }
    }

    /// <summary>Frischer Tresor und ein bestätigtes Dokument im offenen Bereich, dessen Original („Vorlage“) neben der Datei („Fassung“) liegt.</summary>
    private async Task<(Move, long Doc)> ForMove(string login)
    {
        var id = _fx.Id(login);
        Tresor.Delete(id);
        var c = _fx.As(login);
        await Json(await c.PostAsJsonAsync("/api/tresor/setup", new { password = "tresor-pass-1", name = "Testhandy" }));
        var files = (await Json(await c.GetAsync("/api/dms/profiles"))).EnumerateArray().First(p => p.GetProperty("target").GetString() == "files").GetProperty("id").GetString()!;
        var inside = (await Json(await c.PostAsJsonAsync("/api/dms/profiles", new
        {
            name = "Tresor " + Guid.NewGuid().ToString("N")[..6], target = "tresor", folder = "DMS", folders = "{doc_year}", names = "{title}", unknown = "Unbekannt", follow = true, inbox = ".INBOX", language = "de",
        }))).GetProperty("id").GetString()!;
        var space = _fx.Space(login);
        var vault = DmsStore.ForTresor(space.Db, Tresor.DbOf(id)!);
        Dms.Dms.Ensure(space.Db);
        Dms.Dms.Ensure(vault);
        Clear(space);
        await Json(await Upload(c, files, "zl-scan.txt", "Fassung"));
        await DmsImport.ProcessQueueAsync(space, DmsHost.Current!, 100, default);
        var m = new Move(c, space, space.Db, vault, files, inside);
        var doc = m.Only(m.Open);
        var blob = await space.Db.Blobs.WriteAsync(new MemoryStream("Vorlage"u8.ToArray()), long.MaxValue, () => new IOException(), default);
        space.Db.Exec("UPDATE dms_docs SET original_blob = $b, original_name = 'zl-scan.png', archive = 1, inbox = 0, sha256 = $s WHERE id = $d",
            ("$b", blob.Id), ("$s", Convert.ToHexString(blob.Sha256).ToLowerInvariant()), ("$d", doc));
        DmOffice.Dav.FileStore.Put(space.Db, "zl-fremd.txt", "fremd"u8.ToArray(), "text/plain");
        return (m, doc);
    }

    private const string NotReadBack = "Die neue Datei ließ sich nicht vollständig zurücklesen. Es wurde nichts gelöscht.";
    private const string Swap = "UPDATE files SET blob = (SELECT blob FROM files WHERE path = 'zl-fremd.txt') WHERE path = NEW.path; END";

    /// <summary>Beim Verschieben in den Tresor und heraus bleibt der Ursprung, bis Datei und Original im Ziel zurückgelesen und gleich sind.</summary>
    [Fact]
    public async Task Verschieben_behaelt_das_Dokument_wenn_Datei_oder_Original_nicht_gleich_ankommt()
    {
        var (m, doc) = await ForMove("dora");
        var user = m.Space.Db;
        async Task Disturbed(DmsStore at, string trigger, Func<Task> run)
        {
            at.Exec("CREATE TRIGGER zl " + trigger);
            try { await run(); } finally { at.Exec("DROP TRIGGER zl"); }
        }
        const string otherOriginal = "AFTER UPDATE OF original_blob ON dms_docs WHEN NEW.state = 'done' AND NEW.original_blob IS NOT NULL BEGIN UPDATE dms_docs SET original_blob = NULL WHERE id = NEW.id; END";

        // Hinein: Datei, dann Original
        await Disturbed(m.Open, "AFTER INSERT ON files WHEN NEW.is_dir = 0 AND NEW.path LIKE '%.c9r' AND NEW.path NOT LIKE '%/dir%.c9r' BEGIN " + Swap,
            async () => await m.Stays(await m.To("tresor", doc, m.Inside), m.Open, m.Vault, doc, NotReadBack));
        await Disturbed(m.Vault, otherOriginal, async () => await m.Stays(await m.To("tresor", doc, m.Inside), m.Open, m.Vault, doc, NotReadBack));
        Assert.Equal(0L, Convert.ToInt64(m.Vault.Scalar("SELECT COUNT(*) FROM files WHERE is_dir = 0")));

        // Ohne Störung klappt es, danach ist der Ursprung leer
        Assert.Equal(1, (await m.To("tresor", doc, m.Inside)).GetProperty("moved").GetInt32());
        Assert.Equal(0, m.Count(m.Open));
        var inside = m.Only(m.Vault);
        Assert.Equal("Fassung", await m.File(m.Vault, inside));
        Assert.Equal("Vorlage", m.Original(m.Vault, inside));

        // Heraus ebenso
        await Disturbed(m.Open, "AFTER INSERT ON files WHEN NEW.is_dir = 0 AND NEW.path LIKE '%zl-scan%' BEGIN " + Swap,
            async () => await m.Stays(await m.To("files", inside, m.Files), m.Vault, m.Open, inside, NotReadBack));
        await Disturbed(m.Open, otherOriginal, async () => await m.Stays(await m.To("files", inside, m.Files), m.Vault, m.Open, inside, NotReadBack));
        Assert.Equal(0L, Convert.ToInt64(user.Scalar("SELECT COUNT(*) FROM files WHERE path LIKE '%zl-scan%'")));
        Assert.Equal(1, (await m.To("files", inside, m.Files)).GetProperty("moved").GetInt32());
        Assert.Equal(0, m.Count(m.Vault));
        Assert.Equal("Vorlage", m.Original(m.Open, m.Only(m.Open)));
        Tresor.Delete(_fx.Id("dora"));
    }

    /// <summary>
    /// Steht das Original auf der Liste der nicht mehr vorhandenen, kommt die abgelegte Datei ohne Original mit - unter einem Namen, der zu
    /// ihr passt. Fehlt ein Original, das nicht darauf steht, oder ist es gerade nicht erreichbar, bleibt das Dokument, wo es ist.
    /// </summary>
    [Fact]
    public async Task Verschieben_ohne_Original_nur_wenn_es_nirgends_mehr_liegt()
    {
        var (m, doc) = await ForMove("dora");
        var db = m.Space.Db;
        var blob = (string)db.Scalar("SELECT original_blob FROM dms_docs WHERE id = $d", ("$d", doc))!;
        var before = DmsImport.LostOriginals(db);
        var fetch = BlobStore.Fetch;
        async Task Kept(string error)
        {
            var r = await m.To("tresor", doc, m.Inside);
            Assert.Equal(0, r.GetProperty("moved").GetInt32());
            Assert.Equal(error, Failure(r));
            Assert.Equal(0, m.Count(m.Vault));
            Assert.Equal("Fassung", await m.File(m.Open, doc));
            Assert.Equal(blob, db.Scalar("SELECT original_blob FROM dms_docs WHERE id = $d", ("$d", doc)));
        }
        try
        {
            // Auf der Liste, aber doch noch da: kommt mit
            DmsImport.MarkLost(db, [blob]);
            Assert.Equal(1, (await m.To("tresor", doc, m.Inside)).GetProperty("moved").GetInt32());
            Assert.Equal("Vorlage", m.Original(m.Vault, m.Only(m.Vault)));
            Assert.Equal(1, (await m.To("files", m.Only(m.Vault), m.Files)).GetProperty("moved").GetInt32());
            doc = m.Only(m.Open);
            blob = (string)db.Scalar("SELECT original_blob FROM dms_docs WHERE id = $d", ("$d", doc))!;

            // Fehlt, steht aber nicht auf der Liste
            db.Blobs.Delete(blob);
            await Kept("Der Inhalt fehlt auf dem Server.");

            // Gerade nicht erreichbar: auch dann nicht, wenn es auf der Liste steht
            DmsImport.MarkLost(db, [blob]);
            BlobStore.Fetch = (b, id) => id == blob ? new BlobStore.FetchResult(false) : fetch?.Invoke(b, id);
            await Kept("Der Inhalt liegt im Storage Extender, der gerade nicht erreichbar ist. Bitte später noch einmal versuchen.");

            // Nirgends mehr da und auf der Liste
            BlobStore.Fetch = (b, id) => id == blob ? new BlobStore.FetchResult(false, Missing: true) : fetch?.Invoke(b, id);
            var moved = await m.To("tresor", doc, m.Inside);
            Assert.True(moved.GetProperty("moved").GetInt32() == 1, moved.GetRawText());
            Assert.Equal(0, m.Count(m.Open));
            await Alone(m.Vault);
            Assert.Equal(1, (await m.To("files", m.Only(m.Vault), m.Files)).GetProperty("moved").GetInt32());
            await Alone(m.Open);
        }
        finally
        {
            BlobStore.Fetch = fetch;
            DmsImport.MarkLost(db, before);
            Tresor.Delete(_fx.Id("dora"));
        }

        async Task Alone(DmsStore s)
        {
            var d = Dms.Dms.Get(s, m.Only(s));
            Assert.Equal("Fassung", await m.File(s, d.Id));
            Assert.Equal("zl-scan.pdf", d.OriginalName);
            Assert.EndsWith(".pdf", d.Path);
            Assert.Equal("application/pdf", d.Mime);
            Assert.False(d.HasOriginal);
            Assert.Equal("Fassung", m.Original(s, d.Id));
        }
    }

    /// <summary>Aus dem Tresor in einen externen Ordner: lässt sich dort nichts ablegen oder fehlt das Original, bleibt das Dokument im Tresor.</summary>
    [Fact]
    public async Task Verschieben_in_einen_externen_Ordner_behaelt_das_Dokument_bis_beides_dort_liegt()
    {
        var (m, doc) = await ForMove("dora");
        await m.To("tresor", doc, m.Inside);
        var inside = m.Only(m.Vault);
        var root = Directory.CreateTempSubdirectory("dmsmove");
        var config = (ServerConfig)_fx.Factory.Services.GetService(typeof(ServerConfig))!;
        var before = config.Current.ExternalFolders;
        List<ExternalFolderDef> Nas(bool readOnly) => [new() { Id = "zlnas", Name = "NAS", Path = root.FullName, ReadOnly = readOnly }];
        try
        {
            config.Update(s => s.ExternalFolders = Nas(false));
            var profile = DmsFiling.Save(m.Space, new DmsProfile { Name = "NAS", Target = "external", Mount = "zlnas", Folder = "Archiv", Names = "{title}" }, DmsHost.Current!, DmsHost.Current!).Id;
            string[] Disk() => Directory.GetFiles(root.FullName, "*", SearchOption.AllDirectories);

            config.Update(s => s.ExternalFolders = Nas(true));
            await m.Stays(await m.To("files", inside, profile), m.Vault, m.Open, inside, "Der externe Ordner ist nur zum Lesen freigegeben.");
            config.Update(s => s.ExternalFolders = Nas(false));
            m.Open.Exec("CREATE TRIGGER zl AFTER UPDATE OF ext_original ON dms_docs WHEN NEW.ext_original IS NOT NULL AND NEW.ext_original <> NEW.ext_path BEGIN UPDATE dms_docs SET ext_original = ext_path WHERE id = NEW.id; END");
            try { await m.Stays(await m.To("files", inside, profile), m.Vault, m.Open, inside, NotReadBack); }
            finally { m.Open.Exec("DROP TRIGGER zl"); }
            foreach (var rest in Disk()) File.Delete(rest);

            Assert.Equal(1, (await m.To("files", inside, profile)).GetProperty("moved").GetInt32());
            Assert.Equal(["Fassung", "Vorlage"], Disk().Select(File.ReadAllText).Order());
            Assert.Equal(0, m.Count(m.Vault));

            // Vom externen Ordner wieder in den Tresor
            var outside = m.Only(m.Open);
            Assert.Equal(1, (await m.To("tresor", outside, m.Inside)).GetProperty("moved").GetInt32());
            Assert.Empty(Disk());
            Assert.Equal("Vorlage", m.Original(m.Vault, m.Only(m.Vault)));
        }
        finally { config.Update(s => s.ExternalFolders = before); root.Delete(true); Tresor.Delete(_fx.Id("dora")); }
    }

    /// <summary>Bricht das Verschieben mittendrin ab, bleibt im Ziel nichts Halbes und die Rolle beim Dokument im Ursprung.</summary>
    [Fact]
    public async Task Abgebrochenes_Verschieben_raeumt_das_Ziel_auf_und_laesst_die_Rolle_im_Ursprung()
    {
        var (m, doc) = await ForMove("dora");
        var role = Dms.Dms.Create(m.Space.Db, Dms.Dms.Role, "Testament " + Guid.NewGuid().ToString("N")[..6], null, null, Dms.Dms.None, null, false).Id;
        Dms.Dms.Apply(m.Open, [doc], new Dms.Dms.Change(Role: role));
        Assert.True(Dms.Dms.Get(m.Open, doc).RoleCurrent);
        m.Vault.Exec("CREATE TRIGGER zl BEFORE UPDATE OF placed_path ON dms_docs WHEN OLD.role IS NOT NULL BEGIN SELECT RAISE(ABORT, 'Abbruch'); END");
        try { await Assert.ThrowsAnyAsync<Exception>(() => DmsImport.MoveAreaAsync(m.Space, DmsHost.Current!, m.Open, m.Vault, doc, m.Inside, default)); }
        finally { m.Vault.Exec("DROP TRIGGER zl"); }
        Assert.Equal(0, m.Count(m.Vault));
        Assert.Equal(0L, Convert.ToInt64(m.Vault.Scalar("SELECT COUNT(*) FROM files WHERE is_dir = 0")));
        Assert.True(Dms.Dms.Get(m.Open, doc).RoleCurrent);
        Assert.Equal("Fassung", await m.File(m.Open, doc));
        Assert.Equal(DmsImport.Moved.Done, await DmsImport.MoveAreaAsync(m.Space, DmsHost.Current!, m.Open, m.Vault, doc, m.Inside, default));
        Assert.True(Dms.Dms.Get(m.Vault, m.Only(m.Vault)).RoleCurrent);
        Tresor.Delete(_fx.Id("dora"));
    }

    /// <summary>Liegt das Dokument schon im Ziel, dort aber mit anderem Inhalt, bleiben beide; erst bei gleichem Inhalt verschwindet der Ursprung.</summary>
    [Fact]
    public async Task Zusammenfuehren_loescht_den_Ursprung_nur_bei_gleichem_Inhalt()
    {
        var (m, doc) = await ForMove("dora");
        // Unterbrochen: Kopie im Tresor fertig, Löschen im offenen Bereich gescheitert
        m.Open.Exec("CREATE TRIGGER zl BEFORE DELETE ON files BEGIN SELECT RAISE(ABORT, 'Abbruch'); END");
        try { await Assert.ThrowsAnyAsync<Exception>(() => DmsImport.MoveAreaAsync(m.Space, DmsHost.Current!, m.Open, m.Vault, doc, m.Inside, default)); }
        finally { m.Open.Exec("DROP TRIGGER zl"); }
        var there = m.Only(m.Vault);

        var file = Dms.Dms.Get(m.Open, doc).Path!;
        DmOffice.Dav.FileStore.Put(m.Space.Db, file, "Ergänzt"u8.ToArray(), "text/plain");
        var refused = await m.To("tresor", doc, m.Inside);
        Assert.Equal(0, refused.GetProperty("merged").GetInt32());
        Assert.Equal("Das Dokument liegt am Ziel schon, dort aber mit anderem Inhalt. Es wurde nichts gelöscht. Bitte beide vergleichen und das überflüssige löschen.", refused.GetProperty("failed")[0].GetProperty("error").GetString());
        Assert.Equal("Ergänzt", await m.File(m.Open, doc));
        Assert.Equal("Fassung", await m.File(m.Vault, there));

        DmOffice.Dav.FileStore.Put(m.Space.Db, file, "Fassung"u8.ToArray(), "text/plain");
        Assert.Equal(1, (await m.To("tresor", doc, m.Inside)).GetProperty("merged").GetInt32());
        Assert.Equal(0, m.Count(m.Open));
        Assert.Equal("Vorlage", m.Original(m.Vault, there));
        Tresor.Delete(_fx.Id("dora"));
    }

    /// <summary>Externer Ordner „NAS“ mit einem Ablageprofil darauf: alles unter „Archiv“, Bestätigtes in „Fach“.</summary>
    private async Task WithNas(Move m, Func<string, string, Action<bool>, Task> run)
    {
        var root = Directory.CreateTempSubdirectory("dmsmove");
        var config = (ServerConfig)_fx.Factory.Services.GetService(typeof(ServerConfig))!;
        var before = config.Current.ExternalFolders;
        void ReadOnly(bool on) => config.Update(s => s.ExternalFolders = [new() { Id = "zlnas", Name = "NAS", Path = root.FullName, ReadOnly = on }]);
        try
        {
            ReadOnly(false);
            var profile = DmsFiling.Save(m.Space, new DmsProfile { Name = "NAS " + Guid.NewGuid().ToString("N")[..6], Target = "external", Mount = "zlnas", Folder = "Archiv", Folders = "Fach", Names = "{title}" }, DmsHost.Current!, DmsHost.Current!).Id;
            await run(root.FullName, profile, ReadOnly);
        }
        finally { config.Update(s => s.ExternalFolders = before); root.Delete(true); Tresor.Delete(_fx.Id("dora")); }
    }

    private static string[] Disk(string root) => [.. Directory.GetFiles(root, "*", SearchOption.AllDirectories).Select(File.ReadAllText).Order()];
    private static string Failure(JsonElement result) => result.GetProperty("failed")[0].GetProperty("error").GetString()!;

    /// <summary>Lässt sich im externen Ordner das Original nicht ablegen, bleibt dort auch die Datei nicht unverschlüsselt liegen.</summary>
    [Fact]
    public async Task Verschieben_laesst_draussen_keine_Datei_ohne_ihr_Original_liegen()
    {
        var (m, doc) = await ForMove("dora");
        await m.To("tresor", doc, m.Inside);
        var inside = m.Only(m.Vault);
        await WithNas(m, async (root, profile, _) =>
        {
            Directory.CreateDirectory(Path.Combine(root, "Archiv", ".INBOX"));
            File.WriteAllText(Path.Combine(root, "Archiv", ".INBOX", "Original"), "belegt");
            var result = await m.To("files", inside, profile);
            Assert.Equal(0, result.GetProperty("moved").GetInt32());
            Assert.Equal(["belegt"], Disk(root));
            Assert.Equal(0, m.Count(m.Open));
            Assert.Equal("Vorlage", m.Original(m.Vault, inside));
        });
    }

    /// <summary>Lässt sich die Kopie eines gescheiterten Verschiebens nicht entfernen, nennt die Meldung, was am Ziel noch liegt.</summary>
    [Fact]
    public async Task Verschieben_nennt_was_am_Ziel_liegen_geblieben_ist()
    {
        var (m, doc) = await ForMove("dora");
        await m.To("tresor", doc, m.Inside);
        var inside = m.Only(m.Vault);
        await WithNas(m, async (root, profile, _) =>
        {
            // Der Ordner ist nach dem Ablegen nicht mehr erreichbar
            m.Open.Exec("CREATE TRIGGER zl AFTER UPDATE OF ext_mount ON dms_docs WHEN NEW.ext_mount = 'zlnas' BEGIN UPDATE dms_docs SET ext_mount = 'weg' WHERE id = NEW.id; END");
            JsonElement result;
            try { result = await m.To("files", inside, profile); }
            finally { m.Open.Exec("DROP TRIGGER zl"); }
            Assert.Equal(["Fassung", "Vorlage"], Disk(root));
            var left = Directory.GetFiles(root, "*", SearchOption.AllDirectories).Select(f => Path.GetRelativePath(root, f).Replace('\\', '/')).OrderByDescending(f => !f.Contains("/Original/"));
            Assert.Equal("Am Ziel ist eine Kopie liegen geblieben, bitte dort löschen: " + string.Join(", ", left), Failure(result));
            Assert.Equal("Vorlage", m.Original(m.Vault, inside));
        });
    }

    /// <summary>Beim Verwerfen werden Datei und Original getrennt entfernt: Klemmt das eine, geht das andere trotzdem weg.</summary>
    [Fact]
    public async Task Verwerfen_der_Kopie_entfernt_das_Original_auch_wenn_die_Datei_klemmt()
    {
        var (m, doc) = await ForMove("dora");
        await m.To("tresor", doc, m.Inside);
        var inside = m.Only(m.Vault);
        await WithNas(m, async (root, profile, _) =>
        {
            m.Open.Exec("CREATE TRIGGER zl AFTER UPDATE OF ext_path ON dms_docs WHEN NEW.ext_path NOT LIKE '%..%' BEGIN UPDATE dms_docs SET ext_path = '../klemmt' WHERE id = NEW.id; END");
            JsonElement result;
            try { result = await m.To("files", inside, profile); }
            finally { m.Open.Exec("DROP TRIGGER zl"); }
            Assert.Equal("Am Ziel ist eine Kopie liegen geblieben, bitte dort löschen: NAS/../klemmt", Failure(result));
            Assert.Equal(["Fassung"], Disk(root));
        });
    }

    /// <summary>Lässt sich beim Einordnen nur die Datei verschieben, bleibt das Original am alten Ort eingetragen statt herrenlos zu werden.</summary>
    [Fact]
    public async Task Einordnen_draussen_behaelt_den_Verweis_auf_ein_nicht_verschobenes_Original()
    {
        var (m, doc) = await ForMove("dora");
        await m.To("tresor", doc, m.Inside);
        var inside = m.Only(m.Vault);
        await WithNas(m, async (root, profile, _) =>
        {
            Directory.CreateDirectory(Path.Combine(root, "Archiv", "Fach"));
            File.WriteAllText(Path.Combine(root, "Archiv", "Fach", "Original"), "belegt");
            Assert.Equal(1, (await m.To("files", inside, profile)).GetProperty("moved").GetInt32());
            Assert.Equal(["belegt", "Fassung", "Vorlage"], Disk(root));
            var outside = m.Only(m.Open);
            Assert.StartsWith("Archiv/Fach/", Dms.Dms.Get(m.Open, outside).Path);
            Assert.Equal("Vorlage", m.Original(m.Open, outside));
        });
    }

    /// <summary>Dieselbe Mail liegt in beiden Bereichen, je mit eigener PDF: Das gleiche Original genügt - außer die PDF im Ursprung ist bearbeitet.</summary>
    [Fact]
    public async Task Zusammenfuehren_stoert_sich_nicht_an_der_selbst_erzeugten_Archivfassung()
    {
        var (m, _) = await ForMove("dora");
        Clear(m.Space);
        const string eml = "From: a@example.org\r\nTo: b@example.org\r\nSubject: Zlprobe\r\nDate: Mon, 02 Feb 2026 10:00:00 +0000\r\n\r\nHallo";
        async Task Both()
        {
            await Json(await Upload(m.Client, m.Files, "zlprobe.eml", eml));
            await DmsImport.ProcessQueueAsync(m.Space, DmsHost.Current!, 100, default);
        }
        await Both();
        await Json(await Upload(m.Client, m.Inside, "zlprobe.eml", eml));
        await Process("dora");
        var there = m.Only(m.Vault);
        // Jeder Bereich hat seine eigene PDF (hier sicher verschieden: im Tresor wurde sie ergänzt)
        await m.Vault.TresorDb.Files.ReplaceAsync(Dms.Dms.Get(m.Vault, there).FileId, new MemoryStream("%PDF ergänzt"u8.ToArray()), null, null, default);

        Assert.Equal(1, (await m.To("tresor", m.Only(m.Open), m.Inside)).GetProperty("merged").GetInt32());
        Assert.Equal(0, m.Count(m.Open));
        Assert.Contains("Zlprobe", m.Original(m.Vault, there));

        await Both();
        var edited = m.Only(m.Open);
        DmOffice.Dav.FileStore.Put(m.Space.Db, Dms.Dms.Get(m.Open, edited).Path!, "%PDF mit Notiz"u8.ToArray(), "application/pdf");
        Assert.Contains("mit anderem Inhalt", Failure(await m.To("tresor", edited, m.Inside)));
        Assert.Equal("%PDF mit Notiz", await m.File(m.Open, edited));
        Tresor.Delete(_fx.Id("dora"));
    }

    /// <summary>Zählt, wie viele gleichzeitig zwischen Nachsehen und Verschieben derselben Datei stehen.</summary>
    public class CountingFiles : System.Reflection.DispatchProxy
    {
        private int _inside;
        public int Most;

        protected override object? Invoke(System.Reflection.MethodInfo? method, object?[]? args)
        {
            if (method!.Name == nameof(IDmsFiles.Find))
            {
                var now = Interlocked.Increment(ref _inside);
                lock (this) Most = Math.Max(Most, now);
                Thread.Sleep(150);
                Interlocked.Decrement(ref _inside);
            }
            return method.Invoke(DmsHost.Current!, args);
        }
    }

    /// <summary>Speichern und Hintergrundverarbeitung legen dasselbe Dokument nie gleichzeitig neu ab (sonst 404 „Das gibt es nicht mehr“).</summary>
    [Fact]
    public async Task Neu_ablegen_geht_je_Dokument_nur_nacheinander()
    {
        var (m, doc) = await ForMove("dora");
        m.Open.Exec("UPDATE dms_docs SET title = 'Nacheinander' WHERE id = $d", ("$d", doc));
        var files = System.Reflection.DispatchProxy.Create<IDmsFiles, CountingFiles>();
        await Task.WhenAll(Enumerable.Range(0, 4).Select(i => Task.Factory.StartNew(
            () => i % 2 == 0 ? DmsImport.Refile(m.Space, files, doc, true) : DmsImport.SyncRoleTag(m.Space, files, doc), TaskCreationOptions.LongRunning)));
        Assert.Equal(1, ((CountingFiles)files).Most);
        Assert.Contains("Nacheinander", Dms.Dms.Get(m.Open, doc).Path);
        Assert.Equal("Fassung", await m.File(m.Open, doc));
        Tresor.Delete(_fx.Id("dora"));
    }

    /// <summary>Die Versionen der Angaben ziehen mit um; im offenen Bereich bleibt nichts davon zurück, auch nicht von früher gelöschten Dokumenten.</summary>
    [Fact]
    public async Task Versionen_der_Angaben_ziehen_beim_Verschieben_mit_um()
    {
        var (m, doc) = await ForMove("dora");
        foreach (var title in new[] { "Vertraulich eins", "Vertraulich zwei" })
            await Json(await m.Client.PutAsJsonAsync($"/api/dms/docs/{doc}", new { title }));
        async Task<int> Versions(DmsStore s, long id) => (await Json(await m.Client.GetAsync($"/api/dms/docs/{id}/history" + (s.Tresor ? "?area=tresor" : "")))).GetArrayLength();
        long Mentioned() => Convert.ToInt64(m.Open.Scalar("SELECT COUNT(*) FROM dms_history WHERE before LIKE '%Vertraulich%' OR after LIKE '%Vertraulich%'"));
        Assert.Equal(2, await Versions(m.Open, doc));

        Assert.Equal(1, (await m.To("tresor", doc, m.Inside)).GetProperty("moved").GetInt32());
        var inside = m.Only(m.Vault);
        Assert.Equal(2, await Versions(m.Vault, inside));
        Assert.Equal(0, Mentioned());

        // Heraus ebenso; ein gescheitertes Verschieben hinterlässt sie nicht doppelt
        Assert.Equal(1, (await m.To("files", inside, m.Files)).GetProperty("moved").GetInt32());
        Assert.Equal(2, await Versions(m.Open, m.Only(m.Open)));
        Assert.Equal(0L, m.Vault.Scalar("SELECT COUNT(*) FROM dms_history"));

        m.Open.Exec("INSERT INTO dms_history(doc, at, before, after) VALUES(999999, 1, '{\"title\":\"Vertraulich alt\"}', '{}')");
        DmsImport.Cleanup(m.Space, DmsHost.Current!, default);
        Assert.Null(m.Open.Scalar("SELECT 1 FROM dms_history WHERE doc = 999999"));
        Assert.Equal(2, await Versions(m.Open, m.Only(m.Open)));
        Tresor.Delete(_fx.Id("dora"));
    }

    /// <summary>Lässt den ersten, der den Ort einer Datei erfragt, kurz warten - so lange, bis ein zweiter abgelegt hat oder 1 Sekunde um ist.</summary>
    public class SlowFind : System.Reflection.DispatchProxy
    {
        public IDmsFiles Inner = null!;
        public Action First = () => { };
        private int _asked;
        protected override object? Invoke(System.Reflection.MethodInfo? m, object?[]? args)
        {
            var result = m!.Invoke(Inner, System.Reflection.BindingFlags.DoNotWrapExceptions, null, args, null);
            if (m.Name == nameof(IDmsFiles.Find) && Interlocked.Increment(ref _asked) == 1) First();
            return result;
        }
    }

    private static IDmsFiles WithPause(Action first)
    {
        var p = System.Reflection.DispatchProxy.Create<IDmsFiles, SlowFind>();
        ((SlowFind)p).Inner = DmsHost.Current!;
        ((SlowFind)p).First = first;
        return p;
    }

    /// <summary>Speichern und Hintergrundverarbeitung legen dasselbe Dokument zugleich ab: kein Fehler, und es gilt nicht als von Hand abgelegt.</summary>
    [Fact]
    public async Task Gleichzeitiges_Ablegen_desselben_Dokuments()
    {
        var (m, doc) = await ForMove("dora");
        Dms.Dms.Apply(m.Open, [doc], new Dms.Dms.Change(Title: "Zugleich"));
        Task? second = null;
        var files = WithPause(() =>
        {
            second = Task.Run(() => DmsImport.Refile(m.Space, DmsHost.Current!, doc));
            second.Wait(1000);
        });
        DmsImport.Refile(m.Space, files, doc);
        await second!;
        Assert.False(Dms.Dms.Get(m.Open, doc).Manual);
        Assert.Contains("Zugleich", Dms.Dms.Get(m.Open, doc).Path);
        Tresor.Delete(_fx.Id("dora"));
    }

    /// <summary>Liegt das Dokument schon ohne Rolle im Ziel, übernimmt es beim Zusammenführen die Rolle des Ursprungs.</summary>
    [Fact]
    public async Task Zusammenfuehren_uebertraegt_die_Rolle()
    {
        var (m, _) = await ForMove("dora");
        Clear(m.Space);
        await Json(await Upload(m.Client, m.Files, "zl-rolle.txt", "Letzter Wille"));
        await DmsImport.ProcessQueueAsync(m.Space, DmsHost.Current!, 100, default);
        await Json(await Upload(m.Client, m.Inside, "zl-rolle.txt", "Letzter Wille"));
        await Process("dora");
        var doc = m.Only(m.Open);
        var role = Dms.Dms.Create(m.Space.Db, Dms.Dms.Role, "Testament " + Guid.NewGuid().ToString("N")[..6], null, null, Dms.Dms.None, null, false).Id;
        Dms.Dms.Apply(m.Open, [doc], new Dms.Dms.Change(Role: role));

        Assert.Equal(1, (await m.To("tresor", doc, m.Inside)).GetProperty("merged").GetInt32());
        var there = Dms.Dms.Get(m.Vault, m.Only(m.Vault));
        Assert.Equal(role, there.Role);
        Assert.True(there.RoleCurrent);
        Tresor.Delete(_fx.Id("dora"));
    }

    private const string ChangedMeanwhile = "Das Dokument wurde während des Verschiebens geändert. Es wurde nichts gelöscht. Bitte noch einmal verschieben.";

    /// <summary>Kommt während des Verschiebens eine neue Fassung in den Ursprung, bleibt sie dort, und die Kopie der alten verschwindet.</summary>
    [Fact]
    public async Task Verschieben_loescht_keine_inzwischen_geaenderte_Datei()
    {
        var (m, doc) = await ForMove("dora");
        var path = Dms.Dms.Get(m.Open, doc).Path!.Replace("'", "''");
        m.Open.Exec($"CREATE TRIGGER zl AFTER INSERT ON files WHEN NEW.is_dir = 0 AND NEW.path LIKE '%.c9r' BEGIN UPDATE files SET blob = (SELECT blob FROM files WHERE path = 'zl-fremd.txt'), size = 5, etag = '\"neu\"' WHERE path = '{path}'; END");
        JsonElement result;
        try { result = await m.To("tresor", doc, m.Inside); }
        finally { m.Open.Exec("DROP TRIGGER zl"); }
        Assert.Equal(ChangedMeanwhile, Failure(result));
        Assert.Equal("fremd", await m.File(m.Open, doc));
        Assert.Equal(0, m.Count(m.Vault));

        // Aus dem Tresor heraus, fixiert: die Fixierung gilt danach wieder
        Assert.Equal(1, (await m.To("tresor", doc, m.Inside)).GetProperty("moved").GetInt32());
        var inside = m.Only(m.Vault);
        Dms.Dms.Fix(m.Vault, inside);
        m.Vault.Exec("CREATE TRIGGER zl AFTER UPDATE OF fixed ON dms_docs WHEN OLD.fixed = 1 AND NEW.fixed = 0 BEGIN UPDATE files SET modified = modified + 5 WHERE id = NEW.fileid; END");
        try { result = await m.To("files", inside, m.Files); }
        finally { m.Vault.Exec("DROP TRIGGER zl"); }
        Assert.Equal(ChangedMeanwhile, Failure(result));
        Assert.Equal("fremd", await m.File(m.Vault, inside));
        Assert.True(Dms.Dms.Get(m.Vault, inside).Fixed);
        Assert.Equal(0, m.Count(m.Open));
        Tresor.Delete(_fx.Id("dora"));
    }

    [Fact]
    public async Task Verschieben_loescht_draussen_keine_inzwischen_geaenderte_Datei()
    {
        var (m, doc) = await ForMove("dora");
        await m.To("tresor", doc, m.Inside);
        await WithNas(m, async (root, profile, _) =>
        {
            Assert.Equal(1, (await m.To("files", m.Only(m.Vault), profile)).GetProperty("moved").GetInt32());
            var outside = m.Only(m.Open);
            var file = Path.Combine(root, Dms.Dms.Get(m.Open, outside).Path!.Replace('/', Path.DirectorySeparatorChar));
            int Written() => Directory.Exists(m.Vault.Blobs.Dir) ? Directory.GetFiles(m.Vault.Blobs.Dir, "*", SearchOption.AllDirectories).Length : 0;

            // Das Eintragen im Tresor anhalten, sobald der Ursprung gelesen ist, und in dieser Pause draußen speichern
            using var hold = m.Vault.Open();
            UserDb.Exec(hold, "BEGIN IMMEDIATE");
            var before = Written();
            var moving = Task.Run(() => DmsImport.MoveAreaAsync(m.Space, DmsHost.Current!, m.Open, m.Vault, outside, m.Inside, default));
            for (var i = 0; i < 1000 && Written() == before && !moving.IsCompleted; i++) await Task.Delay(20);
            File.WriteAllText(file, "Fassung, ergänzt");
            UserDb.Exec(hold, "ROLLBACK");
            Assert.Equal(ChangedMeanwhile, (await Assert.ThrowsAnyAsync<InvalidOperationException>(() => moving)).Message);
            Assert.Equal(["Fassung, ergänzt", "Vorlage"], Disk(root));
            Assert.Equal(0, m.Count(m.Vault));
        });
    }

    /// <summary>Scheitert erst das Löschen im Ursprung, sagt die Meldung, dass das Dokument in beiden Bereichen liegt; der nächste Versuch räumt auf.</summary>
    [Fact]
    public async Task Verschieben_meldet_wenn_der_Ursprung_nicht_zu_loeschen_war()
    {
        var (m, doc) = await ForMove("dora");
        m.Open.Exec("CREATE TRIGGER zl BEFORE DELETE ON files BEGIN SELECT RAISE(ABORT, 'Abbruch'); END");
        JsonElement result;
        try { result = await m.To("tresor", doc, m.Inside); }
        finally { m.Open.Exec("DROP TRIGGER zl"); }
        Assert.Equal("Liegt jetzt in beiden Bereichen, am bisherigen Ort ließ es sich nicht löschen. Bitte noch einmal verschieben.", Failure(result));
        Assert.True(result.GetProperty("failed")[0].GetProperty("both").GetBoolean());
        Assert.Equal((1, 1), (m.Count(m.Open), m.Count(m.Vault)));
        Assert.Equal(1, (await m.To("tresor", doc, m.Inside)).GetProperty("merged").GetInt32());
        Assert.Equal((0, 1), (m.Count(m.Open), m.Count(m.Vault)));
        Tresor.Delete(_fx.Id("dora"));
    }

    /// <summary>Externer Ursprung: nur zum Lesen entsteht gar keine zweite Kopie; war das Original oder die Datei schon gelöscht, geht es dort weiter.</summary>
    [Fact]
    public async Task Verschieben_von_draussen_macht_nach_halbem_Loeschen_weiter()
    {
        var (m, doc) = await ForMove("dora");
        await m.To("tresor", doc, m.Inside);
        await WithNas(m, async (root, profile, readOnly) =>
        {
            await m.To("files", m.Only(m.Vault), profile);
            var outside = m.Only(m.Open);
            readOnly(true);
            await m.Stays(await m.To("tresor", outside, m.Inside), m.Open, m.Vault, outside, "Der externe Ordner ist nur zum Lesen freigegeben.");
            readOnly(false);

            var file = Path.Combine(root, Dms.Dms.Get(m.Open, outside).Path!.Replace('/', Path.DirectorySeparatorChar));
            var original = Directory.GetFiles(root, "*", SearchOption.AllDirectories).Single(f => f != file);
            m.Open.Exec("DROP TABLE IF EXISTS zl_stand");
            m.Open.Exec("CREATE TABLE zl_stand AS SELECT * FROM dms_docs");
            Assert.Equal(1, (await m.To("tresor", outside, m.Inside)).GetProperty("moved").GetInt32());
            foreach (var (path, text) in new[] { (file, "Fassung"), (original, "Vorlage") })
            {
                // Stand nach einem Abbruch: das Dokument steht noch da, von Datei und Original nur eines
                m.Open.Exec("INSERT INTO dms_docs SELECT * FROM zl_stand");
                File.WriteAllText(path, text);
                var again = await m.To("tresor", outside, m.Inside);
                Assert.True(again.GetProperty("merged").GetInt32() == 1, again.ToString());
                Assert.Empty(Disk(root));
                Assert.Equal((0, 1), (m.Count(m.Open), m.Count(m.Vault)));
            }
            m.Open.Exec("DROP TABLE zl_stand");
            Assert.Equal("Vorlage", m.Original(m.Vault, m.Only(m.Vault)));
        });
    }

    // [feature:dmstresorplace]
    [Fact]
    public async Task Nicht_nach_Vorgabe_abgelegt_auch_im_Tresor()
    {
        var id = _fx.Id("cleo");
        Tresor.Delete(id);
        var c = _fx.As("cleo");
        await Json(await c.PostAsJsonAsync("/api/tresor/setup", new { password = "tresor-pass-1", name = "Testhandy" }));
        await Json(await c.GetAsync("/api/dms/profiles"));
        // Ablage folgt den Angaben nicht: nach dem Umbenennen passt der Ort nicht mehr zur Vorgabe
        var profile = (await Json(await c.PostAsJsonAsync("/api/dms/profiles", new
        {
            name = "Vorgabe", target = "tresor", folder = "Akten", folders = "{doc_year}", names = "{title}", unknown = "Unbekannt", follow = false, language = "de",
        }))).GetProperty("id").GetString()!;
        await Json(await Upload(c, profile, "Bescheid.txt", "Bescheid vom 03.02.2026"));
        await Process("cleo");
        var docId = (await Json(await c.GetAsync("/api/dms/docs?area=tresor"))).GetProperty("items")[0].GetProperty("id").GetInt64();
        await Json(await c.PutAsJsonAsync($"/api/dms/docs/{docId}?area=tresor", new { title = "Bescheid", confirm = true }));
        Assert.Empty((await Json(await c.GetAsync("/api/dms/docs/misplaced?area=tresor"))).EnumerateObject());
        await Json(await c.PutAsJsonAsync($"/api/dms/docs/{docId}?area=tresor", new { title = "Steuerbescheid" }));

        var wrong = await Json(await c.GetAsync("/api/dms/docs/misplaced?area=tresor"));
        // [feature:dmsinternal]
        Assert.Equal($"{DmOffice.Dav.DmsAreas.DirOf(profile)}/2026/Steuerbescheid.txt", wrong.GetProperty(docId.ToString()).GetString());
        // [feature:dmsinternal:else]
        // Assert.Equal("Akten/2026/Steuerbescheid.txt", wrong.GetProperty(docId.ToString()).GetString());
        // [/feature:dmsinternal]
        Assert.Equal(1, (await Json(await c.GetAsync("/api/dms/docs?area=tresor&misplaced=true"))).GetProperty("total").GetInt32());
        // Der offene Bereich zählt den Tresor nicht mit
        Assert.Empty((await Json(await c.GetAsync("/api/dms/docs/misplaced"))).EnumerateObject());

        await Json(await c.PostAsJsonAsync("/api/dms/docs/refile?area=tresor", new { ids = new[] { docId } }));
        // [feature:dmsinternal]
        Assert.Equal($"{DmOffice.Dav.DmsAreas.DirOf(profile)}/2026/Steuerbescheid.txt", (await Json(await c.GetAsync($"/api/dms/docs/{docId}?area=tresor"))).GetProperty("path").GetString());
        // [feature:dmsinternal:else]
        // Assert.Equal("Akten/2026/Steuerbescheid.txt", (await Json(await c.GetAsync($"/api/dms/docs/{docId}?area=tresor"))).GetProperty("path").GetString());
        // [/feature:dmsinternal]
        Assert.Empty((await Json(await c.GetAsync("/api/dms/docs/misplaced?area=tresor"))).EnumerateObject());
        Tresor.Delete(id);
    }
    // [/feature:dmstresorplace]
}
