using DmOffice.Core;
using Microsoft.Data.Sqlite;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;

namespace DmOffice.Tests;

/// <summary>Hilfe für eine beschädigte Datenbank: nur diese eine reparieren oder aus einem Core-Stand ersetzen - alle anderen bleiben.</summary>
[Collection("server")]
public class DbRescueTests : IClassFixture<ChatFixture>
{
    private readonly ChatFixture _fx;
    public DbRescueTests(ChatFixture fx) => _fx = fx;

    [Fact]
    public void Uebernimmt_Aufbau_Zeilen_Indizes_und_Version()
    {
        var dir = Directory.CreateTempSubdirectory("dmdbr").FullName;
        try
        {
            var from = new SqliteConnectionStringBuilder { DataSource = Path.Combine(dir, "a.db"), Pooling = false }.ToString();
            var to = new SqliteConnectionStringBuilder { DataSource = Path.Combine(dir, "b.db"), Pooling = false }.ToString();
            using (var c = new SqliteConnection(from))
            {
                c.Open();
                UserDb.Exec(c, "CREATE TABLE t(id INTEGER PRIMARY KEY, name TEXT, data BLOB); CREATE INDEX t_name ON t(name); PRAGMA user_version=42;");
                for (var i = 0; i < 50; i++) UserDb.Exec(c, "INSERT INTO t(name, data) VALUES($n, $d)", ("$n", "Zeile " + i), ("$d", new byte[] { (byte)i }));
            }
            var (tables, incomplete, rows) = DbRescue.Copy(from, to);
            Assert.Equal((1, 0, 50L), (tables, incomplete, rows));
            using var check = new SqliteConnection(to);
            check.Open();
            Assert.Equal(42L, new SqliteCommand("PRAGMA user_version", check).ExecuteScalar());
            Assert.Equal(50L, new SqliteCommand("SELECT COUNT(*) FROM t", check).ExecuteScalar());
            Assert.Equal(1L, new SqliteCommand("SELECT COUNT(*) FROM sqlite_master WHERE type = 'index' AND name = 't_name'", check).ExecuteScalar());
        }
        finally { SqliteConnection.ClearAllPools(); Directory.Delete(dir, recursive: true); }
    }

