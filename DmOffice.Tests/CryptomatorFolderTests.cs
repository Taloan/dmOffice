using System.Diagnostics;
using System.Net;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using DmOffice.Dav;

namespace DmOffice.Tests;

/// <summary>
/// Eigene Cryptomator-Tresore in der Dateiablage öffnen (docs/tresor-cryptomator-konzept.md, Stufe 3b) - mit einem von Cryptomator
/// angelegten Tresor (Fixtures/cryptomator/reference, Passwort „Pässwört ü 1“) als Ordner TEST/dmOffice.
/// </summary>
[Collection("server")]
public class CryptomatorFolderTests : IClassFixture<ChatFixture>
{
    private readonly ChatFixture _fx;
    public CryptomatorFolderTests(ChatFixture fx) => _fx = fx;
    private const string Password = "Pässwört ü 1";

    private static async Task<JsonElement> Json(HttpResponseMessage r)
    {
        var body = await r.Content.ReadAsStringAsync();
        Assert.True(r.IsSuccessStatusCode, $"{(int)r.StatusCode}: {body}");
        return body.Length == 0 ? default : JsonDocument.Parse(body).RootElement.Clone();
    }

    private static string Q(string s) => Uri.EscapeDataString(s);

    /// <summary>Den Referenz-Tresor Datei für Datei in die Ablage legen, wie ein Nextcloud-Client es täte.</summary>
    private static void PutReference(Core.UserDb db, string root, string name = "reference")
    {
        if (FileStore.Get(db, root) != null) FileStore.Delete(db, root);
        var src = Path.Combine(AppContext.BaseDirectory, "Fixtures", "cryptomator", name);
        foreach (var d in Directory.EnumerateDirectories(src, "*", SearchOption.AllDirectories).Order())
            FileStore.EnsureDir(db, root + "/" + Path.GetRelativePath(src, d).Replace('\\', '/'));
        foreach (var f in Directory.EnumerateFiles(src, "*", SearchOption.AllDirectories))
            FileStore.Put(db, root + "/" + Path.GetRelativePath(src, f).Replace('\\', '/'), File.ReadAllBytes(f), "application/octet-stream");
    }

    /// <summary>„Ersetzen“ im Cryptomator-Tresor: Das Vorhandene geht erst, wenn das Neue vollständig da ist.</summary>
    [Fact]
    public async Task Ersetzen_verliert_nichts_wenn_die_Quelle_nicht_lesbar_ist()
    {
        var c = _fx.As("cleo");
        var db = _fx.Space("cleo").Db;
        PutReference(db, "TEST/ersetzen");
        const string V = "cmv:/TEST/ersetzen";
        await Json(await c.PostAsJsonAsync("/api/files/vault/unlock", new { path = "TEST/ersetzen", password = Password }));
        void Put(string p, string s) => FileStore.Put(db, p, Encoding.UTF8.GetBytes(s), "text/plain");
        Task<HttpResponseMessage> Move(string from, string to, bool copy = false) => c.PostAsJsonAsync("/api/files/move", new { from, to, copy, conflict = "replace" });
        async Task<bool> Fails(Task<HttpResponseMessage> t) { try { return !(await t).IsSuccessStatusCode; } catch (Exception) { return true; } }
        Task<string> Text(string p) => c.GetStringAsync("/api/files/download?path=" + Q(p));
        async Task<List<string?>> Names() => (await Json(await c.GetAsync("/api/files/?path=" + Q(V)))).GetProperty("items").EnumerateArray()
            .Select(x => x.GetProperty("name").GetString()).Where(n => n!.StartsWith("ers")).Order().ToList();

        Put("ers.txt", "alt"); await Json(await Move("ers.txt", V + "/ers.txt"));
        Put("ers.txt", "neu " + new string('n', 3000));
        var blob = db.Query("SELECT blob FROM files WHERE path='ers.txt'", r => r.GetString(0)).Single();
        var kept = File.ReadAllBytes(db.Blobs.PathOf(blob));
        File.Delete(db.Blobs.PathOf(blob));
        Assert.True(await Fails(Move("ers.txt", V + "/ers.txt")));
        Assert.True(await Fails(Move(V + "/ers-fehlt.txt", V + "/ers.txt")));
        Assert.True(await Fails(Move(V + "/ers-fehlt.txt", V + "/ers.txt", copy: true)));
        Assert.Equal("alt", await Text(V + "/ers.txt"));
        Assert.Equal(["ers.txt"], await Names());

        File.WriteAllBytes(db.Blobs.PathOf(blob), kept);
        Assert.Equal(V + "/ers.txt", (await Json(await Move("ers.txt", V + "/ers.txt"))).GetProperty("path").GetString());
        Assert.StartsWith("neu ", await Text(V + "/ers.txt"));
        Put("ers2.txt", "zwei"); await Json(await Move("ers2.txt", V + "/ers2.txt"));
        await Json(await Move(V + "/ers2.txt", V + "/ers.txt", copy: true));
        Assert.Equal(["ers.txt", "ers2.txt"], await Names());
        await Json(await Move(V + "/ers2.txt", V + "/ers.txt"));
        Assert.Equal(["ers.txt"], await Names());
        Assert.Equal("zwei", await Text(V + "/ers.txt"));

        // Heraus in die Ablage: das Ersetzte liegt im Papierkorb
        Put("ers-ziel.txt", "bisher");
        Assert.True(await Fails(Move(V + "/ers-fehlt.txt", "ers-ziel.txt")));
        Assert.Equal("bisher", await Text("ers-ziel.txt"));
        Assert.Equal("ers-ziel.txt", (await Json(await Move(V + "/ers.txt", "ers-ziel.txt"))).GetProperty("path").GetString());
        Assert.Equal("zwei", await Text("ers-ziel.txt"));
        Assert.Contains(FileStore.Trash(db), t => t.Path == "ers-ziel.txt");

        // Ein Ordner geht nicht in sich selbst
        Assert.True(await Fails(Move(V + "/Ebene 1", V + "/Ebene 1/innen")));
        Assert.Contains("Ebene 1", (await Json(await c.GetAsync("/api/files/?path=" + Q(V)))).GetProperty("items").EnumerateArray().Select(x => x.GetProperty("name").GetString()));
    }

