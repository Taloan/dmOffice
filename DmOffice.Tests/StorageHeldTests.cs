using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using DmOffice.Core;
using DmOffice.Dav;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;

namespace DmOffice.Tests;

/// <summary>
/// Storage Extender ausschalten oder umstellen, während sich Datenbanken nicht öffnen lassen: Der Server hält an und nennt die Konten.
/// Nach der Bestätigung für genau diese Konten bleiben ihre Dateien am bisherigen Ort und kommen zurück, sobald die Datenbank wieder aufgeht.
/// </summary>
[Collection("server")]
public class StorageHeldTests : IClassFixture<ChatFixture>
{
    private readonly ChatFixture _fx;
    public StorageHeldTests(ChatFixture fx) => _fx = fx;

    private ServerConfig Config => _fx.Factory.Services.GetRequiredService<ServerConfig>();
    private DataPaths Paths => _fx.Factory.Services.GetRequiredService<DataPaths>();
    private S3Mirror NewMirror() => new(_fx.Factory.Services.GetRequiredService<Spaces>(), Config, Paths, NullLogger<S3Mirror>.Instance);

    /// <summary>Die Datenbank lässt sich nicht öffnen, bis das Ergebnis verworfen wird.</summary>
    private IDisposable Shut(string login)
    {
        var door = DbDoor.Of(Paths.UserDb(_fx.Id(login))).Close(TimeSpan.FromSeconds(30), longer: true) ?? throw new TimeoutException();
        _fx.Factory.Services.GetRequiredService<Spaces>().Forget(_fx.Id(login));
        return door;
    }

    /// <summary>Datei, deren Inhalt nur am Ziel (Ordner, Präfix px) liegt.</summary>
    private string OnlyAt(string root, string login, string name)
    {
        var db = _fx.Space(login).Db;
        FileStore.Put(db, name, Encoding.UTF8.GetBytes("Inhalt " + name), "text/plain");
        var blob = db.Query("SELECT blob FROM files WHERE path=$p", r => r.GetString(0), ("$p", name)).Single();
        MoveTo(root, login, blob);
        return blob;
    }

    private void MoveTo(string root, string login, string blob)
    {
        var db = _fx.Space(login).Db;
        var file = KeyFile(root, login, blob);
        Directory.CreateDirectory(Path.GetDirectoryName(file)!);
        File.Copy(db.Blobs.PathOf(blob), file);
        db.Blobs.Delete(blob);
    }

    private string KeyFile(string root, string login, string blob) => Path.Combine(root, "px", _fx.Id(login), blob[..2], blob);

    private async Task<HttpClient> Admin()
    {
        var admin = _fx.Factory.CreateClient(new WebApplicationFactoryClientOptions { AllowAutoRedirect = false, HandleCookies = true });
        Assert.True((await admin.PostAsJsonAsync("/api/auth/login", new { login = "anna", password = "geheim-123456" })).IsSuccessStatusCode);
        return admin;
    }

    /// <summary>Speichern muss angehalten werden und genau diese Konten nennen.</summary>
    private async Task Stopped(HttpClient admin, object body, params string[] logins)
    {
        var before = Config.Current;
        var res = await admin.PutAsJsonAsync("/api/admin/storage", body);
        Assert.Equal(HttpStatusCode.Conflict, res.StatusCode);
        var json = JsonDocument.Parse(await res.Content.ReadAsStringAsync()).RootElement;
        Assert.Equal("closed-accounts", json.GetProperty("code").GetString());
        Assert.Equal(logins.Order(), json.GetProperty("accounts").EnumerateArray().Select(a => a.GetProperty("name").GetString()!).Order());
        Assert.Equal(logins.Select(_fx.Id).Order(), json.GetProperty("accounts").EnumerateArray().Select(a => a.GetProperty("id").GetString()!).Order());
        foreach (var l in logins) Assert.Contains(l, json.GetProperty("error").GetString());
        Assert.Equal(before.S3Mirror, Config.Current.S3Mirror);
        Assert.Equal(before.StorageFolder, Config.Current.StorageFolder);
        Assert.Empty(Config.Current.HeldAccounts);
    }

    private static async Task Saved(HttpClient admin, object body)
    {
        var res = await admin.PutAsJsonAsync("/api/admin/storage", body);
        Assert.True(res.IsSuccessStatusCode, await res.Content.ReadAsStringAsync());
    }