    [Fact]
    public async Task Reparieren_und_aus_Sicherung_ersetzen_nur_fuer_diese_Person()
    {
        var services = _fx.Factory.Services;
        var config = services.GetRequiredService<ServerConfig>();
        var rescue = services.GetRequiredService<DbRescue>();
        var paths = services.GetRequiredService<DataPaths>();
        var ben = _fx.Space("ben");
        var dora = _fx.Space("dora");
        var stamp = Guid.NewGuid().ToString("N")[..8];
        DmOffice.Dav.FileStore.Put(ben.Db, $"vorher-{stamp}.txt", System.Text.Encoding.UTF8.GetBytes("vorher " + stamp), "text/plain");
        var core = Directory.CreateTempSubdirectory("dmdbc").FullName;
        var before = config.Current;
        try
        {
            // Reparieren: alles bleibt, die alte Datei liegt daneben
            var repaired = await rescue.RepairAsync("user:" + ben.User.Id, CancellationToken.None);
            Assert.True(repaired.Ok, repaired.Message);
            Assert.Equal(0, repaired.TablesIncomplete);
            ben = _fx.Space("ben");
            Assert.NotNull(DmOffice.Dav.FileStore.Get(ben.Db, $"vorher-{stamp}.txt"));
            Assert.Contains(Directory.EnumerateFiles(Path.GetDirectoryName(paths.UserDb(ben.User.Id))!), f => f.Contains(".beschaedigt-"));

            // Core-Stand in einen Ordner, danach kommt eine Datei dazu - bei Ben und bei Dora
            config.Update(s => { s.BackupOwnTarget = true; s.BackupTarget = "folder"; s.BackupFolder = core; s.BackupS3Prefix = null; });
            var backup = new S3Backup(paths, services.GetRequiredService<Vault>(), services.GetRequiredService<UserStore>(), config, services, NullLogger<S3Backup>.Instance);
            await backup.RunAsync(S3Backup.RemoteOf(config), CancellationToken.None);
            Assert.Null(backup.Status.LastError);
            DmOffice.Dav.FileStore.Put(ben.Db, $"nachher-{stamp}.txt", System.Text.Encoding.UTF8.GetBytes("nachher " + stamp), "text/plain");
            DmOffice.Dav.FileStore.Put(dora.Db, $"dora-{stamp}.txt", System.Text.Encoding.UTF8.GetBytes("dora " + stamp), "text/plain");

            // Viele spätere Inhalte: Nach dem Retten hält die Bremse gegen massenhaft Verwaistes sie nicht für fehlende Einträge
            for (var i = 0; i < DmOffice.Dav.FileStore.MassOrphans + 5; i++)
                DmOffice.Dav.FileStore.Put(ben.Db, $"nachher-{stamp}-{i}.txt", System.Text.Encoding.UTF8.GetBytes($"nachher {i} {stamp}"), "text/plain");
            var later = S3Mirror.Referenced(ben.Db);

            var stands = await rescue.StandsAsync(CancellationToken.None);
            Assert.NotNull(stands);
            var replaced = await rescue.ReplaceAsync("user:" + ben.User.Id, stands![0].Name, CancellationToken.None);
            Assert.True(replaced.Ok, replaced.Message);

            ben = _fx.Space("ben");
            Assert.NotNull(DmOffice.Dav.FileStore.Get(ben.Db, $"vorher-{stamp}.txt"));
            Assert.Null(DmOffice.Dav.FileStore.Get(ben.Db, $"nachher-{stamp}.txt"));
            // Die spätere Datei ist nicht verloren: ohne Namen im Ordner für Gerettetes
            Assert.True(replaced.Rescued >= DmOffice.Dav.FileStore.MassOrphans + 6);
            // Die Inhalte selbst bleiben für die Frist liegen: Ein neuerer Stand zeigt noch darauf
            var needed = S3Mirror.Referenced(ben.Db);
            var originals = later.Where(id => !needed.Contains(id)).ToList();
            Assert.True(originals.Count >= DmOffice.Dav.FileStore.MassOrphans + 6);
            Assert.All(originals, id => Assert.True(ben.Db.Blobs.Exists(id)));
            foreach (var (id, _) in ben.Db.Blobs.List()) File.SetLastWriteTimeUtc(ben.Db.Blobs.PathOf(id), DateTime.UtcNow.AddDays(-2));
            DmOffice.Dav.FileStore.SweepBlobs(ben.Db, TimeSpan.FromHours(1));
            Assert.All(originals, id => Assert.True(ben.Db.Blobs.Exists(id)));
            Assert.True(DmOffice.Dav.FileStore.BlobsHeldUntil(ben.Db) > DateTime.UtcNow + DbRescue.RepairHold - TimeSpan.FromHours(1));
            // Ohne Frist hielte die Bremse sie trotzdem nicht für fehlende Einträge: kein Aufschub, kein Hinweis, normal gelöscht
            ben.Db.Set("blobs_hold", null);
            var warnings = SystemLog.All().Count(e => e.Message.Contains("haben keinen Eintrag in der Datenbank"));
            DmOffice.Dav.FileStore.SweepBlobs(ben.Db, TimeSpan.FromHours(1));
            Assert.False(DmOffice.Dav.FileStore.BlobsHeld(ben.Db));
            Assert.Equal(warnings, SystemLog.All().Count(e => e.Message.Contains("haben keinen Eintrag in der Datenbank")));
            Assert.All(originals, id => Assert.False(ben.Db.Blobs.Exists(id)));
            var found = ben.Db.Query("SELECT path FROM files WHERE path LIKE $p", r => r.GetString(0), ("$p", S3Mirror.RescueFolder + "/%"));
            Assert.Contains(found, p => DmOffice.Dav.FileStore.Get(ben.Db, p) is { } f && System.Text.Encoding.UTF8.GetString(ReadAll(ben.Db, p)) == "nachher " + stamp);
            // Dora bleibt, wie sie ist
            Assert.NotNull(DmOffice.Dav.FileStore.Get(_fx.Space("dora").Db, $"dora-{stamp}.txt"));

            // Unbekannter Stand: klare Meldung, nichts geändert
            var wrong = await rescue.ReplaceAsync("user:" + ben.User.Id, "gibt-es-nicht", CancellationToken.None);
            Assert.False(wrong.Ok);
            Assert.NotNull(DmOffice.Dav.FileStore.Get(_fx.Space("ben").Db, $"vorher-{stamp}.txt"));
        }
        finally
        {
            config.Update(s => { s.BackupOwnTarget = before.BackupOwnTarget; s.BackupTarget = before.BackupTarget; s.BackupFolder = before.BackupFolder; s.BackupS3Prefix = before.BackupS3Prefix; });
            try { Directory.Delete(core, recursive: true); } catch (IOException) { }
        }
    }

