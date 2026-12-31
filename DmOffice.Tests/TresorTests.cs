using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using DmOffice.Core;
using DmOffice.Dav;

namespace DmOffice.Tests;

/// <summary>Tresor (docs/tresor-konzept.md): einrichten, öffnen je Gerät, Codes, Passwort ändern, automatisch schließen, gemerkte
/// Geräte, Zurücksetzen durch die Verwaltung, Neues bei geschlossenem Tresor, löschen.</summary>
[Collection("server")]
public class TresorTests : IClassFixture<ChatFixture>, IDisposable
{
    private readonly ChatFixture _fx;
    public TresorTests(ChatFixture fx)
    {
        _fx = fx;
        // Argon2id schnell für Tests
        Tresor.ArgonMemory = 1024; Tresor.ScryptCost = 1024;
        Tresor.ArgonIterations = 1;
        Tresor.Now = () => DateTime.UtcNow;
    }

    public void Dispose() => Tresor.Now = () => DateTime.UtcNow;

    /// <summary>„Ersetzen“ im Tresor: Das Vorhandene geht erst, wenn das Neue vollständig da ist - einen Papierkorb gibt es hier nicht.</summary>
    [Fact]
    public async Task Ersetzen_im_Tresor_verliert_nichts_wenn_die_Quelle_nicht_lesbar_ist()
    {
        var (c, _, _) = await Fresh();
        var db = _fx.Space("dora").Db;
        void Put(string p, string s) => FileStore.Put(db, p, System.Text.Encoding.UTF8.GetBytes(s), "text/plain");
        Task<HttpResponseMessage> Move(string from, string to, bool copy = false) => c.PostAsJsonAsync("/api/files/move", new { from, to, copy, conflict = "replace" });
        async Task<bool> Fails(Task<HttpResponseMessage> t) { try { return !(await t).IsSuccessStatusCode; } catch (Exception) { return true; } }
        Task<string> Text(string p) => c.GetStringAsync("/api/files/download?path=" + Uri.EscapeDataString(p));
        async Task<List<string?>> Names() => (await Json(await c.GetAsync("/api/files/?path=" + Uri.EscapeDataString("tresor:/")))).GetProperty("items").EnumerateArray()
            .Select(x => x.GetProperty("name").GetString()).Where(n => n!.StartsWith("ers")).Order().ToList();

        // Hinein: Quelle ohne Inhalt, Quelle gibt es nicht
        Put("ers.txt", "alt"); await Json(await Move("ers.txt", "tresor:/ers.txt"));
        Put("ers.txt", "neu, " + new string('n', 3000));
        var blob = db.Query("SELECT blob FROM files WHERE path='ers.txt'", r => r.GetString(0)).Single();
        var kept = File.ReadAllBytes(db.Blobs.PathOf(blob));
        File.Delete(db.Blobs.PathOf(blob));
        Assert.True(await Fails(Move("ers.txt", "tresor:/ers.txt")));
        Assert.True(await Fails(Move("ers-fehlt.txt", "tresor:/ers.txt")));
        Assert.True(await Fails(Move("tresor:/ers-fehlt.txt", "tresor:/ers.txt")));
        Assert.True(await Fails(Move("tresor:/ers-fehlt.txt", "tresor:/ers.txt", copy: true)));
        Assert.Equal("alt", await Text("tresor:/ers.txt"));
        Assert.Equal(["ers.txt"], await Names());

        // Mit lesbarer Quelle: ersetzt, unter demselben Namen
        File.WriteAllBytes(db.Blobs.PathOf(blob), kept);
        Assert.Equal("tresor:/ers.txt", (await Json(await Move("ers.txt", "tresor:/ers.txt"))).GetProperty("path").GetString());
        Assert.StartsWith("neu, ", await Text("tresor:/ers.txt"));
        Assert.Null(FileStore.Get(db, "ers.txt"));
        Put("ers2.txt", "zwei"); await Json(await Move("ers2.txt", "tresor:/ers2.txt"));
        Assert.Equal("tresor:/ers.txt", (await Json(await Move("tresor:/ers2.txt", "tresor:/ers.txt", copy: true))).GetProperty("path").GetString());
        Assert.Equal(["ers.txt", "ers2.txt"], await Names());
        Assert.Equal("tresor:/ers.txt", (await Json(await Move("tresor:/ers2.txt", "tresor:/ers.txt"))).GetProperty("path").GetString());
        Assert.Equal(["ers.txt"], await Names());
        Assert.Equal("zwei", await Text("tresor:/ers.txt"));

        // Heraus in die Ablage: das Ersetzte liegt im Papierkorb
        Put("ers-ziel.txt", "bisher");
        Assert.True(await Fails(Move("tresor:/ers-fehlt.txt", "ers-ziel.txt")));
        Assert.Equal("bisher", await Text("ers-ziel.txt"));
        Assert.Equal("ers-ziel.txt", (await Json(await Move("tresor:/ers.txt", "ers-ziel.txt"))).GetProperty("path").GetString());
        Assert.Equal("zwei", await Text("ers-ziel.txt"));
        Assert.Contains(FileStore.Trash(db), t => t.Path == "ers-ziel.txt");
        Assert.Empty(await Names());
        Assert.DoesNotContain(FileStore.Children(db, ""), f => f.Path.StartsWith("ers-ziel ("));
    }

    /// <summary>Verschieben hinein und heraus löscht die Quelle erst, wenn die neue Datei zurückgelesen und gleich ist. Kopieren löscht nichts.</summary>
    [Fact]
    public async Task Verschieben_in_und_aus_dem_Tresor_behaelt_die_Quelle_wenn_die_neue_Datei_nicht_gleich_ist()
    {
        var (c, _, _) = await Fresh();
        var space = _fx.Space("dora");
        var db = space.Db;
        void Put(string p, string s) => FileStore.Put(db, p, Encoding.UTF8.GetBytes(s), "text/plain");
        Task<HttpResponseMessage> Move(string from, string to, string? conflict = null, bool copy = false) => c.PostAsJsonAsync("/api/files/move", new { from, to, copy, conflict });
        async Task<bool> Fails(Task<HttpResponseMessage> t) { try { return !(await t).IsSuccessStatusCode; } catch (Exception) { return true; } }
        Task<string> Text(string p) => c.GetStringAsync("/api/files/download?path=" + Uri.EscapeDataString(p));
        async Task<List<string?>> Names(string p) => (await Json(await c.GetAsync("/api/files/?path=" + Uri.EscapeDataString(p)))).GetProperty("items").EnumerateArray()
            .Select(x => x.GetProperty("name").GetString()).Where(n => n!.StartsWith("zl")).Order().ToList();

        // Hinein: Was der Tresor verschlüsselt ablegt, bekommt einen anderen Inhalt, als geschrieben wurde
        Put("zl-fremd.txt", "fremd");
        Put("zl-alt.txt", "alt"); await Json(await Move("zl-alt.txt", "tresor:/zl-datei.txt"));
        FileStore.EnsureDir(db, "zl-ordner"); Put("zl-ordner/zl-datei.txt", "neu"); Put("zl-datei.txt", "neu");
        db.Exec("CREATE TRIGGER zl AFTER INSERT ON files WHEN NEW.is_dir = 0 AND NEW.path LIKE '%.c9r' AND NEW.path NOT LIKE '%/dir%.c9r' BEGIN UPDATE files SET blob = (SELECT blob FROM files WHERE path = 'zl-fremd.txt') WHERE path = NEW.path; END");
        try
        {
            Assert.True(await Fails(Move("zl-ordner", "tresor:/zl-ordner")));
            Assert.True(await Fails(Move("zl-datei.txt", "tresor:/zl-datei.txt", "replace")));
        }
        finally { db.Exec("DROP TRIGGER zl"); }
        Assert.Equal("neu", await Text("zl-ordner/zl-datei.txt"));
        Assert.Equal("neu", await Text("zl-datei.txt"));
        Assert.Equal(["zl-datei.txt"], await Names("tresor:/"));
        Assert.Equal("alt", await Text("tresor:/zl-datei.txt"));

        // Heraus ebenso
        db.Exec("CREATE TRIGGER zl AFTER INSERT ON files WHEN NEW.path LIKE 'zl-heraus%' BEGIN UPDATE files SET blob = (SELECT blob FROM files WHERE path = 'zl-fremd.txt') WHERE path = NEW.path; END");
        try { Assert.True(await Fails(Move("tresor:/zl-datei.txt", "zl-heraus.txt"))); }
        finally { db.Exec("DROP TRIGGER zl"); }
        Assert.Equal("alt", await Text("tresor:/zl-datei.txt"));
        Assert.Null(FileStore.Get(db, "zl-heraus.txt"));

        // Ohne Störung klappt beides
        await Json(await Move("zl-ordner", "tresor:/zl-ordner"));
        Assert.Equal("neu", await Text("tresor:/zl-ordner/zl-datei.txt"));
        Assert.Null(FileStore.Get(db, "zl-ordner"));
        await Json(await Move("tresor:/zl-ordner", "zl-zurueck"));
        Assert.Equal("neu", await Text("zl-zurueck/zl-datei.txt"));
        Assert.DoesNotContain("zl-ordner", await Names("tresor:/"));
    }

    /// <summary>Während des Verschiebens Geändertes und neu Hinzugekommenes bleibt an der Quelle, der Rest geht.</summary>
    [Fact]
    public async Task Verschieben_laesst_an_der_Quelle_was_waehrenddessen_geschrieben_wurde()
    {
        var (c, _, _) = await Fresh();
        var db = _fx.Space("dora").Db;
        void Put(string p, string s) { FileStore.EnsureDir(db, FileStore.Parent(p)!); FileStore.Put(db, p, Encoding.UTF8.GetBytes(s), "text/plain"); }
        async Task Upload(string dir, string name, string s) => await Json(await c.PostAsync("/api/files/upload?path=" + Uri.EscapeDataString(dir), new MultipartFormDataContent { { new StringContent(s), "file", name } }));
        Task<HttpResponseMessage> Move(string from, string to) => c.PostAsJsonAsync("/api/files/move", new { from, to, copy = false });
        Task<string> Text(string p) => c.GetStringAsync("/api/files/download?path=" + Uri.EscapeDataString(p));
        async Task<List<string?>> Names(string p) => (await Json(await c.GetAsync("/api/files/?path=" + Uri.EscapeDataString(p)))).GetProperty("items").EnumerateArray().Select(x => x.GetProperty("name").GetString()).Order().ToList();
        async Task Stays(HttpResponseMessage r, params string[] kept)
        {
            Assert.Equal(HttpStatusCode.Conflict, r.StatusCode);
            var e = JsonDocument.Parse(await r.Content.ReadAsStringAsync()).RootElement;
            Assert.False(e.TryGetProperty("conflict", out _));
            Assert.Equal(kept, e.GetProperty("kept").EnumerateArray().Select(x => x.GetString()!).Order(StringComparer.Ordinal));
        }

        // Hinein
        Put("wt-fremd.txt", "c, geändert");
        Put("wt-ordner/a.txt", "a"); Put("wt-ordner/b.txt", "b"); Put("wt-ordner/unter/c.txt", "c"); Put("wt-ordner/neu.txt", "neu");
        db.Exec("CREATE TABLE wt_neu AS SELECT * FROM files WHERE path = 'wt-ordner/neu.txt'");
        db.Exec("DELETE FROM files WHERE path = 'wt-ordner/neu.txt'");
        db.Exec("CREATE TRIGGER wt AFTER INSERT ON files WHEN NEW.is_dir = 0 AND NEW.path LIKE '%.c9r' AND NEW.path NOT LIKE '%/dir%.c9r' BEGIN " +
            "INSERT OR IGNORE INTO files SELECT * FROM wt_neu; UPDATE files SET etag = '\"anders\"', blob = (SELECT blob FROM files WHERE path = 'wt-fremd.txt') WHERE path = 'wt-ordner/unter/c.txt'; END");
        try { await Stays(await Move("wt-ordner", "tresor:/wt-ordner"), "wt-ordner/neu.txt", "wt-ordner/unter/c.txt"); }
        finally { db.Exec("DROP TRIGGER wt"); db.Exec("DROP TABLE wt_neu"); }
        Assert.Equal(["neu.txt", "unter"], await Names("wt-ordner"));
        Assert.Equal("c, geändert", await Text("wt-ordner/unter/c.txt"));
        Assert.Equal(["a.txt", "b.txt", "unter"], await Names("tresor:/wt-ordner"));
        Assert.Equal("a", await Text("tresor:/wt-ordner/a.txt"));

        // Heraus
        // Beim ersten Schreiben am Ziel: Die Einträge sind schon aufgelistet
        var done = false;
        FileStore.QuotaFor[db.UserId] = () =>
        {
            if (done) return 0;
            done = true;
            Upload("tresor:/wt-ordner/unter", "c.txt", "c, geändert").GetAwaiter().GetResult();
            Upload("tresor:/wt-ordner", "neu.txt", "neu").GetAwaiter().GetResult();
            return 0;
        };
        try { await Stays(await Move("tresor:/wt-ordner", "wt-heraus"), "tresor:/wt-ordner/neu.txt", "tresor:/wt-ordner/unter/c.txt"); }
        finally { FileStore.QuotaFor.TryRemove(db.UserId, out _); }
        Assert.True(done);
        Assert.Equal(["neu.txt", "unter"], await Names("tresor:/wt-ordner"));
        Assert.Equal("c, geändert", await Text("tresor:/wt-ordner/unter/c.txt"));
        Assert.Equal(["a.txt", "b.txt", "unter"], await Names("wt-heraus"));
        Assert.StartsWith("c", await Text("wt-heraus/unter/c.txt"));

        // Ohne Änderung geht alles
        await Json(await Move("tresor:/wt-ordner", "wt-alles"));
        Assert.DoesNotContain("wt-ordner", await Names("tresor:/"));
    }

