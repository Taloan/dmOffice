using DmOffice.Core;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;

namespace DmOffice.Tests;

/// <summary>
/// Storage Extender: die maximale Nutzung des Speichervolumens auch bei BSBS, das Core-Backup wartet auf den Abgleich der Dateien, und nach
/// einer Wiederherstellung wird gerettet, was nach dem Core-Backup ans Ziel kam - aber nichts, was davor geloescht war.
/// </summary>
[Collection("server")]
public class StorageSafetyTests : IClassFixture<ChatFixture>
{
    private readonly ChatFixture _fx;
    public StorageSafetyTests(ChatFixture fx) => _fx = fx;

    private S3Mirror NewMirror() => new(_fx.Factory.Services.GetRequiredService<Spaces>(), _fx.Factory.Services.GetRequiredService<ServerConfig>(),
        _fx.Factory.Services.GetRequiredService<DataPaths>(), NullLogger<S3Mirror>.Instance);

    [Fact]
    public void Reserve_gilt_auch_bei_BSBS_und_nur_mit_externem_Speicher()
    {
        var config = _fx.Factory.Services.GetRequiredService<ServerConfig>();
        var space = _fx.Space("cleo");
        var before = config.Current;
        try
        {
            // 10 % Reserve, darueber nur noch 2000 Bytes
            S3Mirror.VolumeOverride = _ => (1_000_000_000_000, 100_000_002_000);
            config.Update(s => { s.S3Mirror = false; s.S3MinFreePercent = 10; });
            DmOffice.Dav.FileStore.Put(space.Db, "reserve-aus.bin", new byte[8000], "application/octet-stream");   // ohne Storage Extender: wie bisher
            config.Update(s => { s.S3Mirror = true; s.S3Mode = S3Mirror.ModeMirror; });
            var ex = Assert.Throws<DmOffice.Dav.QuotaExceededException>(() => DmOffice.Dav.FileStore.Put(space.Db, "reserve-an.bin", new byte[8000], "application/octet-stream"));
            Assert.Contains("frei zu lassende", ex.Message);
            DmOffice.Dav.FileStore.Put(space.Db, "reserve-klein.bin", new byte[500], "application/octet-stream");   // passt noch
        }
        finally
        {
            S3Mirror.VolumeOverride = null;
            config.Update(s => { s.S3Mirror = before.S3Mirror; s.S3Mode = before.S3Mode; s.S3MinFreePercent = before.S3MinFreePercent; });
        }
    }

    [Fact]
    public async Task Warten_auf_den_naechsten_Abgleich()
    {
        var mirror = NewMirror();
        var root = Directory.CreateTempSubdirectory("dmwait").FullName;
        try
        {
            var wait = mirror.NextPassAsync(CancellationToken.None);
            Assert.False(wait.IsCompleted);
            await mirror.PassAsync(new S3MirrorTests.FolderRemote(root), CancellationToken.None);
            await wait.WaitAsync(TimeSpan.FromSeconds(5));
        }
        finally { Directory.Delete(root, recursive: true); }
    }