    /// <summary>Zu alten Stand gewählt, dann mit dem neueren noch einmal ersetzt: Die Dateien sind mit Namen wieder da. Der Storage Extender
    /// legt hier schon Gerettetes nicht noch einmal ab.</summary>
    [Fact]
    public async Task Zweites_Ersetzen_mit_neuerem_Stand_bringt_die_Dateien_zurueck()
    {
        var services = _fx.Factory.Services;
        var config = services.GetRequiredService<ServerConfig>();
        var rescue = services.GetRequiredService<DbRescue>();
        var paths = services.GetRequiredService<DataPaths>();
        var user = _fx.Space("cleo").User;
        var stamp = Guid.NewGuid().ToString("N")[..8];
        var text = $"zwischen {stamp}.txt";
        var image = $"zwischen {stamp}.webp";
        // Ein Bild in der Größe der Vorschaubilder: Das Retten hält es für eines
        byte[] webp;
        using (var bmp = new SkiaSharp.SKBitmap(DmOffice.Dav.Thumbs.Large, 40))
        using (var data = bmp.Encode(SkiaSharp.SKEncodedImageFormat.Webp, 80)) webp = data.ToArray();
        var core = Directory.CreateTempSubdirectory("dmdbz").FullName;
        var known = Path.Combine(paths.Root, S3Mirror.KnownFolder);
        var before = config.Current;
        string BlobOf(string p) => _fx.Space("cleo").Db.Query("SELECT blob FROM files WHERE path = $p", r => r.GetString(0), ("$p", p)).Single();
        int Found() => _fx.Space("cleo").Db.Query("SELECT path FROM files WHERE path LIKE $p AND is_dir = 0", r => r.GetString(0), ("$p", S3Mirror.RescueFolder + "/%"))
            .Count(p => System.Text.Encoding.UTF8.GetString(ReadAll(_fx.Space("cleo").Db, p)) == text);
        try
        {
            config.Update(s => { s.BackupOwnTarget = true; s.BackupTarget = "folder"; s.BackupFolder = core; s.BackupS3Prefix = null; });
            var backup = new S3Backup(paths, services.GetRequiredService<Vault>(), services.GetRequiredService<UserStore>(), config, services, NullLogger<S3Backup>.Instance);
            await backup.RunAsync(S3Backup.RemoteOf(config), CancellationToken.None);
            DmOffice.Dav.FileStore.Put(_fx.Space("cleo").Db, text, System.Text.Encoding.UTF8.GetBytes(text), "text/plain");
            DmOffice.Dav.FileStore.Put(_fx.Space("cleo").Db, image, webp, "image/webp");
            await Task.Delay(1100);   // Stände heißen nach der Sekunde
            await backup.RunAsync(S3Backup.RemoteOf(config), CancellationToken.None);
            Assert.Null(backup.Status.LastError);
            var stands = await rescue.StandsAsync(CancellationToken.None);
            Assert.Equal(2, stands!.Count);
            string[] blobs = [BlobOf(text), BlobOf(image)];

            config.Update(s => { s.S3Mirror = true; s.S3Mode = S3Mirror.ModeMirror; });
            // Zweimal mit dem alten Stand: Gerettetes gibt es danach trotzdem nur einmal
            for (var i = 0; i < 2; i++)
            {
                var old = await rescue.ReplaceAsync("user:" + user.Id, stands[1].Name, CancellationToken.None);
                Assert.True(old.Ok, old.Message);
                Assert.Null(DmOffice.Dav.FileStore.Get(_fx.Space("cleo").Db, text));
                Assert.Equal(1, Found());
                Assert.All(blobs, b => Assert.True(_fx.Space("cleo").Db.Blobs.Exists(b)));
                var list = System.Text.Json.JsonSerializer.Deserialize<List<string>>(File.ReadAllText(Path.Combine(known, user.Id + ".json")))!;
                Assert.Superset(blobs.ToHashSet(), list.ToHashSet());
            }

            var newer = await rescue.ReplaceAsync("user:" + user.Id, stands[0].Name, CancellationToken.None);
            Assert.True(newer.Ok, newer.Message);
            Assert.Equal(text, System.Text.Encoding.UTF8.GetString(ReadAll(_fx.Space("cleo").Db, text)));
            Assert.Equal(webp, ReadAll(_fx.Space("cleo").Db, image));
            // Mit Namen vorhanden: nicht noch einmal ohne Namen
            Assert.Equal(0, Found());
        }
        finally
        {
            config.Update(s => { s.BackupOwnTarget = before.BackupOwnTarget; s.BackupTarget = before.BackupTarget; s.BackupFolder = before.BackupFolder; s.BackupS3Prefix = before.BackupS3Prefix; s.S3Mirror = before.S3Mirror; s.S3Mode = before.S3Mode; });
            if (Directory.Exists(known)) Directory.Delete(known, recursive: true);
            try { Directory.Delete(core, recursive: true); } catch (IOException) { }
        }
    }