    /// <summary>
    /// Von außen (Cryptomator über WebDAV oder Nextcloud) in den Tresor Gekommenes, das die Tabelle noch nicht kennt: Beim Herausnehmen
    /// kommt es mit, auch wenn gerade in den Tresor geschrieben wird. Was nicht mitkommen kann, bleibt mit seinem Ordner liegen.
    /// </summary>
    [Fact]
    public async Task Verschieben_aus_dem_Tresor_verliert_nichts_was_von_aussen_kam()
    {
        var (c, _, _) = await Fresh();
        var db = _fx.Space("dora").Db;
        var files = Tresor.DbOf(_fx.Id("dora"))!.Files;
        var vault = ((CryptomatorTresorStorage)files.Storage).Vault;
        Task Outside(string p, string s) => vault.WriteAsync(p, new MemoryStream(Encoding.UTF8.GetBytes(s)));
        string Read(string p) { using var r = new StreamReader(vault.OpenRead(p)); return r.ReadToEnd(); }
        string Cipher(string p) => FileStoreVaultFiles.DefaultRoot + "/" + vault.CipherFileOf(p);
        string Text(string p) => Encoding.UTF8.GetString(FileStore.Data(db, p)!);
        async Task Upload(string dir, string name, string s) => await Json(await c.PostAsync("/api/files/upload?path=" + Uri.EscapeDataString(dir), new MultipartFormDataContent { { new StringContent(s), "file", name } }));
        Task<HttpResponseMessage> Move(string from, string to) => c.PostAsJsonAsync("/api/files/move", new { from, to, copy = false });
        async Task Stays(HttpResponseMessage r, params string[] kept)
        {
            Assert.Equal(HttpStatusCode.Conflict, r.StatusCode);
            Assert.Equal(kept, JsonDocument.Parse(await r.Content.ReadAsStringAsync()).RootElement.GetProperty("kept").EnumerateArray().Select(x => x.GetString()!).Order(StringComparer.Ordinal));
        }

        // Datei und Ordner von außen in einem Unterordner, der seitdem nicht geöffnet wurde. Währenddessen läuft ein Schreiben im Tresor
        await Upload("tresor:/va/unter", "da.txt", "da");
        await Outside("/va/unter/aussen.txt", "von außen");
        vault.CreateDirectory("/va/unter/tief");
        await Outside("/va/unter/tief/auch.txt", "auch");
        var slow = new System.IO.Pipelines.Pipe();
        var writing = files.CreateAsync(0, "va-langsam.txt", slow.Reader.AsStream(), null, default);
        var move = Move("tresor:/va", "va-heraus");
        await Task.WhenAny(move, Task.Delay(1500));
        await slow.Writer.WriteAsync("fertig"u8.ToArray());
        await slow.Writer.CompleteAsync();
        await writing;
        await Json(await move);
        Assert.Equal("da", Text("va-heraus/unter/da.txt"));
        Assert.Equal("von außen", Text("va-heraus/unter/aussen.txt"));
        Assert.Equal("auch", Text("va-heraus/unter/tief/auch.txt"));
        Assert.Null(vault.DirIdOf("/va"));

        // Gleicher Name in anderer Schreibweise, Konfliktkopie, unlesbarer Name: liegt danach noch da und wird genannt
        await Upload("tresor:/vb/unter", "Bericht.txt", "groß");
        await Upload("tresor:/vb", "weg.txt", "weg");
        await Outside("/vb/unter/bericht.txt", "klein");
        FileStore.Put(db, Cipher("/vb/unter/Bericht.txt").Replace(".c9r", " (conflicted copy).c9r"), FileStore.Data(db, Cipher("/vb/unter/bericht.txt"))!, null);
        await Stays(await Move("tresor:/vb", "vb-heraus"), "tresor:/vb/unter/Bericht (Konflikt).txt", "tresor:/vb/unter/bericht.txt");
        Assert.Equal("groß", Text("vb-heraus/unter/Bericht.txt"));
        Assert.Equal("weg", Text("vb-heraus/weg.txt"));
        Assert.Equal(["unter"], vault.List("/vb").Select(e => e.Name));
        Assert.Equal(["Bericht (Konflikt).txt", "bericht.txt"], vault.List("/vb/unter").Select(e => e.Name).Order(StringComparer.Ordinal));
        Assert.Equal("klein", Read("/vb/unter/bericht.txt"));

        // Ein Name, der sich nicht entschlüsseln lässt: Der Ordner bleibt
        await Upload("tresor:/vc", "a.txt", "a");
        var strange = Cipher("/vc/a.txt")[..^4] + "x.fremd";
        FileStore.Put(db, strange, "unbekannt"u8.ToArray(), null);
        await Stays(await Move("tresor:/vc", "vc-heraus"), "tresor:/vc");
        Assert.NotNull(FileStore.Get(db, strange));

        // Während des Kopierens von außen: neue Datei, geänderte Datei, Datei anstelle eines leeren Ordners
        await Upload("tresor:/vd", "a.txt", "a"); await Upload("tresor:/vd", "b.txt", "b");
        await Json(await c.PostAsJsonAsync("/api/files/mkdir", new { path = "tresor:/vd/leer" }));
        await During(() =>
        {
            Outside("/vd/neu.txt", "neu").GetAwaiter().GetResult();
            Outside("/vd/b.txt", "b, geändert").GetAwaiter().GetResult();
            vault.Delete("/vd/leer");
            Outside("/vd/leer", "jetzt eine Datei").GetAwaiter().GetResult();
        }, async () => await Stays(await Move("tresor:/vd", "vd-heraus"), "tresor:/vd/b.txt", "tresor:/vd/leer", "tresor:/vd/neu.txt"));
        Assert.Equal(["b.txt", "leer", "neu.txt"], vault.List("/vd").Select(e => e.Name).Order(StringComparer.Ordinal));
        Assert.Equal("b, geändert", Read("/vd/b.txt"));
        Assert.Equal("jetzt eine Datei", Read("/vd/leer"));

        // Lässt sich eine Datei darin nicht lesen (abgeschnitten), bleibt sie mit ihrem Ordner liegen; das Kopierte ist umgezogen
        await Upload("tresor:/ve/unter", "a.txt", "a");
        await Outside("/ve/unter/kaputt.txt", "x");
        FileStore.Put(db, Cipher("/ve/unter/kaputt.txt"), "kurz"u8.ToArray(), null);
        await Stays(await Move("tresor:/ve", "ve-heraus"), "tresor:/ve/unter");
        Assert.Equal("a", Text("ve-heraus/unter/a.txt"));
        Assert.Null(vault.CipherFileOf("/ve/unter/a.txt"));
        Assert.NotNull(vault.CipherFileOf("/ve/unter/kaputt.txt"));

        // Von außen geändert, aber gleich groß: im Ordner, im Unterordner und als einzelne Datei
        await Upload("tresor:/vf", "a.txt", "alt"); await Upload("tresor:/vf/unter", "b.txt", "alt"); await Upload("tresor:/vf/weg", "c.txt", "weg");
        await During(() =>
        {
            Outside("/vf/a.txt", "neu").GetAwaiter().GetResult();
            Outside("/vf/unter/b.txt", "neu").GetAwaiter().GetResult();
        }, async () => await Stays(await Move("tresor:/vf", "vf-heraus"), "tresor:/vf/a.txt", "tresor:/vf/unter/b.txt"));
        Assert.Equal("neu", Read("/vf/a.txt"));
        Assert.Equal("neu", Read("/vf/unter/b.txt"));
        Assert.Null(vault.DirIdOf("/vf/weg"));
        await Upload("tresor:/", "vf-datei.txt", "alt");
        await During(() => Outside("/vf-datei.txt", "neu").GetAwaiter().GetResult(),
            async () => await Stays(await Move("tresor:/vf-datei.txt", "vf-datei.txt"), "tresor:/vf-datei.txt"));
        Assert.Equal("neu", Read("/vf-datei.txt"));

        // Ordner währenddessen von außen umbenannt: bleibt samt Inhalt
        await Upload("tresor:/vg/unter", "a.txt", "a");
        await During(() => vault.Move("/vg/unter", "/vg/anders"), async () => Assert.False((await Move("tresor:/vg", "vg-heraus")).IsSuccessStatusCode));
        Assert.Equal("a", Read("/vg/anders/a.txt"));

        // Beschädigter Nachbar im Ordner darüber stört nicht
        await Upload("tresor:/vh/geht", "a.txt", "a");
        await Outside("/vh/kaputt.txt", "x");
        FileStore.Put(db, Cipher("/vh/kaputt.txt"), "kurz"u8.ToArray(), null);
        await Json(await Move("tresor:/vh/geht", "vh-heraus"));
        Assert.Equal("a", Text("vh-heraus/a.txt"));
        Assert.Null(vault.DirIdOf("/vh/geht"));
        // ... auch nicht beim Hineinlegen, und was dort nur im Tresor steht, wird nicht überschrieben
        await Outside("/vh/da.txt", "von außen");
        Assert.Equal("da (2).txt", (await files.CreateAsync(files.EnsureFolder("vh"), "da.txt", new MemoryStream("neu"u8.ToArray()), null, default)).Name);
        Assert.Equal("von außen", Read("/vh/da.txt"));

        // Tiefer als 64 Ordner
        var deep = string.Join('/', Enumerable.Repeat("t", 70));
        await Upload("tresor:/vi/" + deep, "tief.txt", "ganz unten");
        await Json(await Move("tresor:/vi", "vi-heraus"));
        Assert.Equal("ganz unten", Text("vi-heraus/" + deep + "/tief.txt"));
        Assert.Null(vault.DirIdOf("/vi"));

        // Beim ersten Schreiben am Ziel: Die Einträge sind schon aufgelistet
        async Task During(Action act, Func<Task> run)
        {
            var done = false;
            FileStore.QuotaFor[db.UserId] = () => { if (!done) { done = true; act(); } return 0; };
            try { await run(); }
            finally { FileStore.QuotaFor.TryRemove(db.UserId, out _); }
            Assert.True(done);
        }
    }

    /// <summary>Scheitert das Herausnehmen, verschwindet am Ziel nur, was es selbst dort angelegt hat.</summary>
    [Fact]
    public async Task Abgebrochenes_Herausnehmen_laesst_am_Ziel_Fremdes_stehen()
    {
        var (c, _, _) = await Fresh();
        var db = _fx.Space("dora").Db;
        var files = Tresor.DbOf(_fx.Id("dora"))!.Files;
        async Task Upload(string dir, string name) => await Json(await c.PostAsync("/api/files/upload?path=" + Uri.EscapeDataString(dir), new MultipartFormDataContent { { new StringContent("tresor"), "file", name } }));
        Task<HttpResponseMessage> Move(string from, string to) => c.PostAsJsonAsync("/api/files/move", new { from, to, copy = false });
        // Solange im Tresor geschrieben wird, wartet das Herausnehmen; das Ziel hat es da schon geprüft
        async Task Waiting(string name, Func<Task> run)
        {
            var slow = new System.IO.Pipelines.Pipe();
            var writing = files.CreateAsync(0, name, slow.Reader.AsStream(), null, default);
            await run();
            await slow.Writer.CompleteAsync();
            await writing;
        }

        Task<HttpResponseMessage>[] pending = [];
        await Upload("tresor:/pa", "a.txt"); await Upload("tresor:/", "pb.txt");
        await Waiting("p-langsam.txt", async () =>
        {
            var folder = Move("tresor:/pa", "pa-heraus");
            var file = Move("tresor:/pb.txt", "pb-heraus.txt");
            await Task.Delay(1000);
            FileStore.EnsureDir(db, "pa-heraus");
            FileStore.Put(db, "pa-heraus/fremd.txt", "fremd"u8.ToArray(), null);
            FileStore.Put(db, "pb-heraus.txt", "fremd"u8.ToArray(), null);
            pending = [folder, file];
        });
        Assert.All(await Task.WhenAll(pending), r => Assert.False(r.IsSuccessStatusCode));
        Assert.Equal("fremd"u8.ToArray(), FileStore.Data(db, "pa-heraus/fremd.txt"));
        Assert.Equal("fremd"u8.ToArray(), FileStore.Data(db, "pb-heraus.txt"));
        Assert.NotNull(TresorPaths.IdOf(files, "pa/a.txt"));
        Assert.NotNull(TresorPaths.IdOf(files, "pb.txt"));

        // Zweimal dieselbe Datei an dasselbe Ziel: Eine Anfrage gelingt, die Datei liegt danach dort
        await Upload("tresor:/", "pc.txt");
        await Waiting("p-langsam2.txt", async () =>
        {
            pending = [Move("tresor:/pc.txt", "pc-heraus.txt"), Move("tresor:/pc.txt", "pc-heraus.txt")];
            await Task.Delay(1000);
        });
        Assert.Single(await Task.WhenAll(pending), r => r.IsSuccessStatusCode);
        Assert.Equal("tresor"u8.ToArray(), FileStore.Data(db, "pc-heraus.txt"));
        Assert.Null(TresorPaths.IdOf(files, "pc.txt"));

        // Bricht das Lesen mittendrin ab, geht die eigene Teilkopie weg
        await Upload("tresor:/pd", "a.txt"); await Upload("tresor:/pd", "b.txt");
        var vault = ((CryptomatorTresorStorage)files.Storage).Vault;
        var broken = FileStoreVaultFiles.DefaultRoot + "/" + vault.CipherFileOf("/pd/b.txt");
        var bytes = FileStore.Data(db, broken)!;
        bytes[^1] ^= 1;
        FileStore.Put(db, broken, bytes, null);
        Assert.False((await Move("tresor:/pd", "pd-heraus")).IsSuccessStatusCode);
        Assert.Null(FileStore.Get(db, "pd-heraus"));
    }