    /// <summary>Während des Verschiebens Geändertes und neu Hinzugekommenes bleibt an der Quelle, der Rest geht.</summary>
    [Fact]
    public async Task Verschieben_laesst_an_der_Quelle_was_waehrenddessen_geschrieben_wurde()
    {
        var c = _fx.As("cleo");
        var db = _fx.Space("cleo").Db;
        PutReference(db, "TEST/schreiben");
        const string V = "cmv:/TEST/schreiben";
        await Json(await c.PostAsJsonAsync("/api/files/vault/unlock", new { path = "TEST/schreiben", password = Password }));
        void Put(string p, string s) { FileStore.EnsureDir(db, FileStore.Parent(p)!); FileStore.Put(db, p, Encoding.UTF8.GetBytes(s), "text/plain"); }
        async Task Upload(string dir, string name, string s) => await Json(await c.PostAsync("/api/files/upload?path=" + Q(dir), new MultipartFormDataContent { { new StringContent(s), "file", name } }));
        Task<HttpResponseMessage> Move(string from, string to) => c.PostAsJsonAsync("/api/files/move", new { from, to, copy = false });
        Task<string> Text(string p) => c.GetStringAsync("/api/files/download?path=" + Q(p));
        async Task<List<string?>> Names(string p) => (await Json(await c.GetAsync("/api/files/?path=" + Q(p)))).GetProperty("items").EnumerateArray().Select(x => x.GetProperty("name").GetString()).Order().ToList();
        async Task Stays(HttpResponseMessage r, params string[] kept)
        {
            Assert.Equal(HttpStatusCode.Conflict, r.StatusCode);
            var e = JsonDocument.Parse(await r.Content.ReadAsStringAsync()).RootElement;
            Assert.False(e.TryGetProperty("conflict", out _));
            Assert.Equal(kept, e.GetProperty("kept").EnumerateArray().Select(x => x.GetString()!).Order(StringComparer.Ordinal));
        }

        // Hinein
        Put("ws-fremd.txt", "c, geändert");
        Put("ws-ordner/a.txt", "a"); Put("ws-ordner/b.txt", "b"); Put("ws-ordner/unter/c.txt", "c"); Put("ws-ordner/neu.txt", "neu");
        db.Exec("CREATE TABLE ws_neu AS SELECT * FROM files WHERE path = 'ws-ordner/neu.txt'");
        db.Exec("DELETE FROM files WHERE path = 'ws-ordner/neu.txt'");
        db.Exec("CREATE TRIGGER ws AFTER INSERT ON files WHEN NEW.is_dir = 0 AND NEW.path LIKE '%.c9r' AND NEW.path NOT LIKE '%/dir%.c9r' BEGIN " +
            "INSERT OR IGNORE INTO files SELECT * FROM ws_neu; UPDATE files SET etag = '\"anders\"', blob = (SELECT blob FROM files WHERE path = 'ws-fremd.txt') WHERE path = 'ws-ordner/unter/c.txt'; END");
        try { await Stays(await Move("ws-ordner", V + "/ws-ordner"), "ws-ordner/neu.txt", "ws-ordner/unter/c.txt"); }
        finally { db.Exec("DROP TRIGGER ws"); db.Exec("DROP TABLE ws_neu"); }
        Assert.Equal(["neu.txt", "unter"], await Names("ws-ordner"));
        Assert.Equal("c, geändert", await Text("ws-ordner/unter/c.txt"));
        Assert.Equal(["a.txt", "b.txt", "unter"], await Names(V + "/ws-ordner"));
        Assert.Equal("a", await Text(V + "/ws-ordner/a.txt"));

        // Heraus. Beim ersten Schreiben am Ziel sind die Einträge schon aufgelistet; „unter“ kommt als einziger Ordner zuerst
        var done = false;
        FileStore.QuotaFor[db.UserId] = () =>
        {
            if (done) return 0;
            done = true;
            Upload(V + "/ws-ordner/unter", "c.txt", "c, geändert").GetAwaiter().GetResult();
            Upload(V + "/ws-ordner", "neu.txt", "neu").GetAwaiter().GetResult();
            return 0;
        };
        try { await Stays(await Move(V + "/ws-ordner", "ws-heraus"), V + "/ws-ordner/neu.txt", V + "/ws-ordner/unter/c.txt"); }
        finally { FileStore.QuotaFor.TryRemove(db.UserId, out _); }
        Assert.True(done);
        Assert.Equal(["neu.txt", "unter"], await Names(V + "/ws-ordner"));
        Assert.Equal("c, geändert", await Text(V + "/ws-ordner/unter/c.txt"));
        Assert.Equal("neu", await Text(V + "/ws-ordner/neu.txt"));
        Assert.Equal(["a.txt", "b.txt", "unter"], await Names("ws-heraus"));
        Assert.StartsWith("c", await Text("ws-heraus/unter/c.txt"));

        // Eine einzelne Datei
        done = false;
        FileStore.QuotaFor[db.UserId] = () => { if (!done) { done = true; Upload(V + "/ws-ordner", "neu.txt", "noch neuer").GetAwaiter().GetResult(); } return 0; };
        try { await Stays(await Move(V + "/ws-ordner/neu.txt", "ws-datei.txt"), V + "/ws-ordner/neu.txt"); }
        finally { FileStore.QuotaFor.TryRemove(db.UserId, out _); }
        Assert.Equal("noch neuer", await Text(V + "/ws-ordner/neu.txt"));

        // Ohne Änderung geht alles, auch Unterordner und lange Namen (eigener Ordner im Tresor); im Tresor bleibt nichts davon liegen
        var lang = new string('l', 200) + ".txt";
        await Json(await c.PostAsJsonAsync("/api/files/mkdir", new { path = V + "/ws-ordner/tief" }));
        await Upload(V + "/ws-ordner/tief", lang, "lang");
        await Json(await Move(V + "/ws-ordner", "ws-alles"));
        Assert.DoesNotContain("ws-ordner", await Names(V));
        Assert.Equal("lang", await Text("ws-alles/tief/" + lang));
        await Json(await Move("ws-alles", V + "/ws-alles"));
        Assert.Null(FileStore.Get(db, "ws-alles"));
    }