    /// <summary>Kein Platz für die geretteten Kopien: anhalten, die Zahl samt Frist nennen und ins Systemprotokoll schreiben, die Originale bleiben.
    /// Mit mehr Platz holt ein weiteres Ersetzen das Retten nach.</summary>
    [Fact]
    public async Task Ohne_Platz_kopiert_das_Retten_nichts_und_nennt_die_Zahl()
    {
        var services = _fx.Factory.Services;
        var config = services.GetRequiredService<ServerConfig>();
        var rescue = services.GetRequiredService<DbRescue>();
        var paths = services.GetRequiredService<DataPaths>();
        var user = _fx.Space("dora").User;
        var stamp = Guid.NewGuid().ToString("N")[..8];
        var core = Directory.CreateTempSubdirectory("dmdbp").FullName;
        var known = Path.Combine(paths.Root, S3Mirror.KnownFolder);
        var before = config.Current;
        int Found() => _fx.Space("dora").Db.Query("SELECT path FROM files WHERE path LIKE $p AND is_dir = 0", r => r.GetString(0), ("$p", S3Mirror.RescueFolder + "/%"))
            .Count(p => System.Text.Encoding.UTF8.GetString(ReadAll(_fx.Space("dora").Db, p)).EndsWith(stamp));
        const long gb = 1024L * 1024 * 1024;
        try
        {
            config.Update(s => { s.BackupOwnTarget = true; s.BackupTarget = "folder"; s.BackupFolder = core; s.BackupS3Prefix = null; });
            var backup = new S3Backup(paths, services.GetRequiredService<Vault>(), services.GetRequiredService<UserStore>(), config, services, NullLogger<S3Backup>.Instance);
            await backup.RunAsync(S3Backup.RemoteOf(config), CancellationToken.None);
            Assert.Null(backup.Status.LastError);
            var earlier = _fx.Space("dora").Db.Blobs.List().Select(b => b.Id).ToHashSet();
            for (var i = 0; i < 3; i++) DmOffice.Dav.FileStore.Put(_fx.Space("dora").Db, $"platz-{stamp}-{i}.txt", System.Text.Encoding.UTF8.GetBytes($"{i} {stamp}"), "text/plain");
            var originals = _fx.Space("dora").Db.Blobs.List().Select(b => b.Id).Where(id => !earlier.Contains(id)).ToList();
            Assert.Equal(3, originals.Count);
            var stand = (await rescue.StandsAsync(CancellationToken.None))![0].Name;

            S3Mirror.VolumeOverride = _ => (1000 * gb, 5 * gb);
            var full = await rescue.ReplaceAsync("user:" + user.Id, stand, CancellationToken.None);
            Assert.True(full.Ok, full.Message);
            Assert.Equal(0, Found());
            Assert.True(full.Left >= 3);
            Assert.Contains($"nicht retten ließen: {full.Left}.", full.Message);
            Assert.Contains("30 Tage", full.Message);
            Assert.Contains(SystemLog.All(), e => e.Message.Contains($"{full.Left} Dateiinhalte ließen sich nach dem Ersetzen"));
            Assert.All(originals, id => Assert.True(_fx.Space("dora").Db.Blobs.Exists(id)));

            S3Mirror.VolumeOverride = _ => (1000 * gb, 500 * gb);
            var again = await rescue.ReplaceAsync("user:" + user.Id, stand, CancellationToken.None);
            Assert.True(again.Ok, again.Message);
            Assert.Equal((3, 0), (Found(), again.Left));

            // Ein Fehler nach dem Tauschen: Die Datenbank ist ersetzt, das steht auch da
            if (Directory.Exists(known)) Directory.Delete(known, recursive: true);
            File.WriteAllText(known, "");
            config.Update(s => { s.S3Mirror = true; s.S3Mode = S3Mirror.ModeMirror; });
            DmOffice.Dav.FileStore.Put(_fx.Space("dora").Db, $"fehler-{stamp}.txt", System.Text.Encoding.UTF8.GetBytes("Fehler " + stamp), "text/plain");
            var broken = await rescue.ReplaceAsync("user:" + user.Id, stand, CancellationToken.None);
            Assert.True(broken.Ok, broken.Message);
            Assert.Null(DmOffice.Dav.FileStore.Get(_fx.Space("dora").Db, $"fehler-{stamp}.txt"));
            Assert.Contains("unvollständig", broken.Message);
        }
        finally
        {
            S3Mirror.VolumeOverride = null;
            config.Update(s => { s.BackupOwnTarget = before.BackupOwnTarget; s.BackupTarget = before.BackupTarget; s.BackupFolder = before.BackupFolder; s.BackupS3Prefix = before.BackupS3Prefix; s.S3Mirror = before.S3Mirror; s.S3Mode = before.S3Mode; });
            if (File.Exists(known)) File.Delete(known);
            try { Directory.Delete(core, recursive: true); } catch (IOException) { }
        }
    }