    /// <summary>Freie Inhalte lassen sich nach dem Eintragen nicht aufräumen: Das Herausnehmen gelingt trotzdem.</summary>
    [Fact]
    public async Task Aufraeumen_nach_dem_Schreiben_laesst_das_Herausnehmen_nicht_scheitern()
    {
        var (c, _, _) = await Fresh();
        var db = _fx.Space("dora").Db;
        await Json(await c.PostAsync("/api/files/upload?path=" + Uri.EscapeDataString("tresor:/"), new MultipartFormDataContent { { new StringContent("da"), "file", "auf.txt" } }));
        db.Exec("INSERT INTO blob_gone(id) VALUES('test-haengt')");
        db.Exec("CREATE TRIGGER test_haengt BEFORE DELETE ON blob_gone BEGIN SELECT RAISE(ABORT, 'belegt'); END");
        try { await Json(await c.PostAsJsonAsync("/api/files/move", new { from = "tresor:/auf.txt", to = "auf-heraus.txt", copy = true })); }
        finally { db.Exec("DROP TRIGGER test_haengt"); db.Exec("DELETE FROM blob_gone WHERE id = 'test-haengt'"); }
        Assert.Equal("da"u8.ToArray(), FileStore.Data(db, "auf-heraus.txt"));
    }

    /// <summary>Konfliktkopie eines Sync-Programms im Eintrag einer Datei mit langem Namen: Der Eintrag bleibt beim Herausnehmen liegen.</summary>
    [Fact]
    public async Task Fremdes_in_einem_Eintrag_bleibt_beim_Herausnehmen()
    {
        var (c, _, _) = await Fresh();
        var db = _fx.Space("dora").Db;
        var vault = ((CryptomatorTresorStorage)Tresor.DbOf(_fx.Id("dora"))!.Files.Storage).Vault;
        var name = new string('n', 200) + ".txt";
        foreach (var dir in new[] { "tresor:/ea", "tresor:/" })
        {
            await Json(await c.PostAsync("/api/files/upload?path=" + Uri.EscapeDataString(dir), new MultipartFormDataContent { { new StringContent("da"), "file", name } }));
            var cipher = FileStoreVaultFiles.DefaultRoot + "/" + vault.CipherFileOf(dir["tresor:".Length..].TrimEnd('/') + "/" + name);
            Assert.EndsWith(".c9s/contents.c9r", cipher);
            var copy = cipher.Replace("contents.c9r", "contents (conflicted copy).c9r");
            FileStore.Put(db, copy, FileStore.Data(db, cipher)!, null);
            var (from, to) = dir == "tresor:/" ? (dir + name, "ea-datei.txt") : (dir, "ea-heraus");
            var r = await c.PostAsJsonAsync("/api/files/move", new { from, to, copy = false });
            Assert.Equal(HttpStatusCode.Conflict, r.StatusCode);
            Assert.Contains(name, await r.Content.ReadAsStringAsync());
            Assert.NotNull(FileStore.Get(db, copy));
        }
    }

    /// <summary>Entsteht während des Hochladens von außen eine Datei mit demselben Namen, bleibt sie; das Hochladen meldet es.</summary>
    [Theory]
    [InlineData("neu.txt")]
    [InlineData("lang")]
    public async Task Hochladen_ersetzt_nichts_was_waehrenddessen_entsteht(string name)
    {
        if (name == "lang") name = new string('l', 200) + ".txt";
        await Fresh();
        var files = Tresor.DbOf(_fx.Id("dora"))!.Files;
        var vault = ((CryptomatorTresorStorage)files.Storage).Vault;
        var slow = new System.IO.Pipelines.Pipe();
        var writing = files.CreateAsync(0, name, slow.Reader.AsStream(), null, default);
        await vault.WriteAsync("/" + name, new MemoryStream("außen"u8.ToArray()));
        await slow.Writer.WriteAsync("innen"u8.ToArray());
        await slow.Writer.CompleteAsync();
        await Assert.ThrowsAsync<DavConflictException>(() => writing);
        using var r = new StreamReader(vault.OpenRead("/" + name));
        Assert.Equal("außen", r.ReadToEnd());
    }

    /// <summary>Ein beschädigter Eintrag im Ordner: Ordner und Dateien von außen gelten trotzdem als vorhanden.</summary>
    [Fact]
    public async Task Beschaedigter_Nachbar_vervielfacht_beim_Hineinlegen_keine_Ordner()
    {
        var (c, _, _) = await Fresh();
        var db = _fx.Space("dora").Db;
        var vault = ((CryptomatorTresorStorage)Tresor.DbOf(_fx.Id("dora"))!.Files.Storage).Vault;
        Task<HttpResponseMessage> Upload(string name) => c.PostAsync("/api/files/upload?conflict=fail&path=" + Uri.EscapeDataString("tresor:/na"), new MultipartFormDataContent { { new StringContent("neu"), "file", name } });
        await Json(await Upload("da.txt"));
        async Task Outside(string p) => await vault.WriteAsync(p, new MemoryStream("außen"u8.ToArray()));
        await Outside("/na/kaputt.txt");
        FileStore.Put(db, FileStoreVaultFiles.DefaultRoot + "/" + vault.CipherFileOf("/na/kaputt.txt"), "kurz"u8.ToArray(), null);
        vault.CreateDirectory("/na/ordner");
        await Outside("/na/ordner/a.txt");
        await Outside("/na/b.txt");

        await Json(await Upload("ordner/x.txt")); await Json(await Upload("ordner/y.txt"));
        Assert.Equal(["a.txt", "x.txt", "y.txt"], vault.List("/na/ordner").Select(e => e.Name).Order(StringComparer.Ordinal));
        Assert.Null(vault.DirIdOf("/na/ordner (2)"));
        Assert.Equal(HttpStatusCode.Conflict, (await Upload("b.txt")).StatusCode);

        // Verschieben in einen Ordner, den es noch nicht gibt, und in einen, den nur der Tresor kennt
        FileStore.Put(db, "na-hinein.txt", "neu"u8.ToArray(), "text/plain");
        await Json(await c.PostAsJsonAsync("/api/files/move", new { from = "na-hinein.txt", to = "tresor:/na/neu/x.txt", copy = false }));
        Assert.NotNull(vault.CipherFileOf("/na/neu/x.txt"));
        vault.CreateDirectory("/na/fremd");
        await Outside("/na/fremd/x.txt");
        FileStore.Put(db, "na-hinein.txt", "neu"u8.ToArray(), "text/plain");
        Assert.Equal(HttpStatusCode.Conflict, (await c.PostAsJsonAsync("/api/files/move", new { from = "na-hinein.txt", to = "tresor:/na/fremd/x.txt", copy = false })).StatusCode);

        // Neue Textdatei unter dem Namen der beschädigten: Sie entsteht daneben, die Antwort nennt ihren Ort
        var made = await Json(await c.PostAsJsonAsync("/api/files/save", new { path = "tresor:/na/kaputt.txt", text = "neu", create = true }));
        Assert.Equal("tresor:/na/kaputt (2).txt", made.GetProperty("path").GetString());
    }

    /// <summary>Zerlegte Umlaute (macOS) sind derselbe Name wie zusammengesetzte: ersetzen statt daneben legen, Ordner wiederfinden.</summary>
    [Fact]
    public async Task Zerlegte_Umlaute_gelten_im_Tresor_als_gleich()
    {
        var (c, _, _) = await Fresh();
        var files = Tresor.DbOf(_fx.Id("dora"))!.Files;
        async Task Put(string dir, string name, string s) => await Json(await c.PostAsync("/api/files/upload?conflict=replace&path=" + Uri.EscapeDataString("tresor:/" + dir),
            new MultipartFormDataContent { { new StringContent(s), "file", name } }));
        await Put("M\u00fcll", "\u00fc.txt", "eins");
        await Put("Mu\u0308ll", "u\u0308.txt", "zwei");
        var folder = Assert.Single(files.Children(0), e => e.Name.StartsWith('M'));
        var file = Assert.Single(files.Children(folder.Id));
        Assert.Equal("zwei", Encoding.UTF8.GetString(files.ReadAll(file.Id)));
        Assert.Equal(file.Id, TresorPaths.IdOf(files, "Mu\u0308ll/u\u0308.txt"));
        Assert.Equal("\u00fc (2).txt", files.FreeName(folder.Id, "u\u0308.txt").Normalize());
    }

    private Task<HttpResponseMessage> Send(HttpClient c, string dir, string name, string s) =>
        c.PostAsync("/api/files/upload?path=" + Uri.EscapeDataString("tresor:/" + dir), new MultipartFormDataContent { { new StringContent(s), "file", name } });

    /// <summary>Früher zerlegt eingetragene Umlaute: Beim Abgleich behält der Eintrag seine Kennung. Anlegen erkennt den Namen.</summary>
    [Fact]
    public async Task Zerlegt_eingetragene_Umlaute_behalten_beim_Abgleich_ihre_Kennung()
    {
        var (c, _, _) = await Fresh();
        var db = Tresor.DbOf(_fx.Id("dora"))!;
        await Json(await Send(c, "H\u00fclle", "\u00fc.txt", "da"));
        var folder = db.Files.Child(0, "H\u00fclle")!.Id;
        var file = db.Files.Children(folder).Single().Id;
        db.Exec("UPDATE files SET name = $n WHERE id = $i", ("$n", "Hu\u0308lle"), ("$i", folder));
        db.Exec("UPDATE files SET name = $n WHERE id = $i", ("$n", "u\u0308.txt"), ("$i", file));
        await Json(await c.GetAsync("/api/files/?path=" + Uri.EscapeDataString("tresor:/")));
        await Json(await c.GetAsync("/api/files/?path=" + Uri.EscapeDataString("tresor:/H\u00fclle")));
        Assert.Equal("H\u00fclle", db.Files.Find(folder)?.Name);
        Assert.Equal("\u00fc.txt", db.Files.Find(file)?.Name);
        Assert.Single(db.Files.Children(folder));

        Assert.Equal(HttpStatusCode.Conflict, (await c.PostAsJsonAsync("/api/files/mkdir", new { path = "tresor:/Hu\u0308lle" })).StatusCode);
    }

    /// <summary>Texteditor: Hat inzwischen ein anderer gespeichert, auch von außen im Cryptomator-Tresor, wird nichts überschrieben.</summary>
    [Fact]
    public async Task Text_speichern_im_Tresor_ueberschreibt_keinen_neueren_Stand()
    {
        var (c, _, _) = await Fresh();
        var files = Tresor.DbOf(_fx.Id("dora"))!.Files;
        var vault = ((CryptomatorTresorStorage)files.Storage).Vault;
        await Json(await Send(c, "", "st.txt", "alt"));
        string Etag() => files.Child(0, "st.txt")!.Modified.ToString(System.Globalization.CultureInfo.InvariantCulture);
        Task<HttpResponseMessage> Save(string text, string etag) => c.PostAsJsonAsync("/api/files/save", new { path = "tresor:/st.txt", text, etag });

        var before = Etag();
        await vault.WriteAsync("/st.txt", new MemoryStream(Encoding.UTF8.GetBytes("von außen, länger")));
        Assert.Equal(HttpStatusCode.Conflict, (await Save("neu", before)).StatusCode);
        Assert.Equal("von außen, länger", Encoding.UTF8.GetString(files.ReadAll(files.Child(0, "st.txt")!.Id)));

        // Zwei Speichervorgänge mit demselben Stand warten auf dieselbe Schreibsperre: Nur einer gelingt
        var same = Etag();
        var slow = new System.IO.Pipelines.Pipe();
        var writing = files.CreateAsync(0, "st-langsam.txt", slow.Reader.AsStream(), null, default);
        Task<HttpResponseMessage>[] both = [Save("eins", same), Save("zwei", same)];
        await Task.Delay(1000);
        await slow.Writer.CompleteAsync();
        await writing;
        Assert.Equal([200, 409], (await Task.WhenAll(both)).Select(r => (int)r.StatusCode).Order());
    }