    [Fact]
    public async Task Nach_der_Wiederherstellung_wird_Neues_gerettet_Geloeschtes_nicht()
    {
        var services = _fx.Factory.Services;
        var paths = services.GetRequiredService<DataPaths>();
        var space = _fx.Space("dora");
        var db = space.Db;
        var mirror = NewMirror();
        var root = Directory.CreateTempSubdirectory("dmrescue").FullName;
        var remote = new S3MirrorTests.FolderRemote(root);
        var known = Path.Combine(paths.Root, S3Mirror.KnownFolder);
        string BlobOf(string p) => db.Query($"SELECT blob FROM files WHERE path='{p}'", r => r.GetString(0)).Single();
        void Forget(string p)
        {
            // Wie nach dem Zurueckspielen: die Datenbank kennt die Datei nicht, lokal liegt sie nicht
            var blob = BlobOf(p);
            db.Exec($"DELETE FROM files WHERE path='{p}'");
            db.Blobs.Delete(blob);
        }
        try
        {
            var stamp = Guid.NewGuid().ToString("N");
            // Vor dem Core-Backup geloescht, am Ziel aber noch da (Frist): darf nicht zurueckkommen
            DmOffice.Dav.FileStore.Put(db, "rescue-alt.txt", System.Text.Encoding.UTF8.GetBytes("Alt " + stamp), "text/plain");
            await mirror.PassAsync(remote, CancellationToken.None);
            Forget("rescue-alt.txt");
            // Core-Backup: merkt sich, was jetzt am Ziel liegt
            Directory.CreateDirectory(known);
            File.WriteAllText(Path.Combine(known, space.User.Id + ".json"), System.Text.Json.JsonSerializer.Serialize(mirror.AtTarget(space.User.Id)));
            // Nach dem Core-Backup hochgeladen, dann faellt der Server aus
            DmOffice.Dav.FileStore.Put(db, "rescue-neu.txt", System.Text.Encoding.UTF8.GetBytes("Neu " + stamp), "text/plain");
            await mirror.PassAsync(remote, CancellationToken.None);
            Forget("rescue-neu.txt");
            // Nach dem Ersetzen einer Datenbank: ohne Eintrag, liegt für die Frist aber hier - das Retten nimmt sie nicht weg
            DmOffice.Dav.FileStore.Put(db, "rescue-hier.txt", System.Text.Encoding.UTF8.GetBytes("Hier " + stamp), "text/plain");
            await mirror.PassAsync(remote, CancellationToken.None);
            var here = BlobOf("rescue-hier.txt");
            DmOffice.Dav.FileStore.HoldBlobs(db, DbRescue.RepairHold);
            db.Exec("DELETE FROM files WHERE path='rescue-hier.txt'");

            await mirror.RescueAsync(remote, CancellationToken.None);
            var found = DmOffice.Dav.FileStore.Children(db, S3Mirror.RescueFolder).Where(f => !f.IsDir).ToList();
            var texts = found.Select(f => { using var r = new StreamReader(DmOffice.Dav.FileStore.OpenRead(db, f.Path)); return r.ReadToEnd(); }).ToList();
            Assert.Contains("Neu " + stamp, texts);
            Assert.True(db.Blobs.Exists(here));
            Assert.DoesNotContain("Alt " + stamp, texts);
            Assert.All(found, f => Assert.EndsWith(".txt", f.Path));
            Assert.False(File.Exists(Path.Combine(known, space.User.Id + ".json")));
            Assert.Equal(found.Count, mirror.Rescued!.Rescued);
            Assert.NotNull(db.Get("tresor.restored")); // Tresor gilt vorerst nicht als leer // [feature:tresorempty]
        }
        finally
        {
            db.Set("tresor.restored", null);
            db.Set("blobs_hold", null);
            Directory.Delete(root, recursive: true);
            if (Directory.Exists(known)) Directory.Delete(known, recursive: true);
        }
    }

