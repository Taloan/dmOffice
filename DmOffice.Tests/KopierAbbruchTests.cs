using DmOffice.Dav;

namespace DmOffice.Tests;

/// <summary>Kopieren zwischen zwei Ablagen bricht ab: am Ziel bleibt nichts halb liegen, die Quelle bleibt.</summary>
[Collection("server")]
public class KopierAbbruchTests : IClassFixture<ChatFixture>
{
    private readonly ChatFixture _fx;
    public KopierAbbruchTests(ChatFixture fx) => _fx = fx;

    [Fact]
    public async Task Abbruch_entfernt_die_Teilkopie()
    {
        var ben = _fx.Space("ben");
        var anna = _fx.Space("anna");
        var dir = "Abbruch-" + Guid.NewGuid().ToString("N")[..6];
        FileStore.EnsureDir(ben.Db, dir);
        FileStore.Put(ben.Db, dir + "/a.txt", "erste"u8.ToArray(), "text/plain");
        FileStore.Put(ben.Db, dir + "/z.txt", "zweite"u8.ToArray(), "text/plain");
        // Zweite Datei unlesbar: das Kopieren scheitert mittendrin
        ben.Db.Exec("UPDATE files SET blob = 'gibt-es-nicht', data = NULL WHERE path = $p", ("$p", dir + "/z.txt"));

        await Assert.ThrowsAnyAsync<Exception>(() => SharedFiles.CopyAcross(new FileLoc(ben, dir, null), new FileLoc(anna, dir, null), false));
        Assert.Null(FileStore.Get(anna.Db, dir));
        Assert.Null(FileStore.Get(anna.Db, dir + "/a.txt"));
        Assert.NotNull(FileStore.Get(ben.Db, dir + "/a.txt"));
    }

    [Fact]
    public async Task Ersetzen_nimmt_das_Vorhandene_erst_mit_der_vollstaendigen_Kopie_weg()
    {
        var ben = _fx.Space("ben");
        var anna = _fx.Space("anna");
        var dir = "Ersatz-" + Guid.NewGuid().ToString("N")[..6];
        FileStore.EnsureDir(ben.Db, dir + "/Unter");
        FileStore.Put(ben.Db, dir + "/a.txt", "neu"u8.ToArray(), "text/plain", mtime: new DateTime(2020, 1, 2, 3, 4, 5, DateTimeKind.Utc));
        FileStore.Put(ben.Db, dir + "/leer.txt", [], "text/plain");
        FileStore.Put(ben.Db, dir + "/z.txt", "zweite"u8.ToArray(), "text/plain");
        FileStore.EnsureDir(anna.Db, dir);
        FileStore.Put(anna.Db, dir + "/a.txt", "alt"u8.ToArray(), "text/plain");
        var blob = ben.Db.Query("SELECT blob FROM files WHERE path = $p", r => r.GetString(0), ("$p", dir + "/z.txt")).Single();
        void Blob(string id) => ben.Db.Exec("UPDATE files SET blob = $b WHERE path = $p", ("$b", id), ("$p", dir + "/z.txt"));
        Task<bool> Copy() => SharedFiles.CopyAcross(new FileLoc(ben, dir, null), new FileLoc(anna, dir, null), true);

        Blob("gibt-es-nicht");
        await Assert.ThrowsAnyAsync<Exception>(Copy);
        Assert.Equal("alt", System.Text.Encoding.UTF8.GetString(FileStore.Data(anna.Db, dir + "/a.txt")!));
        Assert.DoesNotContain(FileStore.Trash(anna.Db), t => t.Path == dir);

        Blob(blob);
        Assert.False(await Copy());
        Assert.Equal(["/Unter", "/a.txt", "/leer.txt", "/z.txt"], FileStore.Descendants(anna.Db, dir).Select(f => f.Path[dir.Length..]).Order(StringComparer.Ordinal));
        var a = FileStore.Get(anna.Db, dir + "/a.txt")!;
        Assert.Equal((FileStore.Get(ben.Db, dir + "/a.txt")!.Etag, 2020), (a.Etag, a.Modified.Year));
        Assert.Equal("neu", System.Text.Encoding.UTF8.GetString(FileStore.Data(anna.Db, dir + "/a.txt")!));
        Assert.Equal([], FileStore.Data(anna.Db, dir + "/leer.txt")!);
        Assert.Contains(FileStore.Trash(anna.Db), t => t.Path == dir);
    }
}
