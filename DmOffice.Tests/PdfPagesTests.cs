using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using DmOffice.Core;
using DmOffice.Dav;

namespace DmOffice.Tests;

/// <summary>PDF-Vorschau als Seitenbilder über die Download-Adresse (pdfpages / pdfpage), mit den Rechten des Download-Pfads.</summary>
[Collection("server")]
public class PdfPagesTests : IClassFixture<ChatFixture>
{
    private readonly ChatFixture _fx;
    public PdfPagesTests(ChatFixture fx) => _fx = fx;

    [Fact]
    public async Task Seitenzahl_und_Seite_als_JPEG()
    {
        var space = _fx.Space("anna");
        FileStore.Put(space.Db, "vorschau-test.pdf", Samples.Pdf("Seite eins"), "application/pdf");
        FileStore.Put(space.Db, "vorschau-test.txt", "kein pdf"u8.ToArray(), "text/plain");
        var c = _fx.As("anna");

        var count = await c.GetFromJsonAsync<JsonElement>("/api/files/download?path=vorschau-test.pdf&inline=true&pdfpages=1");
        Assert.Equal(1, count.GetProperty("count").GetInt32());

        var page = await c.GetAsync("/api/files/download?path=vorschau-test.pdf&inline=true&pdfpage=0&width=400");
        Assert.Equal(HttpStatusCode.OK, page.StatusCode);
        Assert.Equal("image/jpeg", page.Content.Headers.ContentType?.MediaType);
        Assert.Null(page.Content.Headers.ContentDisposition);
        var jpeg = await page.Content.ReadAsByteArrayAsync();
        Assert.Equal(new byte[] { 0xFF, 0xD8 }, jpeg[..2]);

        // Keine PDF: abgelehnt; fremde Datei: wie beim Download nicht da
        Assert.Equal(HttpStatusCode.UnsupportedMediaType, (await c.GetAsync("/api/files/download?path=vorschau-test.txt&pdfpages=1")).StatusCode);
        Assert.NotEqual(HttpStatusCode.OK, (await _fx.As("cleo").GetAsync("/api/files/download?path=vorschau-test.pdf&pdfpages=1")).StatusCode);

        // Ohne die Angaben: die PDF selbst
        var raw = await c.GetAsync("/api/files/download?path=vorschau-test.pdf&inline=true");
        Assert.True(PdfPages.IsPdf(await raw.Content.ReadAsByteArrayAsync()));
    }

    private static string Q(string s) => Uri.EscapeDataString(s);

    private static Task<HttpResponseMessage> Upload(HttpClient c, string dir, string name, byte[] data) =>
        c.PostAsync("/api/files/upload?path=" + Q(dir) + "&conflict=rename", new MultipartFormDataContent { { new ByteArrayContent(data), "file", name } });

    /// <summary>Liegt genau dieser Inhalt gerade als Datei im Arbeitsordner?</summary>
    private static bool InWorkDir(byte[] data)
    {
        if (!Directory.Exists(WorkDir.Root)) return false;
        foreach (var f in Directory.EnumerateFiles(WorkDir.Root, "*", SearchOption.AllDirectories))
            try { if (new FileInfo(f).Length == data.Length && File.ReadAllBytes(f).AsSpan().SequenceEqual(data)) return true; }
            catch (IOException) { /* gerade gelöscht */ }
        return false;
    }