    /// <summary>„Ersetzen“: Wird das Vorhandene geändert, während das Neue geschrieben wird, bleibt es, und das Neue geht wieder weg.</summary>
    [Fact]
    public async Task Ersetzen_im_Tresor_laesst_inzwischen_Geaendertes_stehen()
    {
        var (c, _, _) = await Fresh();
        var db = _fx.Space("dora").Db;
        var files = Tresor.DbOf(_fx.Id("dora"))!.Files;
        var vault = ((CryptomatorTresorStorage)files.Storage).Vault;
        string Cipher(string p) => FileStoreVaultFiles.DefaultRoot + "/" + vault.CipherFileOf(p);
        await Json(await Send(c, "", "rz.txt", "alt")); await Json(await Send(c, "rz-ordner", "a.txt", "alt"));
        await Json(await Send(c, "", "rz-anders.txt", "von außen, länger"));
        FileStore.Put(db, "rz.txt", "neu"u8.ToArray(), "text/plain");
        FileStore.EnsureDir(db, "rz-ordner"); FileStore.Put(db, "rz-ordner/b.txt", "neu"u8.ToArray(), "text/plain");
        foreach (var (name, old) in new[] { ("rz.txt", "rz.txt"), ("rz-ordner", "rz-ordner/a.txt") })
        {
            // Sobald das Neue geschrieben wird, bekommt das Vorhandene einen anderen Inhalt
            db.Exec($"CREATE TRIGGER rz AFTER INSERT ON files WHEN NEW.is_dir = 0 AND NEW.path LIKE '%.c9r' BEGIN UPDATE files SET (blob, data, size) = (SELECT blob, data, size FROM files WHERE path = '{Cipher("/rz-anders.txt")}') WHERE path = '{Cipher("/" + old)}'; END");
            try { Assert.Equal(HttpStatusCode.Conflict, (await c.PostAsJsonAsync("/api/files/move", new { from = name, to = "tresor:/" + name, copy = false, conflict = "replace" })).StatusCode); }
            finally { db.Exec("DROP TRIGGER rz"); }
            Assert.Equal("von außen, länger", await c.GetStringAsync("/api/files/download?path=" + Uri.EscapeDataString("tresor:/" + old)));
            Assert.NotNull(FileStore.Get(db, name));
        }
        Assert.Equal(["rz-anders.txt", "rz-ordner", "rz.txt"], vault.List("/").Select(e => e.Name).Where(n => n.StartsWith("rz")).Order(StringComparer.Ordinal));

        // Ohne Änderung wird ersetzt
        await Json(await c.PostAsJsonAsync("/api/files/move", new { from = "rz-ordner", to = "tresor:/rz-ordner", copy = false, conflict = "replace" }));
        Assert.Equal(["b.txt"], vault.List("/rz-ordner").Select(e => e.Name));
    }

    /// <summary>Kopieren, ZIP und „Kopie aus dem Tresor“ nehmen mit, was von außen in den Ordner kam und noch nicht in der Tabelle steht.</summary>
    [Fact]
    public async Task Kopieren_im_Tresor_nimmt_mit_was_von_aussen_kam()
    {
        var (c, _, _) = await Fresh();
        var db = _fx.Space("dora").Db;
        var files = Tresor.DbOf(_fx.Id("dora"))!.Files;
        var vault = ((CryptomatorTresorStorage)files.Storage).Vault;
        async Task<string> Prepare(string name)
        {
            await Json(await Send(c, name, "a.txt", "innen"));
            await vault.WriteAsync($"/{name}/b.txt", new MemoryStream("außen"u8.ToArray()));
            vault.CreateDirectory($"/{name}/unter");
            await vault.WriteAsync($"/{name}/unter/c.txt", new MemoryStream("außen"u8.ToArray()));
            return "tresor:/" + name;
        }

        await Json(await c.PostAsJsonAsync("/api/files/move", new { from = await Prepare("ka"), to = "tresor:/ka-kopie", copy = true }));
        Assert.Equal(["a.txt", "b.txt", "unter"], vault.List("/ka-kopie").Select(e => e.Name).Order(StringComparer.Ordinal));
        Assert.Equal(["c.txt"], vault.List("/ka-kopie/unter").Select(e => e.Name));

        var r = await c.GetAsync("/api/files/zip?paths=" + Uri.EscapeDataString(await Prepare("kb")));
        Assert.True(r.IsSuccessStatusCode, r.StatusCode.ToString());
        using (var zip = new System.IO.Compression.ZipArchive(new MemoryStream(await r.Content.ReadAsByteArrayAsync())))
            Assert.Equal(["kb/", "kb/a.txt", "kb/b.txt", "kb/unter/", "kb/unter/c.txt"], zip.Entries.Select(e => e.FullName).Order(StringComparer.Ordinal));

        await Prepare("kc");
        await Json(await c.PostAsJsonAsync("/api/tresor/files/copy-out", new { ids = new[] { files.Child(0, "kc")!.Id }, folder = "kc-ziel" }));
        Assert.Equal("außen"u8.ToArray(), FileStore.Data(db, "kc-ziel/kc/unter/c.txt"));
    }

    /// <summary>„Kopie aus dem Tresor“ bricht ab: Es bleibt nichts Entschlüsseltes zurück, Fremdes am Ziel bleibt.</summary>
    [Fact]
    public async Task Abgebrochene_Kopie_aus_dem_Tresor_laesst_nichts_zurueck()
    {
        var (c, _, _) = await Fresh();
        var db = _fx.Space("dora").Db;
        var files = Tresor.DbOf(_fx.Id("dora"))!.Files;
        var vault = ((CryptomatorTresorStorage)files.Storage).Vault;
        await Json(await Send(c, "", "ab.txt", "da")); await Json(await Send(c, "ab", "a.txt", "da")); await Json(await Send(c, "ab", "b.txt", "da"));
        var broken = FileStoreVaultFiles.DefaultRoot + "/" + vault.CipherFileOf("/ab/b.txt");
        var bytes = FileStore.Data(db, broken)!;
        bytes[^1] ^= 1;
        FileStore.Put(db, broken, bytes, null);
        FileStore.EnsureDir(db, "ab-ziel"); FileStore.Put(db, "ab-ziel/fremd.txt", "fremd"u8.ToArray(), null);
        var failed = false;
        try { failed = !(await c.PostAsJsonAsync("/api/tresor/files/copy-out", new { ids = new[] { files.Child(0, "ab.txt")!.Id, files.Child(0, "ab")!.Id }, folder = "ab-ziel" })).IsSuccessStatusCode; }
        catch (Exception) { failed = true; }
        Assert.True(failed);
        Assert.Equal(["ab-ziel/fremd.txt"], FileStore.Children(db, "ab-ziel").Select(f => f.Path));
        Assert.DoesNotContain(FileStore.Trash(db), t => t.Path.StartsWith("ab-ziel"));
    }

    [Fact]
    public async Task Ordner_im_Tresor_laesst_sich_nicht_in_sich_selbst_kopieren()
    {
        var (c, _, _) = await Fresh();
        await Json(await Send(c, "ss/unter", "a.txt", "da"));
        foreach (var to in new[] { "tresor:/ss/kopie", "tresor:/ss/unter/kopie" })
            Assert.Contains("nicht in sich selbst", await Error(await c.PostAsJsonAsync("/api/files/move", new { from = "tresor:/ss", to, copy = true })));
    }

    /// <summary>Hochladen und Verschieben in den Tresor: Was von außen kam und noch nicht in der Tabelle steht, zählt als vorhanden.</summary>
    [Fact]
    public async Task Hineinlegen_ueberschreibt_nichts_was_von_aussen_kam()
    {
        var (c, _, _) = await Fresh();
        var db = _fx.Space("dora").Db;
        var files = Tresor.DbOf(_fx.Id("dora"))!.Files;
        var vault = ((CryptomatorTresorStorage)files.Storage).Vault;
        void Outside(string p, string s) => vault.WriteAsync(p, new MemoryStream(Encoding.UTF8.GetBytes(s))).GetAwaiter().GetResult();
        string Read(string p) { using var r = new StreamReader(vault.OpenRead(p)); return r.ReadToEnd(); }
        Task<HttpResponseMessage> Upload(string dir, string name, string conflict) => c.PostAsync($"/api/files/upload?path={Uri.EscapeDataString(dir)}&conflict={conflict}",
            new MultipartFormDataContent { { new StringContent("neu"), "file", name } });
        Task<HttpResponseMessage> Move(string from, string to, string? conflict) => c.PostAsJsonAsync("/api/files/move", new { from, to, copy = false, conflict });
        await Json(await c.PostAsJsonAsync("/api/files/mkdir", new { path = "tresor:/ziel" }));

        Outside("/ziel/a.txt", "außen a");
        Assert.Equal(HttpStatusCode.Conflict, (await Upload("tresor:/ziel", "a.txt", "fail")).StatusCode);
        Outside("/ziel/b.txt", "außen b");
        await Json(await Upload("tresor:/ziel", "b.txt", "skip"));
        Outside("/ziel/c.txt", "außen c");
        await Json(await Upload("tresor:/ziel", "c.txt", "rename"));
        Assert.Equal(["außen a", "außen b", "außen c", "neu"], new[] { "a.txt", "b.txt", "c.txt", "c (2).txt" }.Select(n => Read("/ziel/" + n)));

        Outside("/ziel/d.txt", "außen d");
        FileStore.Put(db, "hin-d.txt", "neu"u8.ToArray(), "text/plain");
        Assert.Equal(HttpStatusCode.Conflict, (await Move("hin-d.txt", "tresor:/ziel/d.txt", null)).StatusCode);
        Assert.NotNull(FileStore.Get(db, "hin-d.txt"));
        await Json(await Move("hin-d.txt", "tresor:/ziel/d.txt", "rename"));
        Assert.Equal("außen d", Read("/ziel/d.txt"));
        Assert.Equal("neu", Read("/ziel/d (2).txt"));

        // Anlegen im Programm selbst (DMS, Office) und ein Ordner von außen
        Outside("/ziel/e.txt", "außen e");
        Assert.Equal("e (2).txt", (await files.CreateAsync(files.EnsureFolder("ziel"), "e.txt", new MemoryStream("neu"u8.ToArray()), null, default)).Name);
        Assert.Equal("außen e", Read("/ziel/e.txt"));
        vault.CreateDirectory("/ziel/ordner");
        Outside("/ziel/ordner/f.txt", "außen f");
        await Json(await Upload("tresor:/ziel/ordner", "g.txt", "rename"));
        Assert.Equal(["f.txt", "g.txt"], vault.List("/ziel/ordner").Select(e => e.Name).Order(StringComparer.Ordinal));
    }

    /// <summary>Ein fixiertes Dokument bleibt im Tresor, und in der Ablage bleibt keine entschlüsselte Kopie zurück.</summary>
    [Fact]
    public async Task Fixiertes_Dokument_herausnehmen_laesst_keine_Kopie_zurueck()
    {
        var (c, _, _) = await Fresh();
        var db = _fx.Space("dora").Db;
        FileStore.Put(db, "fest.txt", "fest"u8.ToArray(), "text/plain");
        await Json(await c.PostAsJsonAsync("/api/files/move", new { from = "fest.txt", to = "tresor:/fest.txt", copy = false }));
        var tresor = Tresor.DbOf(_fx.Id("dora"))!;
        tresor.Exec("CREATE TABLE IF NOT EXISTS dms_docs(id INTEGER PRIMARY KEY, fileid INTEGER, imported INTEGER, original_name TEXT, sha256 TEXT)");
        if (tresor.Scalar("SELECT 1 FROM pragma_table_info('dms_docs') WHERE name = 'fixed'") == null) tresor.Exec("ALTER TABLE dms_docs ADD COLUMN fixed INTEGER NOT NULL DEFAULT 0");
        tresor.Exec("INSERT INTO dms_docs(fileid, imported, original_name, sha256, fixed) SELECT id, 0, name, '', 1 FROM files WHERE name = 'fest.txt'");
        Assert.Equal(HttpStatusCode.Forbidden, (await c.PostAsJsonAsync("/api/files/move", new { from = "tresor:/fest.txt", to = "fest-heraus.txt", copy = false })).StatusCode);
        Assert.Null(FileStore.Get(db, "fest-heraus.txt"));
        Assert.NotNull(tresor.Files.Child(0, "fest.txt"));
    }

    /// <summary>Löschen auf einen bekannten Stand hin (DMS): von außen inzwischen Geändertes bleibt.</summary>
    [Fact]
    public async Task Loeschen_mit_bekanntem_Stand_laesst_von_aussen_Geaendertes_stehen()
    {
        await Fresh();
        var files = Tresor.DbOf(_fx.Id("dora"))!.Files;
        var vault = ((CryptomatorTresorStorage)files.Storage).Vault;
        var (id, _) = await files.CreateAsync(0, "stand.txt", new MemoryStream("alt"u8.ToArray()), null, default);
        var known = files.Find(id)!.Modified;
        await vault.WriteAsync("/stand.txt", new MemoryStream("von außen geändert"u8.ToArray()));
        Assert.Throws<DmOffice.Pim.PreconditionFailedException>(() => files.Delete(id, expected: known));
        Assert.NotNull(vault.CipherFileOf("/stand.txt"));
        files.Delete(id, expected: files.Find(id)!.Modified);
        Assert.Null(vault.CipherFileOf("/stand.txt"));
    }

