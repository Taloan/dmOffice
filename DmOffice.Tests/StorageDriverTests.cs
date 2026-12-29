using Microsoft.Extensions.DependencyInjection;
using System.Text;
using DmOffice.Storage;

namespace DmOffice.Tests;

/// <summary>Speicher-Treiber: Ordner auf dem Server und WebDAV (gegen dmOffices eigenen WebDAV-Server).</summary>
[Collection("server")]
public class StorageDriverTests : IClassFixture<FilesServerFixture>
{
    private readonly FilesServerFixture _fx;
    public StorageDriverTests(FilesServerFixture fx) => _fx = fx;

    /// <summary>Was jeder Treiber koennen muss.</summary>
    private static async Task Durchlauf(IStorageDriver d)
    {
        var ct = CancellationToken.None;
        var text = "Hallo aus dem Treiber " + Guid.NewGuid() + new string('x', 5000);
        await d.WriteAsync("Treiber/Unter/a.txt", new MemoryStream(Encoding.UTF8.GetBytes(text)), ct);
        var list = await d.ListAsync("Treiber/Unter", ct);
        var a = Assert.Single(list, e => e.Name == "a.txt");
        Assert.False(a.IsDir);
        Assert.Equal(Encoding.UTF8.GetByteCount(text), a.Size);
        Assert.Contains(await d.ListAsync("Treiber", ct), e => e.Name == "Unter" && e.IsDir);
        using (var r = new StreamReader(await d.OpenReadAsync("Treiber/Unter/a.txt", ct))) Assert.Equal(text, await r.ReadToEndAsync());
        Assert.Equal(Encoding.UTF8.GetBytes(text).AsSpan(100, 50).ToArray(), await d.ReadRangeAsync("Treiber/Unter/a.txt", 100, 50, ct));
        Assert.Equal("a.txt", (await d.StatAsync("Treiber/Unter/a.txt", ct))!.Name);
        Assert.Null(await d.StatAsync("Treiber/fehlt.txt", ct));
        await d.MoveAsync("Treiber/Unter/a.txt", "Treiber/b.txt", ct);
        Assert.Null(await d.StatAsync("Treiber/Unter/a.txt", ct));
        Assert.NotNull(await d.StatAsync("Treiber/b.txt", ct));
        await d.MkdirAsync("Treiber/Leer/Tief", ct);
        Assert.True((await d.StatAsync("Treiber/Leer/Tief", ct))!.IsDir);
        await d.DeleteAsync("Treiber", ct);
        Assert.Null(await d.StatAsync("Treiber", ct));
        await d.DeleteAsync("Treiber", ct);   // schon weg: kein Fehler
        // Nie hinaus
        await Assert.ThrowsAsync<ArgumentException>(() => d.StatAsync("../geheim", ct));
        await Assert.ThrowsAsync<ArgumentException>(() => d.ListAsync("a/../../x", ct));
        await Assert.ThrowsAnyAsync<Exception>(() => d.DeleteAsync("", ct));
    }

    private static async Task Anlegen(IStorageDriver d)
    {
        var ct = CancellationToken.None;
        Stream T(string s) => new MemoryStream(Encoding.UTF8.GetBytes(s));
        await d.WriteAsync("Ersetzen/neu/Fotos/a.txt", T("neu a"), ct);
        await d.WriteAsync("Ersetzen/neu/Fotos/b.txt", T("neu b"), ct);
        await d.WriteAsync("Ersetzen/ziel/Fotos/alt.txt", T("alt"), ct);
    }

    private static async Task<string[]> Namen(IStorageDriver d, string dir) =>
        (await d.ListAsync(dir, CancellationToken.None)).Select(e => e.Name).Order(StringComparer.Ordinal).ToArray();

