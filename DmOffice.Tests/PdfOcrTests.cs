// [feature:pdfconvert]
using System.Globalization;
using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using DmOffice.Core;
using DmOffice.Dav;
using DmOffice.Household;
using DmOffice.Notes;
using DmOffice.Search;
using SkiaSharp;

namespace DmOffice.Tests;

/// <summary>Texterkennung für den PDF-Editor: TSV-Leser, Grenzen, Plätze und Rechte. Tesseract selbst ist hier durch eine feste Antwort ersetzt.</summary>
[Collection("server")]
public class PdfOcrTests : IClassFixture<ChatFixture>, IDisposable
{
    private readonly ChatFixture _fx;
    public PdfOcrTests(ChatFixture fx) { _fx = fx; PdfOcrApi.Engine = (_, _, _) => Tsv; }
    public void Dispose() { PdfOcrApi.Engine = null; PdfOcrApi.SlotWait = TimeSpan.FromSeconds(15); }

    private const string Tsv = "level\tpage_num\tblock_num\tpar_num\tline_num\tword_num\tleft\ttop\twidth\theight\tconf\ttext\r\n"
        + "1\t1\t0\t0\t0\t0\t0\t0\t40\t30\t-1\t\r\n"
        + "2\t1\t1\t0\t0\t0\t5\t6\t30\t20\t-1\t\r\n"
        + "5\t1\t1\t2\t3\t1\t5\t6\t10\t8\t96.063271\tGrüße\r\n"
        + "5\t1\t1\t2\t3\t2\t16\t6\t10\t8\t-1\t\"A\r\n"
        + "5\t1\t1\t2\t3\t3\t30\t6\t1\t8\t95\t \r\n"
        + "5\t1\tx\t2\t3\t3\t30\t6\t1\t8\t95\tkaputt\r\n"
        + "5\t1\t1\t2";

    private static byte[] Image(int w, int h, SKEncodedImageFormat f = SKEncodedImageFormat.Png)
    {
        using var b = new SKBitmap(new SKImageInfo(w, h, SKColorType.Gray8, SKAlphaType.Opaque));
        b.Erase(SKColors.White);
        using var d = b.Encode(f, 80);
        return d.ToArray();
    }

    /// <summary>PNG, dessen Kopf eine beliebige Größe nennt (mit gültiger Prüfsumme), ohne dass sie je im Speicher steht.</summary>
    private static byte[] Claims(int w, int h)
    {
        var p = Image(8, 8);
        System.Buffers.Binary.BinaryPrimitives.WriteInt32BigEndian(p.AsSpan(16), w);
        System.Buffers.Binary.BinaryPrimitives.WriteInt32BigEndian(p.AsSpan(20), h);
        var crc = 0xFFFFFFFFu;
        foreach (var b in p.AsSpan(12, 17)) { crc ^= b; for (var i = 0; i < 8; i++) crc = (crc & 1) != 0 ? crc >> 1 ^ 0xEDB88320u : crc >> 1; }
        System.Buffers.Binary.BinaryPrimitives.WriteUInt32BigEndian(p.AsSpan(29), ~crc);
        return p;
    }

    private async Task<HttpClient> Browser()
    {
        var c = _fx.Factory.CreateClient(new() { AllowAutoRedirect = false });
        (await c.PostAsJsonAsync("/api/auth/login", new { login = "ben", password = "geheim-123456" })).EnsureSuccessStatusCode();
        return c;
    }