    /// <summary>Was sich beim ersten Mal nicht retten ließ, wird weiter versucht und bis dahin am Ziel nicht gelöscht; alles andere läuft normal weiter.</summary>
    [Fact]
    public async Task Nicht_Gerettetes_bleibt_am_Ziel_und_wird_erneut_versucht()
    {
        var services = _fx.Factory.Services;
        var paths = services.GetRequiredService<DataPaths>();
        var space = _fx.Space("cleo");
        var db = space.Db;
        var id = space.User.Id;
        var root = Directory.CreateTempSubdirectory("dmrescue2").FullName;
        var remote = new S3MirrorTests.FolderRemote(root);
        var known = Path.Combine(paths.Root, S3Mirror.KnownFolder);
        var main = Path.Combine(known, id + ".json");
        var left = Path.Combine(known, id + ".left.json");
        var stamp = Guid.NewGuid().ToString("N");
        void Put(string name) => DmOffice.Dav.FileStore.Put(db, name, System.Text.Encoding.UTF8.GetBytes(name + " " + stamp), "text/plain");
        string Forget(string p)
        {
            var blob = db.Query($"SELECT blob FROM files WHERE path='{p}'", r => r.GetString(0)).Single();
            db.Exec($"DELETE FROM files WHERE path='{p}'");
            db.Blobs.Delete(blob);
            return blob;
        }
        string At(string blob) => Directory.GetFiles(root, blob, SearchOption.AllDirectories).Single();
        List<string> Texts() => DmOffice.Dav.FileStore.Get(db, S3Mirror.RescueFolder) == null ? [] : DmOffice.Dav.FileStore.Children(db, S3Mirror.RescueFolder).Where(f => !f.IsDir)
            .Select(f => { using var r = new StreamReader(DmOffice.Dav.FileStore.OpenRead(db, f.Path)); return r.ReadToEnd(); }).ToList();
        // Alles, was hier fehlt, gilt als seit Langem verschwunden
        void Overdue()
        {
            var file = Path.Combine(db.Blobs.Dir, S3Mirror.GoneFile);
            if (!File.Exists(file)) return;
            var gone = System.Text.Json.JsonSerializer.Deserialize<Dictionary<string, DateTime>>(File.ReadAllText(file))!;
            File.WriteAllText(file, System.Text.Json.JsonSerializer.Serialize(gone.Keys.ToDictionary(k => k, _ => DateTime.UtcNow.AddDays(-400))));
        }
        try
        {
            var mirror = NewMirror();
            foreach (var n in Enumerable.Range(0, 8)) Put($"bleibt-{n}.txt");
            Put("weg.txt");
            await mirror.PassAsync(remote, CancellationToken.None);
            var weg = Forget("weg.txt");
            Directory.CreateDirectory(known);
            File.WriteAllText(main, System.Text.Json.JsonSerializer.Serialize(mirror.AtTarget(id)));
            // Nach dem Core-Backup: zwei neue, eine davon kommt vom Ziel unlesbar zurück
            Put("gut.txt");
            Put("schlecht.txt");
            await mirror.PassAsync(remote, CancellationToken.None);
            Forget("gut.txt");
            var bad = Forget("schlecht.txt");
            var whole = File.ReadAllBytes(At(bad));
            var broken = whole.ToArray();
            broken[^1] ^= 0xFF;
            File.WriteAllBytes(At(bad), broken);

            await mirror.RescueAsync(remote, CancellationToken.None);
            Assert.Contains("gut.txt " + stamp, Texts());
            Assert.DoesNotContain("schlecht.txt " + stamp, Texts());
            Assert.False(File.Exists(main));
            Assert.Equal([bad], System.Text.Json.JsonSerializer.Deserialize<List<string>>(File.ReadAllText(left))!);

            // Der Abgleich läuft weiter und räumt auf, was wirklich gelöscht ist; das nicht Gerettete bleibt
            await mirror.PassAsync(remote, CancellationToken.None);
            Overdue();
            Put("danach.txt");
            await mirror.PassAsync(remote, CancellationToken.None);
            Assert.Contains(remote.Deleted, k => k.EndsWith(weg));
            Assert.DoesNotContain(remote.Deleted, k => k.EndsWith(bad));
            Assert.NotEmpty(Directory.GetFiles(root, db.Query("SELECT blob FROM files WHERE path='danach.txt'", r => r.GetString(0)).Single(), SearchOption.AllDirectories));

            // Unlesbares kommt nicht in jedem Durchgang neu über die Leitung, das Ziel darf auch kurz fehlen
            File.WriteAllBytes(At(bad), whole);
            await mirror.RescueAsync(remote, CancellationToken.None);
            await NewMirror().RescueAsync(new S3MirrorTests.FolderRemote(Path.Combine(root, "nicht-da")), CancellationToken.None);
            Assert.True(File.Exists(left));

            // Später lesbar: gerettet, und zwar einmal
            var later = NewMirror();
            await later.RescueAsync(remote, CancellationToken.None);
            await later.RescueAsync(remote, CancellationToken.None);
            Assert.Single(Texts(), t => t == "schlecht.txt " + stamp);
            Assert.Equal(1, later.Rescued!.Rescued);
            Assert.False(File.Exists(left));
        }
        finally
        {
            db.Set("tresor.restored", null);
            Directory.Delete(root, recursive: true);
            if (Directory.Exists(known)) Directory.Delete(known, recursive: true);
        }
    }