    /// <summary>Ersetzen auf jedem Speicher: Das Vorhandene bleibt bis zuletzt stehen, danach liegt nur die neue Fassung da.</summary>
    private static async Task Ersetzen(IStorageDriver d)
    {
        var ct = CancellationToken.None;
        const string from = "Ersetzen/neu/Fotos", to = "Ersetzen/ziel/Fotos";
        await Anlegen(d);
        var spot = await ExternalFolders.Resolve(d, to, "replace", ct, from);
        Assert.Equal(["alt.txt"], await Namen(d, to));
        await ExternalFolders.CopyInAsync(d, from, spot!, ct);
        Assert.Equal(["a.txt", "b.txt"], await Namen(d, to));
        Assert.Equal(["Fotos"], await Namen(d, "Ersetzen/ziel"));
        Assert.Equal(["a.txt", "b.txt"], await Namen(d, from));

        await d.WriteAsync(to + "/alt.txt", new MemoryStream([1]), ct);
        await ExternalFolders.MoveInAsync(d, from, (await ExternalFolders.Resolve(d, to, "replace", ct, from))!, ct);
        Assert.Equal(["a.txt", "b.txt"], await Namen(d, to));
        Assert.Equal(["Fotos"], await Namen(d, "Ersetzen/ziel"));
        Assert.Empty(await Namen(d, "Ersetzen/neu"));

        // Datei durch Datei
        await d.WriteAsync("Ersetzen/neu/a.txt", new MemoryStream(Encoding.UTF8.GetBytes("ganz neu")), ct);
        await ExternalFolders.CopyInAsync(d, "Ersetzen/neu/a.txt", (await ExternalFolders.Resolve(d, to + "/a.txt", "replace", ct, "Ersetzen/neu/a.txt"))!, ct);
        using (var r = new StreamReader(await d.OpenReadAsync(to + "/a.txt", ct))) Assert.Equal("ganz neu", await r.ReadToEndAsync());
        Assert.Equal(["a.txt", "b.txt"], await Namen(d, to));
        await d.DeleteAsync("Ersetzen", ct);
    }

    /// <summary>Speicher, der bei bestimmten Schritten aussteigt (Verbindung weg, Platte voll).</summary>
    private sealed class Aussetzer(IStorageDriver inner) : IStorageDriver
    {
        public Func<string, bool> BeimSchreiben = _ => false;
        public Func<string, string, bool> BeimVerschieben = (_, _) => false;
        /// <summary>Wird ausgeführt, meldet aber einen Fehler: Die Antwort ging verloren.</summary>
        public Func<string, string, bool> AntwortFehlt = (_, _) => false;
        public Task<List<DriverEntry>> ListAsync(string path, CancellationToken ct) => inner.ListAsync(path, ct);
        public Task<DriverEntry?> StatAsync(string path, CancellationToken ct) => inner.StatAsync(path, ct);
        public Task<Stream> OpenReadAsync(string path, CancellationToken ct) => inner.OpenReadAsync(path, ct);
        public Task<byte[]> ReadRangeAsync(string path, long offset, int count, CancellationToken ct) => inner.ReadRangeAsync(path, offset, count, ct);
        public Task WriteAsync(string path, Stream data, CancellationToken ct) => BeimSchreiben(path) ? throw new IOException("Verbindung weg") : inner.WriteAsync(path, data, ct);
        public Task MkdirAsync(string path, CancellationToken ct) => inner.MkdirAsync(path, ct);
        public Task DeleteAsync(string path, CancellationToken ct) => inner.DeleteAsync(path, ct);
        public async Task MoveAsync(string from, string to, CancellationToken ct)
        {
            if (BeimVerschieben(from, to)) throw new IOException("Verbindung weg");
            await inner.MoveAsync(from, to, ct);
            if (AntwortFehlt(from, to)) throw new IOException("Verbindung weg");
        }
        public Task<DriverSpace?> SpaceAsync(CancellationToken ct) => inner.SpaceAsync(ct);
        public void Dispose() => inner.Dispose();
    }

