using DmOffice.Core;
using DmOffice.Core.Cryptomator;
using DmOffice.Dav;

namespace DmOffice;

/// <summary>
/// Verschlüsselte Dateien des System-Tresors in der Dateiablage der Person (docs/tresor-cryptomator-konzept.md, 2.1):
/// <c>/dmVAULT/vault</c>. Kontingent, Blocksicherung und Spiegelung gelten wie für jede Datei; Versionen und
/// Papierkorb nicht (<see cref="FileStore.SystemVault"/>).
/// </summary>
public sealed class FileStoreVaultFiles(UserDb db, string root) : IVaultFiles
{
    public const string DefaultRoot = FileStore.SystemVault + "/vault";

    private string P(string rel) => rel.Length == 0 ? root : root + "/" + rel;

    public bool FileExists(string rel) => FileStore.Get(db, P(rel)) is { IsDir: false };
    public bool DirExists(string rel) => FileStore.Get(db, P(rel)) is { IsDir: true };
    /// <summary>Nur kleine Verwaltungsdateien des Tresors: eine (veränderte) übergroße Datei wird nicht geladen.</summary>
    public byte[] ReadAll(string rel)
    {
        if (FileStore.Get(db, P(rel)) is { IsDir: false, Size: > VaultFileLimits.MaxMetaFile }) throw new ReadLimit.TooLargeException();
        return FileStore.Data(db, P(rel)) ?? throw new FileNotFoundException("Diese Datei gibt es im Tresor nicht.");
    }

    public Stream OpenRead(string rel)
    {
        var s = FileStore.OpenRead(db, P(rel));
        if (s.CanSeek) return s;
        // Zum Entschlüsseln muss gesucht werden können (z. B. Inhalt gerade erst aus dem Storage Extender geholt)
        var m = new MemoryStream();
        using (s) s.CopyTo(m);
        m.Position = 0;
        return m;
    }

    public async Task WriteAsync(string rel, Stream data, CancellationToken ct = default)
    {
        var path = P(rel);
        if (FileStore.Parent(path) is { Length: > 0 } dir) FileStore.EnsureDir(db, dir);
        using (FileStore.SystemAccess()) await FileStore.PutAsync(db, path, data, "application/octet-stream", ct: ct);
    }

    public async Task WriteNewAsync(string rel, Stream data, CancellationToken ct = default)
    {
        var path = P(rel);
        if (FileStore.Parent(path) is { Length: > 0 } dir) FileStore.EnsureDir(db, dir);
        using (FileStore.SystemAccess()) await FileStore.PutFreshAsync(db, path, data, "application/octet-stream", ct);
    }

    public void CreateDir(string rel) => FileStore.EnsureDir(db, P(rel));

    public List<(string Name, bool IsDir, long Size, DateTime Modified)> List(string rel) =>
        FileStore.Children(db, P(rel)).Select(e => (e.Path[(e.Path.LastIndexOf('/') + 1)..], e.IsDir, e.Size, e.Modified)).ToList();

    public void Delete(string rel) => FileStore.Delete(db, P(rel));
    public void Discard(string rel) { if (FileStore.Delete(db, P(rel), out var trash) && trash > 0) FileStore.PurgeTrash(db, [trash]); }

    /// <summary>Stand der Datei bzw. des Ordners samt Inhalt (voller Pfad → ETag, Ordner null), für <see cref="DeleteKnown"/>. Ohne das, was in
    /// einem Eintrag nicht zu ihm gehört: Es wird nicht mitgelesen, der Eintrag bleibt darum stehen.</summary>
    internal Dictionary<string, string?> Known(string rel) => FileStore.Descendants(db, P(rel)).Append(FileStore.Get(db, P(rel)))
        .OfType<FileEntry>().DistinctBy(f => f.Path).Where(f => !VaultNames.ForeignInEntry(f.Path)).ToDictionary(f => f.Path, f => f.IsDir ? null : f.Etag);

    /// <summary>Der Teil eines Stands, der zu diesem Eintrag gehört.</summary>
    internal Dictionary<string, string?> Part(Dictionary<string, string?> known, string rel) =>
        new[] { "", "/" + VaultNames.DirFile, "/" + VaultNames.ContentsFile, "/" + VaultNames.NameFile }.Select(n => P(rel) + n).Where(known.ContainsKey).ToDictionary(p => p, p => known[p]);