    /// <summary>Volles Kontingent mitten im Kopieren: Der vorhandene Ordner bleibt, wie er war, und im Tresor liegt keine Datei mehr als vorher.</summary>
    [Fact]
    public async Task Ersetzen_bei_vollem_Kontingent_laesst_den_alten_Ordner_und_keine_Reste()
    {
        var c = _fx.As("cleo");
        var db = _fx.Space("cleo").Db;
        PutReference(db, "TEST/voll");
        const string V = "cmv:/TEST/voll";
        await Json(await c.PostAsJsonAsync("/api/files/vault/unlock", new { path = "TEST/voll", password = Password }));
        await Json(await c.PostAsJsonAsync("/api/files/mkdir", new { path = V + "/akten" }));
        await Json(await c.PostAsync("/api/files/upload?path=" + Q(V + "/akten"), new MultipartFormDataContent { { new StringContent("alt"), "file", "alt.txt" } }));
        FileStore.EnsureDir(db, "akten");
        FileStore.Put(db, "akten/a.bin", new byte[2_000], "application/octet-stream");
        FileStore.Put(db, "akten/b.bin", new byte[400_000], "application/octet-stream");
        // Ohne die Oberordner mit zwei Zeichen (d/XX): Sie bleiben beim Löschen eines Ordners stehen
        List<string> Stored() => FileStore.Descendants(db, "TEST/voll").Where(f => f.Name.Length != 2).Select(f => f.Path).Order(StringComparer.Ordinal).ToList();
        var before = Stored();
        var trash = FileStore.Trash(db).Count;

        var ask = await c.PostAsJsonAsync("/api/files/move", new { from = "akten", to = V + "/akten", copy = false });
        Assert.Equal(HttpStatusCode.Conflict, ask.StatusCode);
        Assert.True(JsonDocument.Parse(await ask.Content.ReadAsStringAsync()).RootElement.GetProperty("folder").GetBoolean());

        Core.UserStorage.Refresh(db);
        var quota = Core.UserStorage.Counted(db) + 100_000;
        FileStore.QuotaFor[db.UserId] = () => quota;
        try { Assert.Equal(507, (int)(await c.PostAsJsonAsync("/api/files/move", new { from = "akten", to = V + "/akten", copy = false, conflict = "replace" })).StatusCode); }
        finally { FileStore.QuotaFor.TryRemove(db.UserId, out _); }
        Assert.Equal(before, Stored());
        Assert.Equal(trash, FileStore.Trash(db).Count);
        Assert.Equal("alt", await c.GetStringAsync("/api/files/download?path=" + Q(V + "/akten/alt.txt")));
        Assert.NotNull(FileStore.Get(db, "akten/b.bin"));
        FileStore.Delete(db, "akten");
    }