    /// <summary>Seitenzahl und Seite 0 über die Download-Adresse: beide Antworten mit dieser Cache-Angabe, eine Seite, ein JPEG.</summary>
    private static async Task Shown(HttpClient c, string path, bool noStore)
    {
        var url = "/api/files/download?path=" + Q(path) + "&inline=true";
        var count = await c.GetAsync(url + "&pdfpages=1");
        Assert.Equal(HttpStatusCode.OK, count.StatusCode);
        Assert.Equal(1, (await count.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("count").GetInt32());
        var page = await c.GetAsync(url + "&pdfpage=0&width=400");
        Assert.Equal(HttpStatusCode.OK, page.StatusCode);
        Assert.Equal("image/jpeg", page.Content.Headers.ContentType?.MediaType);
        Assert.Equal(new byte[] { 0xFF, 0xD8 }, (await page.Content.ReadAsByteArrayAsync())[..2]);
        foreach (var r in new[] { count, page })
        {
            var cache = r.Headers.CacheControl;
            Assert.NotNull(cache);
            if (noStore)
            {
                Assert.True(cache!.NoStore, "Cache-Control: " + cache);
                Assert.False(cache.Private);
                Assert.Null(cache.MaxAge);
            }
            else
            {
                Assert.False(cache!.NoStore, "Cache-Control: " + cache);
                Assert.True(cache.Private);
                Assert.Equal(TimeSpan.FromSeconds(600), cache.MaxAge);
            }
        }
    }

    /// <summary>
    /// PDF im Tresor ansehen: Die Seitenbilder werden nicht im Browser zwischengespeichert (no-store bleibt), und die PDF kommt nicht
    /// als Datei in den Arbeitsordner (Zählstelle <see cref="PdfTool.Writing"/>; sie schlägt nur an, wo Poppler vorhanden ist).
    /// Gegenprobe: Eine PDF der offenen Ablage behält „private, max-age=600“ und geht, wo Poppler da ist, weiter an Poppler.
    /// </summary>
    [Fact]
    public async Task Tresor_PDF_ohne_Zwischenspeicher_und_ohne_Datei_im_Arbeitsordner()
    {
        // Argon2id schnell für Tests
        Tresor.ArgonMemory = 1024; Tresor.ScryptCost = 1024; Tresor.ArgonIterations = 1;
        Tresor.Delete(_fx.Id("dora"));
        var c = _fx.As("dora");
        var db = _fx.Space("dora").Db;
        var tag = Guid.NewGuid().ToString("N")[..8];
        var hidden = Samples.Pdf("Tresorprobe " + Guid.NewGuid().ToString("N"));
        var open = Samples.Pdf("Ablageprobe " + Guid.NewGuid().ToString("N"));
        var openPath = "vorschau-offen-" + tag + ".pdf";
        var vault = "CmvSeiten-" + tag;
        int hiddenWrites = 0, openWrites = 0;
        Action<byte[]> seen = d =>
        {
            if (d.AsSpan().SequenceEqual(hidden)) Interlocked.Increment(ref hiddenWrites);
            else if (d.AsSpan().SequenceEqual(open)) Interlocked.Increment(ref openWrites);
        };
        PdfTool.Writing += seen;
        try
        {
            (await c.PostAsJsonAsync("/api/tresor/setup", new { password = "tresor-pass-1", name = "Testhandy" })).EnsureSuccessStatusCode();

            // System-Tresor
            Assert.Equal(HttpStatusCode.OK, (await Upload(c, "tresor:/", "seiten-" + tag + ".pdf", hidden)).StatusCode);
            await Shown(c, "tresor:/seiten-" + tag + ".pdf", noStore: true);
            Assert.Equal(0, hiddenWrites);
            Assert.False(InWorkDir(hidden));

            // Eigener Cryptomator-Tresor (von Cryptomator angelegt), in der Ablage
            CmvProbe.Put(db, vault);
            (await c.PostAsJsonAsync("/api/files/vault/unlock", new { path = vault, password = CmvProbe.Password })).EnsureSuccessStatusCode();
            Assert.Equal(HttpStatusCode.OK, (await Upload(c, "cmv:/" + vault, "seiten-" + tag + ".pdf", hidden)).StatusCode);
            await Shown(c, "cmv:/" + vault + "/seiten-" + tag + ".pdf", noStore: true);
            Assert.Equal(0, hiddenWrites);
            Assert.False(InWorkDir(hidden));

            // Gegenprobe: offene Ablage wie bisher
            FileStore.Put(db, openPath, open, "application/pdf");
            await Shown(c, openPath, noStore: false);
            if (PdfTool.Available) Assert.True(openWrites > 0);
            else Assert.Equal(0, openWrites);

            // Ohne die Angaben bleibt der Download aus dem Tresor, wie er war: die PDF selbst, no-store
            var raw = await c.GetAsync("/api/files/download?path=" + Q("tresor:/seiten-" + tag + ".pdf") + "&inline=true");
            Assert.Equal(hidden, await raw.Content.ReadAsByteArrayAsync());
            Assert.True(raw.Headers.CacheControl?.NoStore);
        }
        finally
        {
            PdfTool.Writing -= seen;
            try { await c.PostAsJsonAsync("/api/files/vault/lock", new { path = vault }); } catch (Exception e) when (e is not Xunit.Sdk.XunitException) { /* Aufräumen, kein Prüfschritt */ }
            try { if (FileStore.Get(db, vault) != null) FileStore.Delete(db, vault); } catch (Exception e) when (e is not Xunit.Sdk.XunitException) { /* Aufräumen */ }
            try { if (FileStore.Get(db, openPath) != null) FileStore.Delete(db, openPath); } catch (Exception e) when (e is not Xunit.Sdk.XunitException) { /* Aufräumen */ }
            Tresor.Delete(_fx.Id("dora"));
        }
    }

    /// <summary>
    /// Der Speicherzweig schreibt nie eine Datei, auch wenn Poppler da ist: Die PDF geht dann über die Standardeingabe hinein.
    /// Ohne die Angabe geht dieselbe PDF als Datei an Poppler (fehlt es hier, kommt dort nichts).
    /// </summary>
    [Fact]
    public void Speicherzweig_schreibt_keine_Datei_auch_wenn_Poppler_da_ist()
    {
        var pdf = Samples.Pdf("Speicherzweig " + Guid.NewGuid().ToString("N"));
        var writes = 0;
        Action<byte[]> seen = d => { if (d.AsSpan().SequenceEqual(pdf)) Interlocked.Increment(ref writes); };
        PdfTool.Writing += seen;
        try
        {
            Assert.Equal(1, PdfPages.Count(pdf, inMemory: true, tool: true));
            var jpeg = PdfPages.Page(pdf, 0, 400, inMemory: true, tool: true);
            Assert.NotNull(jpeg);
            Assert.Equal(new byte[] { 0xFF, 0xD8 }, jpeg![..2]);
            Assert.Equal(0, writes);

            var viaTool = PdfPages.Count(pdf, inMemory: false, tool: true);
            if (PdfTool.Available) { Assert.Equal(1, viaTool); Assert.True(writes > 0); }
            else Assert.Equal(0, viaTool);
        }
        finally { PdfTool.Writing -= seen; }
    }

    /// <summary>Poppler über die Leitung: gleiche Seite wie über die Datei, größer als ein Leitungspuffer, Unlesbares ergibt nichts.</summary>
    [Fact]
    public void Poppler_ohne_Datei_liefert_dasselbe()
    {
        if (!PdfTool.Available) return; // hier ohne Poppler - im Image geprüft
        Assert.True(PdfTool.Piped);
        var pdf = Samples.Pdf("Leitung " + Guid.NewGuid().ToString("N"));
        // Kommentar am Ende: 2 MB mit allen Bytewerten, damit die Leitung mehrfach voll wird
        var fill = new byte[2 * 1024 * 1024];
        for (var i = 0; i < fill.Length; i++) fill[i] = (byte)(i % 256) is 10 or 13 ? (byte)32 : (byte)(i % 256);
        byte[] big = [.. "%PDF-1.4\n%"u8, .. fill, .. "\n"u8, .. pdf];
        Assert.Equal(PdfTool.Info(pdf), PdfTool.InfoPiped(pdf));
        Assert.Equal(PdfTool.Render(pdf, 0, 400), PdfTool.RenderPiped(pdf, 0, 400));
        Assert.NotNull(PdfTool.Info(big));
        Assert.NotNull(PdfTool.Render(big, 0, 400));
        Assert.Equal(PdfTool.Info(big), PdfTool.InfoPiped(big));
        Assert.Equal(PdfTool.Render(big, 0, 400), PdfTool.RenderPiped(big, 0, 400));
        // Kaputt oder Seite nicht vorhanden: kein Bild, keine Ausnahme
        var bad = new byte[1024 * 1024];
        Assert.Null(PdfTool.InfoPiped(bad));
        Assert.Null(PdfTool.RenderPiped(bad, 0, 400));
        Assert.Null(PdfPages.Page(pdf, 7, 400, inMemory: true));
    }

    /// <summary>Zeitgrenze des Speicherzweigs ohne Poppler: Ist PDFium belegt, kommt die Antwort nach der Frist leer zurück statt zu hängen.</summary>
    [Fact]
    public void Speicherzweig_gibt_nach_der_Frist_auf()
    {
        var pdf = Samples.Pdf("Frist " + Guid.NewGuid().ToString("N"));
        var before = PdfPages.MemoryTimeout;
        PdfPages.MemoryTimeout = TimeSpan.FromMilliseconds(300);
        var sw = System.Diagnostics.Stopwatch.StartNew();
        try
        {
            // Die Sperre von PDFium hält dieser Thread; die Rechnung läuft auf einem eigenen und wartet darauf
            lock (Thumbs.PdfLock)
            {
                Assert.Equal(0, PdfPages.Count(pdf, inMemory: true, tool: false));
                Assert.Null(PdfPages.Page(pdf, 0, 400, inMemory: true, tool: false));
            }
            Assert.True(sw.Elapsed < TimeSpan.FromSeconds(15), "Dauer: " + sw.Elapsed);
        }
        finally { PdfPages.MemoryTimeout = before; }
        // Danach wieder wie sonst
        Assert.Equal(1, PdfPages.Count(pdf, inMemory: true, tool: false));
    }
}