    /// <summary>Lässt sich das Vorhandene nicht löschen (fixiertes Dokument darin), bleibt es unverändert, und vom Neuen liegt nichts daneben.</summary>
    [Fact]
    public async Task Ersetzen_im_Tresor_laesst_ein_fixiertes_Dokument_ohne_Reste_stehen()
    {
        var (c, _, _) = await Fresh();
        var db = _fx.Space("dora").Db;
        async Task<List<string?>> Names(string p) => (await Json(await c.GetAsync("/api/files/?path=" + Uri.EscapeDataString(p)))).GetProperty("items").EnumerateArray()
            .Select(x => x.GetProperty("name").GetString()).Order().ToList();
        Task<HttpResponseMessage> Move(string from, string to, string? conflict, bool copy = false) => c.PostAsJsonAsync("/api/files/move", new { from, to, copy, conflict });

        await Json(await c.PostAsJsonAsync("/api/files/mkdir", new { path = "tresor:/fix" }));
        FileStore.Put(db, "fix-alt.txt", "alt"u8.ToArray(), "text/plain");
        await Json(await Move("fix-alt.txt", "tresor:/fix/alt.txt", null));
        var tresor = Tresor.DbOf(_fx.Id("dora"))!;
        tresor.Exec("CREATE TABLE IF NOT EXISTS dms_docs(id INTEGER PRIMARY KEY, fileid INTEGER, imported INTEGER, original_name TEXT, sha256 TEXT)");
        if (tresor.Scalar("SELECT 1 FROM pragma_table_info('dms_docs') WHERE name = 'fixed'") == null) tresor.Exec("ALTER TABLE dms_docs ADD COLUMN fixed INTEGER NOT NULL DEFAULT 0");
        tresor.Exec("INSERT INTO dms_docs(fileid, imported, original_name, sha256, fixed) SELECT id, 0, name, '', 1 FROM files WHERE name = 'alt.txt'");
        FileStore.EnsureDir(db, "fix");
        FileStore.Put(db, "fix/neu.txt", "neu"u8.ToArray(), "text/plain");

        // Die Rückfrage erfährt, dass am Ziel ein Ordner liegt
        var ask = await Move("fix", "tresor:/fix", null);
        Assert.Equal(HttpStatusCode.Conflict, ask.StatusCode);
        Assert.True(JsonDocument.Parse(await ask.Content.ReadAsStringAsync()).RootElement.GetProperty("folder").GetBoolean());

        Assert.Equal(HttpStatusCode.Forbidden, (await Move("fix", "tresor:/fix", "replace")).StatusCode);
        Assert.Equal(["fix"], await Names("tresor:/"));
        Assert.Equal(["alt.txt"], await Names("tresor:/fix"));
        Assert.NotNull(FileStore.Get(db, "fix/neu.txt"));
        FileStore.Delete(db, "fix");
    }

    /// <summary>Namen, die sich nur in Groß- und Kleinschreibung unterscheiden: nie das Vorhandene mit der Teilkopie oder der Quelle verwechseln.</summary>
    [Fact]
    public async Task Andere_Schreibweise_im_Tresor_verliert_nichts()
    {
        var (c, _, _) = await Fresh();
        var db = _fx.Space("dora").Db;
        void Put(string p, string s) => FileStore.Put(db, p, System.Text.Encoding.UTF8.GetBytes(s), "text/plain");
        Task<HttpResponseMessage> Move(string from, string to, string? conflict = null, bool copy = false) => c.PostAsJsonAsync("/api/files/move", new { from, to, copy, conflict });
        async Task<bool> Fails(Task<HttpResponseMessage> t) { try { return !(await t).IsSuccessStatusCode; } catch (Exception) { return true; } }
        Task<string> Text(string p) => c.GetStringAsync("/api/files/download?path=" + Uri.EscapeDataString(p));
        async Task<List<string?>> Names(string p = "tresor:/") => (await Json(await c.GetAsync("/api/files/?path=" + Uri.EscapeDataString(p)))).GetProperty("items").EnumerateArray()
            .Select(x => x.GetProperty("name").GetString()).Order(StringComparer.Ordinal).ToList();

        // Umlaut in anderer Schreibweise, das Kopieren bricht ab: Das Vorhandene bleibt
        Put("Übersicht.txt", "alt"); await Json(await Move("Übersicht.txt", "tresor:/Übersicht.txt"));
        Put("übersicht.txt", "neu, " + new string('n', 3000));
        var blob = db.Query("SELECT blob FROM files WHERE path='übersicht.txt'", r => r.GetString(0)).Single();
        var kept = File.ReadAllBytes(db.Blobs.PathOf(blob));
        File.Delete(db.Blobs.PathOf(blob));
        Assert.True(await Fails(Move("übersicht.txt", "tresor:/übersicht.txt", "rename")));
        Assert.True(await Fails(Move("übersicht.txt", "tresor:/übersicht.txt", "replace")));
        Assert.Equal("alt", await Text("tresor:/Übersicht.txt"));
        // Ohne Abbruch: ersetzt, die Quelle ist weg
        File.WriteAllBytes(db.Blobs.PathOf(blob), kept);
        Assert.Equal("tresor:/übersicht.txt", (await Json(await Move("übersicht.txt", "tresor:/übersicht.txt", "replace"))).GetProperty("path").GetString());
        Assert.Contains("übersicht.txt", await Names());
        Assert.DoesNotContain("Übersicht.txt", await Names());
        Assert.StartsWith("neu, ", await Text("tresor:/übersicht.txt"));
        Assert.Null(FileStore.Get(db, "übersicht.txt"));

        // Nur die Schreibweise ändern: Datei und Ordner, mit und ohne „Ersetzen“
        Put("a.txt", "inhalt"); await Json(await Move("a.txt", "tresor:/a.txt"));
        Assert.Equal("tresor:/A.txt", (await Json(await Move("tresor:/a.txt", "tresor:/A.txt", "replace"))).GetProperty("path").GetString());
        Assert.Equal("inhalt", await Text("tresor:/A.txt"));
        Assert.Equal("tresor:/a.txt", (await Json(await Move("tresor:/A.txt", "tresor:/a.txt"))).GetProperty("path").GetString());
        Assert.Contains("a.txt", await Names());
        Assert.DoesNotContain("A.txt", await Names());
        Assert.Equal("inhalt", await Text("tresor:/a.txt"));
        // Auf sich selbst kopieren und ersetzen: abgelehnt
        Assert.Contains("Nichts ersetzt", await Error(await Move("tresor:/a.txt", "tresor:/A.txt", "replace", copy: true)));
        Assert.Equal("inhalt", await Text("tresor:/a.txt"));

        // Der vorhandene Ordner enthält die Quelle: abgelehnt, alles bleibt
        await Json(await c.PostAsJsonAsync("/api/files/mkdir", new { path = "tresor:/projekte" }));
        await Json(await c.PostAsJsonAsync("/api/files/mkdir", new { path = "tresor:/projekte/Projekte" }));
        Put("rest.txt", "rest"); await Json(await Move("rest.txt", "tresor:/projekte/rest.txt"));
        Assert.Contains("Nichts ersetzt", await Error(await Move("tresor:/projekte/Projekte", "tresor:/Projekte", "replace")));
        Assert.Equal("rest", await Text("tresor:/projekte/rest.txt"));
        Assert.Equal(["Projekte", "rest.txt"], await Names("tresor:/projekte"));
        Assert.Equal("tresor:/Projekte", (await Json(await Move("tresor:/projekte", "tresor:/Projekte"))).GetProperty("path").GetString());
        Assert.Equal("rest", await Text("tresor:/Projekte/rest.txt"));
    }

    private static async Task<JsonElement> Json(HttpResponseMessage r)
    {
        var body = await r.Content.ReadAsStringAsync();
        Assert.True(r.IsSuccessStatusCode, $"{(int)r.StatusCode}: {body}");
        return body.Length == 0 ? default : JsonDocument.Parse(body).RootElement.Clone();
    }

    private static async Task<string?> Error(HttpResponseMessage r)
    {
        Assert.Equal(HttpStatusCode.BadRequest, r.StatusCode);
        return JsonDocument.Parse(await r.Content.ReadAsStringAsync()).RootElement.GetProperty("error").GetString();
    }

    /// <summary>Frischer Tresor für dora (App-Zugang); gibt Codes und Wiederherstellungsschlüssel zurück.</summary>
    private async Task<(HttpClient C, List<string> Codes, string Recovery)> Fresh()
    {
        Tresor.Delete(_fx.Id("dora"));
        var c = _fx.As("dora");
        var r = await Json(await c.PostAsJsonAsync("/api/tresor/setup", new { password = "tresor-pass-1", name = "Testhandy" }));
        return (c, r.GetProperty("recoveryCodes").EnumerateArray().Select(x => x.GetString()!).ToList(), r.GetProperty("recoveryKey").GetString()!);
    }

    private async Task<HttpClient> Browser(string login)
    {
        var b = _fx.Factory.CreateClient(new Microsoft.AspNetCore.Mvc.Testing.WebApplicationFactoryClientOptions { HandleCookies = true });
        (await b.PostAsJsonAsync("/api/auth/login", new { login, password = "geheim-123456" })).EnsureSuccessStatusCode();
        return b;
    }

    [Fact]
    public async Task Einrichten_oeffnen_schliessen()
    {
        Tresor.Delete(_fx.Id("dora"));
        var c = _fx.As("dora");
        Assert.False((await Json(await c.GetAsync("/api/tresor"))).GetProperty("exists").GetBoolean());
        Assert.Contains("10 Zeichen", await Error(await c.PostAsJsonAsync("/api/tresor/setup", new { password = "kurz" })));
        Assert.Contains("anderes Passwort", await Error(await c.PostAsJsonAsync("/api/tresor/setup", new { password = "geheim-123456" })));

        var (_, codes, recovery) = await Fresh();
        Assert.Equal(10, codes.Count);
        Assert.Matches("^[A-Z2-9]{5}(-[A-Z2-9]{5}){3}$", codes[0]);
        Assert.Matches("^[A-Z2-9]{5}(-[A-Z2-9]{5}){7}$", recovery);
        var st = await Json(await c.GetAsync("/api/tresor"));
        Assert.True(st.GetProperty("open").GetBoolean());
        Assert.Equal("Testhandy", st.GetProperty("devices")[0].GetProperty("name").GetString());

        // Etwas in die Datenbank, schließen: nicht mehr erreichbar, Schlüssel weg
        var id = _fx.Id("dora");
        Tresor.DbOf(id)!.Exec("INSERT INTO kv(key, value) VALUES('probe', 'drin')");
        await Json(await c.PostAsync("/api/tresor/close", null));
        Assert.False(Tresor.OpenAnywhere(id));
        Assert.Null(Tresor.DbOf(id));
        // Auf der Platte nichts im Klartext: die Datenbank liegt jetzt im Cryptomator-Tresor der Ablage, die Arbeitskopie ist weg
        Assert.False(Directory.Exists(Tresor.WorkDir(id)));
        foreach (var f in Directory.EnumerateFiles(Tresor.Paths!.UserBlobs(id), "*", SearchOption.AllDirectories))
            Assert.DoesNotContain("drin", Encoding.Latin1.GetString(File.ReadAllBytes(f)));
        Assert.DoesNotContain("tresor-pass-1", File.ReadAllText(Path.ChangeExtension(Tresor.DbPath(id), ".json")));

        Assert.Equal("Tresor-Passwort falsch.", await Error(await c.PostAsJsonAsync("/api/tresor/open", new { password = "falsch-falsch" })));
        await Json(await c.PostAsJsonAsync("/api/tresor/open", new { password = "tresor-pass-1" }));
        Assert.Equal("drin", Tresor.DbOf(id)!.Scalar("SELECT value FROM kv WHERE key = 'probe'"));
    }