    [Fact]
    public async Task Scheitert_das_Ersetzen_bleibt_der_alte_Ordner_ganz()
    {
        var ct = CancellationToken.None;
        const string from = "Ersetzen/neu/Fotos", to = "Ersetzen/ziel/Fotos";
        var root = Directory.CreateTempSubdirectory("dmdriver-ersetzen").FullName;
        try
        {
            using var d = new Aussetzer(new FolderDriver(root));
            await Anlegen(d);
            async Task Unversehrt()
            {
                Assert.Equal(["alt.txt"], await Namen(d, to));
                Assert.Equal(["Fotos"], await Namen(d, "Ersetzen/ziel"));
                Assert.Equal(["a.txt", "b.txt"], await Namen(d, from));
            }
            // Kopieren bricht beim zweiten Inhalt ab
            d.BeimSchreiben = p => p.EndsWith("/b.txt", StringComparison.Ordinal);
            await Assert.ThrowsAsync<IOException>(async () => await ExternalFolders.CopyInAsync(d, from, (await ExternalFolders.Resolve(d, to, "replace", ct, from))!, ct));
            await Unversehrt();
            d.BeimSchreiben = _ => false;
            // Der letzte Schritt scheitert: das Vorhandene bekommt seinen Namen zurück
            d.BeimVerschieben = (a, b) => b == to && !a.Contains("bisheriger Stand", StringComparison.Ordinal);
            await Assert.ThrowsAsync<IOException>(async () => await ExternalFolders.CopyInAsync(d, from, (await ExternalFolders.Resolve(d, to, "replace", ct, from))!, ct));
            await Unversehrt();
            await Assert.ThrowsAsync<IOException>(async () => await ExternalFolders.MoveInAsync(d, from, (await ExternalFolders.Resolve(d, to, "replace", ct, from))!, ct));
            await Unversehrt();
            // Auch das Zurückbenennen scheitert: die Meldung nennt den Namen, unter dem es liegt
            d.BeimVerschieben = (_, b) => b == to;
            var e = await Assert.ThrowsAsync<IOException>(async () => await ExternalFolders.MoveInAsync(d, from, (await ExternalFolders.Resolve(d, to, "replace", ct, from))!, ct));
            Assert.EndsWith(": Fotos (bisheriger Stand)", e.Message);
            Assert.Equal(["alt.txt"], await Namen(d, "Ersetzen/ziel/Fotos (bisheriger Stand)"));
            Assert.Equal(["a.txt", "b.txt"], await Namen(d, from));
        }
        finally { Directory.Delete(root, recursive: true); }
    }

    /// <summary>Der Speicher hat umbenannt, seine Antwort kam nicht an: Das Ersetzen gilt, nichts bleibt unter einem Zwischennamen.</summary>
    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task Verlorene_Antwort_beim_Umbenennen_haelt_das_Ersetzen_nicht_auf(bool aside)
    {
        var ct = CancellationToken.None;
        const string from = "Ersetzen/neu/Fotos", to = "Ersetzen/ziel/Fotos";
        var root = Directory.CreateTempSubdirectory("dmdriver-antwort").FullName;
        try
        {
            using var d = new Aussetzer(new FolderDriver(root));
            await Anlegen(d);
            d.AntwortFehlt = (_, b) => aside ? b != to : b == to;
            await ExternalFolders.MoveInAsync(d, from, (await ExternalFolders.Resolve(d, to, "replace", ct, from))!, ct);
            Assert.Equal(["Fotos"], await Namen(d, "Ersetzen/ziel"));
            Assert.Equal(["a.txt", "b.txt"], await Namen(d, to));
        }
        finally { Directory.Delete(root, recursive: true); }
    }

    [Fact]
    public async Task Ordner()
    {
        var root = Directory.CreateTempSubdirectory("dmdriver").FullName;
        var outside = Directory.CreateTempSubdirectory("dmdriver-aussen").FullName;
        try
        {
            using var d = new FolderDriver(root);
            await Durchlauf(d);
            await Ersetzen(d);
            var space = await d.SpaceAsync(CancellationToken.None);
            Assert.True(space is { Free: > 0, Used: >= 0 });
            File.WriteAllText(Path.Combine(outside, "geheim.txt"), "nicht zeigen");
            // Verknuepfung nach draussen: nicht auflisten, nicht oeffnen (Windows braucht dafuer Rechte - dann ueberspringen)
            try { Directory.CreateSymbolicLink(Path.Combine(root, "raus"), outside); }
            catch (Exception e) when (e is IOException or UnauthorizedAccessException) { return; }
            Assert.DoesNotContain(await d.ListAsync("", CancellationToken.None), e => e.Name == "raus");
            await Assert.ThrowsAsync<UnauthorizedAccessException>(() => d.OpenReadAsync("raus/geheim.txt", CancellationToken.None));
        }
        finally { Directory.Delete(root, recursive: true); Directory.Delete(outside, recursive: true); }
    }

