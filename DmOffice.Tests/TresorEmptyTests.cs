using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using DmOffice.Core;
using DmOffice.Dav;

namespace DmOffice.Tests;

/// <summary>
/// Vermerk „leer“ beim Schließen des Tresors (Schalter tresorempty, TresorEmpty.cs): Er entsteht nur an einem leeren Tresor und gilt nur für genau
/// die Einträge, an denen das festgestellt wurde. Was er bewirkt, prüfen die Tests der Einführung.
/// </summary>
[Collection("server")]
public class TresorEmptyTests : IClassFixture<ChatFixture>
{
    private const string Pass = "tresor-pass-1";
    private readonly ChatFixture fx;

    public TresorEmptyTests(ChatFixture fixture)
    {
        fx = fixture;
        Tresor.ArgonMemory = 1024; Tresor.ScryptCost = 1024; Tresor.ArgonIterations = 1;
    }

    private static async Task<JsonElement> Json(HttpResponseMessage r)
    {
        var body = await r.Content.ReadAsStringAsync();
        Assert.True(r.IsSuccessStatusCode, $"{(int)r.StatusCode}: {body}");
        return body.Length == 0 ? default : JsonDocument.Parse(body).RootElement.Clone();
    }

    private static IDisposable Switch(bool on)
    {
        var before = Features.InReleaseOff.ToList();
        var off = before.Where(x => x != Features.TresorEmpty);
        Features.Set(on ? off : off.Append(Features.TresorEmpty));
        return new Restore(before);
    }

    private sealed class Restore(List<string> before) : IDisposable { public void Dispose() => Features.Set(before); }

    private UserDb Udb => fx.Space("dora").Db;
    private string? Mark => Udb.Get(TresorEmpty.Key);
    private bool Valid => TresorEmpty.Noted(Udb) != null;

    private async Task<HttpClient> Fresh()
    {
        Tresor.Delete(fx.Id("dora"));
        Udb.Exec("DELETE FROM kv WHERE key = 'tresor.empty'");
        var c = fx.As("dora");
        await Json(await c.PostAsJsonAsync("/api/tresor/setup", new { password = Pass, name = "Browser" }));
        return c;
    }

    private static async Task Close(HttpClient c) => (await c.PostAsync("/api/tresor/close", null)).EnsureSuccessStatusCode();
    private static async Task Open(HttpClient c) => await Json(await c.PostAsJsonAsync("/api/tresor/open", new { password = Pass, name = "Browser" }));
    private static async Task Put(HttpClient c, string name) => await Json(await c.PostAsync("/api/files/upload?path=" + Uri.EscapeDataString("tresor:"),
        new MultipartFormDataContent { { new ByteArrayContent(Encoding.UTF8.GetBytes(name)), "file", name } }));

    [Fact]
    public async Task Beim_Schliessen_wird_ein_leerer_Tresor_vermerkt()
    {
        using var on = Switch(true);
        var c = await Fresh();
        Assert.Null(Mark); // erst nach dem Zurückschreiben
        await Close(c);
        Assert.True(Valid);
        Assert.False(Directory.Exists(Tresor.WorkDir(fx.Id("dora"))));
        // Der Vermerk nennt genau die Einträge samt ETag
        var known = JsonSerializer.Deserialize<Dictionary<string, string?>>(Mark!)!;
        Assert.Equal(FileStore.Descendants(Udb, FileStore.SystemVault).Select(e => (e.Path, e.IsDir ? null : e.Etag)).Append((FileStore.SystemVault, null)).Order(),
            known.Select(x => (x.Key, x.Value)).Order());
        // Nur angesehen: bleibt leer
        await Open(c);
        await Json(await c.GetAsync("/api/files/?path=tresor%3A"));
        await Close(c);
        Assert.True(Valid);
        // Benutzt, geleert, wieder leer
        await Open(c);
        await Put(c, "a.txt");
        await Close(c);
        Assert.Equal(TresorEmpty.Used, Mark);
        Assert.False(Valid);
        await Open(c);
        await Json(await c.PostAsJsonAsync("/api/files/delete", new { paths = new[] { "tresor:/a.txt" } }));
        await Close(c);
        Assert.True(Valid);
        Tresor.Delete(fx.Id("dora"));
        Assert.False(Valid);
    }

    [Theory]
    [InlineData("datei")]
    [InlineData("ordner")]
    [InlineData("tabelle")]
    public async Task Benutzt_wird_nie_als_leer_vermerkt(string kind)
    {
        using var on = Switch(true);
        var c = await Fresh();
        await Close(c);
        Assert.True(Valid);
        await Open(c);
        if (kind == "datei") await Put(c, "a.txt");
        else if (kind == "ordner") await Json(await c.PostAsJsonAsync("/api/files/mkdir", new { path = "tresor:/Leer" }));
        // Ablage unverändert, nur eine Zeile in der Datenbank (Tagebuch, Dokument, Plugin)
        else Tresor.DbOf(fx.Id("dora"))!.Exec("CREATE TABLE plg_x(id INTEGER PRIMARY KEY, t TEXT); INSERT INTO plg_x(t) VALUES('x')");
        await Close(c);
        Assert.Equal(TresorEmpty.Used, Mark);
        Assert.False(Valid);
        Tresor.Delete(fx.Id("dora"));
    }