    /// <summary>Liefert die Datei in zwei Teilen und wartet dazwischen.</summary>
    private sealed class PausedContent(byte[] data) : HttpContent
    {
        public readonly TaskCompletionSource Started = new(TaskCreationOptions.RunContinuationsAsynchronously), Go = new(TaskCreationOptions.RunContinuationsAsynchronously);
        protected override async Task SerializeToStreamAsync(Stream stream, TransportContext? context)
        {
            await stream.WriteAsync(data.AsMemory(0, data.Length / 2));
            await stream.FlushAsync();
            Started.SetResult();
            await Go.Task;
            await stream.WriteAsync(data.AsMemory(data.Length / 2));
        }
        protected override bool TryComputeLength(out long length) { length = 0; return false; }
    }

    /// <summary>Tresor älterer Bauart (SIV_CTRMAC), gesperrt während einer Übertragung: Neues wird abgewiesen, die laufende Datei ist danach lesbar.</summary>
    [Fact]
    public async Task Sperren_waehrend_des_Schreibens_macht_die_Datei_nicht_unlesbar()
    {
        var c = _fx.As("ben");
        var db = _fx.Space("ben").Db;
        PutReference(db, "TEST/sperren", "reference-ctrmac");
        const string V = "cmv:/TEST/sperren";
        Task<HttpResponseMessage> Unlock() => c.PostAsJsonAsync("/api/files/vault/unlock", new { path = "TEST/sperren", password = Password });
        await Json(await Unlock());

        var data = Enumerable.Range(0, 600_000).Select(i => (byte)(i * 7)).ToArray();
        var body = new PausedContent(data);
        var form = new MultipartFormDataContent { { body, "file", "gross.bin" } };
        var upload = c.PostAsync("/api/files/upload?path=" + Q(V), form);
        await body.Started.Task;
        await Task.Delay(500);
        await Json(await c.PostAsJsonAsync("/api/files/vault/lock", new { path = "TEST/sperren" }));
        Assert.Equal((HttpStatusCode)423, (await c.GetAsync("/api/files/?path=" + Q(V))).StatusCode);
        body.Go.SetResult();
        await Json(await upload);

        await Json(await Unlock());
        Assert.Equal(data, await c.GetByteArrayAsync("/api/files/download?path=" + Q(V + "/gross.bin")));
    }