    [Fact]
    public async Task Codes_Wiederherstellungsschluessel_und_Passwort_aendern()
    {
        var (c, codes, recovery) = await Fresh();
        await Json(await c.PostAsync("/api/tresor/close", null));
        // Code: einmal, in beliebiger Schreibweise
        var r = await Json(await c.PostAsJsonAsync("/api/tresor/open", new { code = codes[3].ToLowerInvariant().Replace("-", " ") }));
        Assert.Equal(9, r.GetProperty("codesLeft").GetInt32());
        await Json(await c.PostAsync("/api/tresor/close", null));
        Assert.Equal("Code falsch oder schon benutzt.", await Error(await c.PostAsJsonAsync("/api/tresor/open", new { code = codes[3] })));
        // Wiederherstellungsschlüssel geht mehrfach und lässt sich erneut zeigen
        await Json(await c.PostAsJsonAsync("/api/tresor/open", new { code = recovery }));
        Assert.Equal(recovery, (await Json(await c.GetAsync("/api/tresor/recovery-key"))).GetProperty("recoveryKey").GetString());
        // Neue Codes: die alten verfallen
        var fresh = (await Json(await c.PostAsync("/api/tresor/codes", null))).GetProperty("recoveryCodes").EnumerateArray().Select(x => x.GetString()!).ToList();
        await Json(await c.PostAsync("/api/tresor/close", null));
        Assert.Equal("Code falsch oder schon benutzt.", await Error(await c.PostAsJsonAsync("/api/tresor/open", new { code = codes[0] })));
        await Json(await c.PostAsJsonAsync("/api/tresor/open", new { code = fresh[0] }));

        // Passwort ändern: altes muss stimmen, danach gilt nur das neue - der Inhalt bleibt
        Tresor.DbOf(_fx.Id("dora"))!.Exec("INSERT INTO kv(key, value) VALUES('bleibt', 'ja')");
        Assert.Equal("Bisheriges Tresor-Passwort falsch.", await Error(await c.PostAsJsonAsync("/api/tresor/password", new { current = "falsch-falsch", password = "neues-pass-2" })));
        await Json(await c.PostAsJsonAsync("/api/tresor/password", new { current = "tresor-pass-1", password = "neues-pass-2" }));
        await Json(await c.PostAsync("/api/tresor/close", null));
        Assert.Equal("Tresor-Passwort falsch.", await Error(await c.PostAsJsonAsync("/api/tresor/open", new { password = "tresor-pass-1" })));
        await Json(await c.PostAsJsonAsync("/api/tresor/open", new { password = "neues-pass-2" }));
        Assert.Equal("ja", Tresor.DbOf(_fx.Id("dora"))!.Scalar("SELECT value FROM kv WHERE key = 'bleibt'"));
    }

    [Fact]
    public async Task Offen_je_Geraet_und_automatisch_schliessen()
    {
        var (app, _, _) = await Fresh();
        var browser = await Browser("dora");
        var st = await Json(await browser.GetAsync("/api/tresor"));
        Assert.False(st.GetProperty("open").GetBoolean());
        Assert.True(st.GetProperty("openAnywhere").GetBoolean());
        // Im Browser öffnen: Cookie, beide Geräte in der Liste
        var r = await browser.PostAsJsonAsync("/api/tresor/open", new { password = "tresor-pass-1", name = "Firefox" });
        await Json(r);
        Assert.Contains(r.Headers.GetValues("Set-Cookie"), v => v.StartsWith(Tresor.Cookie + "=") && v.Contains("httponly", StringComparison.OrdinalIgnoreCase));
        var devices = (await Json(await browser.GetAsync("/api/tresor"))).GetProperty("devices").EnumerateArray().ToList();
        Assert.Equal(2, devices.Count);
        // Das Handy aus dem Browser schließen
        var phone = devices.Single(d => !d.GetProperty("mine").GetBoolean()).GetProperty("id").GetString();
        await Json(await browser.PostAsync($"/api/tresor/close/{phone}", null));
        Assert.False((await Json(await app.GetAsync("/api/tresor"))).GetProperty("open").GetBoolean());
        Assert.True((await Json(await browser.GetAsync("/api/tresor"))).GetProperty("open").GetBoolean());
        // Abmelden schließt
        await browser.PostAsync("/api/auth/logout", null);
        Assert.False(Tresor.OpenAnywhere(_fx.Id("dora")));

        // Automatisch schließen nach einer Stunde ohne Nutzung
        await Json(await app.PostAsJsonAsync("/api/tresor/open", new { password = "tresor-pass-1" }));
        await Json(await app.PutAsJsonAsync("/api/tresor/settings", new { autoClose = "1h", closeOnAdminReset = false }));
        var t0 = DateTime.UtcNow;
        Tresor.Now = () => t0.AddMinutes(50);
        Assert.True((await Json(await app.GetAsync("/api/tresor"))).GetProperty("open").GetBoolean());
        Tresor.Now = () => t0.AddMinutes(115);
        Assert.False((await Json(await app.GetAsync("/api/tresor"))).GetProperty("open").GetBoolean());
        Assert.False(Tresor.OpenAnywhere(_fx.Id("dora")));
        Tresor.Now = () => DateTime.UtcNow;
        // „Schließen bei Zurücksetzen durch die Verwaltung“ ist immer an, auch wenn eine ältere App es abschalten will
        await Json(await app.PostAsJsonAsync("/api/tresor/open", new { password = "tresor-pass-1" }));
        var s = (await Json(await app.PutAsJsonAsync("/api/tresor/settings", new { autoClose = "1d", closeOnAdminReset = false }))).GetProperty("settings");
        Assert.True(s.GetProperty("closeOnAdminReset").GetBoolean());
        Assert.True(Tresor.AdminReset(_fx.Id("dora")));
        Assert.False(Tresor.OpenAnywhere(_fx.Id("dora")));
    }