    // ---------------- Gleichzeitige Zugriffe ----------------

    /// <summary>Während der Reparatur speichert jemand weiter: Jede Änderung, die der Server angenommen hat, steht danach in der Datenbank.</summary>
    [Fact]
    public async Task Reparieren_verliert_keine_angenommene_Aenderung()
    {
        var rescue = _fx.Factory.Services.GetRequiredService<DbRescue>();
        var user = _fx.Space("ben").User;
        var stamp = Guid.NewGuid().ToString("N")[..8];
        // Eine große Tabelle hinter kv: Während sie kopiert wird, ist kv schon gelesen
        _fx.Space("ben").Db.Exec("CREATE TABLE zz_gross(id INTEGER PRIMARY KEY, x TEXT)");
        _fx.Space("ben").Db.Exec("WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<200000) INSERT INTO zz_gross(x) SELECT hex(randomblob(20)) FROM n");
        var accepted = new List<string>();
        using var stop = new CancellationTokenSource();
        var writer = Task.Run(() =>
        {
            for (var i = 0; !stop.IsCancellationRequested; i++)
            {
                try { _fx.Space("ben").Db.Set($"test.{stamp}.{i}", "x"); accepted.Add($"test.{stamp}.{i}"); }
                catch (UpdatePendingException) { Thread.Sleep(5); }
            }
        });
        try
        {
            await Task.Delay(200);
            var r = await Task.Run(() => rescue.RepairAsync("user:" + user.Id, CancellationToken.None));
            await Task.Delay(200);
            stop.Cancel();
            await writer;
            Assert.True(r.Ok, r.Message);
            var db = _fx.Space("ben").Db;
            Assert.NotEmpty(accepted);
            Assert.DoesNotContain(accepted, k => db.Get(k) == null);
        }
        finally
        {
            stop.Cancel();
            _fx.Space("ben").Db.Exec("DROP TABLE zz_gross; DELETE FROM kv WHERE key LIKE 'test.%'");
        }
    }