    private static Task<HttpResponseMessage> Send(HttpClient c, byte[] image, CancellationToken ct = default) => c.PostAsync("/api/pdf/ocr", new ByteArrayContent(image), ct);
    private static async Task<string?> Code(HttpResponseMessage r) => (await r.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("code").GetString();

    [Fact]
    public void Tsv_ergibt_Seitengroesse_und_Woerter()
    {
        var p = OcrWords.Parse(Tsv);
        Assert.Equal((40, 30), (p.Width, p.Height));
        Assert.Equal([new(1, 2, 3, 5, 6, 10, 8, 96.063271, "Grüße"), new(1, 2, 3, 16, 6, 10, 8, -1, "\"A")], p.Words);
        Assert.Equal(0, OcrWords.Parse("").Width);
        Assert.Empty(OcrWords.Parse("").Words);
    }

    /// <summary>Beide Zeilenleser gegen ihre frühere, eigene Auswertung: Spalten, Reihenfolge, unlesbare Zahlen, viele Blöcke.</summary>
    [Fact]
    public void Rezept_und_Bon_lesen_wie_vorher()
    {
        var rnd = new Random(7);
        for (var round = 0; round < 50; round++)
        {
            var rows = new List<string> { "1\t1\t0\t0\t0\t0\t0\t0\t2000\t3000\t-1\t" };
            for (var i = 0; i < 80; i++)
                rows.Add(string.Create(CultureInfo.InvariantCulture, $"5\t1\t{rnd.Next(1, 14)}\t{rnd.Next(1, 4)}\t{rnd.Next(1, 5)}\t{i}\t{(rnd.Next(20) == 0 ? "?" : rnd.Next(2000))}\t{rnd.Next(3000)}\t{rnd.Next(5, 200)}\t{rnd.Next(8, 60)}\t{rnd.NextDouble() * 101 - 1}\t{(rnd.Next(15) == 0 ? " " : "w" + i)}"));
            var tsv = string.Join('\n', rows);
            Assert.Equal(OldRecipe(tsv), RecipeScan.FromTsv(tsv, 2));
            Assert.Equal(OldReceipt(tsv), ReceiptParser.FromTsv(tsv).Select(l => (string.Join('|', l.Words), l.Top, l.Height)));
        }
    }

    private static IEnumerable<(int Block, int Par, int Line, double L, double T, double W, double H, double Conf, string Text)> OldRows(string tsv)
    {
        double D(string s) { double.TryParse(s, NumberStyles.Float, CultureInfo.InvariantCulture, out var v); return v; }
        foreach (var c in tsv.Split('\n').Select(r => r.TrimEnd('\r').Split('\t')))
            if (c.Length >= 12 && c[0] == "5" && c[11].Trim() is { Length: > 0 } text)
                yield return (int.Parse(c[2]), int.Parse(c[3]), int.Parse(c[4]), D(c[6]), D(c[7]), D(c[8]), D(c[9]), D(c[10]), text);
    }

    private static List<RecipeScan.Line> OldRecipe(string tsv)
    {
        double Median(IEnumerable<double> v) { var s = v.Order().ToList(); return s[s.Count / 2]; }
        var result = new List<RecipeScan.Line>();
        foreach (var g in OldRows(tsv).GroupBy(w => (Block: w.Block * 1000 + w.Par, w.Line)))
        {
            var ws = g.OrderBy(w => w.L).ToList();
            var gap = Math.Max(3 * Median(ws.Select(w => w.H)), 40);
            for (int from = 0, i = 1; i <= ws.Count; i++)
            {
                if (i < ws.Count && ws[i].L - (ws[i - 1].L + ws[i - 1].W) <= gap) continue;
                var part = ws[from..i];
                result.Add(new(2, g.Key.Block, part[0].L, part.Min(p => p.T), Median(part.Select(p => p.H)), string.Join(' ', part.Select(p => p.Text))));
                from = i;
            }
        }
        return result;
    }

    private static IEnumerable<(string, double, double)> OldReceipt(string tsv) => OldRows(tsv).GroupBy(w => (w.Block * 10000 + w.Par, w.Line)).Select(g =>
    {
        var ws = g.OrderBy(w => w.L).ToList();
        var top = ws.Min(w => w.T);
        return (string.Join('|', ws.Select(w => new ReceiptWord(w.Text, w.L, w.L + w.W, w.Conf))), Top: top, Height: ws.Max(w => w.T + w.H) - top);
    }).OrderBy(l => l.Top + l.Height / 2);

    [Fact]
    public async Task Antwort_nennt_Groesse_und_Woerter()
    {
        using var c = await Browser();
        var state = await c.GetFromJsonAsync<JsonElement>("/api/pdf/ocr");
        Assert.True(state.GetProperty("available").GetBoolean());
        foreach (var f in new[] { SKEncodedImageFormat.Png, SKEncodedImageFormat.Jpeg })
        {
            var r = await Send(c, Image(40, 30, f));
            Assert.Equal(HttpStatusCode.OK, r.StatusCode);
            Assert.Equal("""{"width":40,"height":30,"words":[{"x":5,"y":6,"w":10,"h":8,"c":96.1,"b":1,"p":2,"l":3,"t":"Grüße"},{"x":16,"y":6,"w":10,"h":8,"c":0,"b":1,"p":2,"l":3,"t":"\"A"}]}""",
                JsonSerializer.Serialize(await r.Content.ReadFromJsonAsync<JsonElement>(), new JsonSerializerOptions { Encoder = System.Text.Encodings.Web.JavaScriptEncoder.UnsafeRelaxedJsonEscaping }));
        }
        // Leere Seite: die Größe kommt dann aus dem Bild
        PdfOcrApi.Engine = (_, _, _) => "";
        var empty = await (await Send(c, Image(17, 9))).Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal((17, 9, 0), (empty.GetProperty("width").GetInt32(), empty.GetProperty("height").GetInt32(), empty.GetProperty("words").GetArrayLength()));
    }

    [Fact]
    public async Task Nur_mit_Anmeldung_im_Browser_und_nur_mit_Kennung()
    {
        using var anon = _fx.Factory.CreateClient(new() { AllowAutoRedirect = false });
        Assert.Equal(HttpStatusCode.Unauthorized, (await anon.GetAsync("/api/pdf/ocr")).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await Send(anon, Image(9, 9))).StatusCode);
        using var app = _fx.As("ben");
        Assert.NotEqual(HttpStatusCode.OK, (await Send(app, Image(9, 9))).StatusCode);
        using var c = await Browser();
        var before = Features.InReleaseOff.ToList();
        try
        {
            Features.Set(before.Append(Features.PdfConvert));
            Assert.Equal(HttpStatusCode.NotFound, (await c.GetAsync("/api/pdf/ocr")).StatusCode);
            Assert.Equal(HttpStatusCode.NotFound, (await Send(c, Image(9, 9))).StatusCode);
        }
        finally { Features.Set(before); }
        Assert.Equal(HttpStatusCode.OK, (await Send(c, Image(9, 9))).StatusCode);
    }