    /// <summary>Ein Konto, dessen Inhalte an einem Ziel liegen, und die Listen fürs Retten.</summary>
    private sealed class Rescue : IDisposable
    {
        private readonly string _root = Directory.CreateTempSubdirectory("dmrescue3").FullName;
        private readonly string _known;
        public UserSpace Space { get; }
        public UserDb Db => Space.Db;
        public S3MirrorTests.FolderRemote Remote { get; }
        public string Main { get; }
        public string Left { get; }

        public Rescue(ChatFixture fx)
        {
            Space = fx.Space("cleo");
            Remote = new(_root);
            _known = Path.Combine(fx.Factory.Services.GetRequiredService<DataPaths>().Root, S3Mirror.KnownFolder);
            Main = Path.Combine(_known, Space.User.Id + ".json");
            Left = Path.Combine(_known, Space.User.Id + ".left.json");
            Directory.CreateDirectory(_known);
        }

        /// <summary>Diese Inhalte liegen am Ziel, aber hier kennt sie niemand mehr. Dazu so viele andere, dass wenige fehlende nicht auffallen.</summary>
        public async Task<List<string>> AtTargetOnlyAsync(S3Mirror mirror, params byte[][] contents)
        {
            var stamp = Guid.NewGuid().ToString("N");
            for (var n = 0; n < 8; n++) DmOffice.Dav.FileStore.Put(Db, $"da-{stamp}-{n}.txt", System.Text.Encoding.UTF8.GetBytes($"{n} {stamp}"), "text/plain");
            for (var n = 0; n < contents.Length; n++) DmOffice.Dav.FileStore.Put(Db, $"fort-{stamp}-{n}", contents[n], "application/octet-stream");
            await mirror.PassAsync(Remote, CancellationToken.None);
            var ids = contents.Select((_, n) => Db.Query($"SELECT blob FROM files WHERE path='fort-{stamp}-{n}'", r => r.GetString(0)).Single()).ToList();
            Db.Exec($"DELETE FROM files WHERE path LIKE 'fort-{stamp}-%'");
            ids.ForEach(Db.Blobs.Delete);
            return ids;
        }

        public static void Write(string file, IEnumerable<string> ids) => File.WriteAllText(file, System.Text.Json.JsonSerializer.Serialize(ids));
        public static List<string> Read(string file) => System.Text.Json.JsonSerializer.Deserialize<List<string>>(File.ReadAllText(file))!;
        public int Downloads(string id) => Remote.Downloads.Count(k => k.EndsWith(id));
        public List<string> Found() => Db.Query("SELECT path FROM files WHERE is_dir = 0 AND path LIKE $p", r => r.GetString(0), ("$p", S3Mirror.RescueFolder + "/%"));

        public void Dispose()
        {
            Db.Set("tresor.restored", null);
            Directory.Delete(_root, recursive: true);
            if (Directory.Exists(_known)) Directory.Delete(_known, recursive: true);
        }
    }