    /// <summary>Eine offene Schreibtransaktion wird abgewartet und geht mit. Wird die Datenbank nicht frei, ändert der Eingriff nichts.</summary>
    [Fact]
    public async Task Reparieren_wartet_auf_offene_Verbindungen()
    {
        var rescue = _fx.Factory.Services.GetRequiredService<DbRescue>();
        var paths = _fx.Factory.Services.GetRequiredService<DataPaths>();
        var space = _fx.Space("cleo");
        var key = "test." + Guid.NewGuid().ToString("N")[..8];
        int Copies() => Directory.EnumerateFiles(Path.GetDirectoryName(paths.UserDb(space.User.Id))!, space.User.Id + ".db.beschaedigt-*").Count();
        var before = Copies();
        var patience = DbRescue.DoorPatience;
        using (var w = space.Db.BeginWrite())
        {
            UserDb.Exec(w.Conn, "INSERT INTO kv(key,value) VALUES($k,'x')", ("$k", key));
            DbRescue.DoorPatience = TimeSpan.FromMilliseconds(300);
            try
            {
                var busy = await rescue.RepairAsync("user:" + space.User.Id, CancellationToken.None);
                Assert.False(busy.Ok);
                Assert.Contains("in Benutzung", busy.Message);
                Assert.Equal(before, Copies());
            }
            finally { DbRescue.DoorPatience = patience; }
            var repair = Task.Run(() => rescue.RepairAsync("user:" + space.User.Id, CancellationToken.None));
            await Task.Delay(500);
            Assert.False(repair.IsCompleted);
            w.Commit();
            w.Dispose();
            var r = await repair;
            Assert.True(r.Ok, r.Message);
        }
        Assert.Equal("x", _fx.Space("cleo").Db.Get(key));
        _fx.Space("cleo").Db.Set(key, null);
    }

    /// <summary>Lässt sich die neue Datei nicht einsetzen, liegt die bisherige samt Journal wieder an ihrem Platz.</summary>
    [Fact]
    public void Gescheitertes_Tauschen_laesst_die_Datenbank_an_ihrem_Platz()
    {
        var dir = Directory.CreateTempSubdirectory("dmdbx").FullName;
        try
        {
            var path = Path.Combine(dir, "a.db");
            File.WriteAllText(path, "alt");
            File.WriteAllText(path + "-wal", "journal");
            Assert.ThrowsAny<IOException>(() => DbRescue.Exchange(path, path + ".fehlt", path + ".kopie"));
            Assert.Equal(("alt", "journal"), (File.ReadAllText(path), File.ReadAllText(path + "-wal")));

            File.WriteAllText(path + ".neu", "neu");
            DbRescue.Exchange(path, path + ".neu", path + ".kopie2");
            Assert.Equal(("neu", "alt", "journal"), (File.ReadAllText(path), File.ReadAllText(path + ".kopie2"), File.ReadAllText(path + ".kopie2-wal")));
            Assert.False(File.Exists(path + "-wal"));
        }
        finally { Directory.Delete(dir, recursive: true); }
    }