    /// <summary>Im Cryptomator-Tresor können Namen in beiden Schreibweisen nebeneinander liegen: „Ersetzen“ trifft den genau gleichen,
    /// nie die Quelle selbst oder einen Ordner, der sie enthält.</summary>
    [Fact]
    public async Task Andere_Schreibweise_verliert_nichts()
    {
        var c = _fx.As("cleo");
        var db = _fx.Space("cleo").Db;
        PutReference(db, "TEST/schreibweise");
        const string V = "cmv:/TEST/schreibweise";
        await Json(await c.PostAsJsonAsync("/api/files/vault/unlock", new { path = "TEST/schreibweise", password = Password }));
        Task<HttpResponseMessage> Move(string from, string to, string? conflict = null) => c.PostAsJsonAsync("/api/files/move", new { from, to, copy = false, conflict });
        Task<string> Text(string p) => c.GetStringAsync("/api/files/download?path=" + Q(p));
        async Task Upload(string dir, string name, string text) => await Json(await c.PostAsync("/api/files/upload?path=" + Q(dir),
            new MultipartFormDataContent { { new StringContent(text), "file", name } }));

        // Mehrere Paare: Welcher Name in der Liste vorn steht, hängt vom verschlüsselten Namen ab
        for (var i = 0; i < 6; i++)
        {
            await Upload(V, $"Bericht{i}.txt", "groß " + i);
            await Upload(V, $"bericht{i}.txt", "klein " + i);
            FileStore.Put(db, $"bericht{i}.txt", Encoding.UTF8.GetBytes("neu " + i), "text/plain");
            Assert.Equal($"{V}/bericht{i}.txt", (await Json(await Move($"bericht{i}.txt", $"{V}/bericht{i}.txt", "replace"))).GetProperty("path").GetString());
            Assert.Equal("groß " + i, await Text($"{V}/Bericht{i}.txt"));
            Assert.Equal("neu " + i, await Text($"{V}/bericht{i}.txt"));
        }

        // Nur die Schreibweise ändern
        await Upload(V, "a.txt", "inhalt");
        Assert.Equal(V + "/A.txt", (await Json(await Move(V + "/a.txt", V + "/A.txt"))).GetProperty("path").GetString());
        Assert.Equal(V + "/a.txt", (await Json(await Move(V + "/A.txt", V + "/a.txt", "replace"))).GetProperty("path").GetString());
        Assert.Equal("inhalt", await Text(V + "/a.txt"));

        // Der vorhandene Ordner enthält die Quelle: abgelehnt, alles bleibt
        await Json(await c.PostAsJsonAsync("/api/files/mkdir", new { path = V + "/projekte" }));
        await Json(await c.PostAsJsonAsync("/api/files/mkdir", new { path = V + "/projekte/Projekte" }));
        await Upload(V + "/projekte", "rest.txt", "rest");
        Assert.Equal(HttpStatusCode.BadRequest, (await Move(V + "/projekte/Projekte", V + "/Projekte", "replace")).StatusCode);
        Assert.Equal("rest", await Text(V + "/projekte/rest.txt"));
    }