    private async Task WithFolder(Func<string, string, Task> run)
    {
        var dir = Directory.CreateTempSubdirectory("dmheld").FullName;
        var (a, b) = (Directory.CreateDirectory(Path.Combine(dir, "a")).FullName, Directory.CreateDirectory(Path.Combine(dir, "b")).FullName);
        var before = Config.Current;
        try
        {
            Config.Update(s => { s.StorageTarget = "folder"; s.StorageFolder = a; s.S3Prefix = "px"; s.S3Mirror = true; s.S3MinFreeGb = 1; s.StorageUsed = true; s.HeldAccounts = []; s.FormerTargets = []; });
            S3Mirror.VolumeOverride = _ => (1_000_000_000_000, 500_000_000_000);
            await run(a, b);
        }
        finally
        {
            S3Mirror.VolumeOverride = null;
            Config.Update(s =>
            {
                s.StorageTarget = before.StorageTarget; s.StorageFolder = before.StorageFolder; s.S3Prefix = before.S3Prefix; s.S3Mirror = before.S3Mirror; s.S3MinFreeGb = before.S3MinFreeGb; s.StorageUsed = before.StorageUsed;
                s.S3Endpoint = before.S3Endpoint; s.S3Bucket = before.S3Bucket; s.S3AccessKey = before.S3AccessKey; s.S3Region = before.S3Region; s.HeldAccounts = []; s.FormerTargets = [];
            });
            Config.SetS3SecretKey(null);
            // Was nur in diesem Ordner lag, fehlte sonst den folgenden Tests
            foreach (var login in _fx.Users.Keys)
            {
                var db = _fx.Space(login).Db;
                foreach (var blob in db.Query("SELECT DISTINCT blob FROM files WHERE blob IS NOT NULL", r => r.GetString(0)))
                    if (!db.Blobs.Exists(blob)) db.Exec("DELETE FROM files WHERE blob = $b", ("$b", blob));
            }
            try { Directory.Delete(dir, recursive: true); } catch (IOException) { }
        }
    }

    private object Body(bool mirror, string folder, params string[] confirm) =>
        new { mirror, target = "folder", folder, prefix = "px", confirmClosed = confirm.Select(_fx.Id).ToArray() };

    [Fact]
    public async Task Ausschalten_haelt_an_gilt_nur_fuer_bestaetigte_Konten_und_die_Dateien_kommen_wieder() => await WithFolder(async (a, _) =>
    {
        var admin = await Admin();
        var one = OnlyAt(a, "dora", "held-1.txt");
        var two = OnlyAt(a, "dora", "held-2.txt");
        var mirror = NewMirror();
        using (Shut("dora"))
        {
            await Stopped(admin, Body(false, a), "dora");
            // Ein weiteres Konto kommt dazu: Die Bestätigung für das erste reicht nicht
            using (Shut("cleo")) await Stopped(admin, Body(false, a, "dora"), "dora", "cleo");
            await Saved(admin, Body(false, a, "dora"));
            Assert.False(Config.Current.S3Mirror);
            Assert.Equal(_fx.Id("dora"), Assert.Single(Config.Current.HeldAccounts).UserId);
            await mirror.HeldAsync(default);
            Assert.Single(Config.Current.HeldAccounts);
            var state = JsonDocument.Parse(await admin.GetStringAsync("/api/admin/storage")).RootElement;
            Assert.Equal("dora", state.GetProperty("held").GetProperty("names")[0].GetString());
        }
        // Wieder zu öffnen: beim Öffnen sofort da, der Rest von selbst - obwohl der Storage Extender aus ist
        var db = _fx.Space("dora").Db;
        using (var r = new StreamReader(FileStore.OpenRead(db, "held-1.txt"))) Assert.Equal("Inhalt held-1.txt", r.ReadToEnd());
        await mirror.HeldAsync(default);
        Assert.True(db.Blobs.Exists(one) && db.Blobs.Exists(two));
        Assert.True(File.Exists(KeyFile(a, "dora", one)) && File.Exists(KeyFile(a, "dora", two)));
        Assert.Empty(Config.Current.HeldAccounts);
    });