    /// <summary>Wer schon eine Verbindung hat und eine zweite braucht, kommt trotz wartendem Eingriff zum Ende. Eine beschädigte Datei
    /// hinterlässt beim gescheiterten Öffnen keine gezählte Verbindung.</summary>
    [Fact]
    public async Task Die_Tuer_laesst_verschachtelte_Zugriffe_zu_Ende_kommen()
    {
        var dir = Directory.CreateTempSubdirectory("dmdbt").FullName;
        try
        {
            var file = Path.Combine(dir, "a.db");
            var cs = new SqliteConnectionStringBuilder { DataSource = file, Pooling = false }.ToString();
            var door = DbDoor.Of(file);
            Task<IDisposable?> closing;
            using (var outer = UserDb.Open(cs, door, "PRAGMA busy_timeout=1000"))
            {
                closing = Task.Run(() => door.Close(TimeSpan.FromSeconds(30), longer: true));
                await Task.Delay(300);
                using var inner = await Task.Run(() => UserDb.Open(cs, door, "PRAGMA busy_timeout=1000"));
            }
            using (var closed = await closing)
            {
                Assert.NotNull(closed);
                Assert.Throws<UpdatePendingException>(() => UserDb.Open(cs, door, "PRAGMA busy_timeout=1000"));
            }
            UserDb.Open(cs, door, "PRAGMA busy_timeout=1000").Dispose();

            var broken = Path.Combine(dir, "b.db");
            File.WriteAllText(broken, new string('x', 8192));
            Assert.Throws<SqliteException>(() => UserDb.Open(new SqliteConnectionStringBuilder { DataSource = broken, Pooling = false }.ToString(), DbDoor.Of(broken), "PRAGMA journal_mode=WAL"));
            using var free = DbDoor.Of(broken).Close(TimeSpan.Zero, longer: false);
            Assert.NotNull(free);
        }
        finally { SqliteConnection.ClearAllPools(); Directory.Delete(dir, recursive: true); }
    }

    /// <summary>Der Server endet mitten im Retten nach dem Ersetzen: Bis es nachgeholt ist, löscht das Aufräumen nichts, auch nicht nach
    /// Ablauf der Frist. Danach liegt die Datei im Ordner für Gerettetes, und das Aufräumen läuft wieder.</summary>
    [Fact]
    public async Task Unterbrochenes_Retten_wird_fortgesetzt_und_haelt_bis_dahin_alle_Inhalte()
    {
        var rescue = _fx.Factory.Services.GetRequiredService<DbRescue>();
        var space = _fx.Space("ben");
        var db = space.Db;
        var text = "unterbrochen " + Guid.NewGuid().ToString("N");
        var lost = db.Blobs.Write(System.Text.Encoding.UTF8.GetBytes(text)).Id!;
        File.SetLastWriteTimeUtc(db.Blobs.PathOf(lost), DateTime.UtcNow.AddDays(-40));
        // So hinterlässt das Ersetzen die Datenbank, wenn danach nichts mehr läuft - die Frist ist inzwischen vorbei
        using (var conn = db.Open()) DmOffice.Dav.FileStore.BeginRescue(conn);
        db.Set("blobs_hold", DateTime.UtcNow.AddDays(-1).ToString("o"));
        DmOffice.Dav.FileStore.SweepBlobs(db, TimeSpan.FromHours(1));
        Assert.True(db.Blobs.Exists(lost));
        Assert.True(DmOffice.Dav.FileStore.BlobsHeld(db));   // gilt auch für Storage Extender und Files-Backup

        // Nach dem Ersetzen entstanden, etwa der Teil eines laufenden Uploads: kein Fund
        var later = db.Blobs.Write(System.Text.Encoding.UTF8.GetBytes("später " + text)).Id!;
        File.SetLastWriteTimeUtc(db.Blobs.PathOf(later), DateTime.UtcNow.AddMinutes(5));

        // Inzwischen endgültig gelöscht: Der Inhalt liegt nur noch wegen der Frist da
        var gone = db.Blobs.Write(System.Text.Encoding.UTF8.GetBytes("gelöscht " + text)).Id!;
        File.SetLastWriteTimeUtc(db.Blobs.PathOf(gone), DateTime.UtcNow.AddDays(-40));
        db.Exec("INSERT INTO blob_gone(id) VALUES($i)", ("$i", gone));

        await rescue.ResumeRescueAsync(space, CancellationToken.None);
        var found = db.Query("SELECT path FROM files WHERE path LIKE $p AND is_dir = 0", r => r.GetString(0), ("$p", S3Mirror.RescueFolder + "/%"))
            .Select(p => System.Text.Encoding.UTF8.GetString(ReadAll(db, p))).ToList();
        Assert.Single(found, text);
        Assert.DoesNotContain("später " + text, found);
        Assert.DoesNotContain("gelöscht " + text, found);
        Assert.False(DmOffice.Dav.FileStore.BlobsHeld(db));
        DmOffice.Dav.FileStore.SweepBlobs(db, TimeSpan.FromHours(1));
        Assert.False(db.Blobs.Exists(lost));
        db.Blobs.Delete(later);
    }