    [Fact]
    public async Task Ordner_Verknuepfungen_aufgeloest_pruefen_und_Kreise_beim_Kopieren()
    {
        var parent = Directory.CreateTempSubdirectory("dmdriver-ebene").FullName;
        var root = Path.Combine(parent, "share");
        var ct = CancellationToken.None;
        try
        {
            Directory.CreateDirectory(Path.Combine(root, "x", "y"));
            Directory.CreateDirectory(Path.Combine(parent, "geheim"));
            File.WriteAllText(Path.Combine(parent, "geheim", "f.txt"), "nicht zeigen");
            Directory.CreateDirectory(Path.Combine(root, "src"));
            File.WriteAllText(Path.Combine(root, "src", "f.txt"), "inhalt");
            // Windows braucht für Verknüpfungen Rechte - dann überspringen
            try
            {
                Directory.CreateSymbolicLink(Path.Combine(root, "x", "y", "a"), root);
                Directory.CreateSymbolicLink(Path.Combine(root, "c"), Path.Combine("..", "geheim"));
                Directory.CreateSymbolicLink(Path.Combine(root, "src", "kreis"), Path.Combine(root, "src"));
            }
            catch (Exception e) when (e is IOException or UnauthorizedAccessException) { return; }
            using var d = new FolderDriver(root);

            // Verknüpfung hinter einer Verknüpfung: das Betriebssystem landet außerhalb
            await Assert.ThrowsAsync<UnauthorizedAccessException>(() => d.OpenReadAsync("c/f.txt", ct));
            await Assert.ThrowsAsync<UnauthorizedAccessException>(() => d.OpenReadAsync("x/y/a/c/f.txt", ct));
            Assert.DoesNotContain(await d.ListAsync("x/y/a", ct), e => e.Name == "c");
            // Verknüpfung nach innen bleibt nutzbar
            await using (var s = await d.OpenReadAsync("x/y/a/src/f.txt", ct)) Assert.Equal("inhalt", new StreamReader(s).ReadToEnd());

            // Kreis: kopiert einmal, endet
            await DmOffice.Storage.ExternalFolders.CopyAsync(d, "src", "kopie", ct);
            Assert.Equal("inhalt", File.ReadAllText(Path.Combine(root, "kopie", "f.txt")));
            Assert.False(Directory.Exists(Path.Combine(root, "kopie", "kreis")));
            // In einen Ordner, der über eine Verknüpfung die Quelle selbst ist
            Directory.CreateSymbolicLink(Path.Combine(root, "ziel"), Path.Combine(root, "src"));
            Directory.Delete(Path.Combine(root, "src", "kreis"));
            await DmOffice.Storage.ExternalFolders.CopyAsync(d, "src", "ziel/src2", ct);
            Assert.True(File.Exists(Path.Combine(root, "src", "src2", "f.txt")));
            Assert.False(Directory.Exists(Path.Combine(root, "src", "src2", "src2")));
        }
        finally
        {
            // Verknüpfungen zuerst, damit nichts über sie gelöscht wird
            foreach (var l in new[] { Path.Combine(root, "x", "y", "a"), Path.Combine(root, "c"), Path.Combine(root, "src", "kreis"), Path.Combine(root, "ziel") })
                if (new DirectoryInfo(l).LinkTarget != null) Directory.Delete(l);
            Directory.Delete(parent, recursive: true);
        }
    }

    [Fact]
    public async Task WebDav_gegen_dmOffice_selbst()
    {
        using var http = _fx.Client();
        using var d = new WebDavDriver($"http://localhost/dav/files/{FilesServerFixture.Login}/", FilesServerFixture.Login, _fx.AppPassword, http);
        await Durchlauf(d);
        await Ersetzen(d);
        // Ohne Kontingent meldet dmOffice „unbekannt“ (-3): dann kein Platz, aber auch kein Fehler
        var space = await d.SpaceAsync(CancellationToken.None);
        Assert.True(space == null || space.Free >= 0);
    }