    /// <summary>Kam ein Inhalt an und ließ sich nicht ablegen, kommt er nicht in jedem Durchgang neu über die Leitung - weder beim ersten Retten noch danach.</summary>
    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task Nicht_Ablegbares_wird_nicht_in_jedem_Durchgang_neu_geladen(bool first)
    {
        using var r = new Rescue(_fx);
        var mirror = NewMirror();
        var id = (await r.AtTargetOnlyAsync(mirror, System.Text.Encoding.UTF8.GetBytes("ablegen " + Guid.NewGuid()))).Single();
        if (first) Rescue.Write(r.Main, mirror.AtTarget(r.Space.User.Id)!.Where(x => x != id)); else Rescue.Write(r.Left, [id]);
        var before = r.Found().Count;
        r.Db.Exec($"CREATE TRIGGER probe_ablegen BEFORE INSERT ON files WHEN NEW.path LIKE '{S3Mirror.RescueFolder}/%' BEGIN SELECT RAISE(ABORT, 'probe'); END");
        try { for (var n = 0; n < 3; n++) await mirror.RescueAsync(r.Remote, CancellationToken.None); }
        finally { r.Db.Exec("DROP TRIGGER probe_ablegen"); }
        Assert.Equal(1, r.Downloads(id));
        Assert.False(File.Exists(r.Main));
        Assert.Equal([id], Rescue.Read(r.Left));

        // Nach der Frist (hier: neuer Start) klappt es
        await NewMirror().RescueAsync(r.Remote, CancellationToken.None);
        Assert.Equal(before + 1, r.Found().Count);
        Assert.False(File.Exists(r.Left));
    }

    /// <summary>Hält das erneute Retten mittendrin an, ist das schon Gerettete erledigt.</summary>
    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Angehaltenes_Retten_merkt_sich_das_Gerettete(bool abort)
    {
        using var r = new Rescue(_fx);
        using var cts = new CancellationTokenSource();
        var mirror = NewMirror();
        var ids = await r.AtTargetOnlyAsync(mirror, System.Text.Encoding.UTF8.GetBytes("eins " + Guid.NewGuid()), System.Text.Encoding.UTF8.GetBytes("zwei " + Guid.NewGuid()));
        Rescue.Write(r.Left, ids);
        try
        {
            // Platz nur für den ersten, oder beim zweiten wird abgebrochen
            S3Mirror.VolumeOverride = _ =>
            {
                if (r.Remote.Downloads.Count == 0) return (1_000_000_000_000, 500_000_000_000);
                if (!abort) return (1_000_000_000_000, 0);
                cts.Cancel();
                return (1_000_000_000_000, 500_000_000_000);
            };
            if (abort) await Assert.ThrowsAnyAsync<OperationCanceledException>(() => mirror.RescueAsync(r.Remote, cts.Token));
            else await mirror.RescueAsync(r.Remote, CancellationToken.None);
        }
        finally { S3Mirror.VolumeOverride = null; }
        var rest = Assert.Single(Rescue.Read(r.Left));
        var done = ids.Single(x => x != rest);
        Assert.Equal(1, r.Downloads(done));

        await mirror.RescueAsync(r.Remote, CancellationToken.None);
        Assert.Equal(1, r.Downloads(done));
        Assert.False(File.Exists(r.Left));
    }

    /// <summary>Lässt sich eine Liste nicht lesen, bleibt sie liegen, und am Ziel verschwindet für dieses Konto nichts, bis sie entfernt ist.</summary>
    [Theory]
    [InlineData(true, "[\"abc")]
    [InlineData(false, "[\"abc")]
    [InlineData(false, "")]
    public async Task Bei_unlesbarer_Liste_bleibt_am_Ziel_alles(bool main, string text)
    {
        using var r = new Rescue(_fx);
        var mirror = NewMirror();
        var id = (await r.AtTargetOnlyAsync(mirror, System.Text.Encoding.UTF8.GetBytes("liste " + Guid.NewGuid()))).Single();
        var file = main ? r.Main : r.Left;
        File.WriteAllText(file, text);
        async Task LongGone()
        {
            await mirror.PassAsync(r.Remote, CancellationToken.None);
            var gone = Path.Combine(r.Db.Blobs.Dir, S3Mirror.GoneFile);
            var keys = System.Text.Json.JsonSerializer.Deserialize<Dictionary<string, DateTime>>(File.ReadAllText(gone))!.Keys;
            File.WriteAllText(gone, System.Text.Json.JsonSerializer.Serialize(keys.ToDictionary(k => k, _ => DateTime.UtcNow.AddDays(-400))));
            await mirror.PassAsync(r.Remote, CancellationToken.None);
        }
        // Auch schon, bevor das Retten sie angesehen hat
        await LongGone();
        await mirror.RescueAsync(r.Remote, CancellationToken.None);
        Assert.False(File.Exists(file));
        Assert.Equal(text, File.ReadAllText(file + ".bad"));
        await LongGone();
        Assert.DoesNotContain(r.Remote.Deleted, k => k.EndsWith(id));

        File.Delete(file + ".bad");
        await mirror.PassAsync(r.Remote, CancellationToken.None);
        Assert.Contains(r.Remote.Deleted, k => k.EndsWith(id));
    }