    /// <summary>Der Umschlag lässt Set-Cookie weg: Die Kennung des Browsers kommt vorab über einen eigenen Weg, der nur angemeldet geht und nichts entsperrt.</summary>
    [Fact]
    public async Task Kennung_des_Browsers_vor_dem_Entsperren()
    {
        const string Device = "/api/files/vault/device", Cookie = "dm_tresor=";
        PutReference(_fx.Space("ben").Db, "TEST/kennung");
        var options = new Microsoft.AspNetCore.Mvc.Testing.WebApplicationFactoryClientOptions { AllowAutoRedirect = false };
        static List<string> Set(HttpResponseMessage r) =>
            r.Headers.TryGetValues("Set-Cookie", out var v) ? v.Where(x => x.StartsWith(Cookie, StringComparison.Ordinal)).ToList() : [];

        // Ohne Anmeldung: abgelehnt, kein Cookie
        var none = await _fx.Factory.CreateClient(options).PostAsJsonAsync(Device, new { });
        Assert.Equal(HttpStatusCode.Unauthorized, none.StatusCode);
        Assert.Empty(Set(none));

        // Angemeldeter Browser: Cookie, der Tresor bleibt gesperrt
        var c = _fx.Factory.CreateClient(options);
        await Json(await c.PostAsJsonAsync("/api/auth/login", new { login = "ben", password = "geheim-123456" }));
        var first = await c.PostAsJsonAsync(Device, new { });
        Assert.Equal(HttpStatusCode.OK, first.StatusCode);
        var cookie = Assert.Single(Set(first));
        Assert.Contains("httponly", cookie, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("samesite=strict", cookie, StringComparison.OrdinalIgnoreCase);
        var folder = "/api/files/?path=" + Q("cmv:/TEST/kennung");
        Assert.Equal((HttpStatusCode)423, (await c.GetAsync(folder)).StatusCode);

        // Die Kennung bleibt; das Entsperren braucht kein weiteres Cookie und gilt nur für diesen Browser
        Assert.Empty(Set(await c.PostAsJsonAsync(Device, new { })));
        var open = await c.PostAsJsonAsync("/api/files/vault/unlock", new { path = "TEST/kennung", password = Password });
        await Json(open);
        Assert.Empty(Set(open));
        await Json(await c.GetAsync(folder));
        var other = _fx.Factory.CreateClient(options);
        await Json(await other.PostAsJsonAsync("/api/auth/login", new { login = "ben", password = "geheim-123456" }));
        await Json(await other.PostAsJsonAsync(Device, new { }));
        Assert.Equal((HttpStatusCode)423, (await other.GetAsync(folder)).StatusCode);

        // App-Gerät: hat seine eigene Kennung, bekommt kein Cookie
        Assert.Empty(Set(await _fx.As("ben").PostAsJsonAsync(Device, new { })));
    }

    [Fact]
    public async Task Eigenen_Cryptomator_Tresor_oeffnen_und_bearbeiten()
    {
        var c = _fx.As("dora");
        var db = _fx.Space("dora").Db;
        PutReference(db, "TEST/dmOffice");

        // Erkennen: in der Liste von TEST gekennzeichnet, der Ordner selbst gesperrt
        Assert.Contains("TEST/dmOffice", (await Json(await c.GetAsync("/api/files/?path=TEST"))).GetProperty("vaults").EnumerateArray().Select(x => x.GetString()));
        Assert.False((await Json(await c.GetAsync("/api/files/?path=" + Q("TEST/dmOffice")))).GetProperty("vault").GetProperty("unlocked").GetBoolean());
        Assert.Equal((HttpStatusCode)423, (await c.GetAsync("/api/files/?path=" + Q("cmv:/TEST/dmOffice"))).StatusCode);

        // Entsperren: falsches Passwort, dann richtig
        Assert.Equal(HttpStatusCode.BadRequest, (await c.PostAsJsonAsync("/api/files/vault/unlock", new { path = "TEST/dmOffice", password = "falsch" })).StatusCode);
        Assert.Equal("cmv:/TEST/dmOffice", (await Json(await c.PostAsJsonAsync("/api/files/vault/unlock", new { path = "TEST/dmOffice", password = Password }))).GetProperty("path").GetString());
        Assert.True((await Json(await c.GetAsync("/api/files/?path=" + Q("TEST/dmOffice")))).GetProperty("vault").GetProperty("unlocked").GetBoolean());

        // Lesen: Namen und Inhalt wie in Cryptomator
        var root = await Json(await c.GetAsync("/api/files/?path=" + Q("cmv:/TEST/dmOffice")));
        var names = root.GetProperty("items").EnumerateArray().Select(x => x.GetProperty("name").GetString()).ToList();
        Assert.Contains("Grüße aus Köln.txt", names);
        Assert.Contains("Ebene 1", names);
        Assert.Equal("Ärger über Öl und Übermut – ß", await c.GetStringAsync("/api/files/download?path=" + Q("cmv:/TEST/dmOffice/Grüße aus Köln.txt")));

        // Ändern: Ordner, Hochladen, Umbenennen, Löschen
        await Json(await c.PostAsJsonAsync("/api/files/mkdir", new { path = "cmv:/TEST/dmOffice/Neu von dmOffice" }));
        var form = new MultipartFormDataContent { { new StringContent("Hallo aus dmOffice"), "file", "Notiz ü.txt" } };
        await Json(await c.PostAsync("/api/files/upload?path=" + Q("cmv:/TEST/dmOffice/Neu von dmOffice"), form));
        await Json(await c.PostAsJsonAsync("/api/files/move", new { from = "cmv:/TEST/dmOffice/Neu von dmOffice/Notiz ü.txt", to = "cmv:/TEST/dmOffice/Ebene 1/Notiz umbenannt.txt", copy = false }));
        Assert.Equal("Hallo aus dmOffice", await c.GetStringAsync("/api/files/download?path=" + Q("cmv:/TEST/dmOffice/Ebene 1/Notiz umbenannt.txt")));
        await Json(await c.PostAsJsonAsync("/api/files/delete", new { paths = new[] { "cmv:/TEST/dmOffice/leer.txt" } }));

        // Herausnehmen (Kopie) und Hineinverschieben (Original endgültig weg)
        await Json(await c.PostAsJsonAsync("/api/files/move", new { from = "cmv:/TEST/dmOffice/Grüße aus Köln.txt", to = "Köln Kopie.txt", copy = true }));
        Assert.Equal("Ärger über Öl und Übermut – ß", Encoding.UTF8.GetString(FileStore.Data(db, "Köln Kopie.txt")!));
        await Json(await c.PostAsJsonAsync("/api/files/move", new { from = "Köln Kopie.txt", to = "cmv:/TEST/dmOffice/Köln zurück.txt", copy = false }));
        Assert.Null(FileStore.Get(db, "Köln Kopie.txt"));
        Assert.DoesNotContain(FileStore.Trash(db), t => t.Path == "Köln Kopie.txt");

        // Die verschlüsselten Dateien sind weiter normale Dateien der Ablage - .bkup von Cryptomator bleibt unberührt
        Assert.Contains(FileStore.Descendants(db, "TEST/dmOffice"), f => f.Path.EndsWith(".bkup"));

        // Gegenprobe: Cryptomator liest den von dmOffice geänderten Tresor (nur mit DMOFFICE_CRYPTOMATOR_CHECK=1)
        if (Environment.GetEnvironmentVariable("DMOFFICE_CRYPTOMATOR_CHECK") == "1")
        {
            var dir = Path.Combine(Path.GetTempPath(), "cm-own-" + Guid.NewGuid().ToString("N"));
            try
            {
                foreach (var f in FileStore.Descendants(db, "TEST/dmOffice"))
                {
                    var target = Path.Combine(dir, f.Path["TEST/dmOffice/".Length..].Replace('/', Path.DirectorySeparatorChar));
                    if (f.IsDir) { Directory.CreateDirectory(target); continue; }
                    Directory.CreateDirectory(Path.GetDirectoryName(target)!);
                    File.WriteAllBytes(target, FileStore.Data(db, f.Path)!);
                }
                var script = Path.GetFullPath(Path.Combine(AppContext.BaseDirectory, "..", "..", "..", "..", "tools", "cryptomator-check", "check.ps1"));
                var psi = new ProcessStartInfo("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", script, "dump", dir, Password])
                { RedirectStandardOutput = true, StandardOutputEncoding = Encoding.UTF8, UseShellExecute = false };
                using var p = Process.Start(psi)!;
                var output = await p.StandardOutput.ReadToEndAsync();
                await p.WaitForExitAsync();
                Assert.Equal(0, p.ExitCode);
                var sha = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes("Hallo aus dmOffice"))).ToLowerInvariant();
                Assert.Contains($"F\t/Ebene 1/Notiz umbenannt.txt\t18\t{sha}", output);
                Assert.Contains("D\t/Neu von dmOffice\t", output);
                Assert.DoesNotContain("/leer.txt", output);
                Assert.Contains("F\t/Köln zurück.txt\t", output.Normalize(NormalizationForm.FormC));
            }
            finally { if (Directory.Exists(dir)) Directory.Delete(dir, recursive: true); }
        }

        // Sperren: danach 423
        await Json(await c.PostAsJsonAsync("/api/files/vault/lock", new { path = "TEST/dmOffice" }));
        Assert.Equal((HttpStatusCode)423, (await c.GetAsync("/api/files/?path=" + Q("cmv:/TEST/dmOffice"))).StatusCode);
        FileStore.Delete(db, "TEST");
    }
}