    [Fact]
    public async Task Umstellen_laesst_die_Dateien_am_alten_Ort_auch_beim_Loeschen_der_alten_Daten() => await WithFolder(async (a, b) =>
    {
        var admin = await Admin();
        var blob = OnlyAt(a, "dora", "umzug.txt");
        var other = Path.Combine(a, "px", _fx.Id("ben"), "ab", new string('a', 32));
        Directory.CreateDirectory(Path.GetDirectoryName(other)!);
        File.WriteAllText(other, "alt");
        async Task<FormerTargets.Run> Delete(FormerTarget f)
        {
            Assert.True(FormerTargets.StartDelete(Config, f, "admin", NullLogger.Instance));
            for (var i = 0; i < 200 && FormerTargets.RunOf(f.Id) is { Busy: true }; i++) await Task.Delay(50);
            Assert.Null(FormerTargets.RunOf(f.Id)!.Error);
            return FormerTargets.RunOf(f.Id)!;
        }
        FormerTarget former;
        using (Shut("dora"))
        {
            await Stopped(admin, Body(true, b), "dora");
            Assert.Equal(a, Config.Current.StorageFolder);
            await Saved(admin, Body(true, b, "dora"));
            Assert.Equal(b, Config.Current.StorageFolder);
            former = Assert.Single(Config.Current.FormerTargets);
            Assert.Equal((1L, 3L), await FormerTargets.CountAsync(Config, former, default));
            Assert.True((await Delete(former)).Kept);
            Assert.False(File.Exists(other));
            Assert.True(File.Exists(KeyFile(a, "dora", blob)));
            // Das Ziel samt Zugangsdaten bleibt gemerkt und lässt sich nicht vergessen
            Assert.Single(Config.Current.FormerTargets);
            Assert.Equal(HttpStatusCode.Conflict, (await admin.DeleteAsync("/api/admin/storage/former/" + former.Id)).StatusCode);
            // Derselbe Ort unter anderer Angabe
            Assert.True((await Delete(new FormerTarget { Target = "folder", Folder = Path.Combine(a, "..", "a"), Prefix = "px" })).Kept);
            Assert.True(File.Exists(KeyFile(a, "dora", blob)));
        }
        await NewMirror().HeldAsync(default);
        Assert.True(_fx.Space("dora").Db.Blobs.Exists(blob));
        Assert.Empty(Config.Current.HeldAccounts);
        // Geholt: Jetzt lässt sich auch der Rest löschen
        Assert.False((await Delete(former)).Kept);
        Assert.False(File.Exists(KeyFile(a, "dora", blob)));
        Assert.Empty(Config.Current.FormerTargets);
    });

    [Fact]
    public async Task Vormerkung_bleibt_ohne_erreichbaren_Ort_und_rettet_was_ein_aelterer_Stand_nicht_kennt() => await WithFolder(async (a, b) =>
    {
        var db = _fx.Space("dora").Db;
        var blob = OnlyAt(a, "dora", "stand.txt");
        var unknown = db.Blobs.Write(Encoding.UTF8.GetBytes("nach dem Stand " + Guid.NewGuid())).Id!;
        MoveTo(a, "dora", unknown);
        var known = Path.Combine(Paths.Root, S3Mirror.KnownFolder, _fx.Id("dora") + ".json");
        Directory.CreateDirectory(Path.GetDirectoryName(known)!);
        File.WriteAllText(known, JsonSerializer.Serialize(new[] { blob }));
        void Hold(string folder) => Config.Update(s =>
        {
            s.S3Mirror = false;
            s.HeldAccounts = [];
            HeldAccounts.Add(s, [new(_fx.Id("dora"), "dora")], new FormerTarget { Target = "folder", Folder = folder, Prefix = "px" });
        });
        // Nicht eingehängt: ein leerer Ordner
        Hold(b);
        await NewMirror().HeldAsync(default);
        Assert.Single(Config.Current.HeldAccounts);
        Assert.True(File.Exists(known));

        Hold(a);
        await NewMirror().HeldAsync(default);
        Assert.True(db.Blobs.Exists(blob));
        Assert.Equal(1L, db.Scalar("SELECT COUNT(*) FROM files WHERE is_dir = 0 AND path LIKE $p", ("$p", S3Mirror.RescueFolder + "/%")));
        Assert.Empty(Config.Current.HeldAccounts);
        Assert.False(File.Exists(known));
        // Gibt es das Konto nicht mehr, hält nichts den Ort fest
        Config.Update(s => HeldAccounts.Add(s, [new(new string('0', 32), "weg")], new FormerTarget { Target = "folder", Folder = a, Prefix = "px" }));
        await NewMirror().HeldAsync(default);
        Assert.Empty(Config.Current.HeldAccounts);
    });