    [Fact]
    public async Task Grenzen_greifen_vor_der_Erkennung()
    {
        var ran = 0;
        PdfOcrApi.Engine = (_, _, _) => { ran++; return Tsv; };
        using var c = await Browser();
        async Task Refused(byte[] data, HttpStatusCode status, string code)
        {
            var r = await Send(c, data);
            Assert.Equal((status, code), (r.StatusCode, await Code(r)));
        }
        await Refused([], HttpStatusCode.UnsupportedMediaType, "format");
        await Refused("%PDF-1.7"u8.ToArray(), HttpStatusCode.UnsupportedMediaType, "format");
        await Refused(Image(9, 9, SKEncodedImageFormat.Webp), HttpStatusCode.UnsupportedMediaType, "format");
        await Refused(Image(9, 9)[..12], HttpStatusCode.UnprocessableEntity, "unreadable");
        await Refused([0xFF, 0xD8, 0xFF, 0xE0, 1, 2, 3], HttpStatusCode.UnprocessableEntity, "unreadable");
        await Refused(Claims(10_000, 5_001), HttpStatusCode.RequestEntityTooLarge, "too_many_pixels");
        await Refused(Claims(32_768, 10), HttpStatusCode.RequestEntityTooLarge, "too_many_pixels");
        await Refused(new byte[PdfOcrApi.MaxBytes + 1], HttpStatusCode.RequestEntityTooLarge, "too_big");
        // Ohne Längenangabe zählt, was wirklich ankommt
        using var chunked = new HttpRequestMessage(HttpMethod.Post, "/api/pdf/ocr") { Content = new StreamContent(new MemoryStream(new byte[PdfOcrApi.MaxBytes + 1])) };
        chunked.Headers.TransferEncodingChunked = true;
        Assert.Equal(HttpStatusCode.RequestEntityTooLarge, (await c.SendAsync(chunked)).StatusCode);
        Assert.Equal(0, ran);
        Assert.Null(PdfOcrApi.Check(Claims(10_000, 5_000)).Error);
    }

    [Fact]
    public async Task Fehler_der_Erkennung_ohne_Rohtext()
    {
        using var c = await Browser();
        PdfOcrApi.Engine = (_, _, _) => throw new InvalidOperationException("Tesseract: cannot open C:\\geheim\\bild.png");
        var r = await Send(c, Image(9, 9));
        Assert.Equal(HttpStatusCode.UnprocessableEntity, r.StatusCode);
        Assert.DoesNotContain("geheim", await r.Content.ReadAsStringAsync());
        PdfOcrApi.Engine = (_, _, _) => throw new TimeoutException();
        r = await Send(c, Image(9, 9));
        Assert.Equal((HttpStatusCode.GatewayTimeout, "timeout"), (r.StatusCode, await Code(r)));
        // Die Plätze sind nach Fehlern wieder frei
        PdfOcrApi.Engine = (_, _, _) => Tsv;
        for (var i = 0; i < 3; i++) Assert.Equal(HttpStatusCode.OK, (await Send(c, Image(9, 9))).StatusCode);
    }