    [Fact]
    public async Task Gemerktes_Geraet_nach_Neustart_und_Zuruecksetzen_durch_die_Verwaltung()
    {
        var (c, _, _) = await Fresh();
        await Json(await c.PostAsync("/api/tresor/close", null));
        var device = (await Json(await c.PostAsJsonAsync("/api/tresor/open", new { password = "tresor-pass-1", remember = true, name = "Pixel" }))).GetProperty("device");
        var (id, secret) = (device.GetProperty("id").GetString()!, device.GetProperty("secret").GetString()!);
        // Neustart des Servers: alles zu, das Gerät öffnet selbst wieder
        Tresor.Reset();
        Assert.False(Tresor.OpenAnywhere(_fx.Id("dora")));
        await Json(await c.PostAsJsonAsync("/api/tresor/open", new { deviceId = id, secret }));
        Assert.True(Tresor.OpenAnywhere(_fx.Id("dora")));
        // Nur gemerkt geöffnet: Heikles erst nach frischem Öffnen mit Passwort, Code oder Passkey
        Assert.Equal(HttpStatusCode.Forbidden, (await c.GetAsync("/api/tresor/recovery-key")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await c.PostAsync("/api/tresor/codes", null)).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await c.PostAsJsonAsync("/api/tresor/passkey", new { credentialId = "x", salt = Convert.ToBase64String(new byte[32]), secret = Convert.ToBase64String(new byte[32]) })).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await c.PostAsJsonAsync("/api/tresor/password", new { current = "", password = "neues-pass-123" })).StatusCode);
        // Falsches Geheimnis geht nicht
        await Json(await c.PostAsync("/api/tresor/close", null));
        await Error(await c.PostAsJsonAsync("/api/tresor/open", new { deviceId = id, secret = Convert.ToBase64String(new byte[32]) }));

        // Verwaltung setzt das Passwort zurück: Tresor zu, gemerkte Geräte vergessen
        await Json(await c.PostAsJsonAsync("/api/tresor/open", new { deviceId = id, secret }));
        var admin = await Browser("anna");
        await Json(await admin.PutAsJsonAsync($"/api/admin/users/{_fx.Id("dora")}", new { password = "geheim-123456" }));
        Assert.False(Tresor.OpenAnywhere(_fx.Id("dora")));
        var r = await c.PostAsJsonAsync("/api/tresor/open", new { deviceId = id, secret });
        Assert.Equal(HttpStatusCode.BadRequest, r.StatusCode);
        Assert.True(JsonDocument.Parse(await r.Content.ReadAsStringAsync()).RootElement.GetProperty("forgotten").GetBoolean());
        // Mit dem Tresor-Passwort geht es wieder
        await Json(await c.PostAsJsonAsync("/api/tresor/open", new { password = "tresor-pass-1" }));
    }

    [Fact]
    public async Task Neues_bei_geschlossenem_Tresor_wird_beim_Oeffnen_uebernommen()
    {
        var (c, _, _) = await Fresh();
        var id = _fx.Id("dora");
        Tresor.Absorbers["test"] = (db, payload) => db.Exec("INSERT OR REPLACE INTO kv(key, value) VALUES('eingang', $v)", ("$v", Encoding.UTF8.GetString(payload)));
        await Json(await c.PostAsync("/api/tresor/close", null));
        Tresor.Drop(id, "test", Encoding.UTF8.GetBytes("Wasser 250 ml"));
        Tresor.Drop(id, "unbekannt", [1, 2, 3]);
        Assert.Equal(2, Tresor.Pending(id));
        await Json(await c.PostAsJsonAsync("/api/tresor/open", new { password = "tresor-pass-1" }));
        Assert.Equal("Wasser 250 ml", Tresor.DbOf(id)!.Scalar("SELECT value FROM kv WHERE key = 'eingang'"));
        // Ohne Übernehmer bleibt es liegen
        Assert.Equal(1, Tresor.Pending(id));
        // Bei offenem Tresor gleich übernommen
        Tresor.Drop(id, "test", Encoding.UTF8.GetBytes("zweites"));
        Assert.Equal("zweites", Tresor.DbOf(id)!.Scalar("SELECT value FROM kv WHERE key = 'eingang'"));
        Tresor.Absorbers.TryRemove("test", out _);
    }

    /// <summary>Eine leere oder gekürzte Datei im Eingang (Stromausfall) hält weder die übrigen Einträge noch das Schreiben von Notizen auf.</summary>
    [Fact]
    public async Task Beschaedigtes_im_Eingang_haelt_nichts_auf()
    {
        var (c, _, _) = await Fresh();
        var id = _fx.Id("dora");
        var space = ((Spaces)_fx.Factory.Services.GetService(typeof(Spaces))!).Get(id);
        DmOffice.Notes.TresorNotizi.Mkcol(space, "kaputt");
        DmOffice.Notes.TresorNotizi.Put(space, "kaputt/a", [1], null, null);
        await Json(await c.PostAsync("/api/tresor/close", null));
        var inbox = Directory.CreateDirectory(Path.Combine(Tresor.Paths!.Users, id + ".tresor.in")).FullName;
        File.WriteAllBytes(Path.Combine(inbox, "00000000000000000001-00000000.notizi.bin"), []);
        File.WriteAllBytes(Path.Combine(inbox, "00000000000000000002-00000000.notizi.bin"), [91, 0, 1, 2, 3]);
        DmOffice.Notes.TresorNotizi.Put(space, "kaputt/a", [2], null, null);
        await Json(await c.PostAsJsonAsync("/api/tresor/open", new { password = "tresor-pass-1" }));
        Assert.Equal([2], DmOffice.Notes.TresorNotizi.Read(space, "kaputt/a"));
        DmOffice.Notes.TresorNotizi.Put(space, "kaputt/a", [3], null, null);
        Assert.Equal([3], DmOffice.Notes.TresorNotizi.Read(space, "kaputt/a"));
        Assert.Equal(2, Tresor.Pending(id)); // beschädigt: liegen lassen, nicht verlieren
        space.Db.Exec("DELETE FROM tresor_notizi WHERE path = 'kaputt' OR path GLOB 'kaputt/*'");
    }

    // [feature:tresorreset]
    [Fact]
    public async Task Neu_einrichten_nur_mit_Konto_Passwort()
    {
        var (c, _, _) = await Fresh();
        var id = _fx.Id("dora");
        Assert.Equal("password", (await Json(await c.GetAsync("/api/tresor"))).GetProperty("confirm").GetString());
        // Weder ohne Passwort noch mit dem Tresor-Passwort
        Assert.Equal("Passwort falsch.", await Error(await c.PostAsJsonAsync("/api/tresor/reset", new { })));
        Assert.Equal("Passwort falsch.", await Error(await c.PostAsJsonAsync("/api/tresor/reset", new { password = "tresor-pass-1" })));
        // Der frühere Weg (Löschen mit dem Tresor-Passwort) ist weg
        Assert.False((await c.SendAsync(new HttpRequestMessage(HttpMethod.Delete, "/api/tresor") { Content = JsonContent.Create(new { password = "tresor-pass-1" }) })).IsSuccessStatusCode);
        Assert.True(Tresor.Exists(id));
        // Bei geschlossenem Tresor - der Fall „Tresor-Passwort vergessen“
        await c.PostAsync("/api/tresor/close", null);
        await Json(await c.PostAsJsonAsync("/api/tresor/reset", new { password = "geheim-123456" }));
        Assert.False(Tresor.Exists(id));
        Assert.False(File.Exists(Tresor.DbPath(id)));
        Assert.False(Tresor.OpenAnywhere(id));
        // Neu einrichten mit neuem Passwort, der alte Inhalt ist weg
        await Json(await c.PostAsJsonAsync("/api/tresor/setup", new { password = "tresor-neu-22", name = "Test" }));
        Assert.True(Tresor.Exists(id));
        Assert.True((await Json(await c.GetAsync("/api/tresor"))).GetProperty("open").GetBoolean());
    }
    // [feature:tresorreset:else]
    // [Fact]
    // public async Task Loeschen_nur_mit_Tresor_Passwort()
    // {
    //     var (c, _, _) = await Fresh();
    //     var id = _fx.Id("dora");
    //     Assert.Equal("Tresor-Passwort falsch.", await Error(await c.SendAsync(new HttpRequestMessage(HttpMethod.Delete, "/api/tresor") { Content = JsonContent.Create(new { password = "falsch-falsch" }) })));
    //     Assert.True(Tresor.Exists(id));
    //     await Json(await c.SendAsync(new HttpRequestMessage(HttpMethod.Delete, "/api/tresor") { Content = JsonContent.Create(new { password = "tresor-pass-1" }) }));
    //     Assert.False(Tresor.Exists(id));
    //     Assert.False(File.Exists(Tresor.DbPath(id)));
    //     Assert.False(Tresor.OpenAnywhere(id));
    // }
    // [/feature:tresorreset]

    [Fact]
    public async Task Dateien_im_Tresor()
    {
        var (c, _, _) = await Fresh();
        var id = _fx.Id("dora");
        var folder = (await Json(await c.PostAsJsonAsync("/api/tresor/files/folder", new { parent = 0, name = "Ausweise" }))).GetProperty("id").GetInt64();
        // Hochladen: Text und ein Foto
        var text = new ByteArrayContent(Encoding.UTF8.GetBytes("Geheimer Inhalt 4711"));
        text.Headers.ContentType = new("text/plain");
        var doc = (await Json(await c.PostAsync($"/api/tresor/files/upload?parent={folder}&name=pass.txt", text))).GetProperty("id").GetInt64();
        using (var bmp = new SkiaSharp.SKBitmap(300, 200))
        {
            using (var cv = new SkiaSharp.SKCanvas(bmp)) cv.Clear(SkiaSharp.SKColors.Teal);
            var jpg = new ByteArrayContent(SkiaSharp.SKImage.FromBitmap(bmp).Encode(SkiaSharp.SKEncodedImageFormat.Jpeg, 90).ToArray());
            jpg.Headers.ContentType = new("image/jpeg");
            await Json(await c.PostAsync($"/api/tresor/files/upload?parent={folder}&name=foto.jpg", jpg));
        }
        // Gleicher Name: zweiter bekommt (2)
        Assert.Equal("pass (2).txt", (await Json(await c.PostAsync($"/api/tresor/files/upload?parent={folder}&name=pass.txt", new StringContent("x")))).GetProperty("name").GetString());
        var list = await Json(await c.GetAsync($"/api/tresor/files?dir={folder}"));
        Assert.Equal(new[] { "foto.jpg", "pass (2).txt", "pass.txt" }, list.GetProperty("items").EnumerateArray().Select(x => x.GetProperty("name").GetString()!).ToArray());
        Assert.Equal("Ausweise", list.GetProperty("trail")[0].GetProperty("name").GetString());
        Assert.Equal("Geheimer Inhalt 4711", await c.GetStringAsync($"/api/tresor/files/{doc}/content"));
        // Auf der Platte nichts im Klartext - weder im Tresor-Ordner der Dateiablage noch sonst bei der Person
        Assert.NotNull(DmOffice.Dav.FileStore.Get(_fx.Space("dora").Db, DmOffice.FileStoreVaultFiles.DefaultRoot + "/vault.cryptomator"));
        foreach (var f in Directory.EnumerateFiles(Tresor.Paths!.UserBlobs(id), "*", SearchOption.AllDirectories))
            Assert.DoesNotContain("4711", Encoding.Latin1.GetString(File.ReadAllBytes(f)));
        // Vorschaubild entsteht und liegt danach im Tresor
        var photo = list.GetProperty("items")[0].GetProperty("id").GetInt64();
        var thumb = await c.GetAsync($"/api/tresor/files/{photo}/thumb?size=256");
        Assert.Equal("image/webp", thumb.Content.Headers.ContentType?.MediaType);
        Assert.NotNull(Tresor.DbOf(id)!.Scalar("SELECT thumb_small FROM files WHERE id = $i", ("$i", photo)));

        // Umbenennen, verschieben (nicht in sich selbst), löschen
        await Json(await c.PutAsJsonAsync($"/api/tresor/files/{doc}", new { name = "reisepass.txt", parent = 0 }));
        Assert.Contains("reisepass.txt", (await c.GetStringAsync("/api/tresor/files")));
        Assert.Equal(HttpStatusCode.BadRequest, (await c.PutAsJsonAsync($"/api/tresor/files/{folder}", new { parent = folder })).StatusCode);

        // Kopie aus dem Tresor in die normale Ablage
        var copied = await Json(await c.PostAsJsonAsync("/api/tresor/files/copy-out", new { ids = new[] { doc, folder }, folder = "" }));
        Assert.Contains("reisepass.txt", copied.GetProperty("copied").EnumerateArray().Select(x => x.GetString()));
        Assert.Equal("Geheimer Inhalt 4711", Encoding.UTF8.GetString(DmOffice.Dav.FileStore.Data(_fx.Space("dora").Db, "reisepass.txt")!));
        Assert.NotNull(DmOffice.Dav.FileStore.Get(_fx.Space("dora").Db, "Ausweise/foto.jpg"));

        await Json(await c.DeleteAsync($"/api/tresor/files/{folder}"));
        Assert.DoesNotContain("Ausweise", await c.GetStringAsync("/api/tresor/files"));
        // Zählt zur Belegung
        Assert.True(DmOffice.Core.UserStorage.Used(_fx.Space("dora").Db) >= Tresor.Size(id));

        // Geschlossen: 423 mit locked = tresor
        await Json(await c.PostAsync("/api/tresor/close", null));
        var r = await c.GetAsync("/api/tresor/files");
        Assert.Equal(HttpStatusCode.Locked, r.StatusCode);
        Assert.Equal("tresor", JsonDocument.Parse(await r.Content.ReadAsStringAsync()).RootElement.GetProperty("locked").GetString());
        DmOffice.Dav.FileStore.Delete(_fx.Space("dora").Db, "reisepass.txt");
        DmOffice.Dav.FileStore.Delete(_fx.Space("dora").Db, "Ausweise");
    }

    [Fact]
    public async Task Bildbearbeitung_im_Tresor()
    {
        var (c, _, _) = await Fresh();
        byte[] jpg;
        using (var bmp = new SkiaSharp.SKBitmap(300, 200))
        {
            using (var cv = new SkiaSharp.SKCanvas(bmp)) cv.Clear(SkiaSharp.SKColors.Orange);
            jpg = SkiaSharp.SKImage.FromBitmap(bmp).Encode(SkiaSharp.SKEncodedImageFormat.Jpeg, 90).ToArray();
        }
        var content = new ByteArrayContent(jpg);
        content.Headers.ContentType = new("image/jpeg");
        var id = (await Json(await c.PostAsync("/api/tresor/files/upload?parent=0&name=foto.jpg", content))).GetProperty("id").GetInt64();
        var path = "tresor:" + id;
        await c.GetAsync($"/api/tresor/files/{id}/thumb?size=256");

        // Vorschau der Regler
        var preview = await c.PostAsJsonAsync("/api/files/photo-adjust/preview", new { path, adjust = new { exposure = 0.5 } });
        Assert.Equal("image/jpeg", preview.Content.Headers.ContentType?.MediaType);
        // Keine gemerkten Einstellungen in der Benutzerdatenbank
        Assert.Equal(System.Text.Json.JsonValueKind.Null, (await Json(await c.GetAsync("/api/files/photo-edits?path=" + path))).GetProperty("edit").ValueKind);
        Assert.Equal(HttpStatusCode.BadRequest, (await c.PutAsJsonAsync("/api/files/photo-edits", new { path, rotate = 90 })).StatusCode);
        // KI: kein Zugriff
        Assert.Equal(HttpStatusCode.Forbidden, (await c.PostAsJsonAsync("/api/files/photo-adjust/suggest", new { path })).StatusCode);

        // Zuschneiden und überschreiben: dieselbe Datei, halb so breit, Vorschaubild neu
        Assert.Equal(path, (await Json(await c.PostAsJsonAsync("/api/files/photo-edit", new { path, rotate = 0, crop = new { x = 0, y = 0, w = 0.5, h = 1 }, overwrite = true }))).GetProperty("path").GetString());
        using (var b = SkiaSharp.SKBitmap.Decode(await c.GetByteArrayAsync($"/api/tresor/files/{id}/content"))) Assert.Equal((150, 200), (b.Width, b.Height));
        Assert.Null(Tresor.DbOf(_fx.Id("dora"))!.Scalar("SELECT thumb_small FROM files WHERE id = $i", ("$i", id)));
        // Als neue Datei daneben
        var copy = (await Json(await c.PostAsJsonAsync("/api/files/photo-edit", new { path, rotate = 90, overwrite = false }))).GetProperty("path").GetString()!;
        Assert.NotEqual(path, copy);
        Assert.Contains("foto (2).jpg", await c.GetStringAsync("/api/tresor/files"));

        // Geschlossen: 423
        await Json(await c.PostAsync("/api/tresor/close", null));
        Assert.Equal(HttpStatusCode.Locked, (await c.PostAsJsonAsync("/api/files/photo-adjust/preview", new { path })).StatusCode);
    }

    [Fact]
    public async Task Passkey_oeffnet_mit_dem_Geheimnis_aus_der_PRF_Erweiterung()
    {
        var (c, _, _) = await Fresh();
        var salt = System.Security.Cryptography.RandomNumberGenerator.GetBytes(32);
        var secret = System.Security.Cryptography.RandomNumberGenerator.GetBytes(32);
        // Zu kurz: abgelehnt
        Assert.Equal(HttpStatusCode.BadRequest, (await c.PostAsJsonAsync("/api/tresor/passkey", new { credentialId = "abc", salt = Convert.ToBase64String(salt), secret = Convert.ToBase64String(new byte[8]) })).StatusCode);
        var id = (await Json(await c.PostAsJsonAsync("/api/tresor/passkey", new { credentialId = "cred-1", salt = Convert.ToBase64String(salt), secret = Convert.ToBase64String(secret), name = "Windows Hello" })))
            .GetProperty("id").GetString()!;
        var st = await Json(await c.GetAsync("/api/tresor"));
        var pk = st.GetProperty("passkeys")[0];
        Assert.Equal(("cred-1", Convert.ToBase64String(salt)), (pk.GetProperty("credentialId").GetString(), pk.GetProperty("salt").GetString()));
        await Json(await c.PostAsync("/api/tresor/close", null));
        // Falsches Geheimnis: nein; richtiges: ja
        await Error(await c.PostAsJsonAsync("/api/tresor/open", new { deviceId = id, secret = Convert.ToBase64String(new byte[32]) }));
        await Json(await c.PostAsJsonAsync("/api/tresor/open", new { deviceId = id, secret = Convert.ToBase64String(secret) }));
        // Zurücksetzen durch die Verwaltung lässt den Passkey (er braucht Windows Hello bzw. Fingerabdruck)
        var admin = await Browser("anna");
        await Json(await admin.PutAsJsonAsync($"/api/admin/users/{_fx.Id("dora")}", new { password = "geheim-123456" }));
        Assert.False(Tresor.OpenAnywhere(_fx.Id("dora")));
        await Json(await c.PostAsJsonAsync("/api/tresor/open", new { deviceId = id, secret = Convert.ToBase64String(secret) }));
        // Entfernen
        await Json(await c.DeleteAsync($"/api/tresor/remembered/{id}"));
        Assert.Equal(0, (await Json(await c.GetAsync("/api/tresor"))).GetProperty("passkeys").GetArrayLength());
    }

    /// <summary>Core-Backup bei offenem Tresor mit unlesbarer Datenbank: Der Stand entsteht trotzdem, für alle, und gilt als unvollständig.</summary>
    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Unlesbare_Tresor_Datenbank_haelt_die_Sicherung_nicht_auf(bool notesToo)
    {
        await Fresh();
        var id = _fx.Id("dora");
        _fx.Space("anna").Db.Set("probe", "1");
        // Eine Datei im Tresor, die mit in den Stand gehört
        var blob = Path.Combine(Tresor.BlobDir(id), "aa", "probe-inhalt");
        Directory.CreateDirectory(Path.GetDirectoryName(blob)!);
        File.WriteAllText(blob, "Inhalt");
        var stage = Directory.CreateTempSubdirectory("dmtresorstage").FullName;
        try
        {
            // Die Datenbank entsteht beim ersten Zugriff; offen liegt sie als Arbeitskopie neben den übrigen Dateien
            Assert.NotNull(Tresor.DbOf(id));
            var file = Path.Combine(Tresor.WorkDir(id), "tresor.db");
            if (!File.Exists(file)) file = Tresor.DbPath(id);
            S3BackupDamagedTests.Damage(file);
            // Eine Notizen-Datenbank, die gerade niemand offen hat, geht mit, wie sie ist
            var notes = Path.Combine(Tresor.NotesDir(id), "probe.db");
            if (notesToo) { Directory.CreateDirectory(Tresor.NotesDir(id)); File.WriteAllText(notes, "Notizen"); }

            var s = _fx.Factory.Services;
            T Get<T>() where T : notnull => Microsoft.Extensions.DependencyInjection.ServiceProviderServiceExtensions.GetRequiredService<T>(s);
            var backup = new S3Backup(Get<DataPaths>(), Get<Vault>(), Get<UserStore>(), Get<ServerConfig>(), s,
                Microsoft.Extensions.Logging.Abstractions.NullLogger<S3Backup>.Instance);
            Assert.Equal(["dora (Tresor)"], backup.Snapshot(stage, DateTime.UtcNow));
            // Alle Personen, auch die mit dem Tresor, und dessen übrige Teile
            foreach (var login in new[] { "anna", "dora" }) Assert.True(File.Exists(Path.Combine(stage, "users", _fx.Id(login) + ".db")));
            Assert.Single(Directory.GetFiles(stage, "probe-inhalt", SearchOption.AllDirectories));
            Assert.Equal(File.ReadAllBytes(file), File.ReadAllBytes(Path.Combine(stage, "users", id + ".tresor.db")));
            Assert.Equal(notesToo, File.Exists(Path.Combine(stage, "users", id + ".tresor.notes", "probe.db")));
            // Ohne Liste für die Meldungen endet es mit der Ausnahme
            Assert.Throws<Microsoft.Data.Sqlite.SqliteException>(() => Tresor.Backup(id, Path.Combine(stage, "noch-einmal")));
        }
        finally
        {
            Tresor.Delete(id);
            Microsoft.Data.Sqlite.SqliteConnection.ClearAllPools();
            Directory.Delete(stage, recursive: true);
        }
    }

    /// <summary>notizi-Datenbank im Tresor (Stufe 4): ein Handy gleicht über WebDAV ab wie notizi (WebDavTransport, SyncEngine).</summary>
    [Fact]
    public async Task Notizi_Datenbank_im_Tresor()
    {
        var (c, _, _) = await Fresh();
        var id = _fx.Id("dora");
        var space = _fx.Space("dora");
        space.UpdateSettings(s => { s.Notizi.Enabled = true; s.Notizi.E2eePassword = "e2ee-geheim-1"; s.Notizi.DbFolder = null; });

        // Das Handy richtet die Datenbank „privat“ ein und schreibt eine Notiz
        var dir = Directory.CreateTempSubdirectory("dmtresornotes");
        var phone = new DmOffice.Notes.NotesDb(new UserDb(Path.Combine(dir.FullName, "handy.db"), new byte[32], "handy"));
        var transport = new Notizi.Sync.WebDavTransport(new Uri("http://localhost/dav/files/dora/notizisync/privat/"), "dora", _fx.Users["dora"].AppPassword,
            _fx.Factory.Server.CreateHandler());
        var store = await Notizi.Sync.SyncStore.CreateAsync(transport, "e2ee-geheim-1");
        await store.WriteNameAsync("Privat");
        void Write(string text)
        {
            var n = phone.CreateNote(null);
            phone.SaveNote(n, $"<div data-notizi=\"1\"><p>{text}</p></div>", text);
        }
        Write("Geheime Notiz");
        Assert.Empty((await new Notizi.Sync.SyncEngine(store, phone, "handy").RunAsync()).Problems);

        // In den Tresor verschieben: im offenen Bereich nichts mehr, im Tresor lesbar
        var dbs = await Json(await c.GetAsync("/api/notes/databases"));
        Assert.Contains(dbs.GetProperty("list").EnumerateArray(), e => e.GetProperty("folder").GetString() == "privat");
        await Json(await c.PostAsync("/api/notes/databases/privat/tresor", null));
        Assert.Null(DmOffice.Dav.FileStore.Get(space.Db, "notizisync/privat"));
        dbs = await Json(await c.GetAsync("/api/notes/databases"));
        Assert.Equal("Privat", dbs.GetProperty("tresor")[0].GetProperty("name").GetString());
        Assert.DoesNotContain(dbs.GetProperty("list").EnumerateArray(), e => e.GetProperty("folder").GetString() == "privat");
        async Task<List<string>> Titles() => (await Json(await c.GetAsync("/api/notes/vault/privat/?view=all"))).GetProperty("items").EnumerateArray()
            .Select(x => x.GetProperty("title").GetString()!).ToList();
        Assert.Equal(["Geheime Notiz"], await Titles());
        // Nicht in der gewöhnlichen Suche
        Assert.Equal(0, (await Json(await c.GetAsync("/api/notes/?q=Geheime"))).GetProperty("items").GetArrayLength());

        // Tresor offen: das Handy gleicht ganz normal weiter ab (dieselben ETags)
        Write("Zweite Notiz");
        Assert.Empty((await new Notizi.Sync.SyncEngine(store, phone, "handy").RunAsync()).Problems);
        await Json(await c.PostAsync("/api/notes/vault/privat/sync", null));
        Assert.Contains("Zweite Notiz", await Titles());

        // Im Tresor bearbeiten geht zurück aufs Handy
        var created = (await Json(await c.PostAsJsonAsync("/api/notes/vault/privat/", new { folder = (string?)null }))).GetProperty("id").GetInt64();
        await Json(await c.PutAsJsonAsync($"/api/notes/vault/privat/{created}/content", new { blocks = new[] { new { html = "<p>Aus dmOffice</p>" } }, plain = "Aus dmOffice" }));
        // Sicherung: die Notizen im Tresor samt noch nicht Abgeglichenem - verschlüsselt, mit dem Tresor-Schlüssel lesbar
        var stage = Directory.CreateTempSubdirectory("dmtresorstage").FullName;
        Tresor.Backup(id, stage);
        var saved = Assert.Single(Directory.GetFiles(Path.Combine(stage, "users", id + ".tresor.notes"), "*.db"));
        Assert.DoesNotContain("Aus dmOffice", Encoding.Latin1.GetString(File.ReadAllBytes(saved)));
        using (var copy = new DmOffice.Notes.TresorNotesFile(saved, Tresor.SubKey(id, "tresor-notes")!))
        {
            var restored = new DmOffice.Notes.NotesDb(copy);
            Assert.Contains(restored.GetAllActive(), n => n.Plain.Contains("Aus dmOffice"));
            Assert.True(restored.PendingCount() > 0);
        }
        // Lässt sich die offene Datenbank nicht lesen, kommt sie mit, wie sie ist, die übrigen ebenso; gemeldet wird es trotzdem
        Microsoft.Data.Sqlite.SqliteConnection.ClearAllPools();
        var notesFile = Path.Combine(Tresor.NotesDir(id), Path.GetFileName(saved));
        var other = Path.Combine(Tresor.NotesDir(id), "zz-andere.db");
        var whole = File.ReadAllBytes(notesFile);
        File.WriteAllText(other, "andere");
        S3BackupDamagedTests.Damage(notesFile);
        var unreadable = Directory.CreateTempSubdirectory("dmtresorstage").FullName;
        var damaged = new List<string>();
        Tresor.Backup(id, unreadable, damaged);
        Assert.Single(damaged);
        Assert.Equal(File.ReadAllBytes(notesFile), File.ReadAllBytes(Path.Combine(unreadable, "users", id + ".tresor.notes", Path.GetFileName(saved))));
        Assert.True(File.Exists(Path.Combine(unreadable, "users", id + ".tresor.notes", "zz-andere.db")));
        Assert.True(File.Exists(Path.Combine(unreadable, "users", id + ".tresor.db")));
        Microsoft.Data.Sqlite.SqliteConnection.ClearAllPools();
        foreach (var side in new[] { "-wal", "-shm" }) File.Delete(notesFile + side);
        File.WriteAllBytes(notesFile, whole);
        File.Delete(other);
        await Json(await c.PostAsync("/api/notes/vault/privat/sync", null));
        Assert.Empty((await new Notizi.Sync.SyncEngine(store, phone, "handy").RunAsync()).Problems);
        Assert.Contains(phone.GetAllActive(), n => n.Plain.Contains("Aus dmOffice"));

        // Tresor zu: Lesen gesperrt (423), Hochladen geht - notizi lädt dann nur hoch
        await Json(await c.PostAsync("/api/tresor/close", null));
        Assert.Equal((HttpStatusCode)423, (await c.GetAsync("/api/notes/vault/privat/")).StatusCode);
        var dav = _fx.As("dora");
        Assert.Equal((HttpStatusCode)423, (await dav.GetAsync("/dav/files/dora/notizisync/privat/info.json")).StatusCode);
        Write("Bei geschlossenem Tresor");
        await Assert.ThrowsAsync<Notizi.Sync.SyncLockedException>(() => new Notizi.Sync.SyncEngine(store, phone, "handy").RunAsync());
        var blind = Notizi.Sync.SyncStore.OpenFromInfo(transport, "e2ee-geheim-1", store.InfoBytes)!;
        var push = await new Notizi.Sync.SyncEngine(blind, phone, "handy").PushAsync();
        Assert.Equal(1, push.Uploaded);
        Assert.Empty(push.Problems);
        Assert.True(Tresor.Pending(id) > 0);
        // Ein veralteter Stand wird abgelehnt (bedingtes Hochladen)
        var info = DmOffice.Notes.TresorNotizi.Get(space, "privat/info.json")!;
        var stale = new HttpRequestMessage(HttpMethod.Put, "/dav/files/dora/notizisync/privat/info.json") { Content = new ByteArrayContent([1, 2, 3]) };
        stale.Headers.TryAddWithoutValidation("If-Match", "\"veraltet\"");
        Assert.Equal(HttpStatusCode.PreconditionFailed, (await dav.SendAsync(stale)).StatusCode);
        Assert.Equal(info.Etag, DmOffice.Notes.TresorNotizi.Get(space, "privat/info.json")!.Etag);

        // Wieder offen: übernommen und lesbar
        await Json(await c.PostAsJsonAsync("/api/tresor/open", new { password = "tresor-pass-1" }));
        Assert.Equal(0, Tresor.Pending(id));
        await Json(await c.PostAsync("/api/notes/vault/privat/sync", null));
        Assert.Contains("Bei geschlossenem Tresor", await Titles());

        // Aus dem Tresor holen: wieder im offenen Bereich, das Handy gleicht weiter ab
        await Json(await c.PostAsync("/api/notes/databases/privat/out", null));
        Assert.NotNull(DmOffice.Dav.FileStore.Get(space.Db, "notizisync/privat/info.json"));
        Assert.Empty(DmOffice.Notes.TresorNotizi.Folders(space));
        Assert.Equal(HttpStatusCode.NotFound, (await c.GetAsync("/api/notes/vault/privat/")).StatusCode);
        Write("Wieder draußen");
        Assert.Empty((await new Notizi.Sync.SyncEngine(store, phone, "handy").RunAsync()).Problems);
    }
    private static T Private<T>(string name) =>
        (T)typeof(Tresor).GetField(name, System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Static)!.GetValue(null)!;

    /// <summary>Gleichzeitige Anfragen öffnen die Tresor-Datenbank nur einmal (sonst zweimal über dieselbe Arbeitskopie).</summary>
    [Fact]
    public async Task Gleichzeitige_Anfragen_oeffnen_die_Datenbank_einmal()
    {
        await Fresh();
        var id = _fx.Id("dora");
        Tresor.DbOf(id)!.Exec("INSERT INTO kv(key, value) VALUES('gleichzeitig', 'ja')");
        var dbs = Private<System.Collections.Concurrent.ConcurrentDictionary<string, TresorDb>>("Dbs");
        for (var round = 0; round < 5; round++)
        {
            // Zurückschreiben und die Datenbank schließen, der Schlüssel bleibt: das nächste DbOf entschlüsselt neu aus dem Tresor
            Assert.True(Tresor.Flush(id, force: true));
            Assert.True(dbs.TryRemove(id, out var old));
            old.Dispose();
            Microsoft.Data.Sqlite.SqliteConnection.ClearAllPools();
            Directory.Delete(Tresor.WorkDir(id), recursive: true);

            using var start = new Barrier(16);
            var got = new TresorDb[16];
            var errors = new System.Collections.Concurrent.ConcurrentBag<Exception>();
            var threads = Enumerable.Range(0, 16).Select(n => new Thread(() =>
            {
                start.SignalAndWait();
                try { got[n] = Tresor.DbOf(id)!; } catch (Exception e) { errors.Add(e); }
            })).ToList();
            threads.ForEach(t => t.Start());
            threads.ForEach(t => t.Join());
            Assert.Empty(errors);
            Assert.All(got, db => Assert.Same(got[0], db));
            Assert.Equal("ja", got[0].Scalar("SELECT value FROM kv WHERE key = 'gleichzeitig'"));
            Assert.False(File.Exists(Path.Combine(Tresor.WorkDir(id), "tresor.db.tmp")));
        }
    }

    /// <summary>Erneutes Öffnen nullt den Schlüssel nicht, den andere Anfragen gerade nutzen.</summary>
    [Fact]
    public async Task Erneutes_Oeffnen_nullt_den_Schluessel_nicht()
    {
        var (c, _, _) = await Fresh();
        var id = _fx.Id("dora");
        var keys = Private<System.Collections.Concurrent.ConcurrentDictionary<string, byte[]>>("Keys");
        var inUse = keys[id];
        var copy = inUse.ToArray();
        await Json(await (await Browser("dora")).PostAsJsonAsync("/api/tresor/open", new { password = "tresor-pass-1" }));
        await Json(await c.PostAsJsonAsync("/api/tresor/open", new { password = "tresor-pass-1" }));
        Assert.Equal(copy, inUse);
        Assert.Contains(inUse, b => b != 0);
    }
}