    [Fact]
    public async Task Zugangsdaten_loeschen_fragt_und_loescht_sie_ueberall_die_Ersteinrichtung_fragt_nicht() => await WithFolder(async (_, _) =>
    {
        var admin = await Admin();
        Config.Update(s => { s.StorageTarget = "s3"; s.StorageFolder = null; s.S3Endpoint = "http://test"; s.S3Bucket = "b"; s.S3AccessKey = "k"; });
        Config.SetS3SecretKey("geheim");
        object Drop(params string[] confirm) => new { mirror = false, target = "s3", endpoint = "http://test", bucket = "b", prefix = "px", accessKey = "k", secretKey = "", confirmClosed = confirm.Select(_fx.Id).ToArray() };
        using (Shut("dora"))
        {
            await Stopped(admin, Drop(), "dora");
            Assert.Equal("geheim", Config.S3SecretKey());
            await Saved(admin, Drop("dora"));
            Assert.Null(Config.S3SecretKey());
            var held = Assert.Single(Config.Current.HeldAccounts);
            Assert.Null(held.At.Secret);
            Assert.Equal("b", held.At.Bucket);
            Assert.Equal(["dora"], NewMirror().HeldNames().Waiting);

            // Nie eingeschaltet gewesen: Dort liegt nichts, die Adresse lässt sich frei ändern
            Config.Update(s => { s.HeldAccounts = []; s.StorageUsed = false; });
            Config.SetS3SecretKey("geheim");
            await Saved(admin, new { mirror = false, target = "s3", endpoint = "http://test", bucket = "neu", prefix = "px", accessKey = "k" });
            Assert.Empty(Config.Current.HeldAccounts);
        }
    });

    // ---------------- Vormerkung über längere Zeit ----------------

    private void Hold(string folder, params string[] logins) => Config.Update(s =>
    {
        s.S3Mirror = false;
        s.HeldAccounts = [];
        HeldAccounts.Add(s, logins.Select(l => new ClosedAccount(_fx.Id(l), l)), new FormerTarget { Target = "folder", Folder = folder, Prefix = "px" });
    });

    /// <summary>Inhalt ohne Eintrag in der Datenbank, der nur am Ziel liegt.</summary>
    private string UnknownAt(string root, string login, string text)
    {
        var blob = _fx.Space(login).Db.Blobs.Write(Encoding.UTF8.GetBytes(text)).Id!;
        MoveTo(root, login, blob);
        return blob;
    }

    private string KnownOf(string login)
    {
        var file = Path.Combine(Paths.Root, S3Mirror.KnownFolder, _fx.Id(login) + ".json");
        Directory.CreateDirectory(Path.GetDirectoryName(file)!);
        return file;
    }

    private List<string> Found(string login)
    {
        var db = _fx.Space(login).Db;
        return db.Query("SELECT path FROM files WHERE is_dir = 0 AND path LIKE $p", r => r.GetString(0), ("$p", S3Mirror.RescueFolder + "/%"))
            .Select(p => { using var r = new StreamReader(FileStore.OpenRead(db, p)); return r.ReadToEnd(); }).ToList();
    }

    private async Task<FormerTargets.Run> DeleteOld(FormerTarget f)
    {
        Assert.True(FormerTargets.StartDelete(Config, f, "admin", NullLogger.Instance));
        for (var i = 0; i < 200 && FormerTargets.RunOf(f.Id) is { Busy: true }; i++) await Task.Delay(50);
        Assert.Null(FormerTargets.RunOf(f.Id)!.Error);
        return FormerTargets.RunOf(f.Id)!;
    }

