using System.Security.Cryptography;
using DmOffice.Core.Cryptomator;

namespace DmOffice.Tests;

/// <summary>Cryptomator-Tresor wird gesperrt, während geschrieben wird: Laufende Dateien bleiben lesbar, Neues scheitert erkennbar, und vor
/// dem Löschen eines Originals fällt eine unlesbare Datei auf.</summary>
public class CryptomatorLockTests
{
    /// <summary>Speicher, der beim Schreiben das letzte Byte verfälscht, solange Damage gesetzt ist.</summary>
    private sealed class DamagingFiles(IVaultFiles inner) : IVaultFiles
    {
        public bool Damage;
        public bool FileExists(string rel) => inner.FileExists(rel);
        public bool DirExists(string rel) => inner.DirExists(rel);
        public byte[] ReadAll(string rel) => inner.ReadAll(rel);
        public Stream OpenRead(string rel) => inner.OpenRead(rel);
        public async Task WriteAsync(string rel, Stream data, CancellationToken ct = default)
        {
            var m = new MemoryStream();
            await data.CopyToAsync(m, ct);
            var bytes = m.ToArray();
            if (Damage) bytes[^1] ^= 1;
            await inner.WriteAsync(rel, new MemoryStream(bytes), ct);
        }
        public void CreateDir(string rel) => inner.CreateDir(rel);
        public List<(string Name, bool IsDir, long Size, DateTime Modified)> List(string rel) => inner.List(rel);
        public void Delete(string rel) => inner.Delete(rel);
        public void Move(string from, string to) => inner.Move(from, to);
    }

    private static async Task WithVault(Func<string, DamagingFiles, Masterkey, CryptomatorVault, Task> run)
    {
        var dir = Path.Combine(Path.GetTempPath(), "cm-lock-" + Guid.NewGuid().ToString("N"));
        try
        {
            using var key = Masterkey.Generate();
            var files = new DamagingFiles(new DiskVaultFiles(dir));
            await run(dir, files, key, CryptomatorVault.Create(files, key, "pw", 1024, ownsKey: false));
        }
        finally { if (Directory.Exists(dir)) Directory.Delete(dir, recursive: true); }
    }

    [Fact]
    public Task Nicht_lesbare_neue_Datei_ist_ein_Fehler() => WithVault(async (_, files, _, vault) =>
    {
        await CryptomatorPaths.WriteAsync(vault, "gut.txt", new MemoryStream("gut"u8.ToArray()), check: true, default);
        using (var r = new StreamReader(vault.OpenRead("/gut.txt"))) Assert.Equal("gut", r.ReadToEnd());
        files.Damage = true;
        await Assert.ThrowsAsync<IOException>(() => CryptomatorPaths.WriteAsync(vault, "defekt.txt", new MemoryStream("defekt"u8.ToArray()), check: true, default));
    });

    /// <summary>Der Masterkey wird mitten in einer Datei verworfen: Sie bleibt mit dem richtigen Schlüssel ganz lesbar.</summary>
    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public void Verworfener_Masterkey_verdirbt_keine_laufende_Datei(bool ctrMac)
    {
        var raw = RandomNumberGenerator.GetBytes(2 * Masterkey.KeyLength);
        var gone = Masterkey.FromRaw(raw);
        gone.CtrMac = ctrMac;
        var plain = RandomNumberGenerator.GetBytes(3 * FileContent.ChunkPlain + 5);
        var cipher = new MemoryStream();
        using (var s = new EncryptingStream(gone, new MemoryStream(plain)))
        {
            var part = new byte[FileContent.ChunkPlain];
            cipher.Write(part, 0, s.Read(part));
            gone.Dispose();
            s.CopyTo(cipher);
        }
        using var good = Masterkey.FromRaw(raw);
        good.CtrMac = ctrMac;
        Assert.Equal(plain, FileContent.Decrypt(good, cipher.ToArray()));
    }

    /// <summary>Mit einem verworfenen Masterkey entsteht nichts Neues: weder Namen noch Inhalte.</summary>
    [Fact]
    public Task Verworfener_Masterkey_schreibt_nichts_mehr() => WithVault(async (dir, _, key, vault) =>
    {
        int Stored() => Directory.EnumerateFileSystemEntries(dir, "*", SearchOption.AllDirectories).Count();
        var before = Stored();
        key.Dispose();
        await Assert.ThrowsAsync<ObjectDisposedException>(() => vault.WriteAsync("/a.txt", new MemoryStream("x"u8.ToArray())));
        Assert.Throws<ObjectDisposedException>(() => FileContent.Encrypt(key, "x"u8));
        Assert.Equal(before, Stored());
    });
}