    /// <summary>Der Typ gepackter Inhalte wird ohne Umweg über den Speicher erkannt; was nur wie ein Archiv anfängt, bleibt ein zip.</summary>
    [Fact]
    public async Task Gerettete_Archive_behalten_ihren_Typ()
    {
        using var r = new Rescue(_fx);
        static byte[] Zip(string entry)
        {
            using var ms = new MemoryStream();
            using (var zip = new System.IO.Compression.ZipArchive(ms, System.IO.Compression.ZipArchiveMode.Create, leaveOpen: true))
            {
                using (var fill = zip.CreateEntry("fill.bin", System.IO.Compression.CompressionLevel.NoCompression).Open()) fill.Write(System.Security.Cryptography.RandomNumberGenerator.GetBytes(300_000));
                using var w = new StreamWriter(zip.CreateEntry(entry).Open());
                w.Write("x");
            }
            return ms.ToArray();
        }
        var mirror = NewMirror();
        var ids = await r.AtTargetOnlyAsync(mirror, Zip("word/document.xml"), Zip("xl/workbook.xml"), Zip("irgendwas.txt"), [(byte)'P', (byte)'K', 3, 4, 1], [.. "PK\u0003\u0004"u8, .. new byte[5000]]);
        Rescue.Write(r.Left, ids);
        var before = r.Found();
        await mirror.RescueAsync(r.Remote, CancellationToken.None);
        Assert.False(File.Exists(r.Left));
        Assert.Equal([".docx", ".xlsx", ".zip", ".zip", ".zip"], r.Found().Except(before).Select(p => Path.GetExtension(p)).Order(StringComparer.Ordinal));
    }

    [Theory]
    [InlineData(new byte[] { 0xFF, 0xD8, 0xFF, 0xE0 }, "jpg")]
    [InlineData(new byte[] { 0x89, (byte)'P', (byte)'N', (byte)'G' }, "png")]
    [InlineData(new byte[] { (byte)'%', (byte)'P', (byte)'D', (byte)'F', (byte)'-' }, "pdf")]
    [InlineData(new byte[] { 0, 0, 0, 0x18, (byte)'f', (byte)'t', (byte)'y', (byte)'p', (byte)'h', (byte)'e', (byte)'i', (byte)'c' }, "heic")]
    [InlineData(new byte[] { 0, 0, 0, 0x18, (byte)'f', (byte)'t', (byte)'y', (byte)'p', (byte)'i', (byte)'s', (byte)'o', (byte)'m' }, "mp4")]
    [InlineData(new byte[] { (byte)'H', (byte)'a', (byte)'l', (byte)'l', (byte)'o' }, "txt")]
    [InlineData(new byte[] { 1, 0, 2, 3 }, "bin")]
    public void Dateityp_erkennen(byte[] head, string ext) => Assert.Equal(ext, S3Mirror.Sniff(head).Ext);

    [Fact]
    public void Zufallsbytes_ohne_Nullbyte_gelten_nicht_als_Text()
    {
        var head = new byte[64];
        new Random(5).NextBytes(head);
        for (var i = 0; i < head.Length; i++) if (head[i] == 0) head[i] = 0xC3;
        head[0] = 0xC3; head[1] = 0x28;
        Assert.Equal("bin", S3Mirror.Sniff(head).Ext);
        Assert.Equal("txt", S3Mirror.Sniff("Grüße aus dem Büro\r\n"u8.ToArray()).Ext);
    }
}