    private sealed class HookedRemote(IBlobRemote inner, Action<string> onDownload) : IBlobRemote
    {
        public Task<HashSet<string>> ListAsync(string prefix, CancellationToken ct) => inner.ListAsync(prefix, ct);
        public Task<List<(string Key, long Size)>> ListSizesAsync(string prefix, CancellationToken ct) => inner.ListSizesAsync(prefix, ct);
        public Task UploadAsync(string file, string key, CancellationToken ct) => inner.UploadAsync(file, key, ct);
        public Task DeleteAsync(string key, CancellationToken ct) => inner.DeleteAsync(key, ct);
        public Task DownloadAsync(string key, string file, CancellationToken ct) { onDownload(key); return inner.DownloadAsync(key, file, ct); }
        public Task<long> SizeAsync(string key, CancellationToken ct) => inner.SizeAsync(key, ct);
        public Task<byte[]> ReadRangeAsync(string key, long offset, int count, CancellationToken ct) => inner.ReadRangeAsync(key, offset, count, ct);
        public void Dispose() => inner.Dispose();
    }

    /// <summary>Nach einer unvollständigen Reparatur fehlen Einträge: Bis zum Ende der Frist lässt sich die Datenbank noch ersetzen, so lange bleiben auch die Dateien am früheren Ort.</summary>
    [Fact]
    public async Task Nach_unvollstaendiger_Reparatur_bleiben_die_Dateien_bis_zum_Ende_der_Frist() => await WithFolder(async (a, b) =>
    {
        var admin = await Admin();
        var kept = OnlyAt(a, "ben", "rep-1.txt");
        var lost = OnlyAt(a, "ben", "rep-2.txt");
        using (Shut("ben")) await Saved(admin, Body(true, b, "ben"));
        var db = _fx.Space("ben").Db;
        var known = KnownOf("ben");
        try
        {
            db.Exec("DELETE FROM files WHERE path = 'rep-2.txt'");
            FileStore.HoldBlobs(db, DbRescue.RepairHold);
            var mirror = NewMirror();
            await mirror.HeldAsync(default);
            Assert.True(db.Blobs.Exists(kept));
            Assert.Single(Config.Current.HeldAccounts);
            Assert.True((await DeleteOld(Assert.Single(Config.Current.FormerTargets))).Kept);
            Assert.True(File.Exists(KeyFile(a, "ben", lost)));

            // Mit einem neueren Stand ersetzt: Der Eintrag ist wieder da, und was auch dieser Stand nicht kennt, wird genau einmal gerettet
            db.Exec("UPDATE files SET blob = $b WHERE path = 'rep-1.txt'", ("$b", lost));
            var text = "nach dem Stand " + Guid.NewGuid();
            UnknownAt(a, "ben", text);
            File.WriteAllText(known, JsonSerializer.Serialize(new[] { kept, lost }));
            await mirror.HeldAsync(default);
            await mirror.HeldAsync(default);
            Assert.True(db.Blobs.Exists(lost));
            Assert.Single(Found("ben"), text);
            Assert.Single(Config.Current.HeldAccounts);

            // Frist vorbei: jetzt wird dort nichts mehr gebraucht
            db.Set("blobs_hold", DateTime.UtcNow.AddMinutes(-1).ToString("o"));
            await mirror.HeldAsync(default);
            Assert.Empty(Config.Current.HeldAccounts);
            Assert.Single(Found("ben"), text);
        }
        finally { db.Set("blobs_hold", null); File.Delete(known); }
    });

    [Fact]
    public async Task Netzfehler_mitten_im_Retten_legt_nichts_doppelt_ab() => await WithFolder(async (a, _) =>
    {
        var known = KnownOf("cleo");
        try
        {
            File.WriteAllText(known, "[]");
            var texts = Enumerable.Range(0, 3).Select(i => $"wacklig {i} {Guid.NewGuid()}").Order().ToList();
            foreach (var t in texts) UnknownAt(a, "cleo", t);
            Hold(a, "cleo");
            var (run, inRun) = (1, 0);
            var mirror = NewMirror();
            mirror.RemoteOverride = new HookedRemote(new S3MirrorTests.FolderRemote(a), _ => { if (++inRun == 2 && run < 3) throw new HttpRequestException("Verbindung getrennt"); });
            for (; run <= 3; run++) { inRun = 0; await mirror.HeldAsync(default); }
            Assert.Equal(texts, Found("cleo").Where(t => t.StartsWith("wacklig")).Order());
            Assert.Empty(Config.Current.HeldAccounts);
        }
        finally { File.Delete(known); }
    });