    [Fact]
    public async Task Zwei_zugleich_der_dritte_wartet_Abbruch_gibt_den_Platz_frei()
    {
        PdfOcrApi.SlotWait = TimeSpan.FromMilliseconds(300);
        using var go = new ManualResetEventSlim();
        using var started = new SemaphoreSlim(0);
        using var cancelled = new SemaphoreSlim(0);
        PdfOcrApi.Engine = (_, _, ct) =>
        {
            started.Release();
            try { go.Wait(ct); } catch (OperationCanceledException) { cancelled.Release(); throw; }
            return Tsv;
        };
        using var c = await Browser();
        using var stop = new CancellationTokenSource();
        var first = Send(c, Image(9, 9), stop.Token);
        var second = Send(c, Image(9, 9));
        for (var i = 0; i < 2; i++) Assert.True(await started.WaitAsync(TimeSpan.FromSeconds(20)));
        var third = await Send(c, Image(9, 9));
        Assert.Equal((HttpStatusCode.ServiceUnavailable, "busy"), (third.StatusCode, await Code(third)));
        // Sehr viele Anfragen warten nicht alle mit ihrem Bild im Speicher
        PdfOcrApi.SlotWait = TimeSpan.FromMinutes(2);
        var many = Enumerable.Range(0, PdfOcrApi.MaxOpen).Select(_ => Send(c, Image(9, 9))).ToList();
        // Zwei der zehn haben keinen Platz mehr. Erst wenn beide abgelehnt sind, sind alle angekommen: Ein früherer Abbruch machte einer davon Platz
        var refused = many.ToHashSet();
        for (var i = 0; i < 2; i++)
        {
            var done = await Task.WhenAny(refused).WaitAsync(TimeSpan.FromSeconds(60));
            Assert.Equal(HttpStatusCode.ServiceUnavailable, (await done).StatusCode);
            refused.Remove(done);
        }
        // Der Browser bricht ab: die Erkennung endet, der nächste kommt dran
        stop.Cancel();
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => first);
        Assert.True(await cancelled.WaitAsync(TimeSpan.FromSeconds(20)));
        Assert.True(await started.WaitAsync(TimeSpan.FromSeconds(20)));
        go.Set();
        Assert.Equal(HttpStatusCode.OK, (await second).StatusCode);
        Assert.Equal(2, (await Task.WhenAll(many)).Count(r => r.StatusCode == HttpStatusCode.ServiceUnavailable));
    }

    [Theory]
    [InlineData(300, "--dpi 300 tsv")]
    [InlineData(0, "--psm 3 tsv")]
    [InlineData(9, "--psm 3 tsv")]
    [InlineData(100_000, "--psm 3 tsv")]
    public void Aufloesung_des_Bilds_geht_an_Tesseract(int dpi, string end) =>
        Assert.EndsWith(end, string.Join(' ', Ocr.TesseractArgs("a.png", "deu+eng", "tsv", "3", PdfOcrApi.Dpi(dpi))));

    [Fact]
    public async Task Abfrage_nennt_die_Sprachen()
    {
        using var c = await Browser();
        var state = await c.GetFromJsonAsync<JsonElement>("/api/pdf/ocr");
        Assert.Equal(Ocr.Current.Languages, string.Join('+', state.GetProperty("languages").EnumerateArray().Select(x => x.GetString())));
        PdfOcrApi.Engine = (_, _, _) => Tsv;
        Assert.Equal(HttpStatusCode.OK, (await c.PostAsync("/api/pdf/ocr?dpi=300", new ByteArrayContent(Image(9, 9)))).StatusCode);
    }

    [Fact]
    public async Task Ohne_Tesseract_nennt_der_Server_den_Grund()
    {
        PdfOcrApi.Engine = null;
        if (Ocr.Available) return;
        using var c = await Browser();
        var state = await c.GetFromJsonAsync<JsonElement>("/api/pdf/ocr");
        Assert.False(state.GetProperty("available").GetBoolean());
        Assert.NotEmpty(state.GetProperty("reason").GetString()!);
        var r = await Send(c, Image(9, 9));
        Assert.Equal((HttpStatusCode.ServiceUnavailable, "unavailable"), (r.StatusCode, await Code(r)));
    }

    /// <summary>PDF aus Tresorbildern (web/src/pdf/io.ts setzt sealed=1): Das Hochladen geht nur in einen verschlüsselten Bereich.
    /// Ein Ziel in der Ablage lehnt der Server ab, bevor er etwas liest. Maßgeblich sind die Antworten (403 mit sealed_target, 200 im Tresor, 200 ohne die Angabe);
    /// die Prüfungen auf Datei, Vorschaubild und Arbeitsordner sichern nur ab, dass die Sperre vor dem Lesen des Rumpfs bleibt.
    /// Der Cryptomator-Teil läuft mit einem echten, von Cryptomator angelegten Tresor (<see cref="CmvProbe"/>): gesperrt nimmt er nichts an (423),
    /// entsperrt wird gespeichert, und in der Ablage liegt davon nur Chiffrat.</summary>
    [Fact]
    public async Task Inhalt_aus_dem_Tresor_laesst_sich_nur_in_den_Tresor_hochladen()
    {
        // Argon2id schnell für Tests
        Tresor.ArgonMemory = 1024; Tresor.ScryptCost = 1024; Tresor.ArgonIterations = 1;
        Tresor.Delete(_fx.Id("dora"));
        var c = _fx.As("dora");
        (await c.PostAsJsonAsync("/api/tresor/setup", new { password = "tresor-pass-1", name = "Testhandy" })).EnsureSuccessStatusCode();
        var dir = "Versiegelt-" + Guid.NewGuid().ToString("N")[..8];
        // Eigener Cryptomator-Tresor außerhalb von dir: Sein Chiffrat zählt bei Stored() nicht mit
        var vault = "Cmv-" + Guid.NewGuid().ToString("N")[..8];
        var db = _fx.Space("dora").Db;
        try
        {
            (await c.PostAsJsonAsync("/api/files/mkdir", new { path = dir })).EnsureSuccessStatusCode();
            // Inhalt, der sich im Arbeitsordner wiedererkennen ließe
            var mark = Guid.NewGuid().ToString("N");
            var pdf = System.Text.Encoding.ASCII.GetBytes("%PDF-1.7\n% " + mark + "\n%%EOF\n");
            Task<HttpResponseMessage> Upload(string path, string more) =>
                c.PostAsync("/api/files/upload?path=" + Uri.EscapeDataString(path) + "&conflict=rename" + more, new MultipartFormDataContent { { new ByteArrayContent(pdf), "file", "aus-bildern.pdf" } });
            long Stored() => db.Query("SELECT COUNT(*) FROM files WHERE path LIKE $p", r => r.GetInt64(0), ("$p", dir + "/%")).Single();
            long Thumbs_() => db.Query("SELECT COUNT(*) FROM file_thumbs WHERE fileid IN (SELECT fileid FROM files WHERE path LIKE $p)", r => r.GetInt64(0), ("$p", dir + "/%")).Single();
            bool InWorkDir()
            {
                if (!Directory.Exists(WorkDir.Root)) return false;
                foreach (var f in Directory.EnumerateFiles(WorkDir.Root, "*", SearchOption.AllDirectories))
                    try { if (new FileInfo(f).Length == pdf.Length && File.ReadAllBytes(f).AsSpan().SequenceEqual(pdf)) return true; } catch (IOException) { /* gerade gelöscht */ }
                return false;
            }

            // Ziel in der Ablage: abgelehnt, in der Wurzel wie im Ordner
            foreach (var target in new[] { dir, "" })
            {
                var no = await Upload(target, "&sealed=1");
                Assert.Equal((HttpStatusCode.Forbidden, "sealed_target"), (no.StatusCode, await Code(no)));
            }
            Assert.Equal(0, Stored());
            Assert.DoesNotContain("aus-bildern.pdf", db.Query("SELECT path FROM files WHERE parent = ''", r => r.GetString(0)));
            Assert.Equal(0, Thumbs_());
            Assert.False(InWorkDir());

            // Ziel im Tresor: gespeichert, und zwar nur dort
            var yes = await Upload("tresor:/", "&sealed=1");
            Assert.Equal(HttpStatusCode.OK, yes.StatusCode);
            var listed = (await c.GetFromJsonAsync<JsonElement>("/api/files/?path=" + Uri.EscapeDataString("tresor:/"))).GetProperty("items").EnumerateArray().Select(x => x.GetProperty("name").GetString());
            Assert.Contains("aus-bildern.pdf", listed);
            Assert.Equal(0, Stored());
            Assert.Equal(0, Thumbs_());
            Assert.False(InWorkDir());

            // Eigener Cryptomator-Tresor (von Cryptomator angelegt), gesperrt: Die Sperre für Tresorinhalt lässt den Pfad durch,
            // der gesperrte Tresor nimmt nichts an
            CmvProbe.Put(db, vault);
            var cipher = FileStore.Descendants(db, vault).Count;
            var locked = await Upload("cmv:/" + vault, "&sealed=1");
            Assert.Equal((HttpStatusCode)423, locked.StatusCode);
            var lockedBody = await locked.Content.ReadAsStringAsync();
            Assert.DoesNotContain("sealed_target", lockedBody);
            Assert.Equal("vault", JsonDocument.Parse(lockedBody).RootElement.GetProperty("locked").GetString());
            Assert.Equal(cipher, FileStore.Descendants(db, vault).Count);

            // Entsperrt (derselbe Zugang entsperrt und lädt hoch): gespeichert, und zwar im Tresor
            var unlocked = await c.PostAsJsonAsync("/api/files/vault/unlock", new { path = vault, password = CmvProbe.Password });
            Assert.Equal(HttpStatusCode.OK, unlocked.StatusCode);
            Assert.Equal("cmv:/" + vault, (await unlocked.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("path").GetString());
            var cmv = await Upload("cmv:/" + vault, "&sealed=1");
            Assert.Equal(HttpStatusCode.OK, cmv.StatusCode);
            var inVault = (await c.GetFromJsonAsync<JsonElement>("/api/files/?path=" + Uri.EscapeDataString("cmv:/" + vault))).GetProperty("items").EnumerateArray().Select(x => x.GetProperty("name").GetString());
            Assert.Contains("aus-bildern.pdf", inVault);
            Assert.Equal(pdf, await c.GetByteArrayAsync("/api/files/download?path=" + Uri.EscapeDataString("cmv:/" + vault + "/aus-bildern.pdf")));
            // In der Ablage liegt davon nur Chiffrat: mehr Dateien als vorher, kein Klartextname, kein Klartextinhalt
            var stored = FileStore.Descendants(db, vault);
            Assert.True(stored.Count > cipher);
            Assert.DoesNotContain(stored, f => f.Name.Contains("aus-bildern", StringComparison.OrdinalIgnoreCase));
            var needle = System.Text.Encoding.ASCII.GetBytes(mark);
            Assert.DoesNotContain(stored, f => !f.IsDir && FileStore.Data(db, f.Path) is { } data && data.AsSpan().IndexOf(needle) >= 0);
            Assert.Equal(0, db.Query("SELECT COUNT(*) FROM file_thumbs WHERE fileid IN (SELECT fileid FROM files WHERE path LIKE $p)", r => r.GetInt64(0), ("$p", vault + "/%")).Single());
            Assert.Equal(0, Stored());
            Assert.Equal(0, Thumbs_());
            Assert.False(InWorkDir());

            // Gegenprobe: Auch bei entsperrtem Cryptomator-Tresor bleibt ein Ziel in der Ablage abgelehnt
            var still = await Upload(dir, "&sealed=1");
            Assert.Equal((HttpStatusCode.Forbidden, "sealed_target"), (still.StatusCode, await Code(still)));
            Assert.Equal(0, Stored());

            // Ohne die Angabe bleibt das Hochladen in die Ablage, wie es war
            Assert.Equal(HttpStatusCode.OK, (await Upload(dir, "")).StatusCode);
            Assert.Equal(1, Stored());
        }
        finally
        {
            // Der Cryptomator-Tresor bleibt nicht entsperrt (sonst bis zur Sperrfrist) und nicht in der gemeinsamen Ablage der Sammlung
            try { await c.PostAsJsonAsync("/api/files/vault/lock", new { path = vault }); } catch (Exception e) when (e is not Xunit.Sdk.XunitException) { /* Aufräumen, kein Prüfschritt */ }
            try { if (FileStore.Get(db, vault) != null) FileStore.Delete(db, vault); } catch (Exception e) when (e is not Xunit.Sdk.XunitException) { /* Aufräumen, kein Prüfschritt */ }
            Tresor.Delete(_fx.Id("dora"));
            // Der Ordner bleibt nicht in der gemeinsamen Ablage der Sammlung stehen
            try { await c.PostAsJsonAsync("/api/files/delete", new { paths = new[] { dir } }); } catch (Exception e) when (e is not Xunit.Sdk.XunitException) { /* Aufräumen, kein Prüfschritt */ }
        }
    }
}
// [/feature:pdfconvert]