    /// <summary>Prüfung vor dem Wiederherstellen: Schon beim Sichern verlorene Originale des DMS stehen nicht als fehlend da.</summary>
    [Fact]
    public async Task Verlorene_Originale_zaehlen_vor_dem_Wiederherstellen_nicht_als_fehlend()
    {
        var services = _fx.Factory.Services;
        var config = services.GetRequiredService<ServerConfig>();
        var paths = services.GetRequiredService<DataPaths>();
        var db = _fx.Space("cleo").Db;
        DmOffice.Dms.Dms.Ensure(db);
        var lost = Enumerable.Range(0, 2).Select(_ => db.Blobs.Write(Guid.NewGuid().ToByteArray()).Id!).ToList();
        foreach (var id in lost)
        {
            db.Exec("INSERT INTO dms_docs(state, imported, original_name, sha256, original_blob) VALUES('done', 0, 'scan.jpg', $b, $b)", ("$b", id));
            db.Blobs.Delete(id);
        }
        DmOffice.Dms.DmsImport.MarkLost(db, [lost[0]], add: true);
        var core = Directory.CreateTempSubdirectory("dmdbl").FullName;
        var before = config.Current;
        try
        {
            config.Update(s => { s.BackupOwnTarget = true; s.BackupTarget = "folder"; s.BackupFolder = core; s.BackupS3Prefix = null; });
            var backup = new S3Backup(paths, services.GetRequiredService<Vault>(), services.GetRequiredService<UserStore>(), config, services, NullLogger<S3Backup>.Instance);
            await backup.RunAsync(S3Backup.RemoteOf(config), CancellationToken.None);
            var file = Directory.EnumerateFiles(core, "*", SearchOption.AllDirectories).Single(f => f.EndsWith(".dmb"));
            var key = Environment.GetEnvironmentVariable("DMOFFICE_MASTER_KEY");
            using var reader = StandReader.Open(file, key, string.IsNullOrWhiteSpace(key) ? Path.Combine(paths.Root, "master.key") : null);
            // Kein Ziel für Dateiinhalte: alles fehlt - bis auf das, was schon vorher verloren war
            var all = services.GetRequiredService<Spaces>().Owners().Sum(s => S3Mirror.Referenced(s.Db).Count);
            Assert.Equal((all - 1L, all - 1L), await RestoreCheck.CountAsync(reader, CancellationToken.None));
        }
        finally
        {
            config.Update(s => { s.BackupOwnTarget = before.BackupOwnTarget; s.BackupTarget = before.BackupTarget; s.BackupFolder = before.BackupFolder; s.BackupS3Prefix = before.BackupS3Prefix; });
            foreach (var id in lost) db.Exec("DELETE FROM dms_docs WHERE original_blob = $b", ("$b", id));
            DmOffice.Dms.DmsImport.MarkLost(db, []);
            try { Directory.Delete(core, recursive: true); } catch (IOException) { }
        }
    }

    private static byte[] ReadAll(UserDb db, string path)
    {
        using var s = DmOffice.Dav.FileStore.OpenRead(db, path);
        using var m = new MemoryStream();
        s.CopyTo(m);
        return m.ToArray();
    }
}