    [Fact]
    public async Task Umstellen_nennt_auch_Konten_mit_nicht_lesbarer_Datenbank() => await WithFolder(async (a, b) =>
    {
        var admin = await Admin();
        // Dateien eines anderen Kontos liegen nur dort, auch unter der neuen Angabe
        var blob = OnlyAt(a, "dora", "lesbar.txt");
        Directory.CreateDirectory(Path.GetDirectoryName(KeyFile(b, "dora", blob))!);
        File.Copy(KeyFile(a, "dora", blob), KeyFile(b, "dora", blob));
        var db = _fx.Space("ben").Db;
        db.Exec("ALTER TABLE file_versions RENAME TO file_versions_weg");
        try
        {
            await Stopped(admin, Body(true, b), "ben");
            await Saved(admin, Body(true, b, "ben"));
            Assert.Equal(b, Config.Current.StorageFolder);
            Assert.Equal(_fx.Id("ben"), Assert.Single(Config.Current.HeldAccounts).UserId);
        }
        finally { db.Exec("ALTER TABLE file_versions_weg RENAME TO file_versions"); }
    });

    [Fact]
    public async Task Umstellen_fragt_auch_bei_aelteren_Einstellungen_in_Prozent() => await WithFolder(async (a, b) =>
    {
        var admin = await Admin();
        OnlyAt(a, "dora", "prozent.txt");
        Config.Update(s => { s.S3Mirror = false; s.S3MinFreeGb = null; });
        using (Shut("dora"))
        {
            await Stopped(admin, Body(false, b), "dora");
            await Saved(admin, Body(false, b, "dora"));
            Assert.Equal(a, Assert.Single(Config.Current.HeldAccounts).At.Folder);
        }
    });

    [Fact]
    public async Task Neu_eingetragene_Zugangsdaten_gelten_auch_fuer_vorgemerkte_Konten() => await WithFolder(async (_, _) =>
    {
        var admin = await Admin();
        Config.Update(s => { s.StorageTarget = "s3"; s.StorageFolder = null; s.S3Endpoint = "http://test"; s.S3Bucket = "b"; s.S3AccessKey = "k"; });
        Config.SetS3SecretKey("geheim");
        object With(string bucket, string key, string? secret, params string[] confirm) =>
            new { mirror = false, target = "s3", endpoint = "http://test", bucket, prefix = "px", accessKey = key, secretKey = secret, confirmClosed = confirm.Select(_fx.Id).ToArray() };
        using (Shut("dora"))
        {
            await Saved(admin, With("b", "k", "", "dora"));
            Assert.Equal(["dora"], NewMirror().HeldNames().Waiting);
            await Saved(admin, With("b", "k2", "neu"));
            await Saved(admin, With("anderswo", "k2", null));
            var held = Assert.Single(Config.Current.HeldAccounts);
            Assert.Equal(("b", "k2", "neu"), (held.At.Bucket, held.At.AccessKey, Config.Unwrap(held.At.Secret)));
            Assert.Empty(NewMirror().HeldNames().Waiting);
        }
    });

    /// <summary>Solange Dateien eines Kontos noch an einem früheren Ort liegen, ist ein hier fehlendes Original im DMS nicht verloren.</summary>
    [Fact]
    public async Task Original_am_frueheren_Ort_gilt_nicht_als_verloren() => await WithFolder(async (a, b) =>
    {
        var db = _fx.Space("cleo").Db;
        DmOffice.Dms.Dms.Ensure(db);
        var original = UnknownAt(a, "cleo", "Original " + Guid.NewGuid());
        db.Exec("INSERT INTO dms_docs(state, imported, original_name, sha256, original_blob) VALUES('done', 0, 'scan.jpg', $b, $b)", ("$b", original));
        var before = Config.Current;
        var remote = new S3MirrorTests.FolderRemote(b);
        try
        {
            Hold(a, "cleo");
            Config.Update(s => { s.S3Mirror = true; s.StorageFolder = b; s.S3Backup = true; s.FilesBackup = true; s.FilesBackupOwnTarget = true; s.FilesBackupS3Prefix = "fx"; });
            var mirror = NewMirror();
            mirror.RemoteOverride = remote;
            await mirror.PassAsync(remote, default);
            Assert.DoesNotContain(original, DmOffice.Dms.DmsImport.LostOriginals(db));
            var files = new FilesBackup(_fx.Factory.Services.GetRequiredService<Spaces>(), Config, Paths, mirror, NullLogger<FilesBackup>.Instance);
            await files.PassAsync(remote, default);
            Assert.DoesNotContain(original, DmOffice.Dms.DmsImport.LostOriginals(db));
            Assert.NotNull(files.Status.LastError);
            // Ohne früheren Ort ist es wirklich weg
            Config.Update(s => s.HeldAccounts = []);
            await mirror.PassAsync(remote, default);
            Assert.Contains(original, DmOffice.Dms.DmsImport.LostOriginals(db));
        }
        finally
        {
            Config.Update(s => { s.S3Backup = before.S3Backup; s.FilesBackup = before.FilesBackup; s.FilesBackupOwnTarget = before.FilesBackupOwnTarget; s.FilesBackupS3Prefix = before.FilesBackupS3Prefix; });
            db.Exec("DELETE FROM dms_docs WHERE original_blob = $b", ("$b", original));
            DmOffice.Dms.DmsImport.MarkLost(db, []);
        }
    });