    [Fact]
    public async Task WebDav_falsches_Passwort()
    {
        using var http = _fx.Client(signedIn: false);
        using var d = new WebDavDriver($"http://localhost/dav/files/{FilesServerFixture.Login}/", FilesServerFixture.Login, "falsch", http);
        await Assert.ThrowsAsync<UnauthorizedAccessException>(() => d.ListAsync("", CancellationToken.None));
    }
}

/// <summary>Kopie und Sicherung auf WebDAV und Ordner (DriverRemote) statt S3.</summary>
[Collection("server")]
public class StorageTargetTests : IClassFixture<FilesServerFixture>
{
    private readonly FilesServerFixture _fx;
    public StorageTargetTests(FilesServerFixture fx) => _fx = fx;

    [Fact]
    public async Task Sicherung_und_Kopie_auf_WebDav_und_Ordner()
    {
        var services = _fx.Factory.Services;
        var paths = services.GetRequiredService<DmOffice.Core.DataPaths>();
        var vault = services.GetRequiredService<DmOffice.Core.Vault>();
        var users = services.GetRequiredService<DmOffice.Core.UserStore>();
        var config = services.GetRequiredService<DmOffice.Core.ServerConfig>();
        var spaces = services.GetRequiredService<DmOffice.Core.Spaces>();
        DmOffice.Dav.FileStore.Put(_fx.Db, "ziel-probe.txt", Encoding.UTF8.GetBytes("Ziel " + Guid.NewGuid()), "text/plain");
        var folder = Directory.CreateTempSubdirectory("dmziel").FullName;
        using var http = _fx.Client();
        try
        {
            foreach (var remote in new DmOffice.Core.IBlobRemote[]
                     {
                         new DriverRemote(new FolderDriver(folder)),
                         new DriverRemote(new WebDavDriver($"http://localhost/dav/files/{FilesServerFixture.Login}/Sicherungsziel/", FilesServerFixture.Login, _fx.AppPassword, http)),
                     })
            {
                await DmOffice.Core.S3Mirror.ProbeAsync(remote, "", CancellationToken.None);
                // Kopie der Inhalte
                var mirror = new DmOffice.Core.S3Mirror(spaces, config, paths, Microsoft.Extensions.Logging.Abstractions.NullLogger<DmOffice.Core.S3Mirror>.Instance);
                await mirror.PassAsync(remote, CancellationToken.None);
                Assert.Null(mirror.Status.LastError);
                Assert.True(mirror.Status.Mirrored > 0 && mirror.Status.Mirrored == mirror.Status.Local);
                // Sicherung der Datenbanken
                var backup = new DmOffice.Core.S3Backup(paths, vault, users, config, services, Microsoft.Extensions.Logging.Abstractions.NullLogger<DmOffice.Core.S3Backup>.Instance);
                await backup.RunAsync(remote, CancellationToken.None);
                Assert.Null(backup.Status.LastError);
                var stand = Assert.Single(await DmOffice.Core.S3Backup.ListAsync(remote, config.Current.S3Prefix, CancellationToken.None));
                // Zurueck in ein leeres Verzeichnis
                var target = Directory.CreateTempSubdirectory("dmziel-zurueck").FullName;
                try
                {
                    var manifest = await DmOffice.Core.S3Backup.RestoreAsync(new DmOffice.Core.DataPaths(target), vault, remote, stand, CancellationToken.None);
                    Assert.Contains(manifest.Users, u => u.Login == FilesServerFixture.Login);
                }
                finally { Microsoft.Data.Sqlite.SqliteConnection.ClearAllPools(); Directory.Delete(target, recursive: true); }
                await remote.DeleteAsync(stand.Key, CancellationToken.None);
                remote.Dispose();
            }
        }
        finally { Directory.Delete(folder, recursive: true); }
    }
}