    [Theory]
    [InlineData("neu")]
    [InlineData("ordner")]
    [InlineData("ersetzt")]
    [InlineData("entfernt")]
    [InlineData("daneben")]
    public async Task Jede_Aenderung_in_der_Ablage_hebt_den_Vermerk_auf(string kind)
    {
        using var on = Switch(true);
        var c = await Fresh();
        await Close(c);
        Assert.True(Valid);
        var one = FileStore.Descendants(Udb, FileStore.SystemVault).Last(e => !e.IsDir).Path;
        using (FileStore.SystemAccess())
            switch (kind)
            {
                case "neu": FileStore.Put(Udb, one[..one.LastIndexOf('/')] + "/AAAA.c9r", [1], "application/octet-stream"); break;
                case "ordner": FileStore.EnsureDir(Udb, FileStoreVaultFiles.DefaultRoot + "/d/ZZ"); break;
                case "ersetzt": FileStore.Put(Udb, one, [1], "application/octet-stream"); break;
                case "entfernt": FileStore.Delete(Udb, one); break;
                case "daneben": FileStore.Put(Udb, FileStore.SystemVault + "/notiz.txt", [1], "text/plain"); break;
            }
        Assert.False(Valid);
        Tresor.Delete(fx.Id("dora"));
    }

    [Fact]
    public async Task Ohne_den_Schalter_gibt_es_keinen_Vermerk()
    {
        using var on = Switch(false);
        var c = await Fresh();
        await Close(c);
        Assert.Null(Mark);
        Tresor.Delete(fx.Id("dora"));
    }

    // ---------------- Schließen ----------------

    private const string Table = "CREATE TABLE IF NOT EXISTS plg_x(id INTEGER PRIMARY KEY, t TEXT)";
    private static bool Write(TresorDb? db, string text)
    {
        try { return db!.Exec("INSERT INTO plg_x(t) VALUES($t)", ("$t", text)) == 1; }
        catch (Exception e) when (e is TresorClosedException or NullReferenceException or Microsoft.Data.Sqlite.SqliteException) { return false; }
    }
    /// <summary>Liegt eine Arbeitskopie da, die nicht zurückgeschrieben ist?</summary>
    private bool Loose => Directory.Exists(Tresor.WorkDir(fx.Id("dora")));
    private bool Has(string text) => Tresor.DbOf(fx.Id("dora"))!.Scalar("SELECT 1 FROM plg_x WHERE t = $t", ("$t", text)) != null;

    /// <summary>Eine Anfrage hat den offenen Tresor schon und schreibt, während er schließt: Was sie als gespeichert meldet, ist danach da.</summary>
    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task Beim_Schliessen_Geschriebenes_geht_nicht_verloren(bool note)
    {
        using var on = Switch(note);
        var c = await Fresh();
        var stored = 0;
        for (var i = 0; i < 25; i++)
        {
            var text = "Zeile " + i;
            var db = Tresor.DbOf(fx.Id("dora"))!;
            db.Exec(Table);
            var clock = System.Diagnostics.Stopwatch.StartNew();
            var delay = i * 3;
            var write = Task.Run(() => { while (clock.ElapsedMilliseconds < delay) Thread.SpinWait(50); return Write(db, text); });
            await Close(c);
            var ok = await write;
            if (ok) stored++;
            // Leer vermerkt wäre er nur, solange noch keine Zeile darin steht
            if (stored > 0) Assert.False(Valid && !Loose);
            await Open(c);
            Assert.Equal(ok, Has(text));
        }
        Assert.True(stored > 0);
        Tresor.Delete(fx.Id("dora"));
    }

    /// <summary>Auf einem Gerät geschlossen, zugleich auf einem zweiten entsperrt und geschrieben.</summary>
    [Fact]
    public async Task Zugleich_schliessen_und_entsperren_verliert_nichts()
    {
        using var on = Switch(true);
        var c = await Fresh();
        var second = fx.As("dora");
        Tresor.DbOf(fx.Id("dora"))!.Exec(Table);
        var stored = 0;
        for (var i = 0; i < 25; i++)
        {
            var text = "Zeile " + i;
            var delay = i * 2;
            var other = Task.Run(async () =>
            {
                await Task.Delay(delay);
                await Open(second);
                return Write(Tresor.DbOf(fx.Id("dora")), text);
            });
            await Close(c);
            // Das zweite Gerät ist noch offen: Er ist es danach auch
            Assert.True(await other);
            stored++;
            await Close(second);
            Assert.False(Directory.Exists(Tresor.WorkDir(fx.Id("dora"))));
            await Open(c);
            Assert.True(Has(text), text);
        }
        Assert.Equal(25, stored);
        Tresor.Delete(fx.Id("dora"));
    }