    /// <summary>Ein beschädigter Inhalt am früheren Ort: nicht in jedem Durchgang neu laden, richtig benennen, und der Admin kann darauf verzichten, sobald die Datenbank offen ist.</summary>
    [Fact]
    public async Task Auf_beschaedigte_Inhalte_am_frueheren_Ort_laesst_sich_verzichten() => await WithFolder(async (a, b) =>
    {
        var admin = await Admin();
        // Der Dienst des Servers zeigt den Stand, also läuft auch das Holen über ihn
        var mirror = _fx.Factory.Services.GetRequiredService<S3Mirror>();
        var good = OnlyAt(a, "dora", "ganz.txt");
        var bad = OnlyAt(a, "dora", "kaputt.txt");
        var bytes = File.ReadAllBytes(KeyFile(a, "dora", bad));
        bytes[^1] ^= 1;
        File.WriteAllBytes(KeyFile(a, "dora", bad), bytes);
        var downloads = 0;
        async Task<HttpResponseMessage> GiveUp(int count) => await admin.PostAsJsonAsync($"/api/admin/storage/held/{_fx.Id("dora")}/give-up", new { count });
        try
        {
            using (Shut("dora"))
            {
                await Saved(admin, Body(false, a, "dora"));
                await mirror.HeldAsync(default);
                // Datenbank zu: Niemand weiß, was fehlt
                Assert.Equal(HttpStatusCode.Conflict, (await GiveUp(99)).StatusCode);
            }
            mirror.RemoteOverride = new HookedRemote(new S3MirrorTests.FolderRemote(a), key => { if (key.EndsWith(bad)) downloads++; });
            for (var i = 0; i < 4; i++) await mirror.HeldAsync(default);
            Assert.Equal(1, downloads);
            Assert.True(_fx.Space("dora").Db.Blobs.Exists(good));
            Assert.Single(Config.Current.HeldAccounts);
            var held = JsonDocument.Parse(await admin.GetStringAsync("/api/admin/storage")).RootElement.GetProperty("held");
            Assert.Equal("dora", held.GetProperty("open")[0].GetString());
            var stuck = held.GetProperty("stuck")[0];
            Assert.Equal((_fx.Id("dora"), 1, true), (stuck.GetProperty("id").GetString(), stuck.GetProperty("count").GetInt32(), stuck.GetProperty("damaged").GetBoolean()));

            // Bestätigt ist nur die angezeigte Zahl
            Assert.Equal(HttpStatusCode.Conflict, (await GiveUp(0)).StatusCode);
            Assert.Single(Config.Current.HeldAccounts);
            Assert.Equal(HttpStatusCode.OK, (await GiveUp(1)).StatusCode);
            Assert.Empty(Config.Current.HeldAccounts);
        }
        finally { mirror.RemoteOverride = null; }
    });