    /// <summary>Namen, die nach diesem Stand unmittelbar in dem Ordner liegen.</summary>
    internal IEnumerable<string> NamesIn(Dictionary<string, string?> known, string rel) =>
        known.Keys.Where(k => k.StartsWith(P(rel) + "/", StringComparison.Ordinal)).Select(k => k[(P(rel).Length + 1)..]).Where(n => !n.Contains('/'));

    /// <summary>Liegt noch genau das da?</summary>
    internal bool Unchanged(Dictionary<string, string?> known) =>
        known.Count > 0 && known.All(k => FileStore.Get(db, k.Key) is { } f && f.IsDir == (k.Value == null) && (f.IsDir || f.Etag == k.Value));

    /// <summary>Löschen, wenn nur darin liegt, was bekannt ist - geprüft in derselben Schreibsperre. false: inzwischen geändert, alles bleibt.</summary>
    internal bool DeleteKnown(string rel, Dictionary<string, string?> known)
    {
        try { FileStore.Delete(db, P(rel), out _, expected: known); return true; }
        catch (Pim.PreconditionFailedException) { return false; }
    }

    public void Move(string from, string to)
    {
        var target = P(to);
        if (FileStore.Parent(target) is { Length: > 0 } dir) FileStore.EnsureDir(db, dir);
        FileStore.MoveOrCopy(db, P(from), target, overwrite: false, copy: false);
    }
}

/// <summary>Tresor-Dateien im Cryptomator-Tresor: Baum und Inhalt liegen dort, die Tabelle files ist das Verzeichnis dazu.</summary>
public sealed class CryptomatorTresorStorage(CryptomatorVault vault) : ITresorStorage, IDisposable
{
    public void Dispose() => vault.Dispose();
    public CryptomatorVault Vault => vault;

    private static string Abs(string path) => "/" + path;

    public async Task<(string? Ref, long Size)> WriteAsync(string path, Stream data, long maxLength, Func<Exception>? tooLarge, CancellationToken ct)
    {
        var counted = new CountingStream(data, maxLength, tooLarge);
        await vault.WriteAsync(Abs(path), counted, ct);
        return (null, counted.Count);
    }

    public async Task<(string? Ref, long Size)> WriteNewAsync(string path, Stream data, long maxLength, Func<Exception>? tooLarge, CancellationToken ct)
    {
        var counted = new CountingStream(data, maxLength, tooLarge);
        await vault.WriteAsync(Abs(path), counted, ct, fresh: true);
        return (null, counted.Count);
    }

    public Stream OpenRead(string path, string? reference) => vault.OpenRead(Abs(path));
    public void Delete(string path, string? reference, bool isDir) => vault.Delete(Abs(path));
    public void Discard(string path, string? reference, bool isDir) => vault.Delete(Abs(path), discard: true);
    public void CreateFolder(string path) => vault.CreateDirectory(Abs(path));
    public void Move(string from, string to, bool isDir) => vault.Move(Abs(from), Abs(to));
    public bool? Exists(string path, bool isDir) => (isDir ? vault.DirIdOf(Abs(path)) : vault.CipherFileOf(Abs(path))) != null;
    public void Release(string? reference) { }

    /// <summary>Zählt den Klartext beim Schreiben (Größe für die Tabelle) und bricht über der Grenze ab.</summary>
    internal sealed class CountingStream(Stream inner, long max, Func<Exception>? tooLarge) : Stream
    {
        public long Count { get; private set; }
        public override int Read(byte[] buffer, int offset, int count) => Read(buffer.AsSpan(offset, count));
        public override int Read(Span<byte> buffer)
        {
            var n = inner.Read(buffer);
            Count += n;
            if (Count > max) throw tooLarge?.Invoke() ?? new IOException("Die Datei ist zu groß.");
            return n;
        }
        public override async ValueTask<int> ReadAsync(Memory<byte> buffer, CancellationToken ct = default)
        {
            var n = await inner.ReadAsync(buffer, ct);
            Count += n;
            if (Count > max) throw tooLarge?.Invoke() ?? new IOException("Die Datei ist zu groß.");
            return n;
        }
        public override bool CanRead => true;
        public override bool CanSeek => false;
        public override bool CanWrite => false;
        public override long Length => throw new NotSupportedException();
        public override long Position { get => Count; set => throw new NotSupportedException(); }
        public override void Flush() { }
        public override long Seek(long offset, SeekOrigin origin) => throw new NotSupportedException();
        public override void SetLength(long value) => throw new NotSupportedException();
        public override void Write(byte[] buffer, int offset, int count) => throw new NotSupportedException();
    }
}