    /// <summary>Andere Anfragen räumen währenddessen auf: Geschlossen wird trotzdem nur einmal, der Vermerk entsteht jedes Mal.</summary>
    [Fact]
    public async Task Andere_Anfragen_stoeren_das_Schliessen_nicht()
    {
        using var on = Switch(true);
        var c = await Fresh();
        using var stop = new CancellationTokenSource();
        var sweeps = Task.Run(async () => { while (!stop.IsCancellationRequested) { Tresor.SweepNow(); await Task.Delay(2); } });
        try
        {
            for (var i = 0; i < 15; i++)
            {
                await Close(c);
                Assert.True(Valid);
                Assert.False(Directory.Exists(Tresor.WorkDir(fx.Id("dora"))));
                Udb.Set(TresorEmpty.Key, null);
                await Open(c);
            }
        }
        finally { stop.Cancel(); await sweeps; }
        Tresor.Delete(fx.Id("dora"));
    }

    /// <summary>Ein Zugriff dauert länger, als das Schließen wartet: Die Arbeitskopie bleibt samt seiner Änderung, der Vermerk gilt nicht allein.</summary>
    [Fact]
    public async Task Dauert_ein_Zugriff_laenger_bleibt_die_Arbeitskopie()
    {
        using var on = Switch(true);
        var c = await Fresh();
        var before = Tresor.CloseWait;
        Tresor.CloseWait = TimeSpan.FromMilliseconds(200);
        try
        {
            var db = Tresor.DbOf(fx.Id("dora"))!;
            db.Exec(Table);
            using (var conn = db.Open())
            {
                await Close(c);
                Assert.True(Loose);
                UserDb.Exec(conn, "INSERT INTO plg_x(t) VALUES('spät')");
            }
            Assert.Throws<TresorClosedException>(() => db.Open());
            await Open(c);
            Assert.True(Has("spät"));
            await Close(c);
            Assert.False(Loose);
            Assert.Equal(TresorEmpty.Used, Mark);
        }
        finally { Tresor.CloseWait = before; }
        Tresor.Delete(fx.Id("dora"));
    }

    /// <summary>Nie gesperrt: Der Vermerk entsteht auch beim Zurückschreiben und beim Herunterfahren.</summary>
    [Fact]
    public async Task Vermerk_entsteht_auch_ohne_Schliessen()
    {
        using var on = Switch(true);
        var c = await Fresh();
        Tresor.FlushAll(force: true);
        Assert.True(Valid);
        Tresor.DbOf(fx.Id("dora"))!.Exec(Table + "; INSERT INTO plg_x(t) VALUES('x')");
        Tresor.FlushAll(force: true);
        Assert.Equal(TresorEmpty.Used, Mark);
        Tresor.DbOf(fx.Id("dora"))!.Exec("DROP TABLE plg_x");
        Tresor.Stop();
        Assert.True(Valid);
        Assert.False(Loose);
        await Open(c);
        Tresor.Delete(fx.Id("dora"));
    }

    /// <summary>Tresor von vor dem Cryptomator-Format: einmal entsperrt und gleich gesperrt, seine Datenbank kommt vollständig in den neuen.</summary>
    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task Alter_Tresor_behaelt_seine_Datenbank(bool note)
    {
        using var on = Switch(note);
        Tresor.Delete(fx.Id("dora"));
        var c = fx.As("dora");
        var before = Tresor.UserDbOf;
        Tresor.UserDbOf = null;
        try
        {
            await Json(await c.PostAsJsonAsync("/api/tresor/setup", new { password = Pass, name = "Browser" }));
            await Put(c, "a.txt");
            Tresor.DbOf(fx.Id("dora"))!.Exec(Table + "; INSERT INTO plg_x(t) VALUES('Geheim')");
            await Close(c);
        }
        finally { Tresor.UserDbOf = before; }
        for (var i = 0; i < 2; i++) { await Open(c); await Close(c); }
        if (note) Assert.Equal(TresorEmpty.Used, Mark);
        await Open(c);
        Assert.True(Has("Geheim"));
        Tresor.Delete(fx.Id("dora"));
    }

    /// <summary>Datenbank aus einem früheren Stand: Der Vermerk ist weg, und bis die Frist um ist, gilt kein Tresor als leer.</summary>
    [Fact]
    public async Task Zurueckgeholte_Datenbank_hat_keinen_Vermerk()
    {
        using var on = Switch(true);
        var c = await Fresh();
        await Close(c);
        Assert.False(TresorEmpty.Unsettled(Udb));
        using (var conn = Udb.Open()) TresorEmpty.Restored(conn);
        Assert.Null(Mark);
        Assert.True(TresorEmpty.Unsettled(Udb));
        Udb.Set("tresor.restored", DateTime.UtcNow.AddMinutes(-1).ToString("o"));
        Assert.False(TresorEmpty.Unsettled(Udb));
        Udb.Set("tresor.restored", null);
        Tresor.Delete(fx.Id("dora"));
    }
}