    [Fact]
    public async Task Retten_ohne_Platz_im_Kontingent_wartet_und_geht_mit_mehr_Platz_weiter() => await WithFolder(async (a, b) =>
    {
        var db = _fx.Space("cleo").Db;
        var known = KnownOf("cleo");
        var downloads = 0;
        try
        {
            File.WriteAllText(known, "[]");
            var text = "kein Platz " + Guid.NewGuid();
            UnknownAt(a, "cleo", text);
            Hold(a, "cleo");
            var mirror = NewMirror();
            mirror.RemoteOverride = new HookedRemote(new S3MirrorTests.FolderRemote(a), _ => downloads++);
            FileStore.QuotaFor[db.UserId] = () => 1;
            for (var i = 0; i < 3; i++) await mirror.HeldAsync(default);
            Assert.Equal(1, downloads);
            Assert.Equal((1, true), mirror.HeldNames().Stuck.Select(x => (x.Count, x.Damaged)).Single());
            FileStore.QuotaFor[db.UserId] = () => 1_000_000_000;
            await mirror.HeldAsync(default);
            Assert.Contains(text, Found("cleo"));
            Assert.Empty(Config.Current.HeldAccounts);
        }
        finally { FileStore.QuotaFor.TryRemove(db.UserId, out _); File.Delete(known); }
    });

    /// <summary>Viel zu holen: Nach der Zeitgrenze kommt der Abgleich dran, der nächste Durchgang setzt fort und legt nichts doppelt ab.</summary>
    [Fact]
    public async Task Holen_vom_frueheren_Ort_hoert_nach_der_Zeitgrenze_auf_und_setzt_fort() => await WithFolder(async (a, b) =>
    {
        var known = KnownOf("cleo");
        try
        {
            File.WriteAllText(known, "[]");
            var blobs = Enumerable.Range(0, 2).Select(i => OnlyAt(a, "cleo", $"zeit-{i}.txt")).ToList();
            var texts = Enumerable.Range(0, 2).Select(i => $"zeitgrenze {i} {Guid.NewGuid()}").Order().ToList();
            foreach (var t in texts) UnknownAt(a, "cleo", t);
            Hold(a, "cleo");
            var downloads = 0;
            var mirror = NewMirror();
            // Jeder Inhalt braucht länger als die Zeitgrenze: höchstens einer je Durchgang
            mirror.RemoteOverride = new HookedRemote(new S3MirrorTests.FolderRemote(a), _ => { downloads++; Thread.Sleep(1100); });
            await mirror.HeldAsync(default, TimeSpan.Zero);
            Assert.Equal(0, downloads);
            for (var run = 0; run < 30 && Config.Current.HeldAccounts.Count > 0; run++)
            {
                var before = downloads;
                await mirror.HeldAsync(default, TimeSpan.FromSeconds(1));
                Assert.InRange(downloads - before, 0, 1);
                Assert.Empty(mirror.HeldNames().Stuck);
            }
            Assert.Equal(4, downloads);
            Assert.All(blobs, x => Assert.True(_fx.Space("cleo").Db.Blobs.Exists(x)));
            Assert.Equal(texts, Found("cleo").Where(t => t.StartsWith("zeitgrenze")).Order());
            Assert.Empty(Config.Current.HeldAccounts);
        }
        finally { File.Delete(known); }
    });

    [Fact]
    public async Task Falsch_eingetragene_Zugangsdaten_verdraengen_keine_die_funktionieren() => await WithFolder(async (a, _) =>
    {
        var mirror = NewMirror();
        mirror.FormerRemoteOverride = f => Config.Unwrap(f.Secret) is "alt" or "neu" ? new S3MirrorTests.FolderRemote(a) : throw new HttpRequestException("403");
        FormerTarget At(string secret)
        {
            Config.SetS3SecretKey(secret);
            return new() { Target = "s3", Endpoint = "http://test", Bucket = "b", Prefix = "px", AccessKey = "k", Secret = Config.Current.S3SecretKey };
        }
        string? Held() => Config.Unwrap(Assert.Single(Config.Current.HeldAccounts).At.Secret);
        var old = At("alt");
        Config.Update(s => HeldAccounts.Add(s, [new(_fx.Id("dora"), "dora")], old));
        await mirror.RenewHeldAsync(At("falsch"));
        Assert.Equal("alt", Held());
        await mirror.RenewHeldAsync(At("neu"));
        Assert.Equal("neu", Held());
        // Ein anderer Ort ändert nichts
        var other = At("alt");
        other.Bucket = "anderswo";
        await mirror.RenewHeldAsync(other);
        Assert.Equal("neu", Held());
    });
}
